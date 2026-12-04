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
  return {
    slug: descriptor.slug,
    status,
    activeVersion: descriptor.version,
    versions: [descriptor.version],
    grantedPermissions: status === 'active' ? [...descriptor.permissions] : ([] as CapabilityPermission[]),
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
    private readonly now: () => Date = () => new Date()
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

    this.enforceCapacity()
    this.emit()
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
    const key = this.lookupKey(idOrKey)
    return key ? (this.entries.get(key)?.view ?? null) : null
  }

  /** 只有 active 的能力可以被执行。 */
  resolve(idOrKey: string): CapabilityView | null {
    const view = this.get(idOrKey)
    return view && view.state.status === 'active' ? view : null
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
    entry.state.status = 'active'
    entry.state.lastError = undefined
    entry.state.grantedPermissions = [...entry.descriptor.permissions]
    entry.state.history.push({ version: entry.state.activeVersion, activatedAt: this.now().toISOString() })
    this.persist(entry, true)
    return this.refresh(entry)
  }

  async suspend(idOrKey: string): Promise<CapabilityView | { error: string }> {
    const entry = this.entry(idOrKey)
    if (!entry) return { error: '能力不存在' }
    if (entry.state.status !== 'active') return { error: '只有已启用的能力才能挂起' }
    entry.state.status = 'suspended'
    this.persist(entry, true)
    return this.refresh(entry)
  }

  async resume(idOrKey: string): Promise<CapabilityView | { error: string }> {
    return this.activate(idOrKey)
  }

  async disable(idOrKey: string): Promise<CapabilityView | { error: string }> {
    const entry = this.entry(idOrKey)
    if (!entry) return { error: '能力不存在' }
    entry.state.status = 'disabled'
    this.persist(entry, true)
    return this.refresh(entry)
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
    entry.state.activeVersion = version
    entry.descriptor = target.descriptor
    this.persist(entry, true)
    return this.refresh(entry)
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
    const existing = this.stateStore.read(descriptor.source, descriptor.slug)
    const state = existing ?? createDefaultState(descriptor, this.now())
    state.versions = sortVersionsDesc([...new Set([...state.versions, descriptor.version])])
    if (!state.versions.includes(state.activeVersion)) state.activeVersion = descriptor.version
    const entry: RegistryEntry = {
      source: descriptor.source,
      slug: descriptor.slug,
      versions: [],
      descriptor,
      state,
      view: toCapabilityView(descriptor, state)
    }
    this.entries.set(key, entry)
    if (!existing) this.persist(entry, true)
  }

  private registerDiskEntry(versions: LoadedCapabilityVersion[]): void {
    const first = versions[0]
    if (!first) return
    const sorted = sortVersionsDesc(versions.map((item) => item.version))
    const byVersion = new Map(versions.map((item) => [item.version, item]))
    const existing = this.stateStore.read(first.source, first.slug)
    const fallback = byVersion.get(sorted[0] ?? '') ?? first
    const state = existing ?? createDefaultState(fallback!.descriptor, this.now())
    if (!state.versions.includes(state.activeVersion)) {
      state.activeVersion = sorted[0] ?? fallback!.version
    }
    state.versions = sorted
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
    // 首次扫描为新能力播种 state.json；旧注册表迁移来的不写
    if (!existing) this.persist(entry, true)
  }

  private registerLegacyEntry(view: CapabilityView): void {
    if (ARCHIVED.has(view.descriptor.id)) return
    const key = `${view.descriptor.source}/${view.descriptor.slug}`
    if (this.entries.has(key)) return
    const existing = this.stateStore.read(view.descriptor.source, view.descriptor.slug)
    const state = existing ?? view.state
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

  private enforceCapacity(): void {
    const usage = countDomainUsage(this.list())
    for (const entry of this.entries.values()) {
      if (entry.state.status === 'deprecated' || entry.state.status === 'error') continue
      const limit = entry.descriptor.domain === 'experiment' ? CAPABILITY_CAPACITY.experimentSlots : CAPABILITY_CAPACITY.maxPerDomain
      if ((usage[entry.descriptor.domain] ?? 0) > limit) {
        entry.state.status = 'error'
        entry.state.lastError = `领域 ${entry.descriptor.domain} 超出容量上限（${limit}）`
        entry.view = toCapabilityView(entry.descriptor, entry.state)
      }
    }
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
