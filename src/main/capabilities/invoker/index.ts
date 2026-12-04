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
  }

  async invoke(request: CapabilityInvokeRequest): Promise<CapabilityInvokeResult> {
    const startedAt = Date.now()
    const auditId = randomUUID()
    const view = this.options.registry.resolve(request.capabilityId)
    if (!view) return this.fail(request, 'capability_unavailable', '能力不存在或未启用', startedAt, auditId)

    const gate = this.checkGates(view)
    if (gate) return this.fail(request, gate.code, gate.message, startedAt, auditId)

    const inputHash = hashInvokeInput(request.input)
    const dedupeEnabled = !view.descriptor.invocation.allowRepeatPerTurn
    if (dedupeEnabled) {
      const cached = this.ledger.lookup(request.turnId, request.capabilityId, inputHash)
      if (cached) {
        const result: CapabilityInvokeResult = { ...cached, deduped: true }
        this.emitAudit(request, result, auditId)
        return result
      }
    }

    const executor = this.executors.get(request.capabilityId)
    if (!executor) {
      return this.fail(request, 'internal', '能力未注册执行器', startedAt, auditId)
    }

    const timeoutMs = view.descriptor.limits.timeoutMs ?? this.options.defaultTimeoutMs ?? 20_000
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    request.signal?.addEventListener('abort', onAbort)
    const timer = setTimeout(() => controller.abort(), timeoutMs)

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
        executor({ view, request: { ...request, signal: controller.signal } }),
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
      result = this.fail(request, code, error instanceof Error ? error.message : String(error), startedAt, auditId)
      this.emitAudit(request, result, auditId)
      return result
    } finally {
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
    }

    if (dedupeEnabled) this.ledger.record(request.turnId, request.capabilityId, inputHash, result)
    this.emitAudit(request, result, auditId)
    return result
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

  private emitAudit(
    request: CapabilityInvokeRequest,
    result: CapabilityInvokeResult,
    auditId: string
  ): void {
    this.options.onAudit?.({
      capabilityId: request.capabilityId,
      turnId: request.turnId,
      sessionId: request.sessionId,
      trigger: request.trigger,
      ok: result.ok,
      errorCode: result.errorCode,
      durationMs: result.durationMs,
      deduped: result.deduped,
      at: this.now().toISOString()
    })
  }
}
