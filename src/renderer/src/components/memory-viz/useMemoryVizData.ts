// Shared visualization data, scoped to the active conversation agent.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '../../store/appStore'
import type { MemoryFact, Triple } from './types'

type Association = { id: string; fact_id_a: string; fact_id_b: string; association_type: string; strength: number }
type Snapshot = {
  ownerAgentId: string
  facts: MemoryFact[]
  triples: Triple[]
  associations: Association[]
}

const emptyFacts: MemoryFact[] = []
const emptyTriples: Triple[] = []
const emptyAssociations: Association[] = []

function retainEqual<T>(previous: T[], next: T[]): T[] {
  return JSON.stringify(previous) === JSON.stringify(next) ? previous : next
}

export function useMemoryVizData(includeGraph = true) {
  const ownerAgentId = useAppStore((s) => s.activeAgentId) || 'default'
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [failedOwner, setFailedOwner] = useState<string>()
  const request = useRef(0)
  const currentOwner = useRef(ownerAgentId)
  currentOwner.current = ownerAgentId
  const load = useCallback(async () => {
    if (currentOwner.current !== ownerAgentId) return
    const generation = ++request.current
    const opts = { ownerAgentId }
    try {
      const [facts, triples, associations] = await Promise.all([
        window.ackem.memoryList(opts) as Promise<MemoryFact[]>,
        includeGraph ? window.ackem.kgList(opts) as Promise<Triple[]> : emptyTriples,
        includeGraph ? window.ackem.associationList(opts) as Promise<Association[]> : emptyAssociations
      ])
      if (request.current !== generation || currentOwner.current !== ownerAgentId) return
      setSnapshot((previous) => {
        if (previous?.ownerAgentId !== ownerAgentId) return { ownerAgentId, facts, triples, associations }
        const nextFacts = retainEqual(previous.facts, facts)
        const nextTriples = retainEqual(previous.triples, triples)
        const nextAssociations = retainEqual(previous.associations, associations)
        if (nextFacts === previous.facts && nextTriples === previous.triples &&
            nextAssociations === previous.associations) return previous
        return { ownerAgentId, facts: nextFacts, triples: nextTriples, associations: nextAssociations }
      })
      setFailedOwner(undefined)
    } catch {
      if (request.current === generation && currentOwner.current === ownerAgentId) setFailedOwner(ownerAgentId)
    }
  }, [ownerAgentId, includeGraph])

  useEffect(() => {
    void load()
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = window.ackem.onMemoryUpdated?.(() => {
      clearTimeout(timer)
      timer = setTimeout(() => void load(), 150)
    })
    return () => {
      request.current++
      clearTimeout(timer)
      unsubscribe?.()
    }
  }, [load])

  const current = snapshot?.ownerAgentId === ownerAgentId ? snapshot : undefined
  const error = failedOwner === ownerAgentId
  return {
    facts: current?.facts ?? emptyFacts,
    triples: current?.triples ?? emptyTriples,
    associations: current?.associations ?? emptyAssociations,
    loading: !current && !error,
    error,
    ownerAgentId,
    reload: load
  }
}
