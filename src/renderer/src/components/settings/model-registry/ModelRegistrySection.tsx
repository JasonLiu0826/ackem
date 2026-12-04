/**
 * 设置页「模型与 API」的模型注册区块。
 *
 * 列表 + 抽屉 + 默认值；数据全部经 useModelRegistry 走 preload。
 */
import { useState } from 'react'

import type { ModelProfile, ReasoningLevel } from '../../../../../shared/reasoning'
import type { ModelDefaultScope } from '../../../../../shared/models'
import { useAppStore } from '../../../store/appStore'
import { ModelFormDrawer, buildFormValue, type ModelFormValue } from './ModelFormDrawer'
import { useModelRegistry } from './useModelRegistry'
import './model-registry.css'

const LEVEL_LABEL: Record<string, string> = { low: '低', medium: '中', high: '高', max: '最高' }

type DrawerState = {
  initial: ModelFormValue
  editing?: ModelProfile
}

function initialMark(profile: ModelProfile): string {
  const letter = profile.reasoning.style === 'anthropic' ? 'C' : profile.label.trim().charAt(0)
  return (letter || 'M').toUpperCase()
}

export function ModelRegistrySection(): JSX.Element {
  const registry = useModelRegistry()
  const pushToast = useAppStore((state) => state.pushToast)
  const settings = useAppStore((state) => state.settings)
  const setSettings = useAppStore((state) => state.setSettings)
  const [drawer, setDrawer] = useState<DrawerState | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)

  const snapshot = registry.snapshot
  const profiles = snapshot?.profiles ?? []
  const chatModels = profiles.filter((profile) => profile.kind === 'chat')
  const imageModels = profiles.filter((profile) => profile.kind === 'image')

  const runTest = async (profile: ModelProfile): Promise<void> => {
    setTestingId(profile.id)
    const result = await registry.test({ id: profile.id })
    setTestingId(null)
    const native =
      result.nativeSearch === 'supported'
        ? ' · 原生搜索：支持'
        : result.nativeSearch === 'unsupported'
          ? ' · 原生搜索：不支持'
          : result.nativeSearch === 'unknown'
            ? ' · 原生搜索：未探测'
            : ''
    pushToast(
      result.ok
        ? `${profile.label}：连接正常${result.latencyMs ? ` · ${result.latencyMs}ms` : ''}${native}`
        : `${profile.label}：${result.message ?? '连接失败'}`
    )
  }

  const makeDefault = async (scope: ModelDefaultScope, id: string): Promise<void> => {
    const result = await registry.setDefault(scope, id)
    if (!result.ok) pushToast(`设置默认失败：${result.message ?? ''}`)
    else pushToast('已设为默认')
  }

  const remove = async (profile: ModelProfile): Promise<void> => {
    if (!window.confirm(`删除「${profile.label}」？`)) return
    const result = await registry.remove(profile.id)
    pushToast(result.ok ? '已删除' : `删除失败：${result.message ?? ''}`)
  }

  const save = async (value: ModelFormValue, apiKey?: string): Promise<{ ok: boolean; message?: string }> => {
    // 编辑时表单不带回凭证/上下文等字段，必须从现有 profile 继承，否则保存会丢密钥绑定
    const existing = snapshot?.profiles.find((profile) => profile.id === value.id)
    const result = await registry.upsert({
      profile: {
        id: value.id,
        kind: value.kind,
        label: value.label,
        baseUrl: value.baseUrl,
        model: value.model,
        style: value.style,
        levels: value.levels,
        canDisable: value.canDisable,
        credentialId: existing?.credentialId,
        contextWindow: existing?.contextWindow,
        vision: existing?.vision
      },
      apiKey,
    })
    if (result.ok) pushToast(value.id ? '已保存' : '已添加')
    return result
  }

  const renderRow = (profile: ModelProfile & { hasKey?: boolean; keyMask?: string | null }): JSX.Element => {
    const isMaxed = testingId === profile.id
    const levels = profile.reasoning.levels
    return (
      <div className="mreg-row" key={profile.id}>
        <span className="mreg-mark">{initialMark(profile)}</span>
        <div className="mreg-main">
          <div className="mreg-title">
            <strong>{profile.label}</strong>
            {snapshot?.activeChatModelId === profile.id && profile.kind === 'chat' ? (
              <span className="mreg-badge is-accent">默认</span>
            ) : null}
            {snapshot?.workbenchModelId === profile.id ? (
              <span className="mreg-badge">工作页</span>
            ) : null}
          </div>
          <div className="mreg-sub">
            <span className="mono">{profile.model}</span>
            <span>·</span>
            <span>{profile.baseUrl.replace(/^https?:\/\//, '')}</span>
            <span>·</span>
            {profile.hasKey ?? true ? (
              <span className="mreg-badge is-ok">{profile.keyMask ?? '已配置密钥'}</span>
            ) : (
              <span className="mreg-badge is-warn">未配置密钥</span>
            )}
            {levels.length > 0 ? (
              <span className="mreg-levels-chips">
                {levels.map((level) => (
                  <i key={level}>{LEVEL_LABEL[level] ?? level}</i>
                ))}
              </span>
            ) : (
              <span className="mreg-badge">不支持思考</span>
            )}
          </div>
        </div>
        <div className="mreg-actions">
          {profile.kind === 'chat' && snapshot?.activeChatModelId !== profile.id ? (
            <button type="button" className="mreg-btn mreg-btn--ghost" onClick={() => void makeDefault('chat', profile.id)}>
              设为默认
            </button>
          ) : null}
          <button type="button" className="mreg-btn mreg-btn--ghost" disabled={isMaxed} onClick={() => void runTest(profile)}>
            {isMaxed ? '测试中' : '测试'}
          </button>
          <button
            type="button"
            className="mreg-btn mreg-btn--ghost"
            onClick={() => setDrawer({ initial: buildFormValue(profile), editing: profile })}
          >
            编辑
          </button>
          <button type="button" className="mreg-btn mreg-btn--ghost" onClick={() => void remove(profile)}>
            删除
          </button>
        </div>
      </div>
    )
  }

  return (
    <section className="mreg-section" aria-label="模型注册">
      <div className="mreg-card">
        <div className="mreg-card-head">
          <h3>文本模型</h3>
          <span className="mreg-count">已用 {chatModels.length} / {snapshot?.limits.chat ?? 5}</span>
          <span className="mreg-grow" />
          <button
            type="button"
            className="mreg-btn mreg-btn--primary"
            disabled={chatModels.length >= (snapshot?.limits.chat ?? 5)}
            onClick={() => setDrawer({ initial: buildFormValue(undefined, 'chat') })}
          >
            ＋ 添加文本模型
          </button>
        </div>
        {registry.loading && !snapshot ? (
          <div className="mreg-skeleton">
            <span /><span /><span />
          </div>
        ) : chatModels.length === 0 ? (
          <div className="mreg-empty">
            <strong>还没有文本模型</strong>
            <p>添加后，聊天页与工作页的模型座位才会出现可切换项。</p>
          </div>
        ) : (
          chatModels.map(renderRow)
        )}
      </div>

      <div className="mreg-card">
        <div className="mreg-card-head">
          <h3>图片模型</h3>
          <span className="mreg-count">已用 {imageModels.length} / {snapshot?.limits.image ?? 3}</span>
          <span className="mreg-grow" />
          <button
            type="button"
            className="mreg-btn"
            disabled={imageModels.length >= (snapshot?.limits.image ?? 3)}
            onClick={() => setDrawer({ initial: buildFormValue(undefined, 'image') })}
          >
            ＋ 添加图片模型
          </button>
        </div>
        {imageModels.length === 0 ? (
          <div className="mreg-empty">
            <strong>本期只登记图片模型</strong>
            <p>生成能力后续接入；现在可以先填好接口与密钥。</p>
          </div>
        ) : (
          imageModels.map(renderRow)
        )}
      </div>

      <div className="mreg-card">
        <div className="mreg-card-head">
          <h3>默认值</h3>
        </div>
        <div className="mreg-setting-row">
          <div className="mreg-setting-text">
            <strong>默认文本模型</strong>
            <span>新会话默认使用</span>
          </div>
          <select
            value={snapshot?.activeChatModelId ?? ''}
            onChange={(event) => void makeDefault('chat', event.target.value)}
          >
            {chatModels.map((profile) => (
              <option key={profile.id} value={profile.id}>{profile.label}</option>
            ))}
          </select>
        </div>
        <div className="mreg-setting-row">
          <div className="mreg-setting-text">
            <strong>聊天默认思考档位</strong>
            <span>关闭时聊天直接回答</span>
          </div>
          <select
            value={settings?.chatThinkingLevel ?? 'off'}
            onChange={(event) => {
              void window.ackem
                .setSettings({ chatThinkingLevel: event.target.value as ReasoningLevel })
                .then((next) => setSettings(next))
                .catch(() => pushToast('保存失败'))
            }}
          >
            <option value="off">关</option>
            <option value="low">低</option>
            <option value="medium">中</option>
            <option value="high">高</option>
            <option value="max">最高</option>
          </select>
        </div>
      </div>

      {registry.error ? (
        <div className="mreg-error">
          <span>模型列表读取失败：{registry.error}</span>
          <button type="button" className="mreg-btn" onClick={() => void registry.refresh()}>重试</button>
        </div>
      ) : null}

      <ModelFormDrawer
        open={drawer !== null}
        initial={drawer?.initial ?? buildFormValue()}
        existing={profiles}
        onClose={() => setDrawer(null)}
        onSave={save}
        onTest={async (input) => {
          const result = await registry.test(input)
          return result
        }}
      />
    </section>
  )
}
