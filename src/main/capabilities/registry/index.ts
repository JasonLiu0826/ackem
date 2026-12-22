import {
  CAPABILITY_CAPACITY,
  type CapabilityDescriptor,
  type CapabilityPermission,
  type CapabilityState,
  type CapabilityStatus,
  type CapabilityView
} from '../../../shared/capabilities'
import { ARCHIVED_PLUGIN_IDS, ARCHIVED_SKILL_IDS } from '../../../shared/archivedExtensions'
import { CapabilityStateStore } from './stateStore'
import { scanCapabilityDirectory, type CapabilityScanError, type LoadedCapabilityVersion } from './loader'
import {
  countDomainUsage,
  countExposedTools,
  sortVersionsDesc,
  toCapabilityView
} from './query'

export type CapabilityChangeListener = (views: CapabilityView[]) => void

export type CapabilityMatchVia = 'canonical' | 'legacy-primary' | 'legacy-secondary' | 'tool-name'

export type CapabilityLookupResult =
  | { kind: 'found'; view: CapabilityView; via: CapabilityMatchVia }
  | { kind: 'ambiguous'; views: CapabilityView[] }
  | { kind: 'missing' }

export type CapabilityExecutionResolution =
  | { kind: 'active'; view: CapabilityView; via: CapabilityMatchVia }
  | { kind: 'inactive'; view: CapabilityView; via: CapabilityMatchVia; status: CapabilityView['state']['status'] }
  | { kind: 'ambiguous'; views: CapabilityView[] }
  | { kind: 'not_found' }

interface RegistryEntry {
  source: CapabilityDescriptor['source']
  slug: string
  versions: LoadedCapabilityVersion[]
  descriptor: CapabilityDescriptor
  state: CapabilityState
  view: CapabilityView
}

const ARCHIVED = new Set<string>([...ARCHIVED_SKILL_IDS, ...ARCHIVED_PLUGIN_IDS])

function createDefaultState(descriptor: CapabilityDescriptor, now: Date): CapabilityState {
  const requiresApproval = descriptor.risk === 'restricted' || descriptor.runtime?.type === 'sandbox'
  const status: CapabilityStatus = requiresApproval ? 'pending' : 'active'
  // 权限与激活分离：只有可信内置能力可以预设授权；
  // Work/Community 即使 active，也必须显式 grant 后才能执行。
  const presetGranted = descriptor.source === 'builtin' && descriptor.risk !== 'restricted'
  return {
    slug: descriptor.slug,
    status,
    activeVersion: descriptor.version,
    versions: [descriptor.version],
    grantedPermissions: presetGranted ? [...descriptor.permissions] : ([] as CapabilityPermission[]),
    authorizedBy: presetGranted ? 'builtin-preset' : undefined,
    autoAllow: false,
    useCount: 0,
    installedAt: now.toISOString(),
    history: [{ version: descriptor.version, activatedAt: now.toISOString() }]
  }
}

/**
 * 统一能力注册表。
 *
 * 职责边界：
 * - 只读卡片文件、维护 state.json、提供查询与状态操作
 * - 不执行能力、不解析旧 manifest、不 import 具体能力实现
 * - 旧 Skill/Plugin 通过 adapters 注入，不在这里 new
 */
export class CapabilityRegistry {
  private entries = new Map<string, RegistryEntry>()
  private scanErrors: CapabilityScanError[] = []
  private listeners = new Set<CapabilityChangeListener>()
  private stateStore: CapabilityStateStore

  constructor(
    private readonly dataRoot: string,
    private readonly now: () => Date = () => new Date(),
    private readonly project: (descriptor: CapabilityDescriptor) => CapabilityDescriptor = d => d
  ) {
    this.stateStore = new CapabilityStateStore(dataRoot)
  }

