// [plan-document/skillBridge] — 规则层 / chat 调用计划书 Skill 并呈现纸面卡

import type { WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { getCapabilityInvoker, getCapabilityRegistry } from '../../../../../capabilities/runtime'
import { skillToolActivityLabel } from '../../../../../chatStatusLabels'
import {
  toPlanCardPayload,
  type PlanAnswerInput,
  type PlanAnswerOutput
} from '../../../../../planDocument/planAnswer'
import { PLAN_DOCUMENT_MANIFEST } from './manifest'

export async function runPlanDocumentViaSkill(
  webContents: WebContents,
  sessionId: string,
  contextMessages: Array<{ role: string; content: unknown }>,
  input: PlanAnswerInput,
  onStatus?: (text: string) => void
): Promise<string> {
  const label = skillToolActivityLabel('generate_plan')
  onStatus?.(label)
  webContents.send('chat:status', label)

  const invoker = getCapabilityInvoker()
  const view = getCapabilityRegistry()?.resolve(PLAN_DOCUMENT_MANIFEST.id)
  if (!invoker || !view) throw new Error('计划书能力未就绪或已禁用')
  const turnId = 'plan:' + randomUUID()
  const result = await invoker.invoke({
    capabilityId: view.descriptor.id,
    trigger: { type: 'event', detail: 'plan_document_intent' },
    turnId, sessionId,
    input: { topic: input.topic, userQuestion: input.userQuestion, contextMessages },
    userMessage: input.userQuestion
  }).finally(() => invoker.finishTurn(turnId))
  if (!result.ok) throw new Error(result.errorMessage ?? '计划书生成失败')

  const data = result.data as PlanAnswerOutput & { topic?: string }
  const topic = data.topic ?? input.topic
  webContents.send(
    'chat:searchCard',
    toPlanCardPayload(topic, {
      cardBody: data.cardBody,
      companionReply: data.companionReply,
      copyText: data.copyText,
      displayTitle: data.displayTitle
    })
  )

  return data.companionReply || result.output || ''
}
