import type { CapabilityView } from '../../../shared/capabilities'

/**
 * P3 快速通道：显式命令（如 `/search 天气`）直接命中能力卡片，跳过路由分类模型。
 * 只处理 active、声明了 triggers.explicit 的能力；参数取卡片 input.required 的第一个字段。
 */
export interface ExplicitCapabilityMatch {
  view: CapabilityView
  command: string
  args: Record<string, string>
}

export interface CapabilityListView {
  list(): CapabilityView[]
}

export function matchExplicitCapability(
  rawText: string,
  registry: CapabilityListView | null | undefined
): ExplicitCapabilityMatch | null {
  if (!registry) return null
  const text = rawText.trim()
  if (!text.startsWith('/') && !text.startsWith('@')) return null
  const firstToken = text.split(/\s+/, 1)[0]?.toLowerCase()
  if (!firstToken) return null

  for (const view of registry.list()) {
    if (view.state.status !== 'active') continue
    const explicit = view.descriptor.triggers.explicit ?? []
    const command = explicit.find((item) => item.trim().toLowerCase() === firstToken)
    if (!command) continue
    const rest = text.slice(text.indexOf(firstToken) + firstToken.length).trim()
    const required = Array.isArray(view.descriptor.input?.required)
      ? (view.descriptor.input?.required as unknown[]).filter((item): item is string => typeof item === 'string')
      : []
    // action 型能力（如日程增删改）参数语义复杂，交给路由分类器处理，快速通道不猜
    if (required[0] === 'action') continue
    const args: Record<string, string> = {}
    if (rest && required[0]) args[required[0]] = rest
    return { view, command: command.trim(), args }
  }
  return null
}

/** 快速通道扩展 id：优先旧 manifest id（过渡执行器），否则用能力卡片 id。 */
export function extensionIdForFastPath(view: CapabilityView): string {
  return view.descriptor.runtime?.legacyId ?? view.descriptor.id
}
