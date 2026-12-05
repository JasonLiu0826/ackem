import { createLogger } from '../logger'

const log = createLogger('capability-legacy-fallback')

interface FallbackStat {
  site: string
  ref: string
  reason: string
  count: number
  lastAt: string
}

const stats = new Map<string, FallbackStat>()

/** 记录所有仍绕过 Invoker 的旧执行回退，供迁移阶段观测覆盖率。 */
export function recordLegacyFallback(input: {
  site: string
  ref: string
  reason: string
}): void {
  const key = `${input.site}|${input.ref}`
  const existing = stats.get(key)
  if (existing) {
    existing.count += 1
    existing.lastAt = new Date().toISOString()
  } else {
    stats.set(key, { ...input, count: 1, lastAt: new Date().toISOString() })
  }
  log.warn('legacy fallback', input)
}

export function legacyFallbackStats(): FallbackStat[] {
  return [...stats.values()].sort((a, b) => b.count - a.count)
}
