/**
 * 模型注册的应用服务：CRUD、槽位、选择回退、连接测试、内核同步。
 *
 * 只依赖端口接口，不接触文件与 Electron API，因此可以用内存适配器完整测试。
 */
import type { ModelProfile } from '../../shared/reasoning'
import {
  MAX_CHAT_MODELS,
  MAX_IMAGE_MODELS,
  MAX_MODELS,
  hasBlockingIssue,
  normalizeModelProfile,
  normalizeModelProfiles,
  validateModelDraft,
} from '../../shared/models'
import type {
  IpcResult,
  ModelDefaultScope,
  ModelErrorCode,
  ModelProfileDto,
  ModelTestInput,
  ModelTestResult,
  ModelUpsertInput,
  ModelsSnapshot,
} from '../../shared/models'
import type { CredentialStore, KernelRuntimeSync, ModelRepository } from './ports'
import { probeModelEndpoint, type ProbeInput } from './adapters/connectionTest'

export class ModelServiceError extends Error {
  constructor(
    public readonly code: ModelErrorCode,
    message?: string
  ) {
    super(message ?? code)
    this.name = 'ModelServiceError'
  }
}

export interface ModelRegistryDeps {
  repository: ModelRepository
  credentials: CredentialStore
  kernel: KernelRuntimeSync
  /** 旧版全局密钥：作为没有单独凭证的模型的回退。 */
  fallbackApiKey: () => string
  probe?: (input: ProbeInput) => Promise<ModelTestResult>
  makeCredentialId?: (profileId: string) => string
  makeId?: () => string
}

