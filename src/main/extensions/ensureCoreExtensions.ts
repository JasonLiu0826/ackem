import {
  CORE_PLUGIN_IDS
} from '../../shared/coreExtensions'
import type { PluginInstallations } from './plugins/installations'

/** 启动时确保基础能力处于 active */
export async function ensureCoreExtensionsActive(
  plugins: PluginInstallations
): Promise<void> {
  for (const id of CORE_PLUGIN_IDS) {
    const instance = plugins.get(id)
    if (instance && instance.status !== 'active') {
      await plugins.activate(id)
    }
  }
}
