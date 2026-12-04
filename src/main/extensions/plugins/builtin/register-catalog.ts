// 规划中 Plugin 占位注册表
// 当前无规划项；封存记录见 _design/能力封存清单-2026-12-04.md
import type { PluginRegistry } from '../registry'

const PLACEHOLDER_PLUGIN_MANIFESTS_RAW: ReadonlyArray<never> = []

export const CATALOG_PLANNED_PLUGIN_MANIFESTS = PLACEHOLDER_PLUGIN_MANIFESTS_RAW
export const CATALOG_PLANNED_PLUGIN_IDS: readonly string[] = []
export const PLACEHOLDER_PLUGIN_IDS: readonly string[] = []

/** 规划项已封存，暂无需要注册的占位 Plugin */
export async function registerPluginCatalogPlaceholders(_registry: PluginRegistry): Promise<void> {
  void _registry
}
