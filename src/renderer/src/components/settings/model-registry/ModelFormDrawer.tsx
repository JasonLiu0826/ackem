/**
 * 模型编辑抽屉：纯表单，不负责持久化。
 *
 * 校验复用 shared/models/validation，与主进程保持同一套规则。
 */
import { useEffect, useMemo, useState } from 'react'

import {
  capabilityForStyle,
  type EffortLevel,
  type ModelKind,
  type ModelProfile,
  type ReasoningStyle,
} from '../../../../../shared/reasoning'
import {
  hasBlockingIssue,
  validateModelDraft,
  type ModelValidationIssue,
} from '../../../../../shared/models'

const STYLE_OPTIONS: Array<{ value: ReasoningStyle; label: string }> = [
  { value: 'deepseek', label: 'DeepSeek（低 / 高 / 最高）' },
  { value: 'openai', label: 'OpenAI 兼容（低 / 中 / 高 / 最高）' },
  { value: 'qwen', label: 'Qwen / DashScope' },
  { value: 'kimi', label: 'Kimi' },
  { value: 'glm', label: 'GLM（不可关闭）' },
  { value: 'anthropic', label: 'Anthropic（预算制）' },
  { value: 'gemini', label: 'Gemini（不可关闭）' },
  { value: 'none', label: '不支持思考' },
]

const LEVEL_ORDER: EffortLevel[] = ['low', 'medium', 'high', 'max']
const LEVEL_LABEL: Record<EffortLevel, string> = { low: '低', medium: '中', high: '高', max: '最高' }
const ISSUE_TEXT: Record<string, string> = {
  label_required: '请填写名称',
  model_required: '请填写模型 ID',
  base_url_required: '请填写接口地址',
  base_url_invalid: '接口地址必须是 http(s)',
  slot_limit: '槽位已满',
  duplicate_endpoint: '已存在相同地址与模型 ID 的配置',
  duplicate_label: '已有同名模型',
}

export interface ModelFormValue {
  id?: string
  kind: ModelKind
  label: string
  model: string
  baseUrl: string
  style: ReasoningStyle
  levels: EffortLevel[]
  canDisable: boolean
}

export function buildFormValue(profile?: ModelProfile, kind: ModelKind = 'chat'): ModelFormValue {
  if (!profile) {
    const preset = capabilityForStyle(kind === 'image' ? 'none' : 'deepseek')
    return {
      kind,
      label: '',
      model: '',
      baseUrl: '',
      style: preset.style,
      levels: [...preset.levels],
      canDisable: preset.canDisable,
    }
  }
  return {
    id: profile.id,
    kind: profile.kind,
    label: profile.label,
    model: profile.model,
    baseUrl: profile.baseUrl,
    style: profile.reasoning.style,
    levels: [...profile.reasoning.levels],
    canDisable: profile.reasoning.canDisable,
  }
}

export interface ModelFormDrawerProps {
  open: boolean
  initial: ModelFormValue
  existing: readonly ModelProfile[]
  onClose: () => void
  onSave: (value: ModelFormValue, apiKey?: string) => Promise<{ ok: boolean; message?: string }>
  onTest: (input: { baseUrl: string; apiKey: string; model: string }) => Promise<{ ok: boolean; latencyMs?: number; message?: string; nativeSearch?: 'supported' | 'unsupported' | 'unknown' }>
}

function nativeSearchHint(status?: 'supported' | 'unsupported' | 'unknown'): string {
  if (status === 'supported') return ' · 原生搜索：支持'
  if (status === 'unsupported') return ' · 原生搜索：不支持'
  if (status === 'unknown') return ' · 原生搜索：未探测'
  return ''
}

