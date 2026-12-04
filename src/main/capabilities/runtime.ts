import type { SkillInstance } from '../extensions/skills/types'
import type { PluginInstance } from '../extensions/plugins/types'
import { adaptLegacyExtensions } from './adapters/legacy'
import { CapabilityRegistry } from './registry'

let current: CapabilityRegistry | null = null

export function getCapabilityRegistry(): CapabilityRegistry | null {
  return current
}

export function setCapabilityRegistry(registry: CapabilityRegistry | null): void {
  current = registry
}

/**
 * 启动统一能力注册表：先读磁盘卡片，再注入旧 Skill/Plugin 适配视图。
 * 失败不阻塞应用启动，错误列表可通过 IPC 查看。
 */
export async function bootCapabilityRegistry(input: {
  dataRoot: string
  skills: SkillInstance[]
  plugins: PluginInstance[]
}): Promise<CapabilityRegistry> {
  const registry = new CapabilityRegistry(input.dataRoot)
  const legacyViews = adaptLegacyExtensions(input.skills, input.plugins)
  await registry.boot(legacyViews)
  setCapabilityRegistry(registry)
  return registry
}
