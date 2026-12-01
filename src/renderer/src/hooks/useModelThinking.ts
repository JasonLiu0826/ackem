/**
 * 把"模型 + 思考档位"接到应用设置上。
 *
 * 只有这个 hook 知道设置存在哪里；控件本身保持纯净，
 * 因此工作页或其它宿主可以换一份持久化实现而不用改控件。
 */
import { useMemo } from 'react'

import type { AppSettings } from '../../../shared/types'
import { resolveModelSettings } from '../../../shared/models'
import type { ModelProfile, ReasoningLevel } from '../../../shared/reasoning'
import { useAppStore } from '../store/appStore'

export interface ModelThinkingState {
  models: ModelProfile[]
  activeModelId?: string
  level: ReasoningLevel
  setModel: (modelId: string) => void
  setLevel: (level: ReasoningLevel) => void
}

export function useModelThinking(): ModelThinkingState {
  const settings = useAppStore((state) => state.settings)
  const setSettings = useAppStore((state) => state.setSettings)

  const resolved = useMemo(() => resolveModelSettings(settings ?? {}), [settings])

  const persist = (patch: Partial<AppSettings>): void => {
    void window.ackem
      .setSettings(patch)
      .then((next) => setSettings(next))
      .catch(() => {
        /* 设置写入失败时保持当前界面状态，下次交互会重试 */
      })
  }

  return {
    models: resolved.models,
    activeModelId: resolved.activeChatModelId,
    level: settings?.chatThinkingLevel ?? 'off',
    setModel: (modelId) => persist({ activeChatModelId: modelId }),
    setLevel: (level) => persist({ chatThinkingLevel: level }),
  }
}
