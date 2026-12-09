import { disableCapabilityForExtension } from '../capabilities/runtime'

type PluginUninstaller = {
  plugins: { uninstall(id: string): Promise<{ ok: boolean; error?: string }> }
}

type UpluginRemover = {
  openforu: { removeUplugin(id: string): Promise<{ ok: boolean; error?: string }> }
}

/** 插件卸载成功即禁用对应能力卡：旧审批、新调用、重启后调用均失效。 */
export async function uninstallPluginLifecycle(
  coordinator: PluginUninstaller,
  id: string
): Promise<{ ok: boolean; error?: string }> {
  const result = await coordinator.plugins.uninstall(id)
  if (!result.ok) return result
  const invalidation = await disableCapabilityForExtension(id)
  if (!invalidation.ok) {
    return { ok: false, error: '卸载已完成，但能力失效失败：' + (invalidation.error ?? 'unknown') }
  }
  return result
}

/** OpenForU 插件删除成功即禁用对应能力卡。 */
export async function removeUpluginLifecycle(
  ext: UpluginRemover,
  id: string
): Promise<{ ok: boolean; error?: string }> {
  const result = await ext.openforu.removeUplugin(id)
  if (!result.ok) return result
  const invalidation = await disableCapabilityForExtension(id)
  if (!invalidation.ok) {
    return { ok: false, error: '删除已完成，但能力失效失败：' + (invalidation.error ?? 'unknown') }
  }
  return result
}
