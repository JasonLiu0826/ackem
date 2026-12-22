import { CapabilityStateStore } from './stateStore'
import { parseCapabilityId } from '../../../shared/capabilities'
import { existsSync, readFileSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { CapabilityDescriptor, CapabilityView } from '../../../shared/capabilities'
import { ARCHIVED_PLUGIN_IDS, ARCHIVED_SKILL_IDS } from '../../../shared/archivedExtensions'

export interface MaterializeResult {
  written: number
  skipped: number
  statesMigrated: number
  errors: Array<{ id: string; error: string }>
}

const ARCHIVED = new Set<string>([...ARCHIVED_SKILL_IDS, ...ARCHIVED_PLUGIN_IDS])

/** 原子写 JSON：临时文件 + rename；失败清理临时文件，不留下半成品。 */
export function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
    renameSync(tmp, path)
  } catch (error) {
    try {
      rmSync(tmp, { force: true })
    } catch {
      /* ignore */
    }
    throw error
  }
}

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
  const claimedByLegacyId = new Map<string, CapabilityDescriptor>()
  for (const descriptor of builtinDescriptors) {
    for (const legacyId of [
      descriptor.runtime?.legacyId,
      ...(descriptor.runtime?.legacyIds ?? [])
    ]) {
      if (typeof legacyId === 'string' && legacyId.length > 0) {
        claimedByLegacyId.set(legacyId, descriptor)
      }
    }
  }

  const result: MaterializeResult = { written: 0, skipped: 0, statesMigrated: 0, errors: [] }
  for (const view of legacyViews) {
    const { descriptor, state } = view
    const legacyId = descriptor.runtime?.legacyId
    if (!legacyId || ARCHIVED.has(descriptor.id)) {
      result.skipped += 1
      continue
    }
    const parsed = parseCapabilityId(descriptor.id)
    if (!parsed || parsed.slug !== descriptor.slug || parsed.version !== descriptor.version || parsed.source !== descriptor.source) {
      result.skipped += 1
      continue
    }
    if (claimed.has(legacyId)) {
      // 已由静态/内置卡认领：卡片定义不物化，但首次迁移要导入旧禁用/撤权状态
      const target = claimedByLegacyId.get(legacyId)
      if (target) {
        try {
          const statePath = join(dataRoot, 'capabilities', target.source, target.slug, 'state.json')
          if (!existsSync(statePath)) {
            writeJsonAtomic(statePath, { ...state, slug: target.slug })
            result.statesMigrated += 1
          }
        } catch (error) {
          result.errors.push({
            id: descriptor.id,
            error: error instanceof Error ? error.message : String(error)
          })
        }
      }
      result.skipped += 1
      continue
    }
    let createdCard = false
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
        writeJsonAtomic(capabilityPath, descriptor)
        createdCard = true
      }
      if (!existsSync(statePath)) {
        // Older OpenForU cards were misclassified as builtin. Preserve restrictions only
        // when the former card explicitly names this exact operation.
        const former = join(dataRoot, 'capabilities', 'builtin', descriptor.slug, descriptor.version, 'capability.json')
        let initial = state
        if (legacyId.startsWith('u/') && existsSync(former)) {
          const old = JSON.parse(readFileSync(former, 'utf8'))
          if (old.runtime?.legacyId === legacyId) {
            const read = new CapabilityStateStore(dataRoot, 0).readResult('builtin', descriptor.slug)
            initial = read.kind === 'valid' ? {
              ...read.state, authorizedBy: 'legacy-migrated', autoAllow: false,
              grantedPermissions: read.state.grantedPermissions.filter(p => state.grantedPermissions.includes(p))
            } : { ...state, status: 'disabled', grantedPermissions: [] }
          }
        }
        writeJsonAtomic(statePath, initial)
      }
      result.written += 1
    } catch (error) {
      // 状态写入失败时撤销本次新建的卡片，避免“无 state 的卡”被默认激活
      if (createdCard) {
        try {
          rmSync(join(dataRoot, 'capabilities', descriptor.source, descriptor.slug, descriptor.version, 'capability.json'), { force: true })
        } catch {
          /* ignore */
        }
      }
      result.errors.push({
        id: descriptor.id,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return result
}
