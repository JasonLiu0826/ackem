/**
 * 模型注册的数据入口：只负责调 preload、维护快照与错误状态。
 * 组件不直接碰 window.ackem，便于以后换宿主。
 */
import { useCallback, useEffect, useState } from 'react'

import type {
  ModelDefaultScope,
  ModelTestInput,
  ModelTestResult,
  ModelUpsertInput,
  ModelsSnapshot,
} from '../../../../../shared/models'

export interface ModelRegistryState {
  snapshot: ModelsSnapshot | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  upsert: (input: ModelUpsertInput) => Promise<{ ok: boolean; message?: string }>
  remove: (id: string) => Promise<{ ok: boolean; message?: string }>
  setDefault: (scope: ModelDefaultScope, id: string) => Promise<{ ok: boolean; message?: string }>
  test: (input: ModelTestInput) => Promise<ModelTestResult>
}

export function useModelRegistry(): ModelRegistryState {
  const [snapshot, setSnapshot] = useState<ModelsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const result = await window.ackem.models.list()
      if (result.ok) {
        setSnapshot(result.data)
        setError(null)
      } else {
        setError(result.message ?? result.code)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = window.ackem.models.onChanged(() => void refresh())
    void refresh()
    return unsubscribe
  }, [refresh])

  const apply = useCallback(
    (result: Awaited<ReturnType<typeof window.ackem.models.list>>) => {
      if (result.ok) {
        setSnapshot(result.data)
        return { ok: true }
      }
      return { ok: false, message: result.message ?? result.code }
    },
    []
  )

  const upsert = useCallback(
    async (input: ModelUpsertInput) => apply(await window.ackem.models.upsert(input)),
    [apply]
  )

  const remove = useCallback(
    async (id: string) => apply(await window.ackem.models.remove(id)),
    [apply]
  )

  const setDefault = useCallback(
    async (scope: ModelDefaultScope, id: string) => apply(await window.ackem.models.setDefault(scope, id)),
    [apply]
  )

  const test = useCallback(async (input: ModelTestInput): Promise<ModelTestResult> => {
    try {
      const result = await window.ackem.models.test(input)
      if (result.ok) return result.data
      return { ok: false, code: result.code, message: result.message }
    } catch (cause) {
      return { ok: false, code: 'internal', message: cause instanceof Error ? cause.message : String(cause) }
    }
  }, [])

  return { snapshot, loading, error, refresh, upsert, remove, setDefault, test }
}