function defaultId(): string {
  const cryptoApi = globalThis.crypto
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID()
  return `model-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export class ModelRegistryService {
  private readonly probe: (input: ProbeInput) => Promise<ModelTestResult>
  private readonly makeId: () => string
  private readonly makeCredentialId: (profileId: string) => string

  constructor(private readonly deps: ModelRegistryDeps) {
    this.probe = deps.probe ?? probeModelEndpoint
    this.makeId = deps.makeId ?? defaultId
    this.makeCredentialId = deps.makeCredentialId ?? ((profileId) => `cred-${profileId}`)
  }

  async list(): Promise<ModelsSnapshot> {
    return this.snapshot()
  }

  async upsert(input: ModelUpsertInput): Promise<ModelsSnapshot> {
    const state = await this.load()
    const existing = state.profiles
    const isNew = !input.profile.id || !existing.some((profile) => profile.id === input.profile.id)

    const draft = normalizeModelProfile({
      ...input.profile,
      id: input.profile.id ?? this.makeId(),
    })
    if (!draft) throw new ModelServiceError('invalid_input', '模型信息不完整')

    const issues = validateModelDraft(draft, { existing, isNew })
    if (hasBlockingIssue(issues)) {
      const first = issues.find((issue) => issue.level === 'error')
      throw new ModelServiceError(
        first?.code === 'slot_limit' ? 'slot_limit' : 'invalid_input',
        first?.code ?? 'invalid_input'
      )
    }

    const apiKey = input.apiKey?.trim()
    if (apiKey) {
      const credentialId = draft.credentialId ?? this.makeCredentialId(draft.id)
      try {
        await this.deps.credentials.save(credentialId, apiKey)
      } catch (error) {
        throw new ModelServiceError(
          'credential_unavailable',
          error instanceof Error ? error.message : 'credential_save_failed'
        )
      }
      draft.credentialId = credentialId
    }

    const profiles = normalizeModelProfiles(
      isNew ? [...existing, draft] : existing.map((profile) => (profile.id === draft.id ? draft : profile))
    )
    if (isNew && profiles.length === existing.length) {
      throw new ModelServiceError('slot_limit', 'slot_limit')
    }

    const next = this.reconcileSelections({
      profiles,
      activeChatModelId: state.activeChatModelId,
      workbenchModelId: state.workbenchModelId,
    })
    await this.deps.repository.save(next)
    await this.syncKernelIfNeeded(next, draft.id)
    return this.snapshot()
  }

  async remove(id: string): Promise<ModelsSnapshot> {
    const state = await this.load()
    const target = state.profiles.find((profile) => profile.id === id)
    if (!target) throw new ModelServiceError('not_found', 'not_found')

    const profiles = state.profiles.filter((profile) => profile.id !== id)
    const stillReferenced = profiles.some((profile) => profile.credentialId === target.credentialId)
    if (target.credentialId && !stillReferenced) {
      try {
        await this.deps.credentials.remove(target.credentialId)
      } catch {
        /* 凭证清理失败不影响模型删除 */
      }
    }

    const next = this.reconcileSelections({
      profiles,
      activeChatModelId: state.activeChatModelId,
      workbenchModelId: state.workbenchModelId,
    })
    await this.deps.repository.save(next)
    if (state.workbenchModelId === id) await this.syncKernelIfNeeded(next, null)
    return this.snapshot()
  }

  async setDefault(scope: ModelDefaultScope, id: string): Promise<ModelsSnapshot> {
    const state = await this.load()
    const target = state.profiles.find((profile) => profile.id === id)
    if (!target) throw new ModelServiceError('not_found', 'not_found')
    if (scope === 'chat' && target.kind !== 'chat') {
      throw new ModelServiceError('invalid_input', 'not_a_chat_model')
    }

    const next = {
      ...state,
      activeChatModelId: scope === 'chat' ? id : state.activeChatModelId,
      workbenchModelId: scope === 'workbench' ? id : state.workbenchModelId,
    }
    await this.deps.repository.save(next)
    if (scope === 'workbench') await this.syncKernelIfNeeded(next, id)
    return this.snapshot()
  }

  async test(input: ModelTestInput): Promise<IpcResult<ModelTestResult>> {
    try {
      const state = await this.load()
      const profile = input.id ? state.profiles.find((item) => item.id === input.id) : undefined
      if (input.id && !profile) {
        return { ok: false, code: 'not_found', message: 'not_found' }
      }
      const baseUrl = input.baseUrl?.trim() || profile?.baseUrl || ''
      const storedKey = profile?.credentialId
        ? await this.deps.credentials.resolve(profile.credentialId)
        : null
      const apiKey = input.apiKey?.trim() || storedKey || this.deps.fallbackApiKey()
      const result = await this.probe({
        baseUrl,
        apiKey: apiKey ?? '',
        model: input.model?.trim() || profile?.model,
        style: profile?.reasoning.style,
      })
      return { ok: true, data: result }
    } catch (error) {
      return {
        ok: false,
        code: 'internal',
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }

  private async load(): Promise<{
    profiles: ModelProfile[]
    activeChatModelId?: string
    workbenchModelId?: string
  }> {
    const state = await this.deps.repository.load()
    return { ...state, profiles: normalizeModelProfiles(state.profiles) }
  }

  private reconcileSelections(state: {
    profiles: ModelProfile[]
    activeChatModelId?: string
    workbenchModelId?: string
  }): typeof state {
    const chat = state.profiles.filter((profile) => profile.kind === 'chat')
    const activeChatModelId = state.activeChatModelId && chat.some((profile) => profile.id === state.activeChatModelId)
      ? state.activeChatModelId
      : chat[0]?.id
    const workbench = state.profiles.find((profile) => profile.kind === 'chat' && profile.id === state.workbenchModelId)
    return { profiles: state.profiles, activeChatModelId, workbenchModelId: workbench?.id }
  }

  private async syncKernelIfNeeded(
    state: { profiles: ModelProfile[]; workbenchModelId?: string },
    changedId: string | null
  ): Promise<void> {
    if (!state.workbenchModelId) return
    if (changedId !== null && changedId !== state.workbenchModelId) return
    const profile = state.profiles.find((item) => item.id === state.workbenchModelId) ?? null
    if (!profile) return
    const apiKey =
      (profile.credentialId ? await this.deps.credentials.resolve(profile.credentialId) : null) ||
      this.deps.fallbackApiKey()
    try {
      await this.deps.kernel.apply(profile, apiKey || null)
    } catch {
      /* 内核不可用时不影响模型保存；任务启动前会再次检查 */
    }
  }

  private async snapshot(): Promise<ModelsSnapshot> {
    const state = await this.load()
    const fallback = this.deps.fallbackApiKey()
    const profiles: ModelProfileDto[] = []
    for (const profile of state.profiles) {
      const hasKey = profile.credentialId
        ? await this.deps.credentials.has(profile.credentialId)
        : Boolean(fallback)
      const keyMask = profile.credentialId
        ? await this.deps.credentials.mask(profile.credentialId)
        : fallback
          ? '全局密钥'
          : null
      profiles.push({ ...profile, hasKey, keyMask })
    }
    return {
      profiles,
      activeChatModelId: state.activeChatModelId,
      workbenchModelId: state.workbenchModelId,
      limits: { chat: MAX_CHAT_MODELS, image: MAX_IMAGE_MODELS, total: MAX_MODELS },
    }
  }
}