  async boot(
    legacyViews: CapabilityView[] = [],
    builtinDescriptors: CapabilityDescriptor[] = []
  ): Promise<void> {
    const scan = scanCapabilityDirectory(this.dataRoot)
    this.scanErrors = scan.errors
    this.entries.clear()

    // 代码内置规范卡片优先入册
    for (const descriptor of builtinDescriptors) this.registerBuiltinEntry(descriptor)
    const claimedLegacyIds = new Set(
      builtinDescriptors
        .flatMap((descriptor) => [
          descriptor.runtime?.legacyId,
          ...(descriptor.runtime?.legacyIds ?? [])
        ])
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    )

    const groups = new Map<string, LoadedCapabilityVersion[]>()
    for (const loaded of scan.versions) {
      // Superseded OpenForU cards must never inherit builtin trust or compete with their work alias.
      if (loaded.source === 'builtin' && loaded.descriptor.runtime?.legacyId?.startsWith('u/')) continue
      const key = `${loaded.source}/${loaded.slug}`
      if (this.entries.has(key)) continue
      const list = groups.get(key) ?? []
      list.push(loaded)
      groups.set(key, list)
    }

    for (const versions of groups.values()) this.registerDiskEntry(versions)
    for (const legacy of legacyViews) {
      const legacyId = legacy.descriptor.runtime?.legacyId
      if (legacyId && claimedLegacyIds.has(legacyId)) continue
      this.registerLegacyEntry(legacy)
    }

    for (const entry of this.entries.values()) {
      entry.descriptor = this.project(entry.descriptor)
      entry.view = toCapabilityView(entry.descriptor, entry.state)
    }
    this.applyIdleSuspension()
    this.emit()
  }

  dataRootDir(): string {
    return this.dataRoot
  }

  /**
   * P2：30 天未使用的 Work/Community 能力自动挂起。
   * 核心 builtin 不自动挂起；返回本轮挂起数量。
   */
  applyIdleSuspension(days = 30): number {
    const cutoff = this.now().getTime() - days * 24 * 60 * 60 * 1000
    let suspended = 0
    for (const entry of this.entries.values()) {
      if (entry.descriptor.source === 'builtin') continue
      if (entry.state.status !== 'active') continue
      // P2：只依据真实使用记录；缺少 lastUsedAt 的旧数据先观察，不用 installedAt 误挂
      const stamp = entry.state.lastUsedAt
      if (!stamp) continue
      const time = Date.parse(stamp)
      if (!Number.isFinite(time) || time > cutoff) continue
      entry.state.status = 'suspended'
      entry.state.lastError = `超过 ${days} 天未使用，已自动挂起`
      entry.view = toCapabilityView(entry.descriptor, entry.state)
      try {
        this.persist(entry, true)
        suspended += 1
      } catch {
        // 持久化失败则保持 active，避免只改内存导致 UI 与磁盘不一致
        entry.state.status = 'active'
        entry.state.lastError = undefined
        entry.view = toCapabilityView(entry.descriptor, entry.state)
      }
    }
    return suspended
  }

  /** Attach one newly deployed source without rebuilding other entries or invalidating pending turns. */
  attachSource(descriptor: CapabilityDescriptor): CapabilityView | null {
    const { source, slug, id } = descriptor
    const alias = descriptor.runtime?.legacyId
    if (!alias?.startsWith('u/') || source !== 'work') return null
    const existing = this.entries.get(source + '/' + slug)
    if (existing) {
      return existing.descriptor.id === id && existing.descriptor.runtime?.legacyId === alias ? existing.view : null
    }
    if (this.lookup(alias).kind !== 'missing') return null
    const versions = scanCapabilityDirectory(this.dataRoot).versions.filter(v => v.source === source && v.slug === slug)
    if (!versions.length || versions.some(v => v.descriptor.runtime?.legacyId !== alias)) return null
    this.registerDiskEntry(versions)
    const entry = this.entries.get(source + '/' + slug)
    if (!entry || entry.descriptor.id !== id) return null
    entry.descriptor = this.project(entry.descriptor)
    entry.view = toCapabilityView(entry.descriptor, entry.state)
    this.emit()
    return entry.view
  }

  list(): CapabilityView[] {
    return [...this.entries.values()]
      .map((entry) => entry.view)
      .sort((a, b) =>
        a.descriptor.domain === b.descriptor.domain
          ? a.descriptor.name.localeCompare(b.descriptor.name, 'zh-Hans-CN')
          : a.descriptor.domain.localeCompare(b.descriptor.domain)
      )
  }

