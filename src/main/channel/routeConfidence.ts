import type { IntentJson } from '../../shared/intentProtocol'

/**
 * 路由置信度门控（P3）：
 * 模型给出明确低置信度时，不再悄悄把用户派去 plugin/work，而是回 chat 追问。
 * - 没有 confidence 字段（旧模型/旧协议）保持原行为
 * - 已经明确绑定到某个能力（match 高分）时以绑定为准
 */
export const ROUTE_CLARIFY_THRESHOLD = 0.45

export function shouldClarifyLowConfidence(
  parsed: IntentJson,
  matchLevel: 'none' | 'medium' | 'high' = 'none'
): boolean {
  if (parsed.confidence === undefined) return false
  if (parsed.confidence >= ROUTE_CLARIFY_THRESHOLD) return false
  if (matchLevel === 'high') return false
  return (
    parsed.intent === 'use' ||
    parsed.intent === 'create' ||
    parsed.intent === 'update' ||
    parsed.intent === 'work'
  )
}

export function buildClarifyGrounding(parsed: IntentJson): string {
  const hint =
    parsed.clarify_question && parsed.clarify_question.trim()
      ? `建议追问：${parsed.clarify_question.trim()}`
      : '用一句话向用户确认：是继续聊，还是要执行某个能力/任务。'
  return [
    '【本轮通道】chat（低置信澄清）',
    `【状态】本轮意图判断置信度偏低（${parsed.confidence?.toFixed(2) ?? 'unknown'}），尚未下派插件或工作页任务。`,
    `【要求】${hint}`,
    '不要声称已经开始执行，也不要编造能力或任务结果。'
  ].join('\n')
}
