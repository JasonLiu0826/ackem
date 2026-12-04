import { useCallback, useEffect, useState } from 'react'
import type { CapabilityView } from '../../../../../shared/capabilities'

export type CapabilityCounts = { domains: Record<string, number>; exposedTools: number }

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

  const refresh = useCallback(async () => {
    try {
      const [list, nextCounts, nextScanErrors] = await Promise.all([
        window.ackem.capabilities.list(),
        window.ackem.capabilities.counts(),
        window.ackem.capabilities.errors()
      ])
      setViews(list)
      setCounts(nextCounts)
      setScanErrors(nextScanErrors)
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
    return off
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

  return { views, counts, scanErrors, loading, error, refresh, setStatus, rollback }
}
