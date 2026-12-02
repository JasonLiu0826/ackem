/**
 * 模型注册系统的端口定义。
 *
 * 三个外部资源各自藏在接口后面：凭证、持久化、内核运行时。
 * 领域服务只依赖这些接口，适配器实现放在 adapters/。
 */
import type { ModelProfile } from '../../shared/reasoning'

/** 密钥存储。明文只在主进程内出现。 */
export interface CredentialStore {
  has(id: string): Promise<boolean>
  resolve(id: string): Promise<string | null>
  save(id: string, secret: string): Promise<void>
  remove(id: string): Promise<void>
  /** 用于界面回显的掩码；没有凭证返回 null。 */
  mask(id: string): Promise<string | null>
}

/** 模型定义与选择的持久化。 */
export interface ModelRepository {
  load(): Promise<{
    profiles: ModelProfile[]
    activeChatModelId?: string
    workbenchModelId?: string
  }>
  save(state: {
    profiles: ModelProfile[]
    activeChatModelId?: string
    workbenchModelId?: string
  }): Promise<void>
}

/** 工作页内核运行时的模型同步。 */
export interface KernelRuntimeSync {
  apply(
    profile: ModelProfile | null,
    apiKey: string | null
  ): Promise<{ ok: boolean; error?: string }>
  status(): Promise<'synced' | 'pending' | 'unsupported'>
}
