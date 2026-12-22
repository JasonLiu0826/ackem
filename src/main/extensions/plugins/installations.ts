// Plugin installation records and lifecycle only. Hooks are bound in CapabilityBindings.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineSnapshot, ExtensionOpResult } from '../protocols'
import type { ExtensionLifecycleHooks } from '../protocols'
import type {
  PluginManifest,
  PluginInstance,
  PluginPermission
} from './types'
import { CORE_EXTENSION_DEACTIVATE_ERROR, isCorePlugin } from '../../../shared/coreExtensions'
import { kvGet, kvSet } from '../../db/repos/kv'
import { getDatabase } from '../../db/database'

const PLUGINS_REGISTRY_KV_NS = 'extensions.plugins.registry'
const PLUGINS_REGISTRY_KV_KEY = 'entries'

export class PluginInstallations {
  private plugins = new Map<string, PluginInstance>()
  private pluginsDir: string
  private engineSnapshot: EngineSnapshot | null = null

  constructor(pluginsDir: string, private readonly bindings = new Map<string, PluginInstance>()) {
    this.pluginsDir = pluginsDir
    mkdirSync(pluginsDir, { recursive: true })
  }

  async registerBuiltin(
    manifest: PluginManifest,
    hooks: ExtensionLifecycleHooks = {},
    grantedPermissions?: PluginPermission[]
  ): Promise<ExtensionOpResult> {
    if (this.plugins.has(manifest.id)) {
      const existing = this.plugins.get(manifest.id)!
      // 用户 uplugin 重载须整表替换 hooks（inject ↔ worker）；官方内置仍合并
      existing.manifest = manifest
      this.bindings.set(manifest.id, existing)
      existing.hooks = manifest.id.startsWith('u/')
        ? hooks
        : { ...existing.hooks, ...hooks }
      if (existing.status === 'planned') {
        existing.status = 'installed'
      }
      // 用户 uplugin 扫描/重载后 hooks 已恢复，清除历史 worker 崩溃等 error 残留
      if (
        manifest.id.startsWith('u/') &&
        Object.keys(hooks).length > 0 &&
        existing.status === 'error'
      ) {
        existing.status = 'installed'
        existing.lastError = undefined
      }
      if (grantedPermissions?.length) {
        existing.grantedPermissions = grantedPermissions
      }
      this.persistRegistry()
      return { ok: true }
    }

    const granted =
      grantedPermissions ?? manifest.fallbackPermissions ?? manifest.permissions ?? ['readonly']
    const instance: PluginInstance = {
      manifest,
      status: 'installed',
      installedAt: new Date().toISOString(),
      grantedPermissions: granted,
      hooks
    }
    this.bindings.set(manifest.id, instance)
    this.plugins.set(manifest.id, instance)
    this.persistRegistry()
    return { ok: true }
  }

  isRunnable(id: string): boolean {
    const instance = this.plugins.get(id)
    if (!instance) return false
    if (instance.status === 'planned' || instance.status === 'deprecated') return false
    return Object.keys(instance.hooks).length > 0
  }

  // ═══════════════════════════════════════════════════════════
  // 激活/禁用/卸载
  // ═══════════════════════════════════════════════════════════

  /** 激活插件 */
  async activate(id: string): Promise<ExtensionOpResult> {
    const instance = this.plugins.get(id)
    if (!instance) return { ok: false, error: `插件 '${id}' 未安装` }
    if (instance.status === 'planned') {
      return { ok: false, error: '该插件尚在规划中，尚未实装' }
    }
    if (instance.status === 'deprecated') {
      return { ok: false, error: '该插件已下线，无法启用' }
    }
    if (Object.keys(instance.hooks).length === 0) {
      return { ok: false, error: '该插件尚无运行时实现' }
    }

    try {
      if (instance.hooks.onLoad && this.engineSnapshot) {
        const result = await instance.hooks.onLoad(this.engineSnapshot)
        if (!result.ok) return result
      }
      instance.status = 'active'
      instance.lastActiveAt = new Date().toISOString()
      instance.lastError = undefined
      this.persistRegistry()
      return { ok: true }
    } catch (err) {
      instance.status = 'error'
      instance.lastError = String(err)
      return { ok: false, error: String(err) }
    }
  }

  /** 禁用插件 */
  async deactivate(id: string): Promise<ExtensionOpResult> {
    const instance = this.plugins.get(id)
    if (!instance) return { ok: false, error: `插件 '${id}' 未安装` }

    if (isCorePlugin(id)) {
      return { ok: false, error: CORE_EXTENSION_DEACTIVATE_ERROR }
    }

    try {
      if (instance.hooks.onUnload) {
        await instance.hooks.onUnload()
      }
      instance.status = 'disabled'
      this.persistRegistry()
      return { ok: true }
    } catch (err) {
      instance.status = 'error'
      instance.lastError = String(err)
      return { ok: false, error: String(err) }
    }
  }

