import { manageMcp } from '../ackemcode/mcpDesktop'
import { changeCapabilityStatus } from '../capabilities/status'
import { ipcMain } from 'electron'
import type { CapabilityPermission, CapabilityView } from '../../shared/capabilities'
import { getMainWindowRef } from '../uiWindow'
import { getCapabilityInvoker, getCapabilityRegistry } from '../capabilities/runtime'
import { CapabilityCandidateStore } from '../capabilities/candidates'
import { appendUnifiedChatMessage } from '../chat/unifiedChatHistory'
import { legacyFallbackStats } from '../capabilities/legacyFallback'
import { capabilityBootWarnings } from '../capabilities/runtime'

type SetStatusInput = { id: string; status: 'active' | 'suspended' | 'disabled' }

/** 只接受应用唯一主聊天窗口的主 frame；其他窗口/子 frame 一律拒绝。 */
function assertTrustedSender(event: Electron.IpcMainInvokeEvent): string | null {
  const main = getMainWindowRef()
  if (!main || main.isDestroyed()) return 'untrusted sender'
  if (event.sender !== main.webContents) return 'untrusted sender'
  const frame = event.senderFrame
  if (!frame || frame !== main.webContents.mainFrame) return 'untrusted sender'
  return null
}

export function registerCapabilityIpc(): void {
  ipcMain.handle('capabilities:mcp', (event, name?: unknown) => {
    if (assertTrustedSender(event)) return { ok: false, error: 'untrusted sender' }
    return manageMcp(name)
  })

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

  ipcMain.handle('capabilities:set-status', async (event, input: SetStatusInput) => {
    const untrusted = assertTrustedSender(event)
    if (untrusted) return { ok: false, error: untrusted }
    const registry = getCapabilityRegistry()
    if (!registry) return { ok: false, error: '能力注册表尚未就绪' }
    const id = String(input?.id ?? '')
    if (!id) return { ok: false, error: '缺少能力 id' }

    if (!['active','suspended','disabled'].includes(input.status)) return { ok: false, error: '无效状态' }
    return changeCapabilityStatus(id, input.status)
  })

  ipcMain.handle('capabilities:rollback', async (event, input: { id: string; version: string }) => {
    const untrusted = assertTrustedSender(event)
    if (untrusted) return { ok: false, error: untrusted }
    const registry = getCapabilityRegistry()
    if (!registry) return { ok: false, error: '能力注册表尚未就绪' }
    const result = await registry.rollback(String(input?.id ?? ''), String(input?.version ?? ''))
    if ('error' in result) return { ok: false, error: result.error }
    return { ok: true, view: result }
  })

  ipcMain.handle(
    'capabilities:grant-permissions',
    async (event, input: { id: string; permissions: CapabilityPermission[] }) => {
      const untrusted = assertTrustedSender(event)
      if (untrusted) return { ok: false, error: untrusted }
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
    async (event, input: { id: string; permissions: CapabilityPermission[] }) => {
      const untrusted = assertTrustedSender(event)
      if (untrusted) return { ok: false, error: untrusted }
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
    async (event, input: { id: string; autoAllow: boolean }) => {
      const untrusted = assertTrustedSender(event)
      if (untrusted) return { ok: false, error: untrusted }
      const registry = getCapabilityRegistry()
      if (!registry) return { ok: false, error: '能力注册表尚未就绪' }
      if (typeof input?.autoAllow !== 'boolean') return { ok: false, error: 'autoAllow 必须是布尔值' }
      const result = await registry.setAutoAllow(String(input?.id ?? ''), input.autoAllow)
      if ('error' in result) return { ok: false, error: result.error }
      return { ok: true, view: result }
    }
  )

  ipcMain.handle('capabilities:approvals', (event) => {
    const untrusted = assertTrustedSender(event)
    if (untrusted) return []
    return getCapabilityInvoker()?.listApprovals() ?? []
  })

  ipcMain.handle(
    'capabilities:approve',
    async (event, input: { approvalId: string; allow: boolean }) => {
      const untrusted = assertTrustedSender(event)
      if (untrusted) return { ok: false, error: untrusted }
      const invoker = getCapabilityInvoker()
      if (!invoker) return { ok: false, error: '能力执行器尚未就绪' }
      if (typeof input?.allow !== 'boolean') return { ok: false, error: 'allow 必须是布尔值' }
      const approvalId = String(input?.approvalId ?? '')
      const context = invoker.getApprovalContext(approvalId)
      const result = await invoker.approve(approvalId, input.allow)
      // 只有审批真正终结（凭据已消费）才写终态回执；校验失败/可重试错误留在审批条
      if (context && !('error' in result)) {
        const dataRoot = getCapabilityRegistry()?.dataRootDir()
        if (dataRoot) {
          try {
            const content =
              'error' in result
                ? `审批失败：${result.error}`
                : result.ok
                  ? `已执行：${result.output ?? '完成'}`
                  : `未执行：${result.errorMessage ?? result.errorCode ?? '已拒绝'}`
            const succeeded = !('error' in result) && result.ok
            appendUnifiedChatMessage(
              dataRoot,
              {
                role: 'assistant',
                content,
                replyId: `approval-${approvalId}`,
                turnId: context.turnId,
                origin: 'action_result',
                actionStatus: succeeded ? 'succeeded' : 'failed'
              },
              context.sessionId
            )
          } catch {
            /* 历史写回失败不影响审批结果 */
          }
        }
      }
      if ('error' in result) return { ok: false, error: result.error }
      return { ok: result.ok, result }
    }
  )

  ipcMain.handle('capabilities:boot-warnings', (event) => {
    const untrusted = assertTrustedSender(event)
    if (untrusted) return []
    return capabilityBootWarnings()
  })

  ipcMain.handle('capabilities:legacy-fallbacks', (event) => {
    const untrusted = assertTrustedSender(event)
    if (untrusted) return []
    return legacyFallbackStats()
  })

  ipcMain.handle(
    'capabilities:candidates', (_event, status?: string) => {
    const registry = getCapabilityRegistry()
    if (!registry) return []
    return new CapabilityCandidateStore(registry.dataRootDir()).list(status as never)
  })

  ipcMain.handle(
    'capabilities:add-candidate',
    (event, input: { title: string; description?: string; domain?: string; reason?: string }) => {
      const untrusted = assertTrustedSender(event)
      if (untrusted) return { ok: false, error: untrusted }
      const registry = getCapabilityRegistry()
      if (!registry) return { ok: false, error: '能力注册表尚未就绪' }
      try {
        const candidate = new CapabilityCandidateStore(registry.dataRootDir()).add(input)
        return { ok: true, candidate }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
  )

  ipcMain.handle(
    'capabilities:update-candidate',
    (
      event,
      input: { id: string; status?: 'new' | 'accepted' | 'rejected'; description?: string; domain?: string }
    ) => {
      const untrusted = assertTrustedSender(event)
      if (untrusted) return { ok: false, error: untrusted }
      const registry = getCapabilityRegistry()
      if (!registry) return { ok: false, error: '能力注册表尚未就绪' }
      const result = new CapabilityCandidateStore(registry.dataRootDir()).update(
        String(input?.id ?? ''),
        { status: input.status, description: input.description, domain: input.domain }
      )
      if ('error' in result) return { ok: false, error: result.error }
      return { ok: true, candidate: result }
    }
  )
}
