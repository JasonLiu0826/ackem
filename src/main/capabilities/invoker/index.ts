import { randomUUID } from 'node:crypto'
import { parseCapabilityId, type CapabilityView } from '../../../shared/capabilities'
import type { CapabilityRegistry } from '../registry'
import { ExecutionLedger, hashInvokeInput } from './ledger'
import type {
  ApprovalRequest,
  CapabilityAuditEvent,
  CapabilityErrorCode,
  CapabilityExecutor,
  CapabilityInvokeRequest,
  CapabilityInvokeResult
} from './types'

const APPROVAL_TTL_MS = 2 * 60 * 1000

interface PendingApproval {
  request: CapabilityInvokeRequest
  capabilityId: string
  capabilityVersion: string
  operationHash: string
  summary: string
  expiresAt: number
  approved: boolean
  bindingFingerprint: string
  resolved?: { view: CapabilityView; executor: CapabilityExecutor; extensionId: string }
}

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
  private compatibleExecutors = new Map<string, CapabilityExecutor>()
  private activeExecutions = new Map<string, number>()
  private waiters = new Map<string, Array<{ grant: () => void; cancel: () => void }>>()
  private ledger = new ExecutionLedger()
  private inFlight = new Map<string, Promise<CapabilityInvokeResult>>()
  private approvals = new Map<string, PendingApproval>()
  private unknownWrites = new Map<string, { at: number; result: CapabilityInvokeResult }>()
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

  /**
   * P1：显式声明“该实现跨版本兼容”，仅用于内置能力。
   * 普通能力不做隐式 slug 回退，避免回滚后执行错版本逻辑。
   */
  registerCompatibleExecutor(sourceSlug: string, executor: CapabilityExecutor): void {
    this.compatibleExecutors.set(sourceSlug, executor)
  }

  unregisterCompatibleExecutor(sourceSlug: string): void {
    this.compatibleExecutors.delete(sourceSlug)
  }

  private resolveExecutor(capabilityId: string): CapabilityExecutor | undefined {
    const exact = this.executors.get(capabilityId)
    if (exact) return exact
    const parsed = parseCapabilityId(capabilityId)
    return parsed ? this.compatibleExecutors.get(`${parsed.source}/${parsed.slug}`) : undefined
  }

  /**
   * 获取并发槽位。返回 false 表示排队期间已取消，调用方必须放弃执行。
   * 槽位交接时保持 active 计数不变（不递增），避免交班后计数泄漏。
   */
  private async acquireSlot(
    capabilityId: string,
    limit?: number,
    signal?: AbortSignal
  ): Promise<boolean> {
    if (!limit || limit <= 0) return !signal?.aborted
    if (signal?.aborted) return false
    const active = this.activeExecutions.get(capabilityId) ?? 0
    if (active < limit) {
      this.activeExecutions.set(capabilityId, active + 1)
      return true
    }
    return new Promise<boolean>((resolve) => {
      const queue = this.waiters.get(capabilityId) ?? []
      let settled = false
      const waiter = {
        grant: () => {
          if (settled) return
          settled = true
          signal?.removeEventListener('abort', onAbort)
          resolve(true)
        },
        cancel: () => {
          if (settled) return
          settled = true
          const list = this.waiters.get(capabilityId) ?? []
          const index = list.indexOf(waiter)
          if (index >= 0) list.splice(index, 1)
          if (list.length === 0) this.waiters.delete(capabilityId)
          resolve(false)
        }
      }
      const onAbort = () => waiter.cancel()
      signal?.addEventListener('abort', onAbort, { once: true })
      queue.push(waiter)
      this.waiters.set(capabilityId, queue)
    })
  }

  private releaseSlot(capabilityId: string, limit?: number): void {
    if (!limit || limit <= 0) return
    const next = this.waiters.get(capabilityId)?.shift()
    if (next) {
      if ((this.waiters.get(capabilityId)?.length ?? 0) === 0) this.waiters.delete(capabilityId)
      // 交班：active 计数保持不变，槽位直接转给下一个等待者
      next.grant()
      return
    }
    const active = this.activeExecutions.get(capabilityId) ?? 0
    if (active <= 1) this.activeExecutions.delete(capabilityId)
    else this.activeExecutions.set(capabilityId, active - 1)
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
    return this.invokeInternal(request, false)
  }

  /**
   * 旧实现受治理执行：状态/权限/风险/超时/去重/审计仍由 Invoker 负责，
   * 具体旧 skill/hook/timer 通过 executor 注入。调用方负责 background 严格门控。
   */
  async invokeLegacy(input: {
    extensionId: string
    input?: unknown
    trigger: CapabilityInvokeRequest['trigger']
    operation?: string
    turnId: string
    sessionId: string
    userMessage?: string
    signal?: AbortSignal
    executor: CapabilityExecutor
  }): Promise<CapabilityInvokeResult> {
    const lookup = this.options.registry.lookup(input.extensionId)
    if (lookup.kind !== 'found') {
      return {
        ok: false,
        errorCode: 'capability_unavailable',
        errorMessage:
          lookup.kind === 'ambiguous' ? '能力解析冲突' : '未登记的能力，无法通过 Invoker 执行',
        durationMs: 0
      }
    }
    const request: CapabilityInvokeRequest = {
      // 使用规范卡片 ID：审批/获槽后都按规范 ID 重新解析，alias 只保留在 trigger 里追踪
      capabilityId: lookup.view.descriptor.id,
      input: input.input ?? {},
      trigger: {
        ...input.trigger,
        detail: `${input.trigger.detail} [legacy:${input.extensionId}]`
      },
      turnId: input.turnId,
      sessionId: input.sessionId,
      userMessage: input.userMessage,
      operation: input.operation,
      signal: input.signal
    }
    return this.invokeInternal(request, false, undefined, false, {
      view: lookup.view,
      extensionId: input.extensionId,
      executor: input.executor
    })
  }

  /** 待审批请求列表（已过期的不返回）。 */
  listApprovals(): ApprovalRequest[] {
    this.pruneExpiredApprovals()
    return [...this.approvals.entries()].map(([approvalId, pending]) => this.toApprovalRequest(approvalId, pending))
  }

  /** 审批恢复写入聊天历史时需要的原始会话/轮次上下文。 */
  getApprovalContext(approvalId: string): {
    sessionId: string
    turnId: string
    summary: string
    capabilityId: string
  } | null {
    const pending = this.approvals.get(approvalId)
    if (!pending) return null
    return {
      sessionId: pending.request.sessionId,
      turnId: pending.request.turnId,
      summary: pending.summary,
      capabilityId: pending.capabilityId
    }
  }

  /** 单次审批：allow=true 立即恢复原调用并执行；allow=false 丢弃。 */
  async approve(approvalId: string, allow: boolean): Promise<CapabilityInvokeResult | { error: string }> {
    if (typeof allow !== 'boolean') return { error: 'allow 必须是布尔值' }
    this.pruneExpiredApprovals()
    const pending = this.approvals.get(approvalId)
    if (!pending) return { error: '审批请求不存在或已过期' }
    if (!allow) {
      this.approvals.delete(approvalId)
      const denied: CapabilityInvokeResult = {
        ok: false,
        errorCode: 'permission_denied',
        errorMessage: '用户拒绝了高风险操作',
        durationMs: 0,
        auditId: randomUUID()
      }
      this.emitAudit(
        pending.request,
        denied,
        denied.auditId!,
        this.options.registry.resolve(pending.request.capabilityId) ?? undefined,
        approvalId
      )
      return denied
    }
    // 批准前复核：能力仍 active、版本未变、实际参数哈希一致（防止换版/换参后复用一个旧批准）
    const current = this.options.registry.resolve(pending.request.capabilityId)
    if (!current || current.state.status !== 'active') {
      return { error: '能力已不可用，请重新发起操作' }
    }
    if (current.state.activeVersion !== pending.capabilityVersion) {
      return { error: '能力版本已变更，请重新发起操作' }
    }
    if (capabilityBindingFingerprint(current) !== pending.bindingFingerprint) {
      return { error: '能力执行绑定已变更，请重新发起操作' }
    }
    const approvalGate = this.checkGates(current, pending.request.input)
    if (approvalGate) {
      return { error: `能力状态已变化，请重新发起操作（${approvalGate.code}）` }
    }
    const currentHash = hashActionInput(pending.request, normalizeEffectiveInput(current, pending.request))
    if (currentHash !== pending.operationHash) {
      return { error: '操作参数已变更，请重新发起操作' }
    }
    this.approvals.delete(approvalId)
    return this.invokeInternal(pending.request, true, approvalId, true, pending.resolved)
  }

  private async invokeInternal(
    request: CapabilityInvokeRequest,
    preapproved: boolean,
    approvalId?: string,
    allowClosedTurn = false,
    resolved?: { view: CapabilityView; executor: CapabilityExecutor; extensionId: string }
  ): Promise<CapabilityInvokeResult> {
    const startedAt = Date.now()
    const auditId = randomUUID()

    // 预取消：调用前已取消则绝不启动 executor
    if (request.signal?.aborted) {
      return this.fail(request, 'cancelled', '调用已取消', startedAt, auditId)
    }
    if (!allowClosedTurn && this.ledger.isClosed(request.turnId)) {
      return this.fail(request, 'internal', '轮次已关闭，请使用新的 turnId 重新发起', startedAt, auditId)
    }

    const view = resolved?.view ?? this.options.registry.resolve(request.capabilityId)
    if (!view) return this.fail(request, 'capability_unavailable', '能力不存在或未启用', startedAt, auditId)

    const gate = this.checkGates(view, request.input)
    if (gate) return this.fail(request, gate.code, gate.message, startedAt, auditId)

    // P0-B：去重/审批基于规范化后的“实际执行参数”，而不是原始 request.input
    const effectiveInput = normalizeEffectiveInput(view, request)
    const effectiveRequest: CapabilityInvokeRequest = { ...request, input: effectiveInput }
    const inputHash = hashActionInput(request, effectiveInput)
    const expectedBinding = capabilityBindingFingerprint(view)

    // 写操作结果未知时禁止自动重试，避免底层副作用未停止时重复提交
    const writeKey = unknownWriteKey(request.capabilityId, request.operation, effectiveInput)
    if (this.isWriteCapability(view)) {
      const unknown = this.unknownWrites.get(writeKey)
      if (unknown) {
        return this.fail(
          effectiveRequest,
          'timeout',
          '上一次写入结果未知，已阻止重复提交；请先确认外部状态或重启后再试',
          startedAt,
          auditId
        )
      }
    }

    // P1：输入 schema 与触发权威校验（fail-closed）
    // Internal memory events carry an operation rather than a public remember/recall action.
    const memoryEvent = resolved && resolved.extensionId === request.operation && view.descriptor.id === 'builtin/memory@1.0.0' &&
      request.trigger.type === 'event' && request.operation &&
      view.descriptor.runtime?.legacyIds?.includes(request.operation)
    const schemaError = validateInput(memoryEvent ? { type: 'object' } : view.descriptor.input, effectiveInput)
    if (schemaError) return this.fail(effectiveRequest, 'invalid_input', schemaError, startedAt, auditId)
    const triggerError = checkTriggerAllowed(view, request.trigger.type)
    if (triggerError) return this.fail(effectiveRequest, 'trigger_not_allowed', triggerError, startedAt, auditId)

    // P0-C：受限能力必须单次审批；autoAllow 是显式长期放行
    if (view.descriptor.risk === 'restricted' && !view.state.autoAllow && !preapproved) {
      return this.createApprovalRequest(effectiveRequest, view, inputHash, startedAt, auditId, resolved)
    }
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

    const executor = resolved?.executor ?? this.resolveExecutor(request.capabilityId)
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

    // 先登记 in-flight，再等待并发槽位，避免同参并发窗口内出现两个 owner
    const acquired = await this.acquireSlot(
      request.capabilityId,
      view.descriptor.limits.concurrency,
      combineSignals(request.signal, controller.signal)
    )
    // 只有真正拿到槽位的调用才能释放槽位；排队取消不能释放 owner 的槽
    const abandonBeforeExec = (
      result: CapabilityInvokeResult,
      releaseSlot: boolean
    ): CapabilityInvokeResult => {
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
      if (releaseSlot) this.releaseSlot(request.capabilityId, view.descriptor.limits.concurrency)
      if (dedupeEnabled) {
        this.inFlight.delete(flightKey)
        resolveShared(result)
      }
      this.emitAudit(effectiveRequest, result, auditId, view)
      return result
    }
    if (!acquired) {
      const timedOut = controller.signal.aborted && !request.signal?.aborted
      return abandonBeforeExec(
        this.failFor(
          new Error(timedOut ? '执行超时' : '调用已取消'),
          effectiveRequest,
          timedOut ? 'timeout' : 'cancelled',
          startedAt,
          auditId
        ),
        false
      )
    }
    // 获槽后复核：等待期间可能被取消、禁用、撤权或换版
    const current = this.options.registry.resolve(request.capabilityId)
    const currentGate = current ? this.checkGates(current, request.input) : null
    const bindingChanged = !current || capabilityBindingFingerprint(current) !== expectedBinding
    if (!current || bindingChanged || current.state.status !== 'active' || currentGate) {
      const code = current && !bindingChanged ? (currentGate?.code ?? 'capability_unavailable') : 'capability_unavailable'
      const message = bindingChanged ? '能力执行绑定已失效，请重新发起操作' : (currentGate?.message ?? '能力当前不可用')
      return abandonBeforeExec(
        this.failFor(new Error(message), effectiveRequest, code, startedAt, auditId),
        true
      )
    }
    // 写操作：排队期间 owner 可能已超时并留下“结果未知”，获槽后必须再查一次
    if (this.isWriteCapability(view)) {
      const unknown = this.unknownWrites.get(writeKey)
      if (unknown) {
        return abandonBeforeExec(
          this.failFor(
            new Error('上一次写入结果未知，已阻止重复提交；请先确认外部状态'),
            effectiveRequest,
            'timeout',
            startedAt,
            auditId
          ),
          true
        )
      }
    }
    if (request.signal?.aborted) {
      return abandonBeforeExec(
        this.failFor(new Error('调用已取消'), effectiveRequest, 'cancelled', startedAt, auditId),
        true
      )
    }
    if (controller.signal.aborted) {
      return abandonBeforeExec(
        this.failFor(new Error('执行超时'), effectiveRequest, 'timeout', startedAt, auditId),
        true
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
        output: clampOutput(raw.output, view.descriptor.limits.maxOutputChars),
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
      if (code === 'timeout' && this.isWriteCapability(view)) {
        // 底层可能仍在执行：记录“结果未知”，阻止后续自动重试重复写入
        this.unknownWrites.set(writeKey, { at: Date.now(), result })
      }
    } finally {
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
      this.releaseSlot(request.capabilityId, view.descriptor.limits.concurrency)
      if (dedupeEnabled) {
        this.inFlight.delete(flightKey)
        resolveShared(result!)
      }
    }

    if (result!.ok && dedupeEnabled) {
      this.ledger.record(request.turnId, request.capabilityId, inputHash, result!)
    }
    this.emitAudit(effectiveRequest, result!, auditId, view, approvalId)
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
    let onAbort: (() => void) | null = null
    const aborted = new Promise<CapabilityInvokeResult>((resolve) => {
      onAbort = () =>
        resolve({
          ok: false,
          errorCode: 'cancelled',
          errorMessage: '调用已取消',
          durationMs: Date.now() - startedAt,
          auditId
        })
      signal.addEventListener('abort', onAbort, { once: true })
    })
    const result = await Promise.race([promise, aborted])
    // 共享结果先返回时移除等待者的 abort listener
    if (onAbort) signal.removeEventListener('abort', onAbort)
    return result
  }

  /** 写操作超时后由上层确认外部状态，再允许重试。 */
  clearUnknownWrite(capabilityId: string, input: unknown, operation?: string): boolean {
    return this.unknownWrites.delete(unknownWriteKey(capabilityId, operation, input))
  }

  private isWriteCapability(view: CapabilityView): boolean {
    const permissions = view.descriptor.permissions
    return permissions.includes('data_write') || permissions.includes('engine_inject')
  }

  private checkGates(
    view: CapabilityView,
    input?: unknown
  ): { code: CapabilityErrorCode; message: string } | null {
    if (view.state.status !== 'active') {
      return { code: 'capability_unavailable', message: '能力当前不可用' }
    }
    const descriptor = view.descriptor
    const action = isRecord(input) && typeof input.action === 'string' ? input.action : null
    const required =
      (action && descriptor.permissionsByAction?.[action]) || descriptor.permissions
    const granted = new Set(view.state.grantedPermissions)
    const missing = required.filter((permission) => !granted.has(permission))
    if (missing.length > 0) {
      return { code: 'permission_denied', message: `缺少权限：${missing.join(', ')}` }
    }
    return null
  }

  private createApprovalRequest(
    request: CapabilityInvokeRequest,
    view: CapabilityView,
    operationHash: string,
    startedAt: number,
    auditId: string,
    resolved?: { view: CapabilityView; executor: CapabilityExecutor; extensionId: string }
  ): CapabilityInvokeResult {
    const approvalId = randomUUID()
    const expiresAt = this.now().getTime() + APPROVAL_TTL_MS
    const summary = formatApprovalSummary(view, request, operationHash)
    this.approvals.set(approvalId, {
      request: { ...request, signal: undefined, input: deepClone(request.input) },
      capabilityId: view.descriptor.id,
      capabilityVersion: view.state.activeVersion,
      operationHash,
      summary,
      expiresAt,
      approved: false,
      bindingFingerprint: capabilityBindingFingerprint(view),
      resolved
    })
    const result: CapabilityInvokeResult = {
      ok: false,
      errorCode: 'approval_required',
      errorMessage: '高风险能力需要用户单次确认后才能执行',
      durationMs: Date.now() - startedAt,
      auditId,
      approvalRequest: {
        approvalId,
        capabilityId: view.descriptor.id,
        capabilityVersion: view.state.activeVersion,
        operationHash,
        turnId: request.turnId,
        sessionId: request.sessionId,
        summary,
        expiresAt: new Date(expiresAt).toISOString()
      }
    }
    this.emitAudit(request, result, auditId, view)
    return result
  }

  private toApprovalRequest(approvalId: string, pending: PendingApproval): ApprovalRequest {
    return {
      approvalId,
      capabilityId: pending.capabilityId,
      capabilityVersion: pending.capabilityVersion,
      operationHash: pending.operationHash,
      turnId: pending.request.turnId,
      sessionId: pending.request.sessionId,
      summary: pending.summary,
      expiresAt: new Date(pending.expiresAt).toISOString()
    }
  }

  private pruneExpiredApprovals(): void {
    const now = this.now().getTime()
    for (const [approvalId, pending] of this.approvals) {
      if (pending.expiresAt <= now) this.approvals.delete(approvalId)
    }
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
    view?: CapabilityView,
    approvalId?: string
  ): void {
    this.options.onAudit?.({
      capabilityId: request.capabilityId,
      capabilityVersion: view?.state.activeVersion,
      turnId: request.turnId,
      sessionId: request.sessionId,
      trigger: request.trigger,
      operation: request.operation,
      ok: result.ok,
      errorCode: result.errorCode as CapabilityErrorCode | undefined,
      durationMs: result.durationMs,
      deduped: result.deduped,
      auditId,
      approvalId,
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

const ALLOWED_TRIGGERS: Record<
  CapabilityView['descriptor']['invocation']['primary'],
  Array<CapabilityInvokeRequest['trigger']['type']>
> = {
  model: ['tool_call', 'explicit'],
  router: ['event', 'keyword', 'semantic', 'explicit'],
  provider: ['tool_call', 'explicit']
}

function checkTriggerAllowed(
  view: CapabilityView,
  type: CapabilityInvokeRequest['trigger']['type']
): string | null {
  const { primary, fallback } = view.descriptor.invocation
  if (ALLOWED_TRIGGERS[primary]?.includes(type)) return null
  if (fallback && ALLOWED_TRIGGERS[fallback]?.includes(type)) return null
  return `触发来源 ${type} 不被能力声明允许（primary=${primary}${fallback ? `, fallback=${fallback}` : ''}）`
}

function validateInput(schema: unknown, input: unknown): string | null {
  if (!isRecord(schema)) return null
  if (!isRecord(input)) return '参数必须是对象'
  const required = Array.isArray(schema.required)
    ? schema.required.filter((key): key is string => typeof key === 'string')
    : []
  for (const key of required) {
    if (input[key] === undefined || input[key] === null) return `缺少必填参数：${key}`
  }
  const properties = isRecord(schema.properties) ? schema.properties : {}
  for (const [key, spec] of Object.entries(properties)) {
    const value = input[key]
    if (value === undefined) continue
    if (!isRecord(spec)) continue
    const expected = typeof spec.type === 'string' ? spec.type : null
    if (!expected) continue
    if (expected === 'string' && typeof value !== 'string') return `参数 ${key} 必须是字符串`
    if (expected === 'number' && typeof value !== 'number') return `参数 ${key} 必须是数字`
    if (expected === 'boolean' && typeof value !== 'boolean') return `参数 ${key} 必须是布尔值`
    if (expected === 'array' && !Array.isArray(value)) return `参数 ${key} 必须是数组`
    if (expected === 'object' && !isRecord(value)) return `参数 ${key} 必须是对象`
    if (Array.isArray(spec.enum) && !spec.enum.includes(value)) {
      return `参数 ${key} 必须是 ${spec.enum.join(' / ')} 之一`
    }
    if (expected === 'array' && Array.isArray(value) && isRecord(spec.items) && typeof spec.items.type === 'string') {
      const itemType = spec.items.type
      if (itemType === 'string' && !value.every((item) => typeof item === 'string')) {
        return `参数 ${key} 的元素必须是字符串`
      }
    }
  }
  return null
}

function clampOutput(output: string | undefined, maxChars?: number): string | undefined {
  if (output === undefined || !maxChars || maxChars <= 0 || output.length <= maxChars) return output
  const marker = '\n…（输出已截断）'
  if (maxChars <= marker.length) return output.slice(0, maxChars)
  return `${output.slice(0, maxChars - marker.length)}${marker}`
}

function deepClone<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    return value
  }
}

function combineSignals(...signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const active = signals.filter((signal): signal is AbortSignal => Boolean(signal))
  if (active.length === 0) return undefined
  if (active.some((signal) => signal.aborted)) return active.find((signal) => signal.aborted)
  const AbortSignalAny = (AbortSignal as unknown as { any?: (list: AbortSignal[]) => AbortSignal }).any
  if (typeof AbortSignalAny === 'function') return AbortSignalAny(active)
  const controller = new AbortController()
  for (const signal of active) {
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true })
  }
  return controller.signal
}

function capabilityBindingFingerprint(view: CapabilityView): string {
  return view.descriptor.id + '@' + view.state.activeVersion + '#' + view.state.installedAt + '#' + (view.descriptor.runtime?.legacyId ?? '')
}

function hashActionInput(request: CapabilityInvokeRequest, input: unknown): string {
  return hashInvokeInput({ operation: request.operation ?? null, input })
}

function unknownWriteKey(capabilityId: string, operation: string | undefined, input: unknown): string {
  return capabilityId + '|' + hashInvokeInput({ operation: operation ?? null, input })
}

function formatApprovalSummary(
  view: CapabilityView,
  request: CapabilityInvokeRequest,
  operationHash: string
): string {
  const input = isRecord(request.input)
    ? Object.entries(request.input)
        .slice(0, 4)
        .map(([key, value]) => `${key}=${String(value).slice(0, 60)}`)
        .join(', ')
    : ''
  const category = view.descriptor.risk === 'restricted'
    ? view.descriptor.restrictedCategory ?? 'restricted'
    : 'restricted'
  return `${view.descriptor.name} · ${category} · ${request.trigger.detail}${input ? ` · ${input}` : ''} · ${operationHash.slice(0, 8)}`
}
