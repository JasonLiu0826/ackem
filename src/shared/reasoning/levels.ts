/**
 * 档位顺序、折叠与名词定义。
 *
 * 只有这里知道"低/中/高/最高"的先后关系；任何需要判档的代码都应调用
 * 本模块，而不是自己写 if/else。
 */
import type { EffortLevel, ReasoningLevel } from './types'

/** 由弱到强；`off` 不参与比较。 */
export const EFFORT_ORDER: readonly EffortLevel[] = ['low', 'medium', 'high', 'max']

/** 完整枚举顺序，含关闭。 */
export const REASONING_LEVELS: readonly ReasoningLevel[] = ['off', ...EFFORT_ORDER]

export function isReasoningLevel(value: unknown): value is ReasoningLevel {
  return typeof value === 'string' && (REASONING_LEVELS as readonly string[]).includes(value)
}

export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === 'string' && (EFFORT_ORDER as readonly string[]).includes(value)
}

/**
 * 把任意档位收敛到该模型支持的最近一档。
 *
 * - 支持则原样返回；
 * - 不支持时先向上找，再向下找（例如模型只有 low/high/max 时 medium → high）；
 * - 模型完全不支持思考时返回 `off`。
 */
export function clampLevel(
  supported: readonly EffortLevel[],
  level: ReasoningLevel,
  canDisable: boolean
): ReasoningLevel {
  if (supported.length === 0) return 'off'
  if (level === 'off') return canDisable ? 'off' : supported[0]
  if (supported.includes(level)) return level

  const index = EFFORT_ORDER.indexOf(level)
  for (let i = index; i < EFFORT_ORDER.length; i++) {
    const candidate = EFFORT_ORDER[i]
    if (supported.includes(candidate)) return candidate
  }
  for (let i = index - 1; i >= 0; i--) {
    const candidate = EFFORT_ORDER[i]
    if (supported.includes(candidate)) return candidate
  }
  return supported[supported.length - 1]
}

/** 是否发生了折叠（用于 UI 提示"该模型无中档，按高执行"）。 */
export function isFolded(
  supported: readonly EffortLevel[],
  level: ReasoningLevel,
  canDisable: boolean
): boolean {
  return clampLevel(supported, level, canDisable) !== level
}

/** 提供给界面的档位列表（含关闭，若允许）。 */
export function selectableLevels(
  supported: readonly EffortLevel[],
  canDisable: boolean
): ReasoningLevel[] {
  if (supported.length === 0) return []
  return canDisable ? ['off', ...supported] : [...supported]
}