  get(idOrKey: string): CapabilityView | null {
    const result = this.lookup(idOrKey)
    return result.kind === 'found' ? result.view : null
  }

  /** 按规范 ID、source/slug、legacyId、legacyIds、toolName 查找任意状态。 */
  lookup(ref: string): CapabilityLookupResult {
    const matches: Array<{ view: CapabilityView; via: CapabilityMatchVia }> = []
    for (const entry of this.entries.values()) {
      const via = matchVia(entry, ref)
      if (via) matches.push({ view: entry.view, via })
    }
    if (matches.length === 0) return { kind: 'missing' }
    if (matches.length > 1) return { kind: 'ambiguous', views: matches.map((item) => item.view) }
    const first = matches[0]!
    return { kind: 'found', view: first.view, via: first.via }
  }

  /**
   * 执行解析（P0-A fail-closed）：
   * 卡片存在但非 active → inactive，调用方必须拒绝，禁止回退旧实现。
   */
  resolveForExecution(ref: string): CapabilityExecutionResolution {
    const result = this.lookup(ref)
    if (result.kind === 'missing') return { kind: 'not_found' }
    if (result.kind === 'ambiguous') return { kind: 'ambiguous', views: result.views }
    if (result.view.state.status === 'active') {
      return { kind: 'active', view: result.view, via: result.via }
    }
    return {
      kind: 'inactive',
      view: result.view,
      via: result.via,
      status: result.view.state.status
    }
  }

  /** 只有 active 的能力可以被执行。 */
  resolve(idOrKey: string): CapabilityView | null {
    const result = this.lookup(idOrKey)
    return result.kind === 'found' && result.view.state.status === 'active' ? result.view : null
  }

  errors(): CapabilityScanError[] {
    return [...this.scanErrors]
  }

  domainCounts(): ReturnType<typeof countDomainUsage> {
    return countDomainUsage(this.list())
  }

  exposedToolCount(): number {
    return countExposedTools(this.list())
  }

  async activate(idOrKey: string): Promise<CapabilityView | { error: string }> {
    const entry = this.entry(idOrKey)
    if (!entry) return { error: '能力不存在' }
    if (entry.state.status === 'deprecated') return { error: '能力已封存，无法启用' }
    return this.mutateAndPersist(entry, () => {
      entry.state.status = 'active'
      entry.state.lastError = undefined
      // 激活 ≠ 授权：内置可信能力可预设授权，其它来源必须显式 grant
      if (entry.descriptor.source === 'builtin' && entry.descriptor.risk !== 'restricted') {
        entry.state.grantedPermissions = [...entry.descriptor.permissions]
      }
      entry.state.history.push({ version: entry.state.activeVersion, activatedAt: this.now().toISOString() })
    })
  }

  async suspend(idOrKey: string): Promise<CapabilityView | { error: string }> {
    const entry = this.entry(idOrKey)
    if (!entry) return { error: '能力不存在' }
    if (entry.state.status !== 'active') return { error: '只有已启用的能力才能挂起' }
    return this.mutateAndPersist(entry, () => {
      entry.state.status = 'suspended'
    })
  }

  async resume(idOrKey: string): Promise<CapabilityView | { error: string }> {
    const entry = this.entry(idOrKey)
    if (!entry) return { error: '能力不存在' }
    if (entry.state.status === 'deprecated') return { error: '能力已封存，无法恢复' }
    return this.mutateAndPersist(entry, () => {
      entry.state.status = 'active'
      entry.state.lastError = undefined
    })
  }

  /** 显式授权（Work/Community 能力必须走这里；不改变激活状态）。 */
  async grantPermissions(
    idOrKey: string,
    permissions: CapabilityPermission[]
  ): Promise<CapabilityView | { error: string }> {
    const entry = this.entry(idOrKey)
    if (!entry) return { error: '能力不存在' }
    const declared = new Set(entry.descriptor.permissions)
    const invalid = permissions.filter((permission) => !declared.has(permission))
    if (invalid.length > 0) return { error: `能力未声明权限：${invalid.join(', ')}` }
    return this.mutateAndPersist(entry, () => {
      entry.state.grantedPermissions = [...new Set([...entry.state.grantedPermissions, ...permissions])]
      entry.state.authorizedBy = 'user-grant'
    })
  }

