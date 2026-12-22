import { UserExtensionSources } from './ExtensionCenterPage'
import { WebSearchSettings } from './settings/WebSearchSettings'
import { OutputTokenSettings } from './settings/OutputTokenSettings'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppSettings, LlmProvider, PresetGender, SocialAgentSummary } from '../ackem'
import { t, getLocale, setLocale, refreshI18n } from '../lib/i18n'
import { ConfirmDialog } from './ConfirmDialog'
import { CompanionSkinSection } from './CompanionSkinSection'
import { EmbeddingModelSection } from './EmbeddingModelSection'
import { MobileComingSoonSection, WeixinConnectSection } from './WeixinConnectSection'
import { QqConnectSection } from './QqConnectSection'
import { QzoneSection } from './QzoneSection'
import { VoiceSettings } from './VoiceSettings'
import { WorkExecutionSettings } from './WorkExecutionSettings'
import { ModelRegistrySection } from './settings/model-registry'
import { McpSettings } from './settings/capabilities/McpSettings'
import { CapabilitySettingsSection } from './settings/capabilities/CapabilitySettingsSection'

import { useAppStore } from '../store/appStore'
import { updateTheme, useTheme } from '../lib/theme'
import { themeAccents } from '../../../shared/uiTheme'
import { isSettingsDirty, mergeSettingsDraft, prepareSettingsForSave } from '../lib/settingsForm'

import {
  clampOpenForUTemperature,
  isOpenForUConfigured
} from '../../../shared/openforuConfig'
import {
  SettingsActionItem,
  SettingsActionStack,
  SettingsBlock,
  SettingsField,
  SettingsGroup,
  SettingsNav,
  SettingsPresetButton,
  SettingsPresetGrid,
  SettingsRow,
  SettingsSegmented,
  SettingsStatusBadge,
  SettingsToggleRow,
  ExperimentalFeatureNotice,
  useSettingsSection
} from './settings/settingsUi'
import { OssNoticePanel } from './settings/OssNoticePanel'

function companionSubjectPronoun(gender: PresetGender): string {
  if (getLocale() === 'en') return gender === 'male' ? 'He' : 'She'
  return gender === 'male' ? '他' : '她'
}