export function ModelFormDrawer(props: ModelFormDrawerProps): JSX.Element | null {
  const [form, setForm] = useState<ModelFormValue>(props.initial)
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  // 打开时重置表单
  useEffect(() => {
    if (!props.open) return
    setForm(props.initial)
    setApiKey('')
    setTestResult(null)
    setSaveError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open, props.initial.id])

  const issues: ModelValidationIssue[] = useMemo(
    () =>
      validateModelDraft(form, {
        existing: props.existing,
        isNew: !form.id,
      }),
    [form, props.existing]
  )
  const blocking = hasBlockingIssue(issues)

  if (!props.open) return null

  const patch = (next: Partial<ModelFormValue>): void => setForm((current) => ({ ...current, ...next }))

  const chooseStyle = (style: ReasoningStyle): void => {
    const preset = capabilityForStyle(style)
    patch({ style, levels: [...preset.levels], canDisable: preset.canDisable })
  }

  const toggleLevel = (level: EffortLevel): void => {
    patch({
      levels: form.levels.includes(level)
        ? form.levels.filter((item) => item !== level)
        : LEVEL_ORDER.filter((item) => item === level || form.levels.includes(item)),
    })
  }

  const save = async (): Promise<void> => {
    if (blocking) return
    setSaving(true)
    setSaveError(null)
    const result = await props.onSave(form, apiKey.trim() || undefined)
    setSaving(false)
    if (!result.ok) {
      setSaveError(result.message ?? '保存失败')
      return
    }
    props.onClose()
  }

  const test = async (): Promise<void> => {
    setTesting(true)
    setTestResult(null)
    const result = await props.onTest({
      baseUrl: form.baseUrl,
      apiKey: apiKey.trim(),
      model: form.model,
    })
    setTesting(false)
    setTestResult(
      result.ok
        ? { ok: true, text: `连接正常${result.latencyMs ? ` · ${result.latencyMs}ms` : ''}${nativeSearchHint(result.nativeSearch)}` }
        : { ok: false, text: result.message ?? '连接失败' }
    )
  }

  const errors = issues.filter((issue) => issue.level === 'error')
  const warnings = issues.filter((issue) => issue.level === 'warning')

  return (
    <div className="mreg-drawer">
      <header className="mreg-drawer-head">
        <h2>{form.id ? '编辑模型' : form.kind === 'image' ? '添加图片模型' : '添加文本模型'}</h2>
        <button type="button" className="mreg-btn mreg-btn--ghost" onClick={props.onClose}>
          关闭
        </button>
      </header>

      <div className="mreg-drawer-body">
        <section className="mreg-field-group">
          <h4>基本信息</h4>
          <label className="mreg-field">
            <span>名称</span>
            <input value={form.label} onChange={(event) => patch({ label: event.target.value })} placeholder="DeepSeek V4 Flash" />
          </label>
          <label className="mreg-field">
            <span>模型 ID</span>
            <input className="mono" value={form.model} onChange={(event) => patch({ model: event.target.value })} placeholder="deepseek-v4-flash" />
          </label>
        </section>

        <section className="mreg-field-group">
          <h4>连接与凭证</h4>
          <label className="mreg-field">
            <span>接口地址</span>
            <input className="mono" value={form.baseUrl} onChange={(event) => patch({ baseUrl: event.target.value })} placeholder="https://api.deepseek.com/v1" />
          </label>
          <label className="mreg-field">
            <span>API Key</span>
            <div className="mreg-key-row">
              <input
                type="password"
                className="mono"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={form.id ? '留空表示不修改已保存的密钥' : 'sk-…'}
              />
              <button type="button" className="mreg-btn" disabled={testing} onClick={() => void test()}>
                {testing ? '测试中…' : '测试连接'}
              </button>
            </div>
            {testResult ? (
              <span className={`mreg-hint ${testResult.ok ? 'is-ok' : 'is-error'}`}>{testResult.text}</span>
            ) : null}
          </label>
        </section>

        <section className="mreg-field-group">
          <h4>推理能力</h4>
          <label className="mreg-field">
            <span>厂商风格</span>
            <select value={form.style} onChange={(event) => chooseStyle(event.target.value as ReasoningStyle)}>
              {STYLE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <div className="mreg-field">
            <span>支持档位</span>
            <div className="mreg-levels">
              {LEVEL_ORDER.map((level) => (
                <button
                  key={level}
                  type="button"
                  className={form.levels.includes(level) ? 'is-on' : ''}
                  onClick={() => toggleLevel(level)}
                >
                  {LEVEL_LABEL[level]}
                </button>
              ))}
            </div>
          </div>
          <label className="mreg-check">
            <input
              type="checkbox"
              checked={form.canDisable}
              onChange={(event) => patch({ canDisable: event.target.checked })}
            />
            允许关闭深度思考
          </label>
        </section>

        {errors.length > 0 ? (
          <div className="mreg-issues is-error">
            {errors.map((issue) => (
              <span key={issue.code}>{ISSUE_TEXT[issue.code] ?? issue.code}</span>
            ))}
          </div>
        ) : null}
        {warnings.length > 0 ? (
          <div className="mreg-issues is-warn">
            {warnings.map((issue) => (
              <span key={issue.code}>{ISSUE_TEXT[issue.code] ?? issue.code}</span>
            ))}
          </div>
        ) : null}
        {saveError ? <div className="mreg-issues is-error">{saveError}</div> : null}
      </div>

      <footer className="mreg-drawer-foot">
        <button type="button" className="mreg-btn" onClick={props.onClose}>
          取消
        </button>
        <button type="button" className="mreg-btn mreg-btn--primary" disabled={blocking || saving} onClick={() => void save()}>
          {saving ? '保存中…' : '保存'}
        </button>
      </footer>
    </div>
  )
}
