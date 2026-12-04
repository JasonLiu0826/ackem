import { ipcMain } from 'electron'
import type { CapabilityView } from '../../shared/capabilities'
import { getCapabilityRegistry } from '../capabilities/runtime'

type SetStatusInput = { id: string; status: 'active' | 'suspended' | 'disabled' }

export function registerCapabilityIpc(): void {
  ipcMain.handle('capabilities:list', (): CapabilityView[] => getCapabilityRegistry()?.list() ?? [])

  ipcMain.handle('capabilities:errors', () => getCapabilityRegistry()?.errors() ?? [])

  ipcMain.handle('capabilities:get', (_event, id: string): CapabilityView | null => {
    return getCapabilityRegistry()?.get(String(id)) ?? null
  })

  ipcMain.handle('capabilities:counts', () => {
    const registry = getCapabilityRegistry()
    return {
      domains: registry?.domainCounts() ?? {},
      exposedTools: registry?.exposedToolCount() ?? 0
    }
  })

  ipcMain.handle('capabilities:set-status', async (_event, input: SetStatusInput) => {
    const registry = getCapabilityRegistry()
    if (!registry) return { ok: false, error: '能力注册表尚未就绪' }
    const id = String(input?.id ?? '')
    if (!id) return { ok: false, error: '缺少能力 id' }

    const result =
      input.status === 'active'
        ? await registry.activate(id)
        : input.status === 'suspended'
          ? await registry.suspend(id)
          : await registry.disable(id)
    if ('error' in result) return { ok: false, error: result.error }
    return { ok: true, view: result }
  })

  ipcMain.handle('capabilities:rollback', async (_event, input: { id: string; version: string }) => {
    const registry = getCapabilityRegistry()
    if (!registry) return { ok: false, error: '能力注册表尚未就绪' }
    const result = await registry.rollback(String(input?.id ?? ''), String(input?.version ?? ''))
    if ('error' in result) return { ok: false, error: result.error }
    return { ok: true, view: result }
  })
}
