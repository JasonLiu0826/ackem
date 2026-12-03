/**
 * 模型 + 推理等级控件。
 *
 * 交互参考 DeepSeek Harness：只保留一个座位（模型名 + 当前等级），
 * 点开是两行菜单（模型 / 推理等级），再进入对应列表选择。
 * 这样没有独立开关和档位条，也就没有布局位移与空白槽位。
 *
 * 纯展示组件：不读写设置、不发请求，只通过回调上报选择结果。
 */
import { useEffect, useRef, useState } from 'react'

import {
  clampLevel,
  selectableLevels,
  type EffortLevel,
  type ModelProfile,
  type ReasoningLevel,
} from '../../../../shared/reasoning'
import './model-control.css'

const LEVEL_LABEL: Record<ReasoningLevel, string> = {
  off: '关',
  low: '低',
  medium: '中',
  high: '高',
  max: '最高',
}

const LEVEL_DESC: Record<ReasoningLevel, string> = {
  off: '不产生思考过程',
  low: '快速思考',
  medium: '兼顾速度与深度',
  high: '深入思考与核验',
  max: '最高思考深度',
}

type PanelView = 'main' | 'models' | 'levels'

export interface ModelThinkingControlProps {
  models: readonly ModelProfile[]
  activeModelId?: string
  level: ReasoningLevel
  onModelChange: (modelId: string) => void
  onLevelChange: (level: ReasoningLevel) => void
  disabled?: boolean
  /** 用于区分宿主的默认宽度等外观差异。 */
  surface?: 'chat' | 'workbench'
}

export function ModelThinkingControl(props: ModelThinkingControlProps): JSX.Element {
  const { models, activeModelId, level, onModelChange, onLevelChange, disabled, surface = 'chat' } = props
  const chatModels = models.filter((model) => model.kind === 'chat')
  const active = chatModels.find((model) => model.id === activeModelId) ?? chatModels[0]
  const capability = active?.reasoning

  const [open, setOpen] = useState(false)
  const [view, setView] = useState<PanelView>('main')
  /** 面板相对座位的右移量：让它向窗口右侧展开，避免压住中间内容。 */
  const [panelShift, setPanelShift] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const supported: EffortLevel[] = capability?.levels ?? []
  const canDisable = capability?.canDisable ?? true
  const effective = capability ? clampLevel(supported, level, canDisable) : 'off'
  // 档位列表完全来自模型声明的能力，不在界面里写死
  const selectableLevelsList: ReasoningLevel[] = selectableLevels(supported, canDisable)

  useEffect(() => {
    if (!open) return
    const updateShift = (): void => {
      const root = rootRef.current
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!root || !rect) return
      // 对齐「主内容/输入框」的右边缘，而不是窗口右边：
      // 面板挂在座位右侧，偏移量 = 宿主容器右边 - 座位右边。
      const container = root.parentElement?.getBoundingClientRect()
      const containerRight = container && container.width > rect.width ? container.right : window.innerWidth - 12
      setPanelShift(Math.max(0, containerRight - rect.right))
    }
    updateShift()
    window.addEventListener('resize', updateShift)
    return () => window.removeEventListener('resize', updateShift)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current?.contains(event.target as Node)) return
      setOpen(false)
      setView('main')
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setView((current) => {
        if (current !== 'main') return 'main'
        setOpen(false)
        triggerRef.current?.focus({ preventScroll: true })
        return 'main'
      })
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (!active) return <></>

  const close = (): void => {
    setOpen(false)
    setView('main')
  }

  const selectModel = (modelId: string): void => {
    onModelChange(modelId)
    close()
  }

  const selectLevel = (next: ReasoningLevel): void => {
    onLevelChange(next)
    close()
  }

  return (
    <div className="mc-root" data-surface={surface} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="mc-trigger"
        data-open={open || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        title="模型与推理等级"
        onClick={(event) => {
          event.stopPropagation()
          setOpen((current) => !current)
          setView('main')
        }}
      >
        <span className="mc-model-name">{active.label}</span>
        {supported.length > 0 ? (
          <span className="mc-level-badge" data-off={effective === 'off' || undefined}>
            {LEVEL_LABEL[effective]}
          </span>
        ) : null}
        <span className="mc-caret" aria-hidden="true">▾</span>
      </button>

      {open ? (
        <div
          className="mc-panel"
          role="dialog"
          aria-label="模型与推理等级"
          style={{ right: -panelShift }}
        >
          {view === 'main' ? (
            <>
              <div className="mc-panel-head">模型与推理</div>
              <button type="button" className="mc-panel-row" onClick={() => setView('models')}>
                <span className="mc-row-label">模型</span>
                <span className="mc-row-value">{active.label}</span>
                <span className="mc-row-chevron" aria-hidden="true">›</span>
              </button>
              {supported.length > 0 ? (
                <button type="button" className="mc-panel-row" onClick={() => setView('levels')}>
                  <span className="mc-row-label">推理等级</span>
                  <span className="mc-row-value">{LEVEL_LABEL[effective]}</span>
                  <span className="mc-row-chevron" aria-hidden="true">›</span>
                </button>
              ) : (
                <div className="mc-panel-row is-static">
                  <span className="mc-row-label">推理等级</span>
                  <span className="mc-row-value is-muted">不支持</span>
                </div>
              )}
            </>
          ) : null}

          {view === 'models' ? (
            <>
              <button type="button" className="mc-back" onClick={() => setView('main')}>
                <span aria-hidden="true">‹</span> 模型
              </button>
              <div className="mc-sub-list" role="listbox" aria-label="选择模型">
                {chatModels.map((model) => (
                  <button
                    type="button"
                    key={model.id}
                    className="mc-sub-item"
                    role="option"
                    aria-selected={model.id === active.id}
                    onClick={() => selectModel(model.id)}
                  >
                    <span className="mc-sub-text">
                      <span className="mc-sub-label">{model.label}</span>
                      <span className="mc-sub-meta">{model.model}</span>
                    </span>
                    <span className="mc-check">{model.id === active.id ? '✓' : ''}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}

          {view === 'levels' ? (
            <>
              <button type="button" className="mc-back" onClick={() => setView('main')}>
                <span aria-hidden="true">‹</span> 推理等级
              </button>
              <div className="mc-sub-list" role="listbox" aria-label="选择推理等级">
                {selectableLevelsList.map((item) => (
                  <button
                    type="button"
                    key={item}
                    className="mc-sub-item"
                    role="option"
                    aria-selected={item === effective}
                    onClick={() => selectLevel(item)}
                  >
                    <span className="mc-sub-text">
                      <span className="mc-sub-label">{LEVEL_LABEL[item]}</span>
                      <span className="mc-sub-meta">{LEVEL_DESC[item]}</span>
                    </span>
                    <span className="mc-check">{item === effective ? '✓' : ''}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export default ModelThinkingControl
