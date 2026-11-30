import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useMemoryVizData } from './useMemoryVizData'
import { mountSpatialScene, type SpatialData, type SpatialSelection, type SpatialView } from './spatialScene'
import { privacyIsHidden } from './tokens'
import { useTheme } from '../../lib/theme'
import { getI18nVersion, subscribeI18n, t } from '../../lib/i18n'

export function SpatialMemoryView(): JSX.Element {
  const { facts, triples, associations, loading, error, ownerAgentId, reload } = useMemoryVizData()
  const { mode } = useTheme()
  // 切换语言时场景要重建，否则领域标签仍是旧语言的贴图
  const i18nVersion = useSyncExternalStore(subscribeI18n, getI18nVersion, getI18nVersion)
  const hostRef = useRef<HTMLDivElement>(null)
  const resumeView = useRef<{ ownerAgentId: string; view: SpatialView; selection: SpatialSelection | null }>()
  const [webglFailed, setWebglFailed] = useState(false)

  const data = useMemo<SpatialData>(() => {
    const publicIds = new Set(facts.filter(f => !privacyIsHidden(f.privacyLevel)).map(f => f.id))
    return {
      facts: facts.map(f => ({
        id: f.id, domain: f.domain, subcategory: f.subcategory, summary: f.summary || f.subject,
        weight: f.weight ?? 1, confidence: f.confidence ?? 0, selfRelevance: f.selfRelevance ?? 1,
        valence: f.emotionalContext?.valence ?? 0, intensity: f.emotionalContext?.intensity ?? 0,
        privacyLevel: f.privacyLevel, createdAt: f.createdAt, decayLambda: f.decayLambda ?? 0.005
      })),
      triples: triples.flatMap(tr => {
        const sources = tr.sourceFactIds ?? []
        const visible = sources.filter(id => publicIds.has(id))
        if (sources.length && !visible.length) return []
        return [{ ...tr, sourceFactIds: visible }]
      }),
      associations: associations.map(a => ({ a: a.fact_id_a, b: a.fact_id_b }))
    }
  }, [facts, triples, associations])

  useEffect(() => {
    const host = hostRef.current
    if (!host || !data.facts.length) {
      resumeView.current = undefined
      return
    }
    try {
      const handle = mountSpatialScene(host, data, {
        mode,
        view: resumeView.current?.ownerAgentId === ownerAgentId ? resumeView.current.view : undefined,
        // 切主题/重载后继续显示刚才打开的那条详情（事实浮卡或实体卡）
        selection: resumeView.current?.ownerAgentId === ownerAgentId ? resumeView.current.selection : undefined,
        onRetire: async (factId) => {
          const retired = await window.ackem.memoryRetire(factId)
          if (retired) await reload()
          return retired
        }
      })
      setWebglFailed(false)
      return () => {
        resumeView.current = { ownerAgentId, view: handle.readView(), selection: handle.readSelection() }
        handle.dispose()
      }
    } catch (cause) {
      console.error('Memory space rendering failed', cause)
      setWebglFailed(true)
    }
  }, [data, ownerAgentId, reload, mode, i18nVersion])

  if (!data.facts.length) {
    return (
      <div className="flex flex-1 items-center justify-center gap-3 p-8 text-center text-sm text-ink-muted">
        {t(loading ? 'timeline.loading' : error ? 'viz.loadFailed' : 'viz.space.empty')}
        {error && <button type="button" onClick={() => void reload()} className="text-accent">{t('viz.retry')}</button>}
      </div>
    )
  }

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div ref={hostRef} className="relative min-h-0 min-w-0 flex-1" />
      {(error || webglFailed) && (
        <div role="status" className="absolute inset-x-4 top-4 rounded border border-line bg-surface p-3 text-sm text-ink">
          {t(webglFailed ? 'viz.space.unavailable' : 'viz.loadFailed')}
        </div>
      )}
    </div>
  )
}
