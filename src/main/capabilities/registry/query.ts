import {
  CAPABILITY_CAPACITY,
  type CapabilityDescriptor,
  type CapabilityDomain,
  type CapabilityState,
  type CapabilityView
} from '../../../shared/capabilities'

/** 版本号降序（semver 只比较数字段，能力版本不含预发布标记）。 */
export function sortVersionsDesc(versions: string[]): string[] {
  return [...versions].sort((a, b) => compareVersions(b, a))
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

export function toCapabilityView(descriptor: CapabilityDescriptor, state: CapabilityState): CapabilityView {
  return {
    descriptor,
    state,
    available: state.status === 'active'
  }
}

/** 领域容量占用：活跃/待确认/挂起都算已占位，已弃用与异常不算。 */
export function countDomainUsage(views: CapabilityView[]): Record<CapabilityDomain, number> {
  const counts = Object.fromEntries(
    ['info', 'memory', 'schedule', 'action', 'creation', 'health', 'communication', 'system', 'experiment'].map(
      (domain) => [domain, 0]
    )
  ) as Record<CapabilityDomain, number>

  for (const view of views) {
    if (view.state.status === 'deprecated' || view.state.status === 'error') continue
    counts[view.descriptor.domain] += 1
  }
  return counts
}

export function domainCapacityLimit(domain: CapabilityDomain): number {
  return domain === 'experiment' ? CAPABILITY_CAPACITY.experimentSlots : CAPABILITY_CAPACITY.maxPerDomain
}

/** 进入模型工具清单的能力数量（用于白名单预算）。 */
export function countExposedTools(views: CapabilityView[]): number {
  return views.filter((view) => view.descriptor.exposeToModel && view.state.status === 'active').length
}
