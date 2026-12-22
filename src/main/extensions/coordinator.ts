import { ExtensionSources } from './sources'
// [coordinator] — 扩展协调器：引擎与 Skill/Plugin/OpenForU/GameMode 的唯一桥梁

import { randomUUID } from 'node:crypto'
import type {
  EngineSnapshot,
  ExtensionEvent
} from './protocols'
import type { SkillInvocation, SkillResult } from './skills/types'
import type { RuntimeContext } from '../context/types'
import type { KnowledgeContextResolveInput } from './plugins/builtin/knowledge-presentation/plugin'
import type { SkillHandler } from './skills/types'
import { gameModeCoordinator } from './gamemode/coordinator'
import { ensureVoicePipelineRuntime } from './plugins/builtin/tool/tts-voice/register'
import { getCapabilityInvoker, getCapabilityRegistry, isCapabilityExecutionAllowed } from '../capabilities/runtime'
import { buildRuntimeContext } from '../context/runtimeContext'
import {
  getKnowledgePresentationPlugin,
  KNOWLEDGE_PRESENTATION_PLUGIN_ID
} from './plugins/builtin/knowledge-presentation/plugin'
import { publishExtensionTriggeredById } from '../extensionTriggerBus'
import { WEATHER_SENSE_MANIFEST } from './skills/builtin/tool/weather-sense/manifest'
import { isWeatherQuery } from './skills/builtin/tool/weather-sense/weatherIntent'
import { readWeatherContextBlock } from './skills/builtin/tool/weather-sense/weatherCache'


export class ExtensionsCoordinator {
  readonly gameMode = gameModeCoordinator
  readonly sources: ExtensionSources
  get bindings() { return this.sources.bindings }
  get plugins() { return this.sources.plugins }
  get skills() { return this.sources.skills }
  get openforu() { return this.sources.openforu }
  get community() { return this.sources.community }

  private eventQueue: ExtensionEvent[] = []
  private lastSnapshot: EngineSnapshot | null = null
  private lastRuntimeContext: RuntimeContext | null = null

  constructor(private readonly dataRoot: string) {
    this.sources = new ExtensionSources(
      dataRoot, () => this.lastSnapshot, snapshot => this.buildRuntimeFromSnapshot(snapshot),
      event => this.eventQueue.push(event)
    )
  }

  async boot(snapshot: EngineSnapshot): Promise<void> {
    await this.sources.boot()
    this.updateSnapshot(snapshot)

    // voice-pipeline: activate() may run before snapshot → onLoad skipped; start service now.
    void ensureVoicePipelineRuntime().catch((err) => {
      console.warn('[voice-pipeline] deferred runtime start error:', err)
    })
  }

  /** 由主 IPC 在每轮 Pre-LLM 后调用 */
  updateSnapshot(snapshot: EngineSnapshot): void {
    this.lastSnapshot = snapshot
    this.lastRuntimeContext = this.buildRuntimeFromSnapshot(snapshot)
    this.gameMode.updateEngineSnapshot(snapshot)
    this.plugins.updateEngineSnapshot(snapshot)
    this.dispatchSnapshotHooks(snapshot)
  }

  /** 快照 hook 也走 Invoker；数据更新与 hook 执行分离，未映射 hook 不执行。 */
  private dispatchSnapshotHooks(snapshot: EngineSnapshot): void {
    const invoker = getCapabilityInvoker()
    const registry = getCapabilityRegistry()
    if (!invoker || !registry) return
    for (const view of registry.list()) {
      if (view.state.status !== 'active' || !isCapabilityExecutionAllowed(view.descriptor.id)) continue
      const legacyId = view.descriptor.runtime?.legacyId
      if (!legacyId || view.descriptor.triggers.schedules?.some(s => s.operation === legacyId)) continue
      if (!this.bindings.plugins.get(legacyId)?.hooks?.onEngineUpdate) continue
      const turnId = `snapshot:${legacyId}:${randomUUID()}`
      invoker.beginTurn(turnId)
      void invoker
        .invokeLegacy({
          extensionId: legacyId,
          turnId,
          sessionId: '__autonomous__',
          operation: 'engine-snapshot',
          trigger: { type: 'event', detail: 'engine-snapshot' },
          input: {},
          executor: async () => {
            const ran = await this.bindings.engineUpdate(legacyId, snapshot)
            if (!ran) throw new Error('snapshot hook not started')
            if (!ran.ok) throw new Error('snapshot hook failed')
            return { output: undefined, data: ran }
          }
        })
        .finally(() => invoker.finishTurn(turnId))
    }
  }

