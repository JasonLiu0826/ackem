// [extensions/ipc] — 扩展模块的 IPC 处理器
//
// 在主 IPC (ipc.ts) 中调用 registerExtensionIpc() 即可挂载所有扩展相关通道。
// 约定：所有扩展通道以 "ext:" 为前缀。

import { ipcMain } from 'electron'
import type { ExtensionsCoordinator } from './coordinator'
import type {
  GameProviderManifest,
  GameProviderConfig,
  GameModeInvokeRequest,
  GameModeInvokeResult
} from './gamemode/types'
import { speakViaNotification } from './plugins/builtin/tool/tts-voice/bootstrap'
import { openLive2dPetShell } from './plugins/builtin/skin/live2d-desktop/bootstrap'
import { pulseScreenFx } from './plugins/builtin/skin/screen-effects/bootstrap'
import type { CompanionSkinBinding } from '../../shared/companionSkin'
import {
  listCompanionSkinCandidates,
  resolveActiveCompanionSkin,
  setActiveCompanionSkinPlugin
} from './plugins/companionSkin'

export function registerExtensionIpc(coordinator: ExtensionsCoordinator): void {

  // ═══════════════════════════════════════════════════════════
  // GameMode
  // ═══════════════════════════════════════════════════════════

  ipcMain.handle('ext:gamemode:list', (): GameProviderManifest[] => {
    return coordinator.gameMode.listProviders()
  })

  ipcMain.handle('ext:gamemode:activate', async (_e, gameId: string, config: GameProviderConfig) => {
    await coordinator.gameMode.activateGame(gameId, config)
    return { ok: true }
  })

  ipcMain.handle('ext:gamemode:deactivate', async () => {
    await coordinator.gameMode.deactivateGame()
    return { ok: true }
  })

  ipcMain.handle('ext:gamemode:status', () => {
    return coordinator.gameMode.getActiveStatus()
  })

  ipcMain.handle(
    'ext:gamemode:invoke',
    async (_e, req: GameModeInvokeRequest): Promise<GameModeInvokeResult<unknown>> => {
      return coordinator.gameMode.invoke(req.gameId, req.method, req.params)
    }
  )

  // ═══════════════════════════════════════════════════════════
  // 伴侣交互形象（skin 插件覆盖）
  // ═══════════════════════════════════════════════════════════

  ipcMain.handle('ext:companionSkin:active', (): CompanionSkinBinding => {
    return resolveActiveCompanionSkin(coordinator.plugins)
  })

  ipcMain.handle('ext:companionSkin:list', (): CompanionSkinBinding[] => {
    return listCompanionSkinCandidates(coordinator.plugins)
  })

  ipcMain.handle('ext:companionSkin:setActive', (_e, pluginId: string | null | undefined) => {
    setActiveCompanionSkinPlugin(pluginId || undefined)
    return { ok: true }
  })

  // ═══════════════════════════════════════════════════════════
  // RuntimeContext — 用户活跃 / 时段 / 陪伴在场
  // ═══════════════════════════════════════════════════════════

  ipcMain.handle('ext:runtime:context', () => {
    return coordinator.getRuntimeContext()
  })

  // ═══════════════════════════════════════════════════════════
  // 扩展事件
  // ═══════════════════════════════════════════════════════════

  ipcMain.handle('ext:events:pending', () => {
    return coordinator.drainAllEvents()
  })

  ipcMain.handle('ext:emotionHints', () => {
    return coordinator.getAggregatedEmotionHints()
  })

  // ═══════════════════════════════════════════════════════════
  // Extension Dispatch Catalog（ED-02）
  // ═══════════════════════════════════════════════════════════

  ipcMain.handle('ext:catalog:list', (_e, sessionId?: string) => {
    return coordinator.bindings.currentCatalog(sessionId)
  })

  ipcMain.handle('ext:catalog:byMode', (_e, sessionId?: string) => {
    const entries = coordinator.bindings.currentCatalog(sessionId)
    return Object.fromEntries(['autonomous', 'always_on', 'manual', 'dispatched', 'engine_event', 'scheduled']
      .map(mode => [mode, entries.filter(entry => entry.dispatch.mode === mode)]))
  })

  // ═══════════════════════════════════════════════════════════
  // W7 媒体会话状态（SMTC）
  // ═══════════════════════════════════════════════════════════

  ipcMain.handle('ext:media:status', async () => {
    const { getCachedMediaSession, formatMediaSession } = await import('../mediaSession.js')
    const info = getCachedMediaSession()
    return {
      title: info.title,
      artist: info.artist,
      album: info.album,
      isPlaying: info.isPlaying,
      formatted: formatMediaSession(info)
    }
  })

  /** FIX-026：TTS Stub — 诚实返回 notification_stub，非真语音 */
  ipcMain.handle('ext:tts:speak', (_e, payload: { text?: string }) => {
    return speakViaNotification(String(payload?.text ?? ''))
  })

  /** FIX-027：Live2D 桌宠 — 诚实返回 geometric_orb preview */
  ipcMain.handle('ext:live2d:openPet', () => openLive2dPetShell())

  /** FIX-028：屏幕特效 Stub — pulse 广播，非粒子 */
  ipcMain.handle('ext:screenFx:pulse', (_e, payload?: { ms?: number }) => {
    const ms = typeof payload?.ms === 'number' && payload.ms > 0 ? payload.ms : 1200
    return pulseScreenFx(ms)
  })
}
