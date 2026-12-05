import { ipcMain } from 'electron'
import type { CapabilityPermission, CapabilityView } from '../../shared/capabilities'
import { getCapabilityInvoker, getCapabilityRegistry } from '../capabilities/runtime'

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
      exposedTools: registry?.exposedToolCount() ?? 0,
      exceeded: registry?.domainCapacityExceeded() ?? []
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

  ipcMain.handle(
    'capabilities:grant-permissions',
    async (_event, input: { id: string; permissions: CapabilityPermission[] }) => {
      const registry = getCapabilityRegistry()
      if (!registry) return { ok: false, error: '能力注册表尚未就绪' }
      const result = await registry.grantPermissions(
        String(input?.id ?? ''),
        Array.isArray(input?.permissions) ? input.permissions : []
      )
      if ('error' in result) return { ok: false, error: result.error }
      return { ok: true, view: result }
    }
  )

  ipcMain.handle(
    'capabilities:revoke-permissions',
    async (_event, input: { id: string; permissions: CapabilityPermission[] }) => {
      const registry = getCapabilityRegistry()
      if (!registry) return { ok: false, error: '能力注册表尚未就绪' }
      const result = await registry.revokePermissions(
        String(input?.id ?? ''),
        Array.isArray(input?.permissions) ? input.permissions : []
      )
      if ('error' in result) return { ok: false, error: result.error }
      return { ok: true, view: result }
    }
  )

  ipcMain.handle(
    'capabilities:set-auto-allow',
    async (_event, input: { id: string; autoAllow: boolean }) => {
      const registry = getCapabilityRegistry()
      if (!registry) return { ok: false, error: '能力注册表尚未就绪' }
      const result = await registry.setAutoAllow(String(input?.id ?? ''), Boolean(input?.autoAllow))
      if ('error' in result) return { ok: false, error: result.error }
      return { ok: true, view: result }
    }
  )

  ipcMain.handle('capabilities:approvals', () => {
    return getCapabilityInvoker()?.listApprovals() ?? []
  })

  ipcMain.handle(
    'capabilities:approve',
    async (_event, input: { approvalId: string; allow: boolean }) => {
      const invoker = getCapabilityInvoker()
      if (!invoker) return { ok: false, error: '能力执行器尚未就绪' }
      const result = await invoker.approve(String(input?.approvalId ?? ''), Boolean(input?.allow))
      if ('error' in result) return { ok: false, error: result.error }
      return { ok: result.ok, result }
    }
  )
}
