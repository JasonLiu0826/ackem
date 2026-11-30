import { useMemo, useState } from 'react'
import { useMemoryVizData } from './useMemoryVizData'
import { DOMAIN_KEYS, domainColor, domainName, heatColor, privacyIsHidden, subLabel } from './tokens'
import { getLocale, t } from '../../lib/i18n'

type Cell = {
  month: string
  sub: string
  domain: string
  valence: number
  intensity: number
  facts: Array<{ id: string; summary: string }>
}

function cellKey(domain: string, sub: string, month: string): string {
  return JSON.stringify([domain, sub, month])
}

export function MemoryHeatmapView(): JSX.Element {
  const { facts, loading, error, reload, ownerAgentId } = useMemoryVizData(false)
  const [activeDomain, setActiveDomain] = useState<string>()
  const [selected, setSelected] = useState<{ owner: string; key: string }>()

  const { cells, months, domains } = useMemo(() => {
    const cells = new Map<string, Cell>()
    const months = new Set<string>()
    const byDomain = new Map<string, { subs: Set<string>; count: number }>()
    for (const fact of facts) {
      const occurred = Date.parse(fact.occurredAt ?? '')
      const date = new Date(Number.isFinite(occurred) ? occurred : Date.parse(fact.createdAt))
      if (!Number.isFinite(date.getTime())) continue
      const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
      months.add(month)
      const key = cellKey(fact.domain, fact.subcategory, month)
      const cell = cells.get(key) ?? {
        month, sub: fact.subcategory, domain: fact.domain, valence: 0, intensity: 0, facts: []
      }
      cell.valence += fact.emotionalContext?.valence ?? 0
      cell.intensity += fact.emotionalContext?.intensity ?? 0
      cell.facts.push({
        id: fact.id,
        summary: privacyIsHidden(fact.privacyLevel) ? t('viz.heatmap.private') : fact.summary || fact.subject
      })
      cells.set(key, cell)
      const domain = byDomain.get(fact.domain) ?? { subs: new Set<string>(), count: 0 }
      domain.subs.add(fact.subcategory)
      domain.count++
      byDomain.set(fact.domain, domain)
    }
    for (const cell of cells.values()) {
      cell.valence /= cell.facts.length
      cell.intensity /= cell.facts.length
    }
    const order = [...DOMAIN_KEYS, ...[...byDomain.keys()].filter(key => !DOMAIN_KEYS.some(domain => domain === key))]
    const domains = order.flatMap(key => {
      const domain = byDomain.get(key)
      return domain ? [{ key, count: domain.count, subs: [...domain.subs].sort() }] : []
    })
    return { cells, months: [...months].sort(), domains }
  }, [facts])

  const domain = domains.find(item => item.key === activeDomain) ?? domains[0]
  const selectedCell = selected?.owner === ownerAgentId ? cells.get(selected.key) : undefined
  const detail = selectedCell?.domain === domain?.key ? selectedCell : undefined
  const maxRows = Math.max(1, ...domains.map(item => item.subs.length))
  const maxCount = Math.max(1, ...domains.map(item => item.count))
  const monthLabel = (month: string) =>
    new Intl.DateTimeFormat(getLocale(), { year: 'numeric', month: 'short', timeZone: 'UTC' })
      .format(new Date(`${month}-01T00:00:00Z`))

  if (!domain) {
    return (
      <div className="flex flex-1 items-center justify-center gap-3 p-8 text-center text-sm text-ink-muted">
        {t(loading ? 'timeline.loading' : error ? 'viz.loadFailed' : 'viz.heatmap.empty')}
        {error && <button type="button" onClick={() => void reload()} className="text-accent">{t('viz.retry')}</button>}
      </div>
    )
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto bg-surface p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">{t('viz.heatmap.title')}</h2>
          <p className="mt-1 text-xs text-ink-muted">{t('viz.heatmap.description')}</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-ink-muted">
          {t('viz.heatmap.negative')}
          <span className="h-1 w-24 rounded" style={{
            background: `linear-gradient(90deg, ${heatColor(-1, 1)}, ${heatColor(1, 1)})`
          }} />
          {t('viz.heatmap.positive')}
        </div>
      </header>
      {error && <p role="status" className="mt-3 text-xs text-danger">{t('viz.loadFailed')}</p>}
      <div className="my-4 flex flex-wrap gap-2">
        {domains.map(item => (
          <button
            key={item.key}
            type="button"
            aria-pressed={item.key === domain.key}
            onClick={() => { setActiveDomain(item.key); setSelected(undefined) }}
            className={`flex items-center gap-2 rounded border px-3 py-1.5 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${item.key === domain.key
              ? 'border-accent bg-accent/10 text-ink'
              : 'border-line bg-surface-raised text-ink-muted hover:text-ink'}`}
          >
            <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: domainColor(item.key) }} />
            {domainName(item.key)} <span className="tabular-nums">{item.count}</span>
          </button>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 content-start items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(13rem,18rem)]">
        <div className="min-w-0 overflow-auto rounded border border-line bg-surface-raised p-2"
          style={{ height: `min(${48 + maxRows * 42}px, max(144px, 40vh))` }}>
          <div className="grid min-w-max items-center gap-1.5"
            style={{ gridTemplateColumns: `max-content repeat(${months.length}, minmax(52px, 1fr))` }}>
            <span />
            {months.map(month => <span key={month} className="text-center text-xs text-ink-muted">{monthLabel(month)}</span>)}
            {domain.subs.flatMap(sub => [
              <span key={sub} className="px-2 text-right text-xs text-ink-muted">{subLabel(sub)}</span>,
              ...months.map(month => {
                const key = cellKey(domain.key, sub, month)
                const cell = cells.get(key)
                if (!cell) return <span key={key} aria-hidden="true" className="h-9 rounded bg-surface-inset" />
                const select = () => setSelected({ owner: ownerAgentId, key })
                return (
                  <button key={key} type="button" onMouseEnter={select} onFocus={select} onClick={select}
                    aria-label={`${subLabel(sub)} · ${monthLabel(month)} · ${cell.facts.length}`}
                    className="h-9 rounded text-xs font-semibold tabular-nums text-[#101216] hover:outline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                    style={{ background: heatColor(cell.valence, cell.intensity, true) }}>
                    {cell.facts.length}
                  </button>
                )
              })
            ])}
          </div>
        </div>
        <aside className="min-h-24 max-h-[40vh] overflow-auto rounded border border-line bg-surface-raised p-3 text-xs text-ink-muted">
          {detail ? (
            <>
              <h3 className="font-medium text-ink">{monthLabel(detail.month)} · {subLabel(detail.sub)}</h3>
              <p className="my-2">{t('viz.emotionValues', { valence: detail.valence.toFixed(2), intensity: detail.intensity.toFixed(2) })}</p>
              {detail.facts.map(fact => <p key={fact.id} className="break-words border-t border-line py-2">{fact.summary}</p>)}
            </>
          ) : (
            <>
              <h3 className="mb-2 font-medium text-ink">{t('viz.heatmap.distribution')}</h3>
              {domains.map(item => (
                <div key={item.key} className="mb-2 grid grid-cols-[max-content_1fr_2rem] items-center gap-2">
                  {domainName(item.key)}
                  <span className="h-1 overflow-hidden rounded bg-surface-inset">
                    <span className="block h-full" style={{ width: `${100 * item.count / maxCount}%`, background: domainColor(item.key) }} />
                  </span>
                  <span className="text-right tabular-nums">{item.count}</span>
                </div>
              ))}
              <p className="mt-3">{t('viz.heatmap.inspect')}</p>
            </>
          )}
        </aside>
      </div>
    </section>
  )
}
