import { useCallback, useEffect, useState } from 'react'
import type { ApprovalRequest, CapabilityView } from '../../../../../shared/capabilities'

export type CapabilityCounts = { domains: Record<string, number>; exposedTools: number; exceeded?: string[] }

/**
 * 设置·能力页的数据源：
 * - 初次加载 capabilities.list()
 * - 订阅 capabilities.onChanged 实时刷新
 * - 启停/回滚统一走 IPC，并在失败时保留原列表
 */
export function useCapabilities() {
  const [views, setViews] = useState<CapabilityView[]>([])
  const [counts, setCounts] = useState<CapabilityCounts>({ domains: {}, exposedTools: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [scanErrors, setScanErrors] = useState<Array<{ path: string; issues: string[] }>>([])
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([])
  const [approvalResult, setApprovalResult] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [list, nextCounts, nextScanErrors, nextApprovals] = await Promise.all([
        window.ackem.capabilities.list(),
        window.ackem.capabilities.counts(),
        window.ackem.capabilities.errors(),
        window.ackem.capabilities.approvals()
      ])
      setViews(list)
      setCounts(nextCounts)
      setScanErrors(nextScanErrors)
      setApprovals(nextApprovals)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const off = window.ackem.capabilities.onChanged((next) => {
      setViews(next)
      void window.ackem.capabilities.counts().then(setCounts).catch(() => {})
    })
    const timer = window.setInterval(() => {
      void window.ackem.capabilities.approvals().then(setApprovals).catch(() => {})
    }, 3000)
    return () => {
      off()
      window.clearInterval(timer)
    }
  }, [refresh])

  const setStatus = useCallback(
    async (id: string, status: 'active' | 'suspended' | 'disabled') => {
      const result = await window.ackem.capabilities.setStatus(id, status)
      if (!result.ok) {
        setError(result.error ?? '操作失败')
        return false
      }
      await refresh()
      return true
    },
    [refresh]
  )

  const rollback = useCallback(
    async (id: string, version: string) => {
      const result = await window.ackem.capabilities.rollback(id, version)
      if (!result.ok) {
        setError(result.error ?? '回滚失败')
        return false
      }
      await refresh()
      return true
    },
    [refresh]
  )

  return {
    views,
    counts,
    scanErrors,
    approvals,
    approvalResult,
    loading,
    error,
    refresh,
    setStatus,
    rollback,
    approve: async (approvalId: string, allow: boolean) => {
      const result = await window.ackem.capabilities.approve(approvalId, allow)
      if (!result.ok) {
        setApprovalResult(result.error ?? '审批失败')
      } else if (result.result) {
        setApprovalResult(result.result.ok ? `已执行：${result.result.output ?? ''}` : `未执行：${result.result.errorMessage ?? result.result.errorCode ?? ''}`)
      }
      await refresh()
      return result.ok
    }
  }
}
