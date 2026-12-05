import type { WebContents } from 'electron'
import type { AppSettings } from '../settings'
import type { ActionContext } from '../engine/actionExecutor'
import type { PrefetchedFact } from '../memory/ingest'
import type { UserTaskFrame } from '../../shared/taskFrame'
import { executeToolCall } from '../engine/actionExecutor'
import {
  executeSkillToolCallDetailed,
  isSkillToolName
} from '../chatSkillTools'
import { runIntentAwareSearchPresentation } from '../extensions/plugins/builtin/knowledge-presentation/presentation/intentAwareWebSearchPresentation'
import { runWebSearchWithTaskFrame } from '../taskFrame'
import { skillToolActivityLabel } from '../chatStatusLabels'


import type { ToolCallAcc } from '../openAiSseStream'

export type OpenAiToolBatchResult = {
  toolResults: Array<{ name: string; content: string }>
  writes: string[]
  prefetchedFacts: PrefetchedFact[]
  skipLlmExtraction: boolean
  webSearchCompanionReply: string | null
  invoked: string[]
}

/** 执行一轮 OpenAI tool_calls（记忆、Skill 与数据目录读取） */
export async function executeOpenAiToolBatch(args: {
  sorted: Array<[number, ToolCallAcc]>
  settings: AppSettings
  dataRoot: string
  webContents: WebContents
  sessionId: string
  /** 当前轮次 id：用于 Invoker 单轮去重与审计 */
  turnId?: string
  signal?: AbortSignal
  /** 本轮实际发送给模型的工具白名单；执行端以此为准，拒绝未提供/已抑制的工具 */
  exposedToolNames?: string[]
  allMsgs: Array<{ role: string; content: unknown }>
  userMsg: string
  userTaskFrame?: UserTaskFrame
  actionCtx: ActionContext | null
}): Promise<OpenAiToolBatchResult> {
  const toolResults: Array<{ name: string; content: string }> = []
  const writes: string[] = []
  const prefetchedFacts: PrefetchedFact[] = []
  let skipLlmExtraction = false
  let webSearchCompanionReply: string | null = null

  const webSearchQueries: string[] = []
  const webSearchOffered =
    !args.exposedToolNames || args.exposedToolNames.includes('web_search')
  for (const [, tc] of args.sorted) {
    if (!webSearchOffered || tc.name !== 'web_search') continue
    try {
      const parsed = JSON.parse(tc.arguments || '{}') as { query?: string }
      const q = typeof parsed.query === 'string' ? parsed.query.trim() : ''
      if (q) webSearchQueries.push(q)
    } catch {
      /* ignore */
    }
  }

  let webSearchMerged = false
  if (webSearchQueries.length > 0) {
    const merged = await runWebSearchWithTaskFrame(
      args.webContents,
      args.settings,
      args.allMsgs,
      args.userMsg,
      webSearchQueries,
      args.userTaskFrame,
      undefined,
      {
        turnId: args.turnId,
        sessionId: args.sessionId,
        userMessage: args.userMsg,
        signal: args.signal,
        trigger: 'tool_call'
      }
    )
    if (merged) {
      webSearchMerged = true
      webSearchCompanionReply = merged.companionReply
      toolResults.push({
        name: 'web_search',
        content: webSearchCompanionReply ?? ''
      })
      writes.push(merged.memoryWrite)
    }
  }

  for (const [, tc] of args.sorted) {
    if (tc.name === 'append_memory') {
      try {
        const parsed = JSON.parse(tc.arguments || '{}') as Record<string, unknown>
        if (!args.actionCtx) {
          writes.push('SKIP append_memory: no context')
          continue
        }
        const result = await executeToolCall('append_memory', parsed, args.actionCtx)
        const pathRel = typeof parsed.path_rel === 'string' ? parsed.path_rel : 'append_memory'
        if (result.success) writes.push(`OK ${pathRel}`)
        else if (result.summary.includes('信任门控')) writes.push('SKIP trust append_memory')
        else writes.push(`SKIP ${pathRel}: ${result.content}`)
      } catch {
        writes.push('SKIP: invalid tool JSON')
      }
    } else if (tc.name === 'read_file') {
      try {
        const parsed = JSON.parse(tc.arguments || '{}') as Record<string, unknown>
        if (!args.actionCtx) {
          toolResults.push({ name: 'read_file', content: '缺少会话上下文' })
          writes.push('SKIP read_file: no context')
          continue
        }
        const result = await executeToolCall('read_file', parsed, args.actionCtx)
        toolResults.push({ name: 'read_file', content: result.content })
        const path = typeof parsed.path === 'string' ? parsed.path : 'read_file'
        if (result.success) writes.push(`OK read ${path}`)
        else if (result.summary.includes('信任门控')) writes.push('SKIP trust read_file')
        else writes.push(`SKIP ${path}: ${result.content}`)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        toolResults.push({ name: 'read_file', content: `读取失败：${msg}` })
        writes.push(`SKIP read_file: ${msg}`)
      }
    } else if (tc.name === 'extract_facts') {
      try {
        const parsed = JSON.parse(tc.arguments || '{}') as {
          facts?: Array<{ subject?: string; summary?: string; domain?: string; subcategory?: string }>
        }
        if (parsed.facts?.length) {
          for (const f of parsed.facts) {
            if (f.subject && f.summary) {
              prefetchedFacts.push({
                domain: f.domain ?? 'IDENTITY',
                subcategory: f.subcategory ?? 'NOTE',
                subject: f.subject,
                summary: f.summary
              })
              writes.push(`FACT ${f.subject}: ${f.summary}`)
            }
          }
          skipLlmExtraction = true
        }
        toolResults.push({ name: 'extract_facts', content: '已提取' })
      } catch {
        writes.push('SKIP extract_facts: invalid JSON')
      }
    } else if (tc.name && isSkillToolName(tc.name)) {
      if (args.exposedToolNames && !args.exposedToolNames.includes(tc.name)) {
        toolResults.push({ name: tc.name, content: '该工具不在本轮工具清单中，已拒绝执行' })
        writes.push(`SKIP ${tc.name}: not exposed this turn`)
        continue
      }
      try {
        const parsed = JSON.parse(tc.arguments || '{}') as Record<string, unknown>
        if (tc.name === 'web_search') {
          if (webSearchMerged) continue
          const q = typeof parsed.query === 'string' ? parsed.query.trim() : ''
          const presented = await runIntentAwareSearchPresentation(
            args.webContents,
            args.settings,
            args.allMsgs,
            {
              candidateQueries: [q, args.userTaskFrame?.searchQuery].filter(
                (item): item is string => !!item?.trim()
              ),
              taskFrame: args.userTaskFrame
            },
            (text) => args.webContents.send('chat:status', text),
            {
              turnId: args.turnId,
              sessionId: args.sessionId,
              userMessage: args.userMsg,
              signal: args.signal,
              trigger: 'tool_call'
            }
          )
          webSearchCompanionReply = presented.companionReply
          toolResults.push({
            name: 'web_search',
            content: webSearchCompanionReply ?? ''
          })
          writes.push(presented.memoryWrite)
        } else {
          args.webContents.send('chat:status', skillToolActivityLabel(tc.name))
          const detailed = await executeSkillToolCallDetailed(tc.name, parsed, args.userMsg, {
            turnId: args.turnId,
            sessionId: args.sessionId,
            exposedToolNames: args.exposedToolNames
          })
          if (detailed?.approvalRequest) {
            args.webContents.send('chat:approval-required', {
              ...detailed.approvalRequest,
              turnId: args.turnId,
              sessionId: args.sessionId
            })
          }
          const content = detailed
            ? detailed.ok
              ? detailed.output
              : `执行失败：${detailed.error ?? '能力执行失败'}`
            : null
          toolResults.push({
            name: tc.name,
            content: content ?? `Skill「${tc.name}」无返回`
          })
          writes.push(content ? `OK ${tc.name}` : `SKIP ${tc.name}`)
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        toolResults.push({ name: tc.name!, content: `执行失败：${msg}` })
        writes.push(`SKIP ${tc.name}: ${msg}`)
      }
    }
  }

  const invoked = args.sorted.map(([, tc]) => tc.name).filter(Boolean) as string[]
  return {
    toolResults,
    writes,
    prefetchedFacts,
    skipLlmExtraction,
    webSearchCompanionReply,
    invoked
  }
}
