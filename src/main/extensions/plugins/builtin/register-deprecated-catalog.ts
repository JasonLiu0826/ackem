// 已下线 Plugin 占位注册表
// 当前无下线项；封存记录见 _design/能力封存清单-2026-12-04.md
import type { PluginRegistry } from '../registry'

const DEPRECATED_PLUGIN_MANIFESTS_RAW: ReadonlyArray<never> = []

export const CATALOG_DEPRECATED_PLUGIN_MANIFESTS = DEPRECATED_PLUGIN_MANIFESTS_RAW
export const CATALOG_DEPRECATED_PLUGIN_IDS: readonly string[] = []

/** 下线项已封存，暂无需要登记的 deprecated Plugin */
export async function registerPluginCatalogDeprecated(_registry: PluginRegistry): Promise<void> {
  void _registry
}
