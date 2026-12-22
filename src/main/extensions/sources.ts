import { publishUserExtension } from '../capabilities/runtime'
import { join } from 'node:path'
import { PluginInstallations } from './plugins/installations'
import { SkillInstallations } from './skills/installations'
import { OpenForUSource } from './openforu/loader'
import { CommunityExtensionLoader } from './ecosystem/communityLoader'
import { isCommunityExtensionsOpen } from '../../shared/communityExtensionFeature'
import { createSandboxHostDeps } from './openforu/sandbox/createSandboxHostDeps'
import { registerBuiltinKnowledgePresentation } from './plugins/builtin/knowledge-presentation/register'
import { registerBuiltinDesktopCompanion } from './plugins/builtin/desktop-companion/register'
import { registerBuiltinPlugins } from './plugins/builtin/register-builtin'
import { builtinSkillHandlers } from './skills/builtin/handlers'
import { ensureCoreExtensionsActive } from './ensureCoreExtensions'
import { ARCHIVED_PLUGIN_IDS, ARCHIVED_SKILL_IDS } from '../../shared/archivedExtensions'
import { CapabilityBindings } from '../capabilities/bindings'
import type { EngineSnapshot, ExtensionEvent } from './protocols'
import type { RuntimeContext } from '../context/types'

/** Installation metadata, first-run migration and sandbox lifecycle. No dispatch or execution API. */
export class ExtensionSources {
  readonly bindings: CapabilityBindings
  readonly plugins: PluginInstallations
  readonly skills: SkillInstallations
  readonly openforu: OpenForUSource
  readonly community: CommunityExtensionLoader

  constructor(
    dataRoot: string,
    snapshot: () => EngineSnapshot | null,
    context: (snapshot: EngineSnapshot) => RuntimeContext,
    eventSink: (event: ExtensionEvent) => void
  ) {
    const extDir = join(dataRoot, 'extensions')
    this.bindings = new CapabilityBindings({
      snapshot,
      context,
      emit: eventSink,
      executed: (invocation, handler) => this.skills.recordExecution(invocation, handler),
      phrases: id => this.openforu.getUplugin(id)?.meta?.invocation
    })
    this.plugins = new PluginInstallations(join(extDir, 'plugins'), this.bindings.plugins)
    this.skills = new SkillInstallations(join(extDir, 'skills'), this.bindings.skills)

    const sandboxDeps = createSandboxHostDeps({
      getEngineSnapshot: snapshot,
      emitEvent: eventSink
    })
    this.openforu = new OpenForUSource(dataRoot, this.skills, this.plugins, sandboxDeps, id => {
      const skill = this.skills.get(id)
      const plugin = this.plugins.get(id)
      return publishUserExtension(dataRoot, this.bindings, skill ? [skill] : [], plugin ? [plugin] : [])
    })
    this.community = new CommunityExtensionLoader(dataRoot, this.skills, this.plugins, sandboxDeps)
  }

  /** 启动时加载所有已安装的扩展 */
  async boot(): Promise<void> {
    this.plugins.loadRegistry()
    this.skills.loadRegistry()
    // 清理历史注册表里残留的已封存/下架能力，避免旧条目重新出现在菜单
    for (const id of ARCHIVED_SKILL_IDS) {
      await this.skills.unregister(id).catch(() => {})
    }
    for (const id of ARCHIVED_PLUGIN_IDS) {
      await this.plugins.forgetRegistryEntry(id).catch(() => {})
    }
    await registerBuiltinKnowledgePresentation(this.plugins)
    await registerBuiltinDesktopCompanion(this.plugins)
    await registerBuiltinPlugins(this.plugins)
    for (const id of ['ackem/web-search@0.0.1', 'ackem/emergency-companion@0.0.1']) {
      if (this.skills.get(id)) await this.skills.unregister(id)
    }
    this.skills.bindBuiltins(builtinSkillHandlers)
    await ensureCoreExtensionsActive(this.plugins)

    const ofuResult = await this.openforu.boot()
    if (!ofuResult.ok) {
      console.error('[capability-sources] openforu 启动失败:', ofuResult.error)
    }

    if (isCommunityExtensionsOpen()) {
      const communityResult = await this.community.boot()
      if (!communityResult.ok) {
        console.error('[capability-sources] community 扩展启动失败:', communityResult.error)
      }
    }
  }
}
