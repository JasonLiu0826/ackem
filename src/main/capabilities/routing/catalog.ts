import type { CapabilityBindings } from '../bindings'
import type { CapabilityRegistry } from '../registry'
import { toCatalogEntry } from '../../channel/matchCatalog'
import type { CatalogEntry } from '../../channel/catalogTypes'

/** Preserve negative candidates for the Router's disabled/rejected diagnostics. */
export function capabilityCatalogOverrides(
  bindings: CapabilityBindings, registry: CapabilityRegistry, sessionId: string
): CatalogEntry[] {
  return bindings.catalog(registry, sessionId)
    .filter(entry => entry.dispatch.mode === 'dispatched')
    .map(entry => {
      const candidate = toCatalogEntry(entry)
      const tag = registry.get(entry.id)?.descriptor.triggers.semanticTag
      return tag ? { ...candidate, capabilityTag: tag } : candidate
    })
}
