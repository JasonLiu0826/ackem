/**
 * 工作页档位解析与收敛（纯函数）。
 *
 * 工作页的档位权威来源是内核 `/api/model-info` 的 `effortLevels`；
 * 这里只负责把内核返回值清洗成已知档位，并把任务里存的档位收敛到最近一档，
 * 避免把内核不支持的 effort 发下去。与 React 无关，方便单测。
 */
import type { EffortLevel } from '../../store/workbenchStore'

/** 固定档位词表，由弱到强。 */
export const EFFORT_ORDER: readonly EffortLevel[] = ['low', 'medium', 'high', 'max']

export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === 'string' && (EFFORT_ORDER as readonly string[]).includes(value)
}

/** 清洗内核返回值：只保留已知档位，并按固定顺序去重。 */
export function normalizeEffortLevels(input: unknown): EffortLevel[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<EffortLevel>()
  for (const item of input) {
    if (isEffortLevel(item)) seen.add(item)
  }
  return EFFORT_ORDER.filter((level) => seen.has(level))
}

/**
 * 把档位收敛到可用集合里的最近一档：先按强度向上找，再向下找；
 * 可用集合为空时原样返回，避免界面炸掉。
 */
export function clampEffort(available: readonly EffortLevel[], value: EffortLevel): EffortLevel {
  const list = available.length > 0 ? available : EFFORT_ORDER
  if (list.includes(value)) return value
  const start = EFFORT_ORDER.indexOf(value)
  for (let i = start; i < EFFORT_ORDER.length; i += 1) {
    if (list.includes(EFFORT_ORDER[i])) return EFFORT_ORDER[i]
  }
  for (let i = start - 1; i >= 0; i -= 1) {
    if (list.includes(EFFORT_ORDER[i])) return EFFORT_ORDER[i]
  }
  return list[0]
}
