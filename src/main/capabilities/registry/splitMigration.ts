import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CapabilityState } from '../../../shared/capabilities'

export interface SplitCardTarget {
  capabilityId: string
  slug: string
  version: string
}

export interface SplitCardParent {
  slug: string
}

/**
 * 一次性拆卡迁移：旧父卡（日程）被禁用/挂起时，新拆出的子卡若还没有自己的 state，
 * 继承父卡的启停与授权意图；已有子卡 state 一律保留。
 */
export function migrateSplitReminderState(
  dataRoot: string,
  targets: SplitCardTarget[],
  parent: SplitCardParent
): { migrated: number; preserved: number } {
  const parentPath = join(dataRoot, 'capabilities', 'builtin', parent.slug, 'state.json')
  if (!existsSync(parentPath)) return { migrated: 0, preserved: 0 }
  let parentState: CapabilityState
  try {
    parentState = JSON.parse(readFileSync(parentPath, 'utf8')) as CapabilityState
  } catch {
    return { migrated: 0, preserved: 0 }
  }
  if (parentState.status !== 'disabled' && parentState.status !== 'suspended') {
    return { migrated: 0, preserved: 0 }
  }

  let migrated = 0
  let preserved = 0
  for (const target of targets) {
    const dir = join(dataRoot, 'capabilities', 'builtin', target.slug)
    const statePath = join(dir, 'state.json')
    if (existsSync(statePath)) {
      preserved += 1
      continue
    }
    mkdirSync(dir, { recursive: true })
    const next: CapabilityState = {
      ...parentState,
      slug: target.slug,
      activeVersion: target.version,
      versions: [target.version],
      installedAt: parentState.installedAt,
      history: [...parentState.history],
      lastError: parentState.lastError
    }
    writeFileSync(statePath, JSON.stringify(next, null, 2), 'utf8')
    migrated += 1
  }
  return { migrated, preserved }
}
