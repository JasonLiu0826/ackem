import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CapabilityDescriptor, CapabilityView } from '../../../shared/capabilities'
import { ARCHIVED_PLUGIN_IDS, ARCHIVED_SKILL_IDS } from '../../../shared/archivedExtensions'

export interface MaterializeResult {
  written: number
  skipped: number
  errors: Array<{ id: string; error: string }>
}

const ARCHIVED = new Set<string>([...ARCHIVED_SKILL_IDS, ...ARCHIVED_PLUGIN_IDS])

/**
 * 把旧注册表 adapter 生成的能力卡片物化到磁盘，让后续启动不再依赖旧注册表扫描。
 * 只新增缺失文件，不覆盖已有 capability.json / state.json。
 */
export function materializeLegacyCards(
  dataRoot: string,
  legacyViews: CapabilityView[],
  builtinDescriptors: CapabilityDescriptor[] = []
): MaterializeResult {
  const claimed = new Set(
    builtinDescriptors.flatMap((descriptor) => [
      descriptor.runtime?.legacyId,
      ...(descriptor.runtime?.legacyIds ?? [])
    ]).filter((id): id is string => typeof id === 'string' && id.length > 0)
  )

  const result: MaterializeResult = { written: 0, skipped: 0, errors: [] }
  for (const view of legacyViews) {
    const { descriptor, state } = view
    const legacyId = descriptor.runtime?.legacyId
    if (!legacyId || claimed.has(legacyId) || ARCHIVED.has(descriptor.id)) {
      result.skipped += 1
      continue
    }
    try {
      const versionDir = join(
        dataRoot,
        'capabilities',
        descriptor.source,
        descriptor.slug,
        descriptor.version
      )
      const capabilityPath = join(versionDir, 'capability.json')
      const statePath = join(dataRoot, 'capabilities', descriptor.source, descriptor.slug, 'state.json')
      mkdirSync(versionDir, { recursive: true })
      if (!existsSync(capabilityPath)) {
        writeFileSync(capabilityPath, JSON.stringify(descriptor, null, 2), 'utf8')
      }
      if (!existsSync(statePath)) {
        mkdirSync(join(dataRoot, 'capabilities', descriptor.source, descriptor.slug), { recursive: true })
        writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8')
      }
      result.written += 1
    } catch (error) {
      result.errors.push({
        id: descriptor.id,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return result
}
