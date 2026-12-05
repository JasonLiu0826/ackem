import { randomUUID } from 'node:crypto'
import type { CapabilityView } from '../../../shared/capabilities'
import type { CapabilityRegistry } from '../registry'
import { ExecutionLedger, hashInvokeInput } from './ledger'
import type {
  CapabilityAuditEvent,
  CapabilityErrorCode,
  CapabilityExecutor,
  CapabilityInvokeRequest,
  CapabilityInvokeResult
} from './types'

export interface CapabilityInvokerOptions {
  registry: CapabilityRegistry
  now?: () => Date
  onAudit?: (event: CapabilityAuditEvent) => void
  defaultTimeoutMs?: number
}

/**
 * 唯一能力执行入口。
 *
 * 职责：解析 activeVersion、权限/风险门控、超时、错误归一、单轮去重、审计、touch 计数。
 * 不包含任何具体能力的业务逻辑；具体执行由注入的 executor 完成。
 */
export class CapabilityInvoker {
  private executors = new Map<string, CapabilityExecutor>()
  private ledger = new ExecutionLedger()
  private inFlight = new Map<string, Promise<CapabilityInvokeResult>>()
  private readonly now: () => Date

  constructor(private readonly options: CapabilityInvokerOptions) {
    this.now = options.now ?? (() => new Date())
  }

  registerExecutor(capabilityId: string, executor: CapabilityExecutor): void {
    this.executors.set(capabilityId, executor)
  }

  unregisterExecutor(capabilityId: string): void {
    this.executors.delete(capabilityId)
  }

  beginTurn(turnId: string): void {
    this.ledger.beginTurn(turnId)
  }

  finishTurn(turnId: string): void {
    this.ledger.finishTurn(turnId)
    for (const key of this.inFlight.keys()) {
      if (key.startsWith(`${turnId}|`)) this.inFlight.delete(key)
    }
  }

