import { syncCompanionSkinOnPluginActivate, syncCompanionSkinOnPluginDeactivate } from '../extensions/plugins/companionSkin'
import { getCapabilityRegistry } from './runtime'
import { getExtensionsCoordinator } from '../extensions/runtime'
import { isUserExtensionId } from '../../shared/openforuExtensions'
import { isCorePlugin } from '../../shared/coreExtensions'
import type { CapabilityView } from '../../shared/capabilities'

type Target = 'active' | 'disabled' | 'suspended'
type Outcome = { ok: true; view: CapabilityView } | { ok: false; error: string }
const busy = new Set<string>()

/** Settings and user extensions share this transition. Close the gate before unloading.
 * Loading a Worker still belongs to OpenForU, including its permission checks.
 */
export async function changeCapabilityStatus(ref: string, target: Target): Promise<Outcome> {
  const registry = getCapabilityRegistry()
  const view = registry?.get(ref)
  if (!view || !registry) return { ok: false, error: '能力不可用，请刷新或重启后重试' }
  const id = view.descriptor.id
  if (busy.has(id)) return { ok: false, error: '正在切换能力状态' }
  busy.add(id)
  try {
    const alias = view.descriptor.runtime?.legacyId
    const host = getExtensionsCoordinator()
    if (target === 'active' && alias && host && isUserExtensionId(alias)
      && !host.openforu.getUskil(alias) && !host.openforu.getUplugin(alias)) {
      return { ok: false, error: '扩展已移除，请重新安装' }
    }
    const plugin = alias && host?.bindings.plugins.get(alias)
    const userSkill = alias && isUserExtensionId(alias) && host?.openforu.getUskil(alias)
    const setLoaded = async (active: boolean) => {
      if (alias && host && userSkill) {
        return active ? host.openforu.activateUskil(alias) : host.openforu.deactivateUskil(alias)
      }
      if (!alias || !plugin || !host || isCorePlugin(alias)) return { ok: true }
      if (isUserExtensionId(alias)) {
        return active ? host.openforu.activateUplugin(alias) : host.openforu.deactivateUplugin(alias)
      }
      return active ? host.plugins.activate(alias) : host.plugins.deactivate(alias)
    }
    const instance = plugin || userSkill
    const needsLoad = target === 'active' && instance && instance.status !== 'active'
    if (needsLoad) {
      const loaded = await setLoaded(true)
      if (!loaded.ok) return { ok: false, error: loaded.error ?? '插件加载失败' }
    }
    // Re-enabling a capability must not undo a user's permission revocation.
    const result = target === 'active'
      ? await registry.resume(id)
      : target === 'suspended' ? await registry.suspend(id) : await registry.disable(id)
    if ('error' in result) {
      if (needsLoad) await setLoaded(false)
      return { ok: false, error: result.error }
    }
    if (target !== 'active' && instance && instance.status === 'active') {
      const unloaded = await setLoaded(false)
      if (!unloaded.ok) return { ok: false, error: unloaded.error ?? '已阻止执行，但插件卸载失败' }
    }
    if (host && alias && plugin) {
      if (target === 'active') syncCompanionSkinOnPluginActivate(alias, host.plugins)
      else syncCompanionSkinOnPluginDeactivate(alias)
    }
    return { ok: true, view: result }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  } finally {
    busy.delete(id)
  }
}

export function extensionStatus<T extends string>(id: string, installed: T): T | 'disabled' | 'active' {
  const view = getCapabilityRegistry()?.get(id)
  if (installed === 'error' || installed === 'deprecated' || installed === 'planned') return installed
  return view?.state.status === 'active' ? 'active' : 'disabled'
}
