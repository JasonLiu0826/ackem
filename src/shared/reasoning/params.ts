/**
 * 各厂商的推理参数方言。
 *
 * 新增厂商 = 在 `params.ts` 里加一个 case + 在 `presets.ts` 里加一个预设，
 * 不需要动任何界面或请求装配代码。
 */
import { clampLevel } from './levels'
import type { EffortLevel, ReasoningCapability, ReasoningLevel } from './types'

export type ReasoningRequestParams = Record<string, unknown>

/** Anthropic 没有档位，只有预算；这里给出稳定的换算表。 */
const ANTHROPIC_BUDGET: Record<EffortLevel, number> = {
  low: 2_048,
  medium: 4_096,
  high: 12_288,
  max: 32_768,
}

/** Qwen 的档位集合与 DeepSeek 类似，但最高档叫 xhigh。 */
const QWEN_EFFORT: Record<EffortLevel, string> = {
  low: 'low',
  medium: 'high',
  high: 'high',
  max: 'xhigh',
}

/** OpenAI 系最高档叫 xhigh；不支持时上层会先折叠。 */
const OPENAI_EFFORT: Record<EffortLevel, string> = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  max: 'xhigh',
}

/** 把用户档位收敛到模型支持的档位。 */
export function resolveLevel(
  capability: ReasoningCapability,
  requested: ReasoningLevel
): ReasoningLevel {
  return clampLevel(capability.levels, requested, capability.canDisable)
}

/**
 * 生成一次请求要携带的推理参数。
 *
 * 永远显式表达意图：用户关掉思考时也要发 `disabled`，不能靠厂商默认值，
 * 否则换模型后行为会漂移。
 */
export function buildReasoningParams(
  capability: ReasoningCapability,
  requested: ReasoningLevel
): ReasoningRequestParams {
  if (capability.style === 'none' || capability.levels.length === 0) return {}

  const level = resolveLevel(capability, requested)

  if (level === 'off') {
    switch (capability.style) {
      case 'deepseek':
      case 'kimi':
        return { thinking: { type: 'disabled' } }
      case 'qwen':
        return { enable_thinking: false }
      case 'openai':
        return { reasoning_effort: 'none' }
      // anthropic 省略 thinking 字段即关闭；glm/gemini 无法关闭。
      default:
        return {}
    }
  }

  const effort = level as EffortLevel
  switch (capability.style) {
    case 'deepseek':
    case 'kimi':
      return { thinking: { type: 'enabled' }, reasoning_effort: effort }
    case 'qwen':
      return { enable_thinking: true, reasoning_effort: QWEN_EFFORT[effort] }
    case 'glm':
      return { reasoning_effort: effort }
    case 'openai':
      return { reasoning_effort: OPENAI_EFFORT[effort] }
    case 'anthropic':
      return { thinking: { type: 'enabled', budget_tokens: ANTHROPIC_BUDGET[effort] } }
    case 'gemini':
      return { thinking_level: effort.toUpperCase() }
    default:
      return {}
  }
}

/** 供日志、测试和调试面板使用的可读描述。 */
export function describeReasoningParams(params: ReasoningRequestParams): string {
  const entries = Object.entries(params)
  if (entries.length === 0) return '（无推理参数）'
  return entries.map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(' · ')
}
