// [chatSkillTools] — 将 Skill function calling 接入 OpenAI / Anthropic 聊天工具链

import { createLogger } from './logger'
import { notifyExtensionInvoke } from './extensions/extensionInvokeToast'
import { getExtensionsCoordinator } from './extensions/runtime'
import { CAPABILITY_CAPACITY } from '../shared/capabilities'
import { getCapabilityInvoker, getCapabilityRegistry } from './capabilities/runtime'
import { recordLegacyFallback } from './capabilities/legacyFallback'
import type { SkillFunctionDef } from './extensions/skills/types'
import type { SkillResult } from './extensions/skills/types'

const log = createLogger('chat-skill')

export function skillDefsToOpenAiTools(defs: SkillFunctionDef[]): unknown[] {
  return defs.map(def => ({
    type: 'function' as const,
    function: {
      name: def.name,
      description: def.description,
      parameters: def.parameters
    }
  }))
}

export function skillDefsToAnthropicTools(defs: SkillFunctionDef[]): Array<{
  name: string
  description: string
  input_schema: Record<string, unknown>
}> {
  return defs.map(def => ({
    name: def.name,
    description: def.description,
    input_schema: def.parameters
  }))
}

/**
 * 模型工具清单（唯一来源）：
 * - 只取 active + exposeToModel=true + 主权威 model/provider 且有 toolName 的能力
 * - 总量不超过 CAPABILITY_CAPACITY.maxExposedTools
 * - 注册表未就绪时回退旧 coordinator 列表，保证启动瞬间不改变行为
 */
export function selectSkillToolDefs(
  defs: SkillFunctionDef[],
  options: { suppressedToolNames?: string[]; limit?: number } = {}
): SkillFunctionDef[] {
  const suppressed = new Set(options.suppressedToolNames ?? [])
  const available = defs.filter((def) => !suppressed.has(def.name))
  return typeof options.limit === 'number' ? available.slice(0, Math.max(0, options.limit)) : available
}

export function getActiveSkillToolDefs(): SkillFunctionDef[] {
  const registry = getCapabilityRegistry()
  if (!registry) return getExtensionsCoordinator()?.getAvailableTools() ?? []
  return registry
    .list()
    .filter(
      (view) =>
        view.state.status === 'active' &&
        view.descriptor.exposeToModel &&
        (view.descriptor.invocation.primary === 'model' || view.descriptor.invocation.primary === 'provider') &&
        typeof view.descriptor.invocation.toolName === 'string' &&
        Boolean(view.descriptor.input)
    )
    .map((view) => ({
      name: view.descriptor.invocation.toolName as string,
      description: view.descriptor.description,
      parameters: view.descriptor.input as unknown as SkillFunctionDef['parameters']
    }))
}

export function isSkillToolName(name: string): boolean {
  return getActiveSkillToolDefs().some(def => def.name === name)
}

export async function executeSkillToolCallDetailed(
  toolName: string,
  args: Record<string, unknown>,
  userMessage?: string,
  context?: { turnId?: string; sessionId?: string; exposedToolNames?: string[] }
): Promise<SkillResult | null> {
  const coordinator = getExtensionsCoordinator()
  const registry = getCapabilityRegistry()
  const invoker = getCapabilityInvoker()
  if (!registry) {
    return { ok: false, output: '', error: '能力层尚未就绪，工具调用已拒绝', injectToContext: false, events: [], durationMs: 0 }
  }

  if (context?.exposedToolNames && !context.exposedToolNames.includes(toolName)) {
    return {
      ok: false,
      output: '',
      error: '该工具不在本轮工具清单中，已拒绝执行',
      injectToContext: false,
      events: [],
      durationMs: 0
    }
  }

  // P0-A：统一按 toolName 解析任意状态；卡片存在但非 active 必须拒绝，禁止回退旧执行
  if (coordinator && registry) {
    if (!context?.turnId) {
      return {
        ok: false, output: '', error: '缺少轮次上下文，已拒绝执行',
        injectToContext: false, events: [], durationMs: 0
      }
    }
    const resolution = registry.resolveForExecution(toolName)
    if (resolution.kind === 'ambiguous') {
      return {
        ok: false,
        output: '',
        error: '能力解析冲突，已拒绝执行',
        injectToContext: false,
        events: [],
        durationMs: 0
      }
    }
    if (resolution.kind === 'inactive') {
      return {
        ok: false,
        output: '',
        error: `能力当前不可用（${resolution.status}）`,
        injectToContext: false,
        events: [],
        durationMs: 0
      }
    }
    if (resolution.kind === 'active') {
      if (!invoker) {
        return {
          ok: false,
          output: '',
          error: '能力执行器未就绪',
          injectToContext: false,
          events: [],
          durationMs: 0
        }
      }
      invoker.beginTurn(context.turnId)
      const result = await invoker.invoke({
        capabilityId: resolution.view.descriptor.id,
        input: args,
        trigger: { type: 'tool_call', detail: toolName },
        turnId: context.turnId,
        sessionId: context.sessionId ?? 'default',
        userMessage
      })
      if (result.ok) {
        notifyExtensionInvoke(resolution.view.descriptor.id, resolution.view.descriptor.name)
        return {
          ok: true,
          output: result.output ?? '',
          data: result.data,
          injectToContext: true,
          events: [],
          durationMs: result.durationMs
        }
      }
      return {
        ok: false,
        output: '',
        error: result.errorMessage ?? result.errorCode ?? '能力执行失败',
        injectToContext: false,
        events: [],
        durationMs: result.durationMs,
        approvalRequest: result.approvalRequest
      }
    }
  }

  // 过渡回退：能力卡片未登记（not_found）时才走旧路径
  if (!coordinator) return null

  if (registry) {
    recordLegacyFallback({ site: 'chat-tool', ref: toolName, reason: 'capability_unmapped' })
    return {
      ok: false, output: '', error: '未登记的能力，已拒绝执行',
      injectToContext: false, events: [], durationMs: 0
    }
  }
  const handler = coordinator.skills.findByFunctionName(toolName)
  if (!handler) {
    if (toolName === 'web_search') {
      log.warn('web_search 未被调用（Skill 未注册或未激活）', { called: false })
    }
    return null
  }

  if (toolName === 'web_search') {
    const q = typeof args.query === 'string' ? args.query.trim() : ''
    log.info('web_search 被 LLM 触发', { called: true, query: q || '(空)' })
  }

  const invocation = coordinator.skills.createInvocation(
    handler.manifest.id,
    'llm_function_call',
    toolName,
    args,
    userMessage
  )
  if (!invocation) return null

  const result = await coordinator.skills.execute(invocation)
  if (result.ok) {
    notifyExtensionInvoke(handler.manifest.id, handler.manifest.name)
  }
  return result
}

export async function executeSkillToolCall(
  toolName: string,
  args: Record<string, unknown>,
  userMessage?: string,
  context?: { turnId?: string; sessionId?: string; exposedToolNames?: string[] }
): Promise<string | null> {
  const result = await executeSkillToolCallDetailed(toolName, args, userMessage, context)
  if (!result) return null
  if (!result.ok) {
    return result.error ? `搜索失败：${result.error}` : `Skill「${toolName}」执行失败`
  }
  return result.output
}
