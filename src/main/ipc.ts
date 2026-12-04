import { appendUnifiedChatMessage } from './chat/unifiedChatHistory'
import { createHash } from 'node:crypto'
// [ipc] — IPC 注册入口：扩展引导 + 按域挂载 handler

import { loadSettings } from './settings'
import { resolveDataRoot } from './paths'
import { ExtensionsCoordinator } from './extensions/coordinator'
import { setExtensionsCoordinator } from './extensions/runtime'
import { startDispatchScheduler } from './extensions/dispatch/scheduler'
import { startRouteReportScheduler } from './chat/routeReportScheduler'
import { buildEngineSnapshot, buildMemoryMeta } from './extensions/snapshot'
import { createGameModeHostBridge } from './extensions/gamemode/host-bridge'
import { MinecraftProvider } from './extensions/gamemode/providers/minecraft/provider'
import { registerExtensionIpc } from './extensions/ipc'
import { registerOpenForUIpc } from './extensions/openforu/ipc'
import { registerMcIpc } from './extensions/gamemode/mc-ipc'
import { registerDesktopCompanionIpc } from './extensions/plugins/builtin/desktop-companion/ipc'
import { createLogger } from './logger'
import { registerDataIpc } from './ipc/data'
import { registerUpdateIpc } from './ipc/update'
import { registerChatIpc } from './ipc/chat'
import { registerMemoryIpc } from './ipc/memory'
import { registerSessionIpc } from './ipc/session'
import { registerProfileIpc } from './ipc/profile'
import { registerWeixinIpc } from './ipc/weixin'
import { registerQqIpc } from './ipc/qq'
import { registerQzoneIpc } from './ipc/qzone'
import { registerSocialIpc } from './ipc/social'
import { registerSocialFeedIpc } from './ipc/socialFeed'
import { registerCodePartIpc } from './ipc/codePart'
import { registerWebSearchIpc } from './ipc/webSearch'
import { registerWorkbenchIpc } from './ipc/workbench'
import { registerTaskIpc } from './ipc/tasks'
import { registerModelIpc } from './ipc/models'
import { registerCapabilityIpc } from './ipc/capabilities'
import { bootCapabilityRegistry } from './capabilities/runtime'

import { registerSurfaceIpc } from './extensionSurfaceHost'
import { ensureVoiceIpc } from './extensions/plugins/builtin/tool/tts-voice/bootstrap'
import { initLocale } from './i18n'
import {
  currentDataRoot,
  currentSessionId,
  getExtensionsCoordinator,
  getExtensionsRendererPush,
  getOrRebuildIndex,
  mergeEngineState,
  registerExtensionsRendererPush,
  setExtensionsCoordinatorRef,
  setMinecraftProviderRef
} from './ipc/shared'

export { getExtensionsCoordinator, registerExtensionsRendererPush } from './ipc/shared'

const log = createLogger('ipc')

export function registerIpc(): void {
  // Voice IPC available immediately; Python service starts after extensions boot.
  ensureVoiceIpc()

  const hostBridgeDeps = {
    loadSettings,
    resolveDataRoot,
    currentSessionId,
    mergeEngineState,
    getOrRebuildIndex
  }

  const root = resolveDataRoot(loadSettings())
  // 启动时从设置初始化 locale
  const settings = loadSettings()
  if (settings.locale) initLocale(settings.locale)
  const extCoordinator = new ExtensionsCoordinator(root)
  setExtensionsCoordinatorRef(extCoordinator)
  setExtensionsCoordinator(extCoordinator)
  const bridge = createGameModeHostBridge(hostBridgeDeps)
  const minecraftProvider = new MinecraftProvider(bridge)
  setMinecraftProviderRef(minecraftProvider)

  void (async () => {
    try {
      await extCoordinator.gameMode.registerProvider(minecraftProvider)
      const settings = loadSettings()
      const state = mergeEngineState(root, settings)
      const snap = buildEngineSnapshot(state, settings)
      await extCoordinator.boot(snap)
      await bootCapabilityRegistry({
        dataRoot: root,
        skills: extCoordinator.skills.listAll(),
        plugins: extCoordinator.plugins.listInstalled(),
        legacySkillExecutor: async (input) => {
          const invocation = extCoordinator.skills.createInvocation(
            input.skillId,
            input.trigger,
            input.toolName ?? 'capability',
            input.args,
            input.userMessage
          )
          if (!invocation) return { ok: false, error: '能力调用创建失败', durationMs: 0 }
          const result = await extCoordinator.skills.execute(invocation)
          return {
            ok: result.ok,
            output: result.output,
            data: result.data,
            error: result.error,
            durationMs: result.durationMs
          }
        },
        legacyPluginHookExecutor: async (input) => {
          const hooks = extCoordinator.plugins.get(input.extensionId)?.hooks
          const snapshot = extCoordinator.getLastSnapshot()
          if (!hooks?.beforeUserMessage || !snapshot) {
            return { ok: false, error: '插件 hook 不可用', durationMs: 0 }
          }
          const hook = await hooks.beforeUserMessage(input.userMessage, snapshot)
          const output = (hook.contextInjections ?? []).filter(Boolean).join('\n\n')
          return { ok: true, output, durationMs: 0 }
        }
      }).catch((error) => {
        log.error('capability registry boot failed', error)
      })
      minecraftProvider.ensureWsServer(19532)
      startRouteReportScheduler(root)
      startDispatchScheduler({
        coordinator: extCoordinator,
        getSnapshot: () => {
          const s = loadSettings()
          const st = mergeEngineState(root, s)
          const sessionId = s.activeSessionId || 'default'
          return buildEngineSnapshot(st, s, buildMemoryMeta(root, sessionId))
        },
        onProactiveMessage: (payload) => {
          getExtensionsRendererPush()?.('dispatch:proactive', payload)
          const activeSession = loadSettings().activeSessionId ?? 'default'
          const id = createHash('sha256').update(`${payload.extensionId}:${payload.eventId}`).digest('hex').slice(0, 24)
          appendUnifiedChatMessage(root, { role: 'assistant', content: payload.message, replyId: `reminder-${id}`, origin: 'reminder', sourceLabel: `事件提醒 · ${payload.extensionId}` }, activeSession)
        }
      })
    } catch (e) {
      log.error('extensions boot failed', e)
    }
  })()

  registerExtensionIpc(extCoordinator)
  registerOpenForUIpc()
  registerDataIpc()
  registerModelIpc()
  registerCapabilityIpc()
  registerUpdateIpc()
  registerChatIpc()
  registerMemoryIpc()
  registerProfileIpc()
  registerSessionIpc()
  registerWeixinIpc()
  registerQqIpc()
  registerQzoneIpc()
  registerSocialIpc()
  registerSocialFeedIpc()

  registerCodePartIpc()
  registerWorkbenchIpc()
  registerTaskIpc()
  registerWebSearchIpc()

  registerMcIpc(
    {
      loadSettings,
      resolveDataRoot,
      currentDataRoot,
      currentSessionId,
      mergeEngineState,
      getOrRebuildIndex
    },
    getExtensionsCoordinator
  )

  registerDesktopCompanionIpc()
  registerSurfaceIpc()
}