  async revokePermissions(
    idOrKey: string,
    permissions: CapabilityPermission[]
  ): Promise<CapabilityView | { error: string }> {
    const entry = this.entry(idOrKey)
    if (!entry) return { error: '能力不存在' }
    const remove = new Set(permissions)
    return this.mutateAndPersist(entry, () => {
      entry.state.grantedPermissions = entry.state.grantedPermissions.filter(
        (permission) => !remove.has(permission)
      )
    })
  }

  async setAutoAllow(
    idOrKey: string,
    autoAllow: boolean
  ): Promise<CapabilityView | { error: string }> {
    const entry = this.entry(idOrKey)
    if (!entry) return { error: '能力不存在' }
    if (entry.descriptor.risk !== 'restricted' && autoAllow) {
      return { error: '只有受限能力才能开启长期放行' }
    }
    return this.mutateAndPersist(entry, () => {
      entry.state.autoAllow = autoAllow
    })
  }

  /** 卸载/归档/实现替换：推进安装代次，使旧审批与旧绑定失效。 */
  /** 磁盘失效失败时的最后防线：内存强制 disabled 并推进代次，保证同进程旧审批/新调用零执行。 */
  forceInvalidateInMemory(idOrKey: string): boolean {
    const result = this.lookup(idOrKey)
    if (result.kind !== 'found') return false
    const key = `${result.view.descriptor.source}/${result.view.descriptor.slug}`
    const entry = this.entries.get(key)
    if (!entry) return false
    entry.state = {
      ...entry.state,
      status: 'disabled',
      installedAt: this.now().toISOString()
    }
    entry.view = toCapabilityView(entry.descriptor, entry.state)
    this.emit()
    return true
  }
  async invalidateInstallation(idOrKey: string): Promise<CapabilityView | { error: string }> {
    const result = this.lookup(idOrKey)
    if (result.kind !== 'found') return { error: '能力不存在或解析冲突' }
    const key = `${result.view.descriptor.source}/${result.view.descriptor.slug}`
    const entry = this.entries.get(key)
    if (!entry) return { error: '能力不存在' }
    const previous = entry.state
    const next = { ...previous, installedAt: this.now().toISOString() }
    try {
      this.stateStore.write(entry.source, entry.slug, next)
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
    entry.state = next
    entry.view = toCapabilityView(entry.descriptor, next)
    this.emit()
    return entry.view
  }
  async disable(idOrKey: string): Promise<CapabilityView | { error: string }> {
    const entry = this.entry(idOrKey)
    if (!entry) return { error: '能力不存在' }
    return this.mutateAndPersist(entry, () => {
      entry.state.status = 'disabled'
    })
  }

  /** 执行成功后调用；高频字段延迟落盘。 */
  touch(idOrKey: string): void {
    const entry = this.entry(idOrKey)
    if (!entry) return
    entry.state.lastUsedAt = this.now().toISOString()
    entry.state.useCount += 1
    this.stateStore.scheduleWrite(entry.source, entry.slug, entry.state)
  }

  /** 回滚到已安装的历史版本。 */
  async rollback(idOrKey: string, version: string): Promise<CapabilityView | { error: string }> {
    const entry = this.entry(idOrKey)
    if (!entry) return { error: '能力不存在' }
    const target = entry.versions.find((item) => item.version === version)
    if (!target) return { error: `版本 ${version} 不存在` }
    return this.mutateAndPersist(entry, () => {
      entry.state.activeVersion = version
      entry.descriptor = this.project(target.descriptor)
    })
  }

  onChange(listener: CapabilityChangeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  dispose(): void {
    this.stateStore.dispose()
    this.listeners.clear()
  }

  private registerBuiltinEntry(descriptor: CapabilityDescriptor): void {
    const key = `${descriptor.source}/${descriptor.slug}`
    const read = this.stateStore.readResult(descriptor.source, descriptor.slug)
    const state =
      read.kind === 'valid'
        ? read.state
        : read.kind === 'unreadable'
          ? createUnreadableState(descriptor, this.now(), read.error)
          : createDefaultState(descriptor, this.now())
    state.versions = sortVersionsDesc([...new Set([...state.versions, descriptor.version])])
    if (!state.versions.includes(state.activeVersion)) state.activeVersion = descriptor.version
    if (read.kind === 'valid') markAuthorization(state, descriptor.source)
    const entry: RegistryEntry = {
      source: descriptor.source,
      slug: descriptor.slug,
      versions: [],
      descriptor,
      state,
      view: toCapabilityView(descriptor, state)
    }
    this.entries.set(key, entry)
    if (read.kind === 'missing') this.seedPersist(entry)
  }

  private registerDiskEntry(versions: LoadedCapabilityVersion[]): void {
    const first = versions[0]
    if (!first) return
    const sorted = sortVersionsDesc(versions.map((item) => item.version))
    const byVersion = new Map(versions.map((item) => [item.version, item]))
    const read = this.stateStore.readResult(first.source, first.slug)
    const fallback = byVersion.get(sorted[0] ?? '') ?? first
    if (read.kind === 'unreadable') {
      const key = `${first.source}/${first.slug}`
      const state = createUnreadableState(fallback!.descriptor, this.now(), read.error)
      this.entries.set(key, {
        source: first.source,
        slug: first.slug,
        versions,
        descriptor: fallback!.descriptor,
        state,
        view: toCapabilityView(fallback!.descriptor, state)
      })
      return
    }
    const state = read.kind === 'valid' ? read.state : createDefaultState(fallback!.descriptor, this.now())
    state.versions = sorted
    // P1：活动版本目录被移除时，不能保留指向缺失版本的 activeVersion
    if (!state.versions.includes(state.activeVersion)) {
      state.activeVersion = sorted[0] ?? fallback!.version
    }
    if (read.kind === 'valid') markAuthorization(state, first.source)
    const active = byVersion.get(state.activeVersion) ?? fallback!
    const key = `${first.source}/${first.slug}`
    const entry: RegistryEntry = {
      source: first.source,
      slug: first.slug,
      versions,
      descriptor: active.descriptor,
      state,
      view: toCapabilityView(active.descriptor, state)
    }
    this.entries.set(key, entry)
    if (read.kind === 'missing') this.seedPersist(entry)
  }

  private registerLegacyEntry(view: CapabilityView): void {
    if (ARCHIVED.has(view.descriptor.id)) return
    const key = `${view.descriptor.source}/${view.descriptor.slug}`
    if (this.entries.has(key)) return
    const read = this.stateStore.readResult(view.descriptor.source, view.descriptor.slug)
    if (read.kind === 'unreadable') {
      const state = createUnreadableState(view.descriptor, this.now(), read.error)
      this.entries.set(key, {
        source: view.descriptor.source,
        slug: view.descriptor.slug,
        versions: [],
        descriptor: view.descriptor,
        state,
        view: toCapabilityView(view.descriptor, state)
      })
      return
    }
    const state = read.kind === 'valid' ? read.state : view.state
    if (read.kind === 'valid') markAuthorization(state, view.descriptor.source)
    const entry: RegistryEntry = {
      source: view.descriptor.source,
      slug: view.descriptor.slug,
      versions: [],
      descriptor: view.descriptor,
      state,
      view: toCapabilityView(view.descriptor, state)
    }
    this.entries.set(key, entry)
  }

  /**
   * P1：容量是准入策略，不是运行期惩罚。
   * 超限只报告，不把已有能力改成 error（旧实现会连坐正常能力）。
   */
  domainCapacityExceeded(): string[] {
    const usage = countDomainUsage(this.list())
    return Object.entries(usage)
      .filter(([domain, count]) => {
        const limit = domain === 'experiment' ? CAPABILITY_CAPACITY.experimentSlots : CAPABILITY_CAPACITY.maxPerDomain
        return count > limit
      })
      .map(([domain]) => domain)
  }

  canAdmit(domain: string): boolean {
    const usage = countDomainUsage(this.list())
    const limit = domain === 'experiment' ? CAPABILITY_CAPACITY.experimentSlots : CAPABILITY_CAPACITY.maxPerDomain
    return (usage[domain as keyof typeof usage] ?? 0) < limit
  }

  private lookupKey(idOrKey: string): string | null {
    if (this.entries.has(idOrKey)) return idOrKey
    for (const [key, entry] of this.entries) {
      if (entry.descriptor.id === idOrKey || entry.state.slug === idOrKey) return key
    }
    return null
  }

  private entry(idOrKey: string): RegistryEntry | null {
    const key = this.lookupKey(idOrKey)
    return key ? (this.entries.get(key) ?? null) : null
  }

  private seedPersist(entry: RegistryEntry): void {
    try {
      this.persist(entry, true)
    } catch (error) {
      entry.state.status = 'error'
      entry.state.lastError = `state.json 写入失败：${error instanceof Error ? error.message : String(error)}`
      entry.view = toCapabilityView(entry.descriptor, entry.state)
    }
  }

  /**
   * 状态变更事务：先改内存，持久化成功才算成功；
   * 写入失败时恢复状态与 descriptor，避免 UI 显示已保存但重启后回退。
   */
  private mutateAndPersist(
    entry: RegistryEntry,
    mutate: () => void
  ): CapabilityView | { error: string } {
    const beforeState = cloneState(entry.state)
    const beforeDescriptor = entry.descriptor
    try {
      mutate()
      this.persist(entry, true)
      return this.refresh(entry)
    } catch (error) {
      entry.state = beforeState
      entry.descriptor = beforeDescriptor
      entry.view = toCapabilityView(entry.descriptor, entry.state)
      return {
        error: `状态保存失败：${error instanceof Error ? error.message : String(error)}`
      }
    }
  }

  private persist(entry: RegistryEntry, immediate: boolean): void {
    if (immediate) {
      this.stateStore.write(entry.source, entry.slug, entry.state)
    } else {
      this.stateStore.scheduleWrite(entry.source, entry.slug, entry.state)
    }
  }

  private refresh(entry: RegistryEntry): CapabilityView {
    entry.view = toCapabilityView(entry.descriptor, entry.state)
    this.emit()
    return entry.view
  }

  private emit(): void {
    const views = this.list()
    for (const listener of this.listeners) {
      try {
        listener(views)
      } catch {
        // 监听器异常不影响注册表
      }
    }
  }
}

function matchVia(entry: RegistryEntry, ref: string): CapabilityMatchVia | null {
  const descriptor = entry.descriptor
  if (
    entry.state.slug === ref ||
    descriptor.id === ref ||
    `${descriptor.source}/${descriptor.slug}` === ref
  ) {
    return 'canonical'
  }
  if (descriptor.runtime?.legacyId === ref) return 'legacy-primary'
  if (descriptor.runtime?.legacyIds?.includes(ref)) return 'legacy-secondary'
  if (descriptor.invocation.toolName === ref) return 'tool-name'
  return null
}

function createUnreadableState(
  descriptor: CapabilityDescriptor,
  now: Date,
  error: string
): CapabilityState {
  const base = createDefaultState(descriptor, now)
  return {
    ...base,
    status: 'error',
    grantedPermissions: [],
    lastError: `state.json 不可读，已隔离：${error}`
  }
}

function cloneState(state: CapabilityState): CapabilityState {
  return JSON.parse(JSON.stringify(state)) as CapabilityState
}

function markAuthorization(
  state: CapabilityState,
  source: CapabilityDescriptor['source']
): void {
  if (state.authorizedBy) return
  // 旧版本没有授权来源字段：保留既有授权，但标记为迁移来源，便于后续重新确认
  state.authorizedBy = source === 'builtin' ? 'builtin-preset' : 'legacy-migrated'
}
