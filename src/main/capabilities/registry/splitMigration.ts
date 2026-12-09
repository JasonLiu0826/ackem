import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CapabilityState } from '../../../shared/capabilities'
import { writeJsonAtomic } from './materialize'

export interface SplitCardTarget {
  capabilityId: string
  slug: string
  version: string
}

export interface SplitCardParent {
  slug: string
}

export interface SplitMigrationResult {
  migrated: number
  preserved: number
  errors: Array<{ id: string; error: string }>
}

/**
 * 一次性拆卡迁移：旧父卡（日程）被禁用/挂起时，新拆出的子卡若还没有自己的 state，
 * 继承父卡的启停与授权意图；已有子卡 state 一律保留。
 */
export function migrateSplitReminderState(
  dataRoot: string,
  targets: SplitCardTarget[],
  parent: SplitCardParent
): SplitMigrationResult {
  const result: SplitMigrationResult = { migrated: 0, preserved: 0, errors: [] }
  const parentPath = join(dataRoot, 'capabilities', 'builtin', parent.slug, 'state.json')
  if (!existsSync(parentPath)) return result
  let parentState: CapabilityState
  try {
    parentState = JSON.parse(readFileSync(parentPath, 'utf8')) as CapabilityState
  } catch (error) {
    result.errors.push({
      id: `builtin/${parent.slug}`,
      error: error instanceof Error ? error.message : String(error)
    })
    return result
  }
  if (parentState.status !== 'disabled' && parentState.status !== 'suspended') {
    return result
  }

  for (const target of targets) {
    const statePath = join(dataRoot, 'capabilities', 'builtin', target.slug, 'state.json')
    if (existsSync(statePath)) {
      result.preserved += 1
      continue
    }
    const next: CapabilityState = {
      ...parentState,
      slug: target.slug,
      activeVersion: target.version,
      versions: [target.version],
      installedAt: parentState.installedAt,
      history: [...parentState.history],
      lastError: parentState.lastError
    }
    try {
      writeJsonAtomic(statePath, next)
      result.migrated += 1
    } catch (error) {
      result.errors.push({
        id: target.capabilityId,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return result
}
