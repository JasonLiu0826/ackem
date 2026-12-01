/**
 * 厂商预设：一个模型的能力声明从哪来。
 *
 * 注册模型时先选厂商风格，界面就按预设给出默认档位；
 * 用户仍可逐模型覆盖（例如某网关只支持 low/high）。
 */
import type { ReasoningCapability, ReasoningStyle } from './types'

type PresetStyle = Exclude<ReasoningStyle, 'none'>

/** 各风格的默认能力；注册模型时作为初始值。 */
export const REASONING_PRESETS: Record<PresetStyle, ReasoningCapability> = {
  deepseek: { style: 'deepseek', levels: ['low', 'high', 'max'], canDisable: true, defaultLevel: 'high' },
  openai: { style: 'openai', levels: ['low', 'medium', 'high', 'max'], canDisable: true, defaultLevel: 'medium' },
  qwen: { style: 'qwen', levels: ['low', 'medium', 'high', 'max'], canDisable: true, defaultLevel: 'high' },
  glm: { style: 'glm', levels: ['low', 'high', 'max'], canDisable: false, defaultLevel: 'high' },
  kimi: { style: 'kimi', levels: ['low', 'high', 'max'], canDisable: true, defaultLevel: 'high' },
  anthropic: { style: 'anthropic', levels: ['low', 'medium', 'high', 'max'], canDisable: true, defaultLevel: 'medium' },
  gemini: { style: 'gemini', levels: ['low', 'medium', 'high', 'max'], canDisable: false, defaultLevel: 'high' },
}

/** 不支持思考的模型。 */
export const NO_REASONING: ReasoningCapability = {
  style: 'none',
  levels: [],
  canDisable: true,
  defaultLevel: 'low',
}

/** 取预设并允许局部覆盖。 */
export function capabilityForStyle(
  style: ReasoningStyle,
  overrides: Partial<Omit<ReasoningCapability, 'style'>> = {}
): ReasoningCapability {
  const base = style === 'none' ? NO_REASONING : REASONING_PRESETS[style]
  const levels = overrides.levels ?? base.levels
  return {
    style,
    levels,
    canDisable: overrides.canDisable ?? base.canDisable,
    defaultLevel: overrides.defaultLevel ?? (levels[levels.length - 1] ?? base.defaultLevel),
  }
}

/** 从 baseUrl 猜一个最可能的风格，作为注册表单的默认值。 */
export function detectStyleFromBaseUrl(baseUrl: string): ReasoningStyle {
  const value = baseUrl.trim().toLowerCase()
  if (!value) return 'none'
  if (value.includes('deepseek.com')) return 'deepseek'
  if (value.includes('dashscope') || value.includes('aliyuncs.com')) return 'qwen'
  if (value.includes('bigmodel.cn')) return 'glm'
  if (value.includes('moonshot') || value.includes('kimi')) return 'kimi'
  if (value.includes('anthropic.com')) return 'anthropic'
  if (value.includes('generativelanguage') || value.includes('googleapis.com')) return 'gemini'
  return 'openai'
}