export function SettingsPage(): JSX.Element {
  const {
    settings,
    setSettings,
    pushToast,
    setTab,
    setDeleteAttempted,
    requestChatInputFocus,
    resetChat,
    openSettingsAt,
    activeAgentId
  } = useAppStore()
  const { preference, accent } = useTheme()
  const [form, setForm] = useState<AppSettings | null>(null)
  const [rootInfo, setRootInfo] = useState<{
    path: string
    relativePath: string
    mode: string
  } | null>(null)
  const [presets, setPresets] = useState<
    Array<{ id: string; label: string; requiresAdult18?: boolean }>
  >([])
  const [showAdultConfirm, setShowAdultConfirm] = useState(false)
  const [showArchiveConfirm, setShowArchiveConfirm] = useState(false)
  const [showClearOwnerDialog, setShowClearOwnerDialog] = useState(false)
  const [clearOwnerAgents, setClearOwnerAgents] = useState<SocialAgentSummary[]>([])
  const [clearOwnerSelectedId, setClearOwnerSelectedId] = useState<string | null>(null)
  const [clearOwnerLoading, setClearOwnerLoading] = useState(false)
  const [showPersonalityConfirm, setShowPersonalityConfirm] = useState(false)
  const pendingPersonality = useRef<{ id: string; label: string; requiresAdult18?: boolean } | null>(
    null
  )
  const [archiveBusy, setArchiveBusy] = useState(false)
  const [clearOwnerBusy, setClearOwnerBusy] = useState(false)
  const [diaryResult, setDiaryResult] = useState<string | null>(null)
  const [diaryBusy, setDiaryBusy] = useState(false)
  const [thoughtResult, setThoughtResult] = useState<string | null>(null)
  const [thoughtBusy, setThoughtBusy] = useState(false)
  const [consolidateResult, setConsolidateResult] = useState<string | null>(null)
  const [consolidateBusy, setConsolidateBusy] = useState(false)
  const [mirrorResult, setMirrorResult] = useState<string | null>(null)
  const [mirrorBusy, setMirrorBusy] = useState(false)
  const [mediaStatus, setMediaStatus] = useState<string>('')
  const [canonInfo, setCanonInfo] = useState<{ birthDate: string } | null>(null)
  const [uninstallInfo, setUninstallInfo] = useState<{
    mode: 'dev' | 'portable' | 'installed'
    installDir: string
    dataRoot: string
    batPath: string | null
    nsisUninstaller: string | null
  } | null>(null)
  const [uninstallDeleteData, setUninstallDeleteData] = useState(false)
  const [uninstallRemoveApp, setUninstallRemoveApp] = useState(false)
  const [showUninstallConfirm, setShowUninstallConfirm] = useState(false)
  const [uninstallBusy, setUninstallBusy] = useState(false)

  useEffect(() => {
    void refreshI18n()
  }, [])

  useEffect(() => {
    void window.ackem.getCanon().then((c) => setCanonInfo({ birthDate: c.birthDate }))
  }, [])

  /** 磁盘已持久化 → 同步全局 store + 本地 form（勿用 settings 变化盲目覆盖 form） */
  const applyPersisted = useCallback(
    (next: AppSettings) => {
      setSettings(next)
      setForm(next)
    },
    [setSettings]
  )

  /** 合并当前 form 与 patch 后写入磁盘，并同步 store */
  const persistPatch = useCallback(
    async (patch: Partial<AppSettings>, toast?: string) => {
      if (!form) return
      const merged = mergeSettingsDraft(form, patch)
      const next = await window.ackem.setSettings(prepareSettingsForSave(merged))
      applyPersisted(next)
      if (toast) pushToast(toast)
      return next
    },
    [form, applyPersisted, pushToast]
  )

  useEffect(() => {
    void window.ackem.getSettings().then((s) => {
      applyPersisted(s)
    })
  }, [applyPersisted])

  useEffect(() => {
    if (!form) return
    void window.ackem.personalityList(form.companionGender).then((list) => {
      setPresets(
        list.map((p) => ({
          id: p.id,
          label: p.label,
          requiresAdult18: p.requiresAdult18
        }))
      )
    })
  }, [form?.companionGender])

  useEffect(() => {
    void (async () => {
      const r = await window.ackem.getDataRoot()
      setRootInfo(r)
    })()
  }, [settings?.dataRootMode])

  const { activeId, setActive } = useSettingsSection()

  useEffect(() => {
    if (activeId !== 'settings-uninstall') return
    void window.ackem.uninstallInfo().then(setUninstallInfo)
  }, [activeId])
  const settingsDeepLink = useAppStore((s) => s.settingsDeepLink)
  const clearSettingsDeepLink = useAppStore((s) => s.clearSettingsDeepLink)

  useEffect(() => {
    if (!settingsDeepLink) return
    setActive(settingsDeepLink.section)
    const anchorId = settingsDeepLink.anchorId
    const timer = window.setTimeout(() => {
      if (anchorId) {
        document.getElementById(anchorId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
      clearSettingsDeepLink()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [settingsDeepLink, setActive, clearSettingsDeepLink])

  if (!form) {
    return <div className="p-8 text-sm text-ink-muted">{t('settings.loading')}</div>
  }

  const redirectToAgeConfirm = () => {
    openSettingsAt('settings-safety', 'settings-age-confirm')
    pushToast(t('settings.personalityNeedAge'))
  }

  const commitPersonalityPreset = async (p: {
    id: string
    label: string
    requiresAdult18?: boolean
  }) => {
    const saved = await window.ackem.personalitySet(p.id)
    setSettings(saved)
    setForm((f) =>
      f
        ? {
            ...f,
            personalityPresetId: saved.personalityPresetId,
            companionGender: saved.companionGender
          }
        : saved
    )
    useAppStore.getState().setPersonalityAwakening(p.label)
    pushToast(t('settings.switchedPersonality', { label: p.label }))
  }

  const applyPersonalityPreset = async (
    p: {
      id: string
      label: string
      requiresAdult18?: boolean
    },
    skipConfirm = false
  ) => {
    if (p.requiresAdult18 && !form.ageConfirmed18) {
      redirectToAgeConfirm()
      return
    }
    try {
      if (
        !skipConfirm &&
        form.personalityPresetId &&
        form.personalityPresetId !== p.id
      ) {
        const st = (await window.ackem.getState()) as { counters?: { totalTurns?: number } }
        if ((st?.counters?.totalTurns ?? 0) > 0) {
          pendingPersonality.current = p
          setShowPersonalityConfirm(true)
          return
        }
      }
      await commitPersonalityPreset(p)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.includes('PERSONALITY_NEED_AGE_CONFIRM')) {
        redirectToAgeConfirm()
        return
      }
      pushToast(msg)
    }
  }

  const openforuReady = isOpenForUConfigured(form)
  const dirty = settings ? isSettingsDirty(form, settings) : false

  const save = async () => {

    const next = await window.ackem.setSettings(prepareSettingsForSave(form))
    applyPersisted(next)
    await window.ackem.ensureLayout()
    await window.ackem.rebuildIndex()
    setRootInfo(await window.ackem.getDataRoot())
    pushToast(t('settings.saved'))
  }

  const cancelArchive = () => {
    setShowArchiveConfirm(false)
    setDeleteAttempted(true)
    setTab('chat')
    requestChatInputFocus()
  }

  const confirmArchive = async () => {
    setShowArchiveConfirm(false)
    setArchiveBusy(true)
    try {
      await window.ackem.memoryClearAll()
      resetChat()
      await window.ackem.saveChatHistory([])
      await window.ackem.rebuildIndex()
      setTab('chat')
      requestChatInputFocus()
      pushToast(t('settings.archived'))
    } catch (e) {
      pushToast(t('settings.archiveFailed') + (e instanceof Error ? e.message : String(e)))
    } finally {
      setArchiveBusy(false)
    }
  }

  const openClearOwnerDialog = async () => {
    setClearOwnerLoading(true)
    setShowClearOwnerDialog(true)
    setClearOwnerSelectedId(null)
    try {
      const agents = await window.ackem.social.listAgents()
      const social = agents.filter((a) => a.kind === 'social_member')
      setClearOwnerAgents(social)
      if (social.length === 1) setClearOwnerSelectedId(social[0].id)
    } catch (e) {
      setClearOwnerAgents([])
      pushToast(e instanceof Error ? e.message : t('settings.clearOwnerFailed'))
    } finally {
      setClearOwnerLoading(false)
    }
  }

  const confirmClearOwner = async () => {
    const agentId = clearOwnerSelectedId
    if (!agentId) {
      pushToast(t('settings.clearOwnerNeedSelect'))
      return
    }
    const agent = clearOwnerAgents.find((a) => a.id === agentId)
    const name = agent?.name ?? agentId
    setShowClearOwnerDialog(false)
    setClearOwnerBusy(true)
    try {
      const r = await window.ackem.memoryClearOwner({ ownerAgentId: agentId })
      if (!r.ok) {
        pushToast(r.error ?? t('settings.clearOwnerFailed'))
        return
      }
      await window.ackem.saveChatHistory([], { targetAgentId: agentId })
      if (activeAgentId === agentId) {
        resetChat()
      }
      pushToast(t('settings.clearOwnerDone', { name }))
    } catch (e) {
      pushToast(
        t('settings.clearOwnerFailed') +
          '：' +
          (e instanceof Error ? e.message : String(e))
      )
    } finally {
      setClearOwnerBusy(false)
      setClearOwnerSelectedId(null)
    }
  }

  return (
    <>
    <div className="settings-page flex h-full min-h-0 flex-1 flex-col bg-surface">
      <header className="settings-page-header glass-panel">
        <h1 className="font-display text-base font-semibold text-ink">{t('settings.title')}</h1>
        <p className="mt-0.5 text-xs text-ink-muted">{t('settings.subtitle')}</p>
      </header>
      <div className="settings-page-body">
        <div className="settings-nav-column">
          <SettingsNav activeId={activeId} onNavigate={setActive} />
        </div>
        <div className="settings-main">
        <div className="settings-main-scroll">
        {activeId === 'settings-appearance' && <SettingsGroup
          id="settings-appearance"
          title={t('settings.appearance')}
          description={t('settings.appearanceDesc')}
        >
          <SettingsBlock title={t("settings.theme")} hint={t("settings.themeHint")}>
            <div className="settings-theme-cards">
              {(['dark', 'light', 'system'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={preference === mode}
                  className={`settings-theme-card${preference === mode ? ' is-active' : ''}`}
                  onClick={() => void updateTheme({ preference: mode }).catch(() => pushToast(t('settings.themeUpdateFailed')))}
                >
                  <span>{t(`settings.${mode}`)}</span>
                  <span>{t(`settings.${mode}Desc`)}</span>
                </button>
              ))}
            </div>
          </SettingsBlock>
          <SettingsBlock title={t('settings.themeAccent')}>
            <div className="settings-theme-cards">
              {themeAccents.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-pressed={accent === color}
                  data-color={color}
                  className={`settings-theme-card settings-accent-choice${accent === color ? ' is-active' : ''}`}
                  onClick={() => void updateTheme({ accent: color }).catch(() => pushToast(t('settings.themeUpdateFailed')))}
                >
                  <span>{t(`settings.themeAccent.${color}`)}</span>
                </button>
              ))}
            </div>
          </SettingsBlock>
          <SettingsBlock title={t("settings.companionSkin")} hint={t("settings.companionSkinHint")}>
            <CompanionSkinSection embedded form={form} setForm={setForm} pushToast={pushToast} />
          </SettingsBlock>
          <SettingsBlock title={t("settings.petAndSensing")}>
            <SettingsActionStack>
              <SettingsActionItem
                title={t("settings.petWindow")}
                hint={t("settings.petWindowHint")}
                actionLabel={t("settings.toggle")}
                onAction={async () => {
                  try {
                    const level = await window.ackem.ui.getLevel()
                    if (level.petVisible) {
                      await window.ackem.ui.hidePet()
                      pushToast(t('settings.petHidden'))
                    } else {
                      await window.ackem.ui.showPet()
                      pushToast(t('settings.petShown'))
                    }
                  } catch {
                    pushToast(t('settings.operationFailed'))
                  }
                }}
              />
              <SettingsActionItem
                title={t("settings.mediaSensing")}
                hint={mediaStatus || t('settings.mediaSensingHint')}
                actionLabel={t("settings.refresh")}
                onAction={async () => {
                  try {
                    const s = await window.ackem.mediaStatus()
                    setMediaStatus(s.formatted || t('settings.noMedia'))
                  } catch {
                    setMediaStatus(t('settings.mediaDetectFailed'))
                  }
                }}
              />
            </SettingsActionStack>
          </SettingsBlock>
          <SettingsBlock title={t("settings.gameCompanion")} hint={t("settings.gameCompanionHint")}>
            <button
              type="button"
              onClick={() => {
                const store = useAppStore.getState()
                store.setSelectedGameId('minecraft')
                store.setTab('gamemode')
              }}
              className="field-btn-secondary px-4 py-2 text-sm"
            >
              {t("settings.openMcSettings")}
            </button>
          </SettingsBlock>
        </SettingsGroup>}
        {activeId === 'settings-companion' && <SettingsGroup
          id="settings-companion"
          title={t('settings.companionAndPersonality')}
          description={t('settings.companionAndPersonalityDesc')}
        >
        <SettingsBlock title={t("settings.callName")}>
          <SettingsField label={t("settings.callName")}>
            <input
              className="field-input w-full"
              value={form.companionName}
              onChange={(e) => setForm({ ...form, companionName: e.target.value })}
            />
          </SettingsField>
        </SettingsBlock>

        <SettingsBlock title={t("settings.personalityPreset")} hint={t("settings.personalityPresetHint")}>
          <SettingsSegmented
            name="cg"
            value={form.companionGender}
            onChange={(v) => {
              const gender = v as PresetGender
              setForm((f) => (f ? { ...f, companionGender: gender } : f))
              void persistPatch({ companionGender: gender }).catch((err) => {
                pushToast(err instanceof Error ? err.message : String(err))
              })
            }}
            options={[
              { value: 'male', label: t('settings.male') },
              { value: 'female', label: t('settings.female') }
            ]}
          />
          <SettingsPresetGrid>
            {presets.map((p) => {
              const locked = Boolean(p.requiresAdult18 && !form.ageConfirmed18)
              return (
              <SettingsPresetButton
                key={p.id}
                selected={form.personalityPresetId === p.id}
                locked={locked}
                onClick={() => {
                  void applyPersonalityPreset(p)
                }}
              >
                <span className="flex items-center gap-1.5">
                  <span>{p.label}</span>
                  {p.requiresAdult18 ? (
                    <span className="rounded-full border border-current/25 px-1 py-px text-[9px] uppercase tracking-wide opacity-70">
                      {t('settings.personalityAdultBadge')}
                    </span>
                  ) : null}
                </span>
              </SettingsPresetButton>
              )
            })}
          </SettingsPresetGrid>
          {form.personalityPresetId === 'freya' && (
            <SettingsField label={t('settings.freyaPetName')}>
              <input
                className="field-input w-full"
                value={form.freyaPetName ?? ''}
                placeholder={t('settings.freyaPetNamePlaceholder')}
                onChange={(e) => {
                  const v = e.target.value
                  setForm((f: AppSettings | null) => (f ? { ...f, freyaPetName: v } : f))
                  void persistPatch({ freyaPetName: v })
                }}
              />
            </SettingsField>
          )}
        </SettingsBlock>

        <SettingsBlock
          title={t('settings.companionProactiveTitle')}
          hint={t('settings.companionProactiveHint')}
        >
          <SettingsToggleRow title="陪伴表达" hint="开启后保留更丰富的性格与亲密表达；关闭时优先使用个人智能体的任务语气。" checked={form.companionInteractionMode === 'companionship'} onChange={v => void persistPatch({ companionInteractionMode: v ? 'companionship' : 'assistant' })} />
          <SettingsToggleRow title="主动陪伴聊天" hint="默认关闭。开启后每天最多两次，未回应不再催聊；不影响任务结果和已约定提醒。" checked={form.companionshipProactiveEnabled === true} onChange={v => void persistPatch({ companionshipProactiveEnabled: v })} />
          <SettingsToggleRow title="夜间停止陪伴打扰" hint="按设置时区，22:00–08:00 不主动陪聊；任务结果仍会交付。" checked={form.companionshipQuietHours !== false} onChange={v => void persistPatch({ companionshipQuietHours: v })} />
        </SettingsBlock>
        </SettingsGroup>}

        {activeId === 'settings-mobile-weixin' && <WeixinConnectSection />}
        {activeId === 'settings-mobile-qq' && <MobileComingSoonSection platform="qq" />}
        {activeId === 'settings-mobile-telegram' && <MobileComingSoonSection platform="telegram" />}

        {activeId === 'settings-capabilities' && (
          <SettingsGroup
            id="settings-capabilities"
            title="能力"
            description="统一查看与管理已登记能力；创建与升级由 AckemCode 工作页负责。"
          >
            <McpSettings />
            <CapabilitySettingsSection />
            <UserExtensionSources />
          </SettingsGroup>
        )}

        {activeId === 'settings-models' && <SettingsGroup
          id="settings-models"
          title={t('settings.modelAndApi')}
          description={t('settings.modelAndApiDesc')}
        >
          <ModelRegistrySection />
          <div className="settings-legacy-label">旧版单模型配置（兼容 Anthropic 与迁移，新配置请用上方模型列表）</div>
          <SettingsBlock title={t("settings.chatModel")} hint={t("settings.chatModelHint")}>
            <details className="settings-details">
              <summary>{t("settings.protocolNote")}（{t("settings.openaiCompatible")} / Anthropic）</summary>
              <p className="text-[11px] leading-relaxed text-ink-muted">
                {t("settings.protocolDesc")}

              </p>
            </details>
            <SettingsField label={t("settings.llmProvider")}>
              <SettingsSegmented
                name="llmProv"
                value={form.llmProvider}
                onChange={(v) => setForm({ ...form, llmProvider: v as LlmProvider })}
                options={[
                  { value: 'openai', label: t('settings.openaiCompatible') },
                  { value: 'anthropic', label: 'Anthropic' }
                ]}
              />
            </SettingsField>
            {form.llmProvider === 'openai' ? (
              <label className="block text-xs font-medium text-ink-muted">
                {t("settings.openaiBaseUrl")}
                <input
                  className="field-input mt-1"
                  value={form.openaiBaseUrl}
                  onChange={(e) => setForm({ ...form, openaiBaseUrl: e.target.value })}
                />
              </label>
            ) : (
              <>
                <label className="block text-xs font-medium text-ink-muted">
                  {t('settings.anthropicBaseUrl')} <code className="font-mono">https://api.anthropic.com/v1</code>, can fill full .../messages)
                  <input
                    className="field-input mt-1"
                    value={form.anthropicBaseUrl}
                    onChange={(e) => setForm({ ...form, anthropicBaseUrl: e.target.value })}
                  />
                </label>
                <label className="block text-xs font-medium text-ink-muted">
                  {t("settings.anthropicVersion")}
                  <input
                    className="field-input field-input--mono mt-1"
                    value={form.anthropicApiVersion}
                    onChange={(e) => setForm({ ...form, anthropicApiVersion: e.target.value })}
                  />
                </label>
              </>
            )}
            <OutputTokenSettings settings={form} onChange={patch => setForm({ ...form, ...patch })} />
            <WebSearchSettings />
            <label className="block text-xs font-medium text-ink-muted">
              {form.llmProvider === 'anthropic'
                ? t("settings.anthropicApiKey")
                : t("settings.apiKeyOptional")}
              <input
                type="password"
                    className="field-input mt-1"
                value={form.openaiApiKey}
                onChange={(e) => setForm({ ...form, openaiApiKey: e.target.value })}
              />
            </label>
            {form.llmProvider === 'openai' ? (
              <label className="block text-xs font-medium text-ink-muted">
                {t("settings.apiKeyHeader")}
                <select
                  className="field-input mt-1"
                  value={form.apiKeyHeaderMode}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      apiKeyHeaderMode: e.target.value === 'x-api-key' ? 'x-api-key' : 'bearer'
                    })
                  }
                >
                  <option value="bearer">{t('settings.bearer')}</option>
                  <option value="x-api-key">{t('settings.xApiKey')}</option>
                </select>
              </label>
            ) : null}
            <label className="flex cursor-pointer items-start gap-3 text-sm text-ink">
              <input
                type="checkbox"
                className="mt-1"
                checked={form.disableChatTools}
                onChange={(e) => setForm({ ...form, disableChatTools: e.target.checked })}
              />
              <span>
                {t('settings.disableTools')}
              </span>
            </label>
            <label className="block text-xs font-medium text-ink-muted">
              {t("settings.extraHeaders")}
              <textarea
                rows={2}
                placeholder={t("settings.extraHeadersPlaceholder")}
                className="field-input field-input--mono field-input--sm mt-1"
                value={form.llmExtraHeadersJson}
                onChange={(e) => setForm({ ...form, llmExtraHeadersJson: e.target.value })}
              />
            </label>
            <label className="block text-xs font-medium text-ink-muted">
              {t("settings.modelId")}
              <input
                    className="field-input mt-1"
                value={form.model}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
              />
            </label>
            <SettingsField label={t("settings.timeout")}>
              <input
                type="number"
                className="field-input w-full"
                value={form.timeoutMs}
                onChange={(e) => setForm({ ...form, timeoutMs: Number(e.target.value) })}
              />
            </SettingsField>
          </SettingsBlock>
          <SettingsBlock title={t('settings.ackemcodeModel')} hint={t('settings.ackemcodeModelHint')}>
            <SettingsToggleRow
              title={t('settings.ackemcodeIndependent')}
              hint={t('settings.ackemcodeIndependentHint')}
              checked={form.ackemcodeIndependentLlm ?? false}
              onChange={(v) => setForm({ ...form, ackemcodeIndependentLlm: v })}
            />
            {form.ackemcodeIndependentLlm ? (
              <>
                <SettingsField label="Base URL">
                  <input
                    className="field-input w-full"
                    placeholder={form.openaiBaseUrl || 'https://api.deepseek.com'}
                    value={form.ackemcodeBaseUrl ?? ''}
                    onChange={(e) => setForm({ ...form, ackemcodeBaseUrl: e.target.value })}
                  />
                </SettingsField>
                <SettingsField label="API Key">
                  <input
                    type="password"
                    className="field-input w-full"
                    value={form.ackemcodeApiKey ?? ''}
                    onChange={(e) => setForm({ ...form, ackemcodeApiKey: e.target.value })}
                  />
                </SettingsField>
                <SettingsField label={t('settings.modelId')}>
                  <input
                    className="field-input w-full"
                    placeholder={form.model || 'deepseek-chat'}
                    value={form.ackemcodeModel ?? ''}
                    onChange={(e) => setForm({ ...form, ackemcodeModel: e.target.value })}
                  />
                </SettingsField>
              </>
            ) : (
              <p className="text-[11px] leading-relaxed text-ink-muted">
                {t('settings.ackemcodeSharedHint')}
                {form.llmProvider === 'anthropic' ? ` ${t('settings.ackemcodeAnthropicHint')}` : ''}
              </p>
            )}
          </SettingsBlock>
          <SettingsBlock title={t("settings.embeddingModel")} hint={t("settings.embeddingModelHint")}>
            <EmbeddingModelSection />
          </SettingsBlock>
        </SettingsGroup>}

        {activeId === 'settings-work' && (
          <SettingsGroup id="settings-work" title={t('settings.workExecution')} description={t('settings.workExecutionDesc')}>
            <SettingsBlock title={t('settings.workExecution')}>
              <WorkExecutionSettings form={form} onChange={patch => setForm({ ...form, ...patch })} />
            </SettingsBlock>
          </SettingsGroup>
        )}

        {activeId === 'settings-openforu' && (
          <SettingsGroup
            id="settings-openforu"
            title={t('settings.openforuPlan')}
            description={t('settings.openforuPlanDesc')}
          >
            <ExperimentalFeatureNotice
              titleKey="settings.openforuExperimentalTitle"
              bodyKey="settings.openforuExperimentalDesc"
              className="mb-4"
            />
            <SettingsBlock
              title={t('settings.openforuPlan')}
              hint={t('settings.openforuModelHint')}
              badge={
                <SettingsStatusBadge tone={openforuReady ? 'ok' : 'warn'}>
                  {openforuReady ? t('settings.configured') : t('settings.notConfigured')}
                </SettingsStatusBadge>
              }
            >
              <SettingsField label="Base URL">
                <input
                  className="field-input w-full"
                  placeholder="https://api.example.com/v1"
                  value={form.openforuBaseUrl ?? ''}
                  onChange={(e) => setForm({ ...form, openforuBaseUrl: e.target.value })}
                />
              </SettingsField>
              <SettingsField label="API Key">
                <input
                  type="password"
                  className="field-input w-full"
                  value={form.openforuApiKey ?? ''}
                  onChange={(e) => setForm({ ...form, openforuApiKey: e.target.value })}
                />
              </SettingsField>
              <SettingsField label="Model ID">
                <input
                  className="field-input w-full"
                  placeholder="o3 / deepseek-v4-pro …"
                  value={form.openforuModel ?? ''}
                  onChange={(e) => setForm({ ...form, openforuModel: e.target.value })}
                />
              </SettingsField>
              <SettingsField label={t('settings.temperature')}>
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.05}
                  className="field-input w-full"
                  value={form.openforuTemperature ?? 0.2}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      openforuTemperature: clampOpenForUTemperature(Number(e.target.value))
                    })
                  }
                />
              </SettingsField>
            </SettingsBlock>
          </SettingsGroup>
        )}

        {activeId === 'settings-data' && <SettingsGroup
          id="settings-data"
          title={t('settings.dataAndMemory')}
          description={t('settings.dataAndMemoryDesc')}
        >
          <SettingsBlock title={t("settings.dataDir")} hint={t("settings.dataDirHint")}>
            {rootInfo ? (
              <dl className="settings-meta-list">
                <div className="settings-meta-row settings-meta-row--stack">
                  <dt>{t('settings.dataDirAbsolute')}</dt>
                  <dd className="settings-path-box">{rootInfo.path}</dd>
                </div>
                <div className="settings-meta-row settings-meta-row--stack">
                  <dt>{t('settings.dataDirRelative')}</dt>
                  <dd className="settings-path-box">{rootInfo.relativePath}</dd>
                </div>
              </dl>
            ) : null}
            <SettingsRow>
              <button
                type="button"
                onClick={() => void window.ackem.openDataFolder()}
                className="field-btn-secondary px-3 py-2 text-xs"
              >
                {t("settings.openDataDir")}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await window.ackem.rebuildIndex()
                  pushToast(t('settings.indexRebuilt'))
                }}
                className="field-btn-secondary px-3 py-2 text-xs"
              >
                {t("settings.rebuildIndex")}
              </button>
            </SettingsRow>
          </SettingsBlock>

          <SettingsBlock title={t("settings.memoryParams")}>
            <div className="settings-grid-2">
              <SettingsField label={t("settings.diaryDays")}>
                <input
                  type="number"
                  className="field-input w-full"
                  value={form.tierBDiaryDays}
                  onChange={(e) => setForm({ ...form, tierBDiaryDays: Number(e.target.value) })}
                />
              </SettingsField>
              <SettingsField label={t("settings.memoryBudget")}>
                <input
                  type="number"
                  className="field-input w-full"
                  value={form.memoryBudgetChars}
                  onChange={(e) => setForm({ ...form, memoryBudgetChars: Number(e.target.value) })}
                />
              </SettingsField>
            </div>
          </SettingsBlock>

          <SettingsBlock title={t("settings.engineMaintenance")} hint={t("settings.engineMaintenanceHint")}>
            <SettingsActionStack>
            <SettingsActionItem
              title={t("settings.generateDiary")}
              busy={diaryBusy}
              busyLabel={t("settings.generating")}
              actionLabel={t("settings.generate")}
              result={diaryResult}
              onAction={async () => {
                setDiaryBusy(true)
                setDiaryResult(null)
                try {
                  const r = await window.ackem.diaryGenerate()
                  if (r.ok) {
                    setDiaryResult(t('settings.diaryGenerated', { path: r.path ?? '' }))
                    pushToast(t('settings.diaryGeneratedToast'))
                  } else {
                    setDiaryResult(r.reason ?? '{t("settings.diaryGenFailed")}')
                  }
                } catch (e) {
                  setDiaryResult(e instanceof Error ? e.message : String(e))
                } finally {
                  setDiaryBusy(false)
                }
              }}
            />
            <SettingsActionItem
              title={t("settings.generateThought")}
              busy={thoughtBusy}
              busyLabel={t("settings.generating")}
              actionLabel={t("settings.generate")}
              result={thoughtResult}
              onAction={async () => {
                setThoughtBusy(true)
                setThoughtResult(null)
                try {
                  const r = await window.ackem.thoughtGenerate()
                  setThoughtResult(t('settings.thoughtGenerated', { count: r.thoughts.length }))
                  pushToast(t('settings.thoughtGeneratedToast'))
                } catch (e) {
                  setThoughtResult(e instanceof Error ? e.message : String(e))
                } finally {
                  setThoughtBusy(false)
                }
              }}
            />
            <SettingsActionItem
              title={t("settings.manualConsolidate")}
              busy={consolidateBusy}
              busyLabel={t("settings.consolidating")}
              actionLabel={t("settings.consolidate")}
              result={consolidateResult}
              onAction={async () => {
                setConsolidateBusy(true)
                setConsolidateResult(null)
                try {
                  const r = await window.ackem.memoryConsolidate()
                  setConsolidateResult(t('settings.consolidateResult', { count: r.added }))
                  pushToast(t('settings.consolidateToast'))
                } catch (e) {
                  setConsolidateResult(e instanceof Error ? e.message : String(e))
                } finally {
                  setConsolidateBusy(false)
                }
              }}
            />
            <SettingsActionItem
              title={t("settings.mirrorDetect")}
              busy={mirrorBusy}
              busyLabel={t("settings.detecting")}
              actionLabel={t("settings.detect")}
              result={mirrorResult}
              onAction={async () => {
                setMirrorBusy(true)
                setMirrorResult(null)
                try {
                  const r = await window.ackem.mirrorCheck()
                  if (r.contradictions.length === 0) {
                    setMirrorResult('{t("settings.noContradiction")}')
                  } else {
                    setMirrorResult(
                      `${r.contradictions.length} 处：${r.contradictions.map((c) => c.description).join('；')}`
                    )
                  }
                } catch (e) {
                  setMirrorResult(e instanceof Error ? e.message : String(e))
                } finally {
                  setMirrorBusy(false)
                }
              }}
            />
            </SettingsActionStack>
          </SettingsBlock>

          <SettingsBlock title={t("settings.dangerousOps")}>
            <div className="settings-danger-zone">
              <p className="text-xs text-ink-muted">
                {t("settings.archiveHint")}
              </p>
              <button
                type="button"
                disabled={archiveBusy || clearOwnerBusy}
                onClick={() => setShowArchiveConfirm(true)}
                className="field-btn-danger mt-3 px-3 py-2 text-xs disabled:opacity-50"
              >
                {archiveBusy ? t("settings.processing") : t("settings.archiveAction")}
              </button>
              <p className="mt-4 text-xs text-ink-muted">
                {t("settings.clearOwnerHint")}
              </p>
              <button
                type="button"
                disabled={archiveBusy || clearOwnerBusy}
                onClick={() => void openClearOwnerDialog()}
                className="field-btn-danger mt-3 px-3 py-2 text-xs disabled:opacity-50"
              >
                {clearOwnerBusy ? t("settings.processing") : t("settings.clearOwnerAction")}
              </button>
            </div>
          </SettingsBlock>
        </SettingsGroup>}

        {activeId === 'settings-voice' && (
          <SettingsGroup id="settings-voice" title={t('settings.voice')} description={t('settings.voiceDesc')}>
            <VoiceSettings />
          </SettingsGroup>
        )}

        {activeId === 'settings-safety' && <SettingsGroup id="settings-safety" title={t('settings.safety')} description={t('settings.safetyDesc')}>
          <SettingsBlock title={t("settings.compliance")}>
            <label className="settings-check-card" id="settings-age-confirm">
              <input
                type="checkbox"
                checked={form.ageConfirmed18}
                onChange={(e) => {
                  const checked = e.target.checked
                  void persistPatch(
                    {
                      ageConfirmed18: checked,
                      adultContentMode: checked ? form.adultContentMode : false
                    },
                    checked ? t('settings.ageConfirmed') : t('settings.ageCancelled')
                  )
                }}
              />
              <span>
                {t("settings.ageStatement")}
              </span>
            </label>
            <SettingsToggleRow
              title={t("settings.adultMode")}
              hint={
                form.ageConfirmed18
                  ? t("settings.adultModeLocal")
                  : t("settings.adultModeNeedAge")
              }
              checked={form.adultContentMode && form.ageConfirmed18}
              disabled={!form.ageConfirmed18}
              onChange={(checked) => {
                if (checked) setShowAdultConfirm(true)
                else void persistPatch({ adultContentMode: false }, t('settings.adultModeOff'))
              }}
            />
          </SettingsBlock>
        </SettingsGroup>}

        {showAdultConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
            <div className="bg-surface-raised rounded-2xl border border-line shadow-xl max-w-md w-full mx-4 p-6">
              <h3 className="text-base font-semibold text-ink">⚠️ {t("settings.adultModeConfirm")}</h3>
              <div className="mt-4 space-y-3 text-sm text-ink-muted leading-relaxed">
                <p>
                  {t('settings.adultModeDesc')}
                </p>
                <ul className="list-disc pl-5 space-y-2">
                  <li>t('settings.adultModePoints').split(' / ')[0]</li>
                  <li>t('settings.adultModePoints').split(' / ')[1]</li>
                  <li>t('settings.adultModePoints').split(' / ')[2]</li>
                  <li>t('settings.adultModePoints').split(' / ')[3]</li>
                  <li>t('settings.adultModePoints').split(' / ')[4]</li>
                </ul>
                <p className="text-xs text-ink-muted">
                  {t('settings.adultModeDisclaimer')}
                </p>
              </div>
              <div className="mt-6 flex gap-3 justify-end">
                <button
                  type="button"
                  onClick={() => setShowAdultConfirm(false)}
                  className="rounded-lg border border-line px-4 py-2 text-sm text-ink-muted hover:bg-surface"
                >
                  {t('settings.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAdultConfirm(false)
                    void persistPatch({ adultContentMode: true }, t('settings.adultModeOn'))
                  }}
                  className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-on-accent hover:bg-accent-hover"
                >
                  {t("settings.confirmOpen")}
                </button>
              </div>
            </div>
          </div>
        )}

        {activeId === 'settings-oss-notice' && (
          <SettingsGroup
            id="settings-oss-notice"
            title={t('settings.ossNotice')}
            description={t('settings.ossNoticeDesc')}
          >
            <SettingsBlock title={t('settings.ossNoticeBodyTitle')}>
              <OssNoticePanel />
            </SettingsBlock>
          </SettingsGroup>
        )}

        {activeId === 'settings-uninstall' && (
          <SettingsGroup
            id="settings-uninstall"
            title={t('settings.uninstall')}
            description={t('settings.uninstallDesc')}
          >
            <SettingsBlock title={t('settings.uninstallBodyTitle')} hint={t('settings.uninstallBodyHint')}>
              {uninstallInfo ? (
                <dl className="settings-meta-list mb-4">
                  <div className="settings-meta-row">
                    <dt>{t('settings.data')}</dt>
                    <dd className="font-mono text-[11px] break-all">{uninstallInfo.dataRoot}</dd>
                  </div>
                  {uninstallInfo.batPath ? (
                    <div className="settings-meta-row">
                      <dt>{t('settings.uninstall')}</dt>
                      <dd className="font-mono text-[11px] break-all">{uninstallInfo.batPath}</dd>
                    </div>
                  ) : null}
                </dl>
              ) : null}
              <SettingsToggleRow
                title={t('settings.uninstallDeleteData')}
                checked={uninstallDeleteData}
                onChange={setUninstallDeleteData}
              />
              {uninstallInfo?.mode !== 'installed' ? (
                <SettingsToggleRow
                  title={t('settings.uninstallRemoveApp')}
                  checked={uninstallRemoveApp}
                  onChange={setUninstallRemoveApp}
                />
              ) : null}
              <div className="settings-danger-zone mt-4">
                <button
                  type="button"
                  disabled={uninstallBusy}
                  onClick={() => setShowUninstallConfirm(true)}
                  className="field-btn-danger px-3 py-2 text-xs disabled:opacity-50"
                >
                  {uninstallBusy ? t('settings.uninstallBusy') : t('settings.uninstallAction')}
                </button>
              </div>
            </SettingsBlock>
          </SettingsGroup>
        )}

        {activeId === 'settings-more' && <SettingsGroup id="settings-more" title={t('settings.more')} description={t('settings.moreDesc')}>
          <SettingsBlock title={t("settings.language")} hint={t("settings.languageHint")}>
            <SettingsSegmented
              name="locale"
              value={getLocale()}
              onChange={async (v) => {
                await setLocale(v)
                await refreshI18n()
                // Force re-render
                setForm({ ...form })
                pushToast(v === 'en' ? 'Language switched to English' : '已切换为中文')
              }}
              options={[
                { value: 'zh', label: '中文' },
                { value: 'en', label: 'English' }
              ]}
            />
          </SettingsBlock>
          <SettingsBlock title={t("settings.quickLinks")} hint={t("settings.quickLinksHint")}>
            <SettingsActionStack>
              <SettingsActionItem
                title={t("settings.importAndProfile")}
                hint={t("settings.importAndProfileHint")}
                actionLabel={t("settings.open")}
                onAction={() => setTab('import')}
              />
              <SettingsActionItem
                title={t("settings.extensionCenter")}
                hint={t("settings.extensionCenterHint")}
                actionLabel={t("settings.open")}
                onAction={() => setActive('settings-capabilities')}
              />
              <SettingsActionItem
                title={t("settings.memoryBank")}
                hint={t("settings.memoryBankHint")}
                actionLabel={t("settings.open")}
                onAction={() => setTab('memory')}
              />
              <SettingsActionItem
                title={t("settings.debugPanel")}
                hint={t("settings.debugPanelHint")}
                actionLabel={t("settings.open")}
                onAction={() => setTab('trace')}
              />
            </SettingsActionStack>
          </SettingsBlock>
          <SettingsBlock title={t("settings.about")}>
            <dl className="settings-meta-list">
              <div className="settings-meta-row">
                <dt>{t("settings.version")}</dt>
                <dd>{t("settings.versionValue")}</dd>
              </div>
              {canonInfo && (
                <>
                  <div className="settings-meta-row">
                    <dt>{t("settings.canonBirthDate")}</dt>
                    <dd>{canonInfo.birthDate}</dd>
                  </div>
                  <div className="settings-meta-row">
                    <dt>{t("settings.canonCreator")}</dt>
                    <dd>{t("settings.canonCreatorValue")}</dd>
                  </div>
                </>
              )}
              <div className="settings-meta-row">
                <dt>{t("settings.data")}</dt>
                <dd>{t("settings.dataDesc")}</dd>
              </div>
              <div className="settings-meta-row">
                <dt>{t("settings.telemetry")}</dt>
                <dd>{t("settings.telemetryDesc")}</dd>
              </div>
            </dl>
            <p className="text-xs leading-relaxed text-ink-muted">
              {t("settings.roadmap")}{' '}
              <span className="font-mono text-[11px]">docs/开源版产品计划.md</span>、{' '}
              <span className="font-mono text-[11px]">docs/external-review-deepseek.md</span>。
            </p>
          </SettingsBlock>
        </SettingsGroup>}
        </div>

        <div className="settings-save-bar">
          <p className={dirty ? 'settings-dirty-hint' : 'settings-dirty-hint text-ink-muted'}>
            {dirty
              ? t("settings.unsavedChanges")
              : t("settings.synced")}
          </p>
          <button
            type="button"
            onClick={() => void save()}
            className="w-full rounded-xl bg-accent py-3 text-sm font-medium text-on-accent hover:bg-accent-hover"
          >
            {dirty ? t('settings.saveAndApply') : t('settings.saveAndRebuild')}
          </button>
        </div>
        </div>
      </div>
    </div>
    <ConfirmDialog
      open={showPersonalityConfirm}
      title={t("settings.switchPersonalityTitle")}
      confirmLabel={t("settings.switchPersonalityConfirm")}
      cancelLabel={t("settings.cancel")}
      onCancel={() => {
        setShowPersonalityConfirm(false)
        pendingPersonality.current = null
      }}
      onConfirm={() => {
        setShowPersonalityConfirm(false)
        const p = pendingPersonality.current
        pendingPersonality.current = null
        if (!p) return
        void applyPersonalityPreset(p, true)
      }}
    >
      <p>{t("settings.switchPersonalityDesc")}</p>
      <p className="mt-2">
        {t('settings.switchPersonalityDesc2', {
          subject: companionSubjectPronoun(form.companionGender)
        })}
      </p>
    </ConfirmDialog>
    <ConfirmDialog
      open={showArchiveConfirm}
      title={t("settings.archiveAllTitle")}
      danger
      cancelLabel={t("settings.archiveAllCancel")}
      confirmLabel={t("settings.archiveAllConfirm")}
      onCancel={cancelArchive}
      onConfirm={() => void confirmArchive()}
    >
      <p>
        {t('settings.archiveAllDesc')}
      </p>
      <p className="mt-2">{t('settings.archiveAllKeep')}</p>
      <p className="mt-2 font-medium text-red-600">{t("settings.archiveAllIrreversible")}</p>
    </ConfirmDialog>
    <ConfirmDialog
      open={showClearOwnerDialog}
      title={t('settings.clearOwnerTitle')}
      danger
      cancelLabel={t('settings.clearOwnerCancel')}
      confirmLabel={t('settings.clearOwnerConfirm')}
      confirmDisabled={
        clearOwnerLoading || clearOwnerAgents.length === 0 || !clearOwnerSelectedId
      }
      onCancel={() => {
        setShowClearOwnerDialog(false)
        setClearOwnerSelectedId(null)
      }}
      onConfirm={() => void confirmClearOwner()}
    >
      <p>{t('settings.clearOwnerDesc')}</p>
      {clearOwnerLoading ? (
        <p className="mt-3 text-ink-muted">{t('settings.processing')}</p>
      ) : clearOwnerAgents.length === 0 ? (
        <p className="mt-3 text-ink-muted">{t('settings.clearOwnerEmpty')}</p>
      ) : (
        <ul className="settings-clear-owner-list mt-3 max-h-56 space-y-1.5 overflow-y-auto">
          {clearOwnerAgents.map((agent) => {
            const selected = clearOwnerSelectedId === agent.id
            return (
              <li key={agent.id}>
                <label
                  className={[
                    'flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-sm transition-colors',
                    selected
                      ? 'border-accent/50 bg-accent/10 text-ink'
                      : 'border-line bg-surface text-ink-muted hover:border-accent/30 hover:text-ink'
                  ].join(' ')}
                >
                  <input
                    type="radio"
                    name="clear-owner-agent"
                    className="accent-[var(--color-accent)]"
                    checked={selected}
                    onChange={() => setClearOwnerSelectedId(agent.id)}
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">{agent.name}</span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
      <p className="mt-3 font-medium text-red-600">{t('settings.archiveAllIrreversible')}</p>
    </ConfirmDialog>
    <ConfirmDialog
      open={showUninstallConfirm}
      title={t('settings.uninstallTitle')}
      danger
      cancelLabel={t('settings.cancel')}
      confirmLabel={t('settings.uninstallConfirm')}
      onCancel={() => setShowUninstallConfirm(false)}
      onConfirm={() => {
        setShowUninstallConfirm(false)
        void (async () => {
          setUninstallBusy(true)
          try {
            await window.ackem.uninstallAckem({
              deleteData: uninstallDeleteData,
              removeApp: uninstallRemoveApp
            })
            pushToast(t('settings.uninstallStarted'))
          } catch (e) {
            pushToast(e instanceof Error ? e.message : t('settings.uninstallFailed'))
            setUninstallBusy(false)
          }
        })()
      }}
    >
      <p>{t('settings.uninstallDialogDesc')}</p>
      {uninstallDeleteData && uninstallInfo ? (
        <p className="mt-2 font-medium text-red-600">
          {t('settings.uninstallDialogData', { path: uninstallInfo.dataRoot })}
        </p>
      ) : null}
      {uninstallRemoveApp && uninstallInfo?.mode !== 'installed' ? (
        <p className="mt-2 font-medium text-red-600">{t('settings.uninstallDialogApp')}</p>
      ) : null}
    </ConfirmDialog>
    </>
  )
}
