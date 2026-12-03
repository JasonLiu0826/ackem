/**
 * 模型 + 深度思考控件。
 *
 * 纯展示组件：不读写设置、不发请求，只通过回调上报选择结果。
 * 聊天页、工作页、以及将来任何宿主都可以直接复用。
 */
import { useEffect, useRef, useState } from 'react'

import {
  clampLevel,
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

const LEVEL_HINT: Partial<Record<ReasoningLevel, string>> = { low: 'Fast', max: 'Slow' }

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

  const [menuOpen, setMenuOpen] = useState(false)
  const [effortOpen, setEffortOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const seatRef = useRef<HTMLDivElement>(null)
  const effortRef = useRef<HTMLDivElement>(null)
  const rangeRef = useRef<HTMLInputElement>(null)

  const supported: EffortLevel[] = capability?.levels ?? []
  const canDisable = capability?.canDisable ?? true
  const effective = capability ? clampLevel(supported, level, canDisable) : 'off'
  const thinkingOn = effective !== 'off'
  const isMax = effective === 'max'
  const effortIndex = Math.max(0, supported.indexOf(effective as EffortLevel))
  const progress = supported.length > 1 ? (effortIndex / (supported.length - 1)) * 100 : 0

  useEffect(() => {
    if (!menuOpen && !effortOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current?.contains(event.target as Node)) return
      setMenuOpen(false)
      setEffortOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setMenuOpen(false)
      setEffortOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen, effortOpen])

  useEffect(() => {
    if (!effortOpen) return
    rangeRef.current?.focus({ preventScroll: true })
  }, [effortOpen])

  if (!active) return <></>

  function toggleThinking(): void {
    if (!capability || disabled) return
    if (thinkingOn) {
      onLevelChange('off')
      setEffortOpen(false)
      return
    }
    const next = clampLevel(supported, capability.defaultLevel, canDisable)
    onLevelChange(next)
    setEffortOpen(true)
  }

  function selectLevel(next: ReasoningLevel): void {
    onLevelChange(next)
    setMenuOpen(false)
  }

  return (
    <div className="mc-root" data-surface={surface} ref={rootRef}>
      <div className="mc-seat" ref={seatRef}>
        <button
          type="button"
          className="mc-trigger"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation()
            setMenuOpen((open) => !open)
            setEffortOpen(false)
          }}
        >
          <span className="mc-model-name">{active.label}</span>
          <span className="mc-caret" aria-hidden="true">▾</span>
        </button>

        {menuOpen && (
          <div className="mc-menu" role="dialog" aria-label="选择模型">
            <div className="mc-menu-head">
              <span className="mc-menu-title">选择模型</span>
              <span className="mc-menu-id">{active.model}</span>
            </div>
            <div className="mc-menu-list">
              {chatModels.map((model) => (
                <button
                  type="button"
                  key={model.id}
                  className="mc-menu-item"
                  aria-pressed={model.id === active.id}
                  onClick={() => {
                    onModelChange(model.id)
                    setMenuOpen(false)
                    setEffortOpen(false)
                  }}
                >
                  <span className="mc-check">{model.id === active.id ? '✓' : ''}</span>
                  <span className="mc-item-label">{model.label}</span>
                  <span className="mc-item-meta">{model.model}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {capability && supported.length > 0 && (
        <>
          <span className="mc-divider" aria-hidden="true" />
          <button
            type="button"
            className="mc-think"
            role="switch"
            aria-checked={thinkingOn}
            disabled={disabled}
            data-locked={!canDisable}
            title={canDisable ? '' : '该模型始终开启思考'}
            onClick={toggleThinking}
          >
            <span>深度思考</span>
            <span className="mc-track" aria-hidden="true">
              <span className="mc-thumb" />
            </span>
          </button>

          <div className="mc-effort" ref={effortRef}>
            {thinkingOn ? (
              <button
                type="button"
                className="mc-level"
                aria-haspopup="dialog"
                aria-expanded={effortOpen}
                data-max={isMax}
                onClick={(event) => {
                  event.stopPropagation()
                  setEffortOpen((open) => !open)
                  setMenuOpen(false)
                }}
              >
                <span>{LEVEL_LABEL[effective]}</span>
                <span className="mc-caret" aria-hidden="true">▾</span>
              </button>
            ) : (
              // 关闭时也保留档位槽位，用「关」占位：既说明状态，也避免开关前后控件位移
              <span className="mc-level is-off" aria-label="深度思考已关闭">关</span>
            )}

            {effortOpen && thinkingOn && (
              <div className="mc-pop" role="dialog" aria-label="思考强度">
                <div className="mc-pop-head">
                  <span className="mc-pop-title">思考深度</span>
                  <span className="mc-pop-desc">
                    {LEVEL_LABEL[effective]} · {LEVEL_DESC[effective]}
                  </span>
                </div>

                <div
                  className="mc-slider"
                  data-max={isMax}
                  style={{ ['--mc-progress' as string]: `${progress}%` }}
                >
                  <div className="mc-track-bar" aria-hidden="true">
                    {isMax && (
                      <div className="mc-particles">
                        {[25, 58, 38, 72, 45, 64].map((y, index) => (
                          <i
                            key={index}
                            style={{
                              ['--mc-particle-y' as string]: `${y}%`,
                              ['--mc-particle-delay' as string]: `${-index * 0.45}s`,
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="mc-dots" aria-hidden="true">
                    {supported.map((item) => (
                      <i key={item} />
                    ))}
                  </div>
                  <input
                    ref={rangeRef}
                    type="range"
                    min={0}
                    max={supported.length - 1}
                    step={1}
                    value={effortIndex}
                    aria-valuetext={`${LEVEL_LABEL[effective]}，${LEVEL_DESC[effective]}`}
                    onChange={(event) => {
                      const next = supported[Number(event.target.value)]
                      if (next) selectLevel(next)
                    }}
                  />
                </div>

                <div className="mc-stops">
                  {supported.map((item) => (
                    <button
                      type="button"
                      key={item}
                      data-level={item}
                      data-selected={item === effective}
                      data-max={item === 'max'}
                      onClick={() => selectLevel(item)}
                    >
                      {LEVEL_LABEL[item]}
                      {LEVEL_HINT[item] ? <small>{LEVEL_HINT[item]}</small> : null}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

export default ModelThinkingControl
