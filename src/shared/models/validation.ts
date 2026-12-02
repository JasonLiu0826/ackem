/**
 * 模型草稿的共享校验。
 *
 * 主进程与设置页共用这一份规则，避免两边各写一套导致行为不一致。
 * 纯函数：不读写存储、不依赖宿主。
 */
import {
  MAX_CHAT_MODELS,
  MAX_IMAGE_MODELS,
  MAX_MODELS,
} from './registry'
import type { ModelKind, ModelProfile } from '../reasoning'

export type ModelIssueLevel = 'error' | 'warning'

export type ModelIssueCode =
  | 'label_required'
  | 'model_required'
  | 'base_url_required'
  | 'base_url_invalid'
  | 'slot_limit'
  | 'duplicate_endpoint'
  | 'duplicate_label'

export interface ModelValidationIssue {
  code: ModelIssueCode
  level: ModelIssueLevel
  field?: 'label' | 'model' | 'baseUrl' | 'kind'
}

/** 校验所需的草稿字段。 */
export interface ModelDraftLike {
  id?: string
  kind: ModelKind
  label: string
  baseUrl: string
  model: string
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function normalizedEndpoint(baseUrl: string, model: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '').toLowerCase()}|${model.trim().toLowerCase()}`
}

/**
 * 校验一个模型草稿。
 *
 * - error：必须修复，主进程会拒绝保存
 * - warning：可以保存，界面提示即可（例如重复配置）
 */
export function validateModelDraft(
  draft: ModelDraftLike,
  options: { existing: readonly ModelProfile[]; isNew: boolean }
): ModelValidationIssue[] {
  const issues: ModelValidationIssue[] = []
  const label = draft.label.trim()
  const baseUrl = draft.baseUrl.trim()
  const model = draft.model.trim()

  if (!label) issues.push({ code: 'label_required', level: 'error', field: 'label' })
  if (!model) issues.push({ code: 'model_required', level: 'error', field: 'model' })
  if (!baseUrl) {
    issues.push({ code: 'base_url_required', level: 'error', field: 'baseUrl' })
  } else if (!isHttpUrl(baseUrl)) {
    issues.push({ code: 'base_url_invalid', level: 'error', field: 'baseUrl' })
  }

  if (options.isNew) {
    const chatCount = options.existing.filter((profile) => profile.kind === 'chat').length
    const imageCount = options.existing.filter((profile) => profile.kind === 'image').length
    const total = options.existing.length
    const overKind = draft.kind === 'chat' ? chatCount >= MAX_CHAT_MODELS : imageCount >= MAX_IMAGE_MODELS
    if (overKind || total >= MAX_MODELS) {
      issues.push({ code: 'slot_limit', level: 'error', field: 'kind' })
    }
  }

  const others = options.existing.filter((profile) => profile.id !== draft.id)
  if (baseUrl && model) {
    const endpoint = normalizedEndpoint(baseUrl, model)
    const duplicated = others.some((profile) => normalizedEndpoint(profile.baseUrl, profile.model) === endpoint)
    if (duplicated) {
      issues.push({ code: 'duplicate_endpoint', level: 'warning', field: 'model' })
    }
  }
  if (label) {
    const sameName = others.some((profile) => profile.label.trim().toLowerCase() === label.toLowerCase())
    if (sameName) issues.push({ code: 'duplicate_label', level: 'warning', field: 'label' })
  }

  return issues
}

/** 是否有阻断保存的问题。 */
export function hasBlockingIssue(issues: readonly ModelValidationIssue[]): boolean {
  return issues.some((issue) => issue.level === 'error')
}

/** 只保留阻断项，方便主进程快速判断。 */
export function blockingIssues(issues: readonly ModelValidationIssue[]): ModelValidationIssue[] {
  return issues.filter((issue) => issue.level === 'error')
}