  async invoke(request: CapabilityInvokeRequest): Promise<CapabilityInvokeResult> {
    const startedAt = Date.now()
    const auditId = randomUUID()

    // 预取消：调用前已取消则绝不启动 executor
    if (request.signal?.aborted) {
      return this.fail(request, 'cancelled', '调用已取消', startedAt, auditId)
    }

    const view = this.options.registry.resolve(request.capabilityId)
    if (!view) return this.fail(request, 'capability_unavailable', '能力不存在或未启用', startedAt, auditId)

    const gate = this.checkGates(view)
    if (gate) return this.fail(request, gate.code, gate.message, startedAt, auditId)

    // P0-B：去重/审批基于规范化后的“实际执行参数”，而不是原始 request.input
    const effectiveInput = normalizeEffectiveInput(view, request)
    const effectiveRequest: CapabilityInvokeRequest = { ...request, input: effectiveInput }
    const inputHash = hashInvokeInput(effectiveInput)
    const dedupeEnabled = !view.descriptor.invocation.allowRepeatPerTurn
    const flightKey = `${request.turnId}|${request.capabilityId}|${inputHash}`

    if (dedupeEnabled) {
      const cached = this.ledger.lookup(request.turnId, request.capabilityId, inputHash)
      if (cached) {
        const result: CapabilityInvokeResult = { ...cached, deduped: true, auditId }
        this.emitAudit(effectiveRequest, result, auditId, view)
        return result
      }
      const existing = this.inFlight.get(flightKey)
      if (existing) {
        const shared = await this.waitForShared(existing, effectiveRequest, startedAt, auditId)
        const result: CapabilityInvokeResult = { ...shared, deduped: true, auditId }
        this.emitAudit(effectiveRequest, result, auditId, view)
        return result
      }
    }

    const executor = this.executors.get(request.capabilityId)
    if (!executor) {
      return this.fail(effectiveRequest, 'internal', '能力未注册执行器', startedAt, auditId)
    }

    const timeoutMs = view.descriptor.limits.timeoutMs ?? this.options.defaultTimeoutMs ?? 20_000
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    request.signal?.addEventListener('abort', onAbort)
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    let resolveShared: (result: CapabilityInvokeResult) => void = () => {}
    if (dedupeEnabled) {
      this.inFlight.set(
        flightKey,
        new Promise<CapabilityInvokeResult>((resolve) => {
          resolveShared = resolve
        })
      )
    }

    let result: CapabilityInvokeResult
    try {
      const abortPromise = new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => reject(new Error(controller.signal.reason instanceof Error ? controller.signal.reason.message : 'aborted')),
          { once: true }
        )
      })
      const raw = await Promise.race([
        executor({ view, request: { ...effectiveRequest, signal: controller.signal } }),
        abortPromise
      ])
      result = {
        ok: true,
        output: raw.output,
        data: raw.data,
        sources: raw.sources,
        durationMs: Date.now() - startedAt,
        auditId
      }
      this.options.registry.touch(request.capabilityId)
    } catch (error) {
      const aborted = controller.signal.aborted && !request.signal?.aborted
      const code: CapabilityErrorCode = request.signal?.aborted
        ? 'cancelled'
        : aborted
          ? 'timeout'
          : 'provider_error'
      result = this.failFor(error, effectiveRequest, code, startedAt, auditId)
    } finally {
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
      if (dedupeEnabled) {
        this.inFlight.delete(flightKey)
        resolveShared(result!)
      }
    }

    if (result!.ok && dedupeEnabled) {
      this.ledger.record(request.turnId, request.capabilityId, inputHash, result!)
    }
    this.emitAudit(effectiveRequest, result!, auditId, view)
    return result!
  }

  /** 等待共享执行；单个等待者取消不应取消 owner，也不应让 owner 结果丢失。 */
  private async waitForShared(
    promise: Promise<CapabilityInvokeResult>,
    request: CapabilityInvokeRequest,
    startedAt: number,
    auditId: string
  ): Promise<CapabilityInvokeResult> {
    const signal = request.signal
    if (!signal) return promise
    if (signal.aborted) {
      return this.fail(request, 'cancelled', '调用已取消', startedAt, auditId)
    }
    const aborted = new Promise<CapabilityInvokeResult>((resolve) => {
      signal.addEventListener(
        'abort',
        () =>
          resolve({
            ok: false,
            errorCode: 'cancelled',
            errorMessage: '调用已取消',
            durationMs: Date.now() - startedAt,
            auditId
          }),
        { once: true }
      )
    })
    return Promise.race([promise, aborted])
  }

  private checkGates(view: CapabilityView): { code: CapabilityErrorCode; message: string } | null {
    if (view.state.status !== 'active') {
      return { code: 'capability_unavailable', message: '能力当前不可用' }
    }
    const descriptor = view.descriptor
    if (descriptor.risk === 'restricted' && !view.state.autoAllow) {
      return { code: 'approval_required', message: '高风险能力需要用户确认后才能执行' }
    }
    const granted = new Set(view.state.grantedPermissions)
    const missing = descriptor.permissions.filter((permission) => !granted.has(permission))
    if (missing.length > 0) {
      return { code: 'permission_denied', message: `缺少权限：${missing.join(', ')}` }
    }
    return null
  }

  private fail(
    request: CapabilityInvokeRequest,
    code: CapabilityErrorCode,
    message: string,
    startedAt: number,
    auditId: string
  ): CapabilityInvokeResult {
    const result: CapabilityInvokeResult = {
      ok: false,
      errorCode: code,
      errorMessage: message,
      durationMs: Date.now() - startedAt,
      auditId
    }
    this.emitAudit(request, result, auditId)
    return result
  }

  /** 失败结果构造（不写审计），用于 try/catch 后统一出口，避免重复审计。 */
  private failFor(
    error: unknown,
    request: CapabilityInvokeRequest,
    code: CapabilityErrorCode,
    startedAt: number,
    auditId: string
  ): CapabilityInvokeResult {
    return {
      ok: false,
      errorCode: code,
      errorMessage: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - startedAt,
      auditId
    }
  }

  private emitAudit(
    request: CapabilityInvokeRequest,
    result: CapabilityInvokeResult,
    auditId: string,
    view?: CapabilityView
  ): void {
    this.options.onAudit?.({
      capabilityId: request.capabilityId,
      capabilityVersion: view?.state.activeVersion,
      turnId: request.turnId,
      sessionId: request.sessionId,
      trigger: request.trigger,
      ok: result.ok,
      errorCode: result.errorCode,
      durationMs: result.durationMs,
      deduped: result.deduped,
      auditId,
      at: this.now().toISOString()
    })
  }
}

/**
 * 规范化“实际执行参数”：执行器会在 input 为空时回退 userMessage，
 * 去重与审批必须基于同一份参数，否则会漏去重或误去重。
 */
export function normalizeEffectiveInput(view: CapabilityView, request: CapabilityInvokeRequest): unknown {
  const input = isRecord(request.input) ? { ...request.input } : {}
  const slug = view.descriptor.slug
  const message = request.userMessage?.trim()
  if (!message) return input
  if (slug === 'search' && typeof input.query !== 'string') {
    input.query = message
  }
  if (slug === 'schedule' && input.action === 'remove' && typeof input.content !== 'string') {
    input.content = message
  }
  return input
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