  /** 卸载插件（删除文件） */
  async uninstall(id: string): Promise<ExtensionOpResult> {
    const instance = this.plugins.get(id)
    if (!instance) return { ok: false, error: `插件 '${id}' 未安装` }

    // 先禁用
    if (instance.status === 'active') {
      const deactivateResult = await this.deactivate(id)
      if (!deactivateResult.ok) return deactivateResult
    }

    // 删除文件
    const pluginDir = join(this.pluginsDir, this.sanitizeDirName(id))
    try { rmSync(pluginDir, { recursive: true, force: true }) } catch { /* */ }

    this.bindings.delete(id)
    this.plugins.delete(id)
    this.persistRegistry()
    return { ok: true }
  }

  /** 仅从注册表移除（OpenForU u/ 扩展删盘由 loader 负责） */
  async forgetRegistryEntry(id: string): Promise<ExtensionOpResult> {
    const instance = this.plugins.get(id)
    if (!instance) return { ok: true }
    if (instance.status === 'active') {
      await this.deactivate(id).catch(() => {})
    }
    this.bindings.delete(id)
    this.plugins.delete(id)
    this.persistRegistry()
    return { ok: true }
  }

  // ═══════════════════════════════════════════════════════════
  // 查询
  // ═══════════════════════════════════════════════════════════

  /** 列出所有已安装插件 */
  listInstalled(): PluginInstance[] {
    return Array.from(this.plugins.values())
  }

  get(id: string): PluginInstance | undefined {
    return this.plugins.get(id)
  }

  getPluginDir(pluginId: string): string {
    return join(this.pluginsDir, this.sanitizeDirName(pluginId))
  }

  /** Snapshot cache for onLoad only. */
  updateEngineSnapshot(snapshot: EngineSnapshot): void {
    this.engineSnapshot = snapshot
  }

  private persistRegistry(): void {
    const registryPath = join(this.pluginsDir, '_registry.json')
    const data = Array.from(this.plugins.entries()).map(([id, instance]) => ({
      id,
      manifest: instance.manifest,
      status: instance.status,
      installedAt: instance.installedAt,
      lastActiveAt: instance.lastActiveAt,
      lastError: instance.lastError,
      grantedPermissions: instance.grantedPermissions
    }))
    const body = JSON.stringify(data, null, 2)
    writeFileSync(registryPath, body, 'utf-8')
    const dataRoot = join(this.pluginsDir, '..', '..')
    if (getDatabase(dataRoot)) {
      kvSet(dataRoot, PLUGINS_REGISTRY_KV_NS, PLUGINS_REGISTRY_KV_KEY, body)
    }
  }

  /** 从磁盘恢复注册表 */
  loadRegistry(): void {
    const registryPath = join(this.pluginsDir, '_registry.json')
    const dataRoot = join(this.pluginsDir, '..', '..')
    if (getDatabase(dataRoot)) {
      const blob = kvGet(dataRoot, PLUGINS_REGISTRY_KV_NS, PLUGINS_REGISTRY_KV_KEY)
      if (blob) {
        try {
          const data = JSON.parse(blob)
          for (const entry of data) {
            this.plugins.set(entry.id, {
              manifest: entry.manifest,
              status: entry.status,
              installedAt: entry.installedAt,
              lastActiveAt: entry.lastActiveAt,
              lastError: entry.lastError,
              grantedPermissions: entry.grantedPermissions,
              hooks: {}
            })
          }
          return
        } catch {
          /* fall through */
        }
      }
    }
    if (!existsSync(registryPath)) return

    try {
      const data = JSON.parse(readFileSync(registryPath, 'utf-8'))
      for (const entry of data) {
        this.plugins.set(entry.id, {
          manifest: entry.manifest,
          status: entry.status,
          installedAt: entry.installedAt,
          lastActiveAt: entry.lastActiveAt,
          lastError: entry.lastError,
          grantedPermissions: entry.grantedPermissions,
          hooks: {}
        })
      }
      if (getDatabase(dataRoot)) {
        kvSet(dataRoot, PLUGINS_REGISTRY_KV_NS, PLUGINS_REGISTRY_KV_KEY, readFileSync(registryPath, 'utf-8'))
      }
    } catch {
      // registry 损坏，从文件系统恢复
      this.recoverFromFilesystem()
    }
  }

  private recoverFromFilesystem(): void {
    if (!existsSync(this.pluginsDir)) return
    const entries = readdirSync(this.pluginsDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const manifestPath = join(this.pluginsDir, entry.name, 'manifest.json')
      if (!existsSync(manifestPath)) continue
      try {
        const manifest: PluginManifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
        this.plugins.set(manifest.id, {
          manifest,
          status: 'installed',
          installedAt: new Date().toISOString(),
          grantedPermissions: ['readonly'],
          hooks: {}
        })
      } catch { /* 跳过损坏的插件 */ }
    }
    this.persistRegistry()
  }

  private sanitizeDirName(id: string): string {
    return id.replace(/[^a-zA-Z0-9_@.-]/g, '_').slice(0, 128)
  }
}
