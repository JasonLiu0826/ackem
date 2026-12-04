import type { CapabilityView } from '../../../shared/capabilities'
import { getCapabilityRegistry } from '../runtime'
import { inferCapabilityTag, type CatalogEntry } from '../../channel/catalogTypes'

/**
 * Router 候选来源统一到 CapabilityRegistry（P5.4）：
 * - 有统一卡片的能力，用卡片名称/触发词覆盖旧 catalog 条目
 * - 未迁移的能力继续使用旧 catalog，行为不变
 */
export function capabilityCatalogOverrides(): CatalogEntry[] {
  const registry = getCapabilityRegistry()
  if (!registry) return []
  const entries: CatalogEntry[] = []
  for (const view of registry.list()) {
    if (view.state.status !== 'active') continue
    const legacyId = view.descriptor.runtime?.legacyId
    if (!legacyId) continue
    const entry = toCatalogEntry(view, legacyId)
    entries.push(entry)
  }
  return entries
}

function toCatalogEntry(view: CapabilityView, id: string): CatalogEntry {
  const descriptor = view.descriptor
  const aliases = [...new Set([...(descriptor.triggers.keywords ?? []), descriptor.name])]
  return {
    id,
    name: descriptor.name,
    status: 'active',
    aliases,
    slash: [...(descriptor.triggers.explicit ?? [])],
    capabilityTag: descriptor.triggers.semanticTag ?? inferCapabilityTag({ id, name: descriptor.name, aliases }),
    invocationPatterns: descriptor.triggers.patterns
  }
}
