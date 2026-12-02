/**
 * 内核运行时同步适配器：把选中的模型写成 AckemCode 的 settings.standalone.json。
 *
 * 真正的进程重启由 ackemcode/ensureDaemon 负责；这里只保证配置写对。
 */
import type { ModelProfile } from '../../../shared/reasoning'
import { writeKernelStandalone } from '../../ackemcode/syncRuntimeLlm'
import type { KernelRuntimeSync } from '../ports'

export class AckemCodeKernelSync implements KernelRuntimeSync {
  constructor(private readonly resolveCodeRoot: () => string | undefined) {}

  async apply(
    profile: ModelProfile | null,
    apiKey: string | null
  ): Promise<{ ok: boolean; error?: string }> {
    if (!profile) return { ok: true }
    if (!apiKey) return { ok: false, error: '该模型缺少可用密钥' }
    const codeRoot = this.resolveCodeRoot()
    if (!codeRoot) return { ok: false, error: 'AckemCode 运行时不可用' }
    try {
      writeKernelStandalone(codeRoot, {
        apiBaseUrl: profile.baseUrl,
        apiKey,
        model: profile.model,
      })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async status(): Promise<'synced' | 'pending' | 'unsupported'> {
    return this.resolveCodeRoot() ? 'synced' : 'unsupported'
  }
}

/** 测试或无运行时场景。 */
export class NoopKernelSync implements KernelRuntimeSync {
  applied: { profile: ModelProfile | null; apiKey: string | null } | null = null

  async apply(
    profile: ModelProfile | null,
    apiKey: string | null
  ): Promise<{ ok: boolean; error?: string }> {
    this.applied = { profile, apiKey }
    return { ok: true }
  }

  async status(): Promise<'synced' | 'pending' | 'unsupported'> {
    return 'unsupported'
  }
}