  getRuntimeContext(): RuntimeContext | null {
    return this.lastRuntimeContext
  }

  getDataRoot(): string {
    return this.dataRoot
  }

  private buildRuntimeFromSnapshot(snapshot: EngineSnapshot): RuntimeContext {
    const gameActive = this.gameMode.getActiveStatus().gameId !== null
    return buildRuntimeContext({
      dataRoot: this.dataRoot,
      sessionId: snapshot.sessionId,
      lastActiveAt: snapshot.lastActiveAt,
      now: new Date(snapshot.capturedAt),
      memoryFactSummaries: snapshot.memory.recentFactSummaries,
      gameActive
    })
  }

  async executeSkill(invocation: SkillInvocation): Promise<SkillResult> {
    const registry = getCapabilityRegistry()
    if (!registry) throw new Error('能力层尚未就绪')
    return this.bindings.runSkill(invocation, registry)
  }

  drainAllEvents(): ExtensionEvent[] {
    const gmEvents = this.gameMode.drainEvents()
    const allEvents = [...gmEvents, ...this.eventQueue]
    this.eventQueue = []
    return allEvents
  }

  getContextInjections(userText?: string): string[] {
    const injections: string[] = []
    for (const event of this.gameMode.collectPendingEvents()) {
      if (event.injectToContext && event.contextInjection) {
        injections.push(event.contextInjection)
      }
    }
    for (const event of this.eventQueue) {
      if (event.injectToContext && event.contextInjection) {
        injections.push(event.contextInjection)
      }
    }
    if (getCapabilityRegistry()?.resolve(WEATHER_SENSE_MANIFEST.id)) {
      const userAskingWeather = Boolean(userText && isWeatherQuery(userText))
      if (!userAskingWeather) {
        const block = readWeatherContextBlock(this.dataRoot)
        if (block) {
          injections.push(block.replace('[天气感知]', '[天气感知·本地默认]'))
        }
      }
    }
    return injections
  }

  getAggregatedEmotionHints(): {
    affDelta: number
    secDelta: number
    aroDelta: number
    domDelta: number
  } {
    let affDelta = 0
    let secDelta = 0
    let aroDelta = 0
    let domDelta = 0
    const allPending = [...this.gameMode.collectPendingEvents(), ...this.eventQueue]
    for (const event of allPending) {
      if (event.emotionHint) {
        affDelta += event.emotionHint.affDelta ?? 0
        secDelta += event.emotionHint.secDelta ?? 0
        aroDelta += event.emotionHint.aroDelta ?? 0
        domDelta += event.emotionHint.domDelta ?? 0
      }
    }
    return {
      affDelta: Math.max(-10, Math.min(10, affDelta)),
      secDelta: Math.max(-10, Math.min(10, secDelta)),
      aroDelta: Math.max(-10, Math.min(10, aroDelta)),
      domDelta: Math.max(-10, Math.min(10, domDelta))
    }
  }

  getLastSnapshot(): EngineSnapshot | null {
    return this.lastSnapshot
  }

  getSkillHandler(id: string): SkillHandler | undefined {
    return this.bindings.skills.get(id)
  }

  async executeDispatchedSkill(
    extensionId: string,
    userMessage: string,
    sessionId: string,
    snapshot: EngineSnapshot
  ) {
    const { executeDispatchedExtension } = await import('./dispatch/dispatchExecutor')
    return executeDispatchedExtension(this, extensionId, userMessage, sessionId, snapshot)
  }

  resolveKnowledgeContextBuild(input: KnowledgeContextResolveInput) {
    const result = getKnowledgePresentationPlugin().resolveForContextBuild(input)
    if (result.knowledgeTopic?.trim()) {
      publishExtensionTriggeredById(KNOWLEDGE_PRESENTATION_PLUGIN_ID)
    }
    this.eventQueue.push({
      id: `evt-${randomUUID()}`,
      category: 'plugin',
      sourceId: KNOWLEDGE_PRESENTATION_PLUGIN_ID,
      type: 'knowledge:context_resolve',
      payload: {
        sessionId: input.sessionId,
        userTextForLlm: result.userTextForLlm,
        knowledgeTopic: result.knowledgeTopic ?? null
      },
      injectToContext: false,
      timestamp: new Date().toISOString()
    })
    return result
  }
}
