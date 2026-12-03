import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useWorkbenchStore, type EffortLevel, type WorkbenchTask } from '../../store/workbenchStore'
import { cx } from './ui/cx'
import { resolveModelSettings } from '../../../../shared/models'
import { userFacingError } from '../../../../shared/models/errorMessage'
import { useAppStore } from '../../store/appStore'
import { useDismiss } from './ui/useDismiss'
import { EFFORT_ORDER, clampEffort, normalizeEffortLevels } from './effortLevels'

/** 档位词汇表（固定），哪些可用由内核 /api/model-info 的 effortLevels 决定。 */
const LEVELS: { id: EffortLevel; label: string; short: string; description: string }[] = [
  { id: 'low', label: 'Low', short: '低', description: '快速思考' },
  { id: 'medium', label: 'Medium', short: '中', description: '兼顾速度与深度' },
  { id: 'high', label: 'High', short: '高', description: '深入思考与核验' },
  { id: 'max', label: 'Max', short: '最高', description: '最高思考深度' }
]

export function ModelSettings({ task, panel, onToggle, onClose }: { task: WorkbenchTask; panel: 'model' | 'effort' | null; onToggle: (panel: 'model' | 'effort') => void; onClose: () => void }): JSX.Element {
  const open = panel !== null
  const [error, setError] = useState('')
  const [kernelLevels, setKernelLevels] = useState<EffortLevel[] | null>(null)
  /** 模型是否有可用密钥；未知（尚未取到快照）时不拦截。 */
  const [keyState, setKeyState] = useState<Record<string, boolean>>({})
  /** 弹层相对控件的右移量：与聊天页一致，右边缘对齐输入栏，避免压住中间内容。 */
  const [panelShift, setPanelShift] = useState(0)
  const settings = useAppStore(state => state.settings)
  const models = resolveModelSettings(settings ?? {}).models.filter(profile => profile.kind === 'chat')
  const selected = models.find(profile => profile.id === settings?.workbenchModelId)
  const [saving, setSaving] = useState(false)
  async function selectModel(id: string): Promise<void> {
    setError('')
    if (keyState[id] === false) {
      setError('该模型未配置 API Key，请先在「设置 → 模型与 API」中填写。')
      return
    }
    setSaving(true)
    try {
      const next = await window.ackem.setSettings({ workbenchModelId: id })
      useAppStore.getState().setSettings(next)
      onClose()
      trigger.current?.focus()
    } catch (error) {
      setError(userFacingError(error, '模型选择保存失败，请重试。'))
    } finally {
      setSaving(false)
    }
  }
  const slider = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)
  useDismiss(open, onClose, root)

  // 弹层右边缘对齐输入栏（root 的父容器），和聊天页的规则保持一致
  useEffect(() => {
    if (!open) return
    const updateShift = (): void => {
      const rootRect = root.current?.getBoundingClientRect()
      if (!rootRect) return
      const bar = root.current?.parentElement?.getBoundingClientRect()
      const target = bar && bar.width > rootRect.width ? bar.right : rootRect.right
      setPanelShift(Math.max(0, target - rootRect.right))
    }
    updateShift()
    window.addEventListener('resize', updateShift)
    return () => window.removeEventListener('resize', updateShift)
  }, [open])

  // 内核才是工作页档位的权威来源：它知道自己当前模型支持哪些 effort。
  const loadEffortLevels = useCallback(() => {
    let alive = true
    void window.ackem.workbench
      .modelInfo()
      .then((info) => {
        if (!alive) return
        const levels = normalizeEffortLevels(info?.effortLevels)
        if (levels.length > 0) setKernelLevels(levels)
      })
      .catch(() => {
        /* 内核未就绪时保留词表兜底，不阻塞界面 */
      })
    return () => {
      alive = false
    }
  }, [])

  // 密钥可用性：来自主进程快照（含全局 key 兜底），没有密钥的模型在工作页不可选
  useEffect(() => {
    if (!open) return
    let alive = true
    void window.ackem.models
      .list()
      .then((result) => {
        if (!alive || !result.ok) return
        const next: Record<string, boolean> = {}
        for (const profile of result.data.profiles) next[profile.id] = profile.hasKey
        setKeyState(next)
      })
      .catch(() => {
        /* 快照失败时保持未知，不阻塞选择 */
      })
    return () => {
      alive = false
    }
  }, [open, settings?.chatModels])

  useEffect(() => loadEffortLevels(), [loadEffortLevels, settings?.workbenchModelId])
  useEffect(() => {
    if (panel !== 'effort') return
    return loadEffortLevels()
  }, [panel, loadEffortLevels])

  const available = useMemo<EffortLevel[]>(() => {
    const list = normalizeEffortLevels(kernelLevels ?? EFFORT_ORDER)
    return list.length > 0 ? list : [...EFFORT_ORDER]
  }, [kernelLevels])
  const levels = useMemo(() => available.map((id) => LEVELS.find((item) => item.id === id)!).filter(Boolean), [available])
  const effectiveEffort = clampEffort(available, task.effort)
  const effortIndex = levels.findIndex((item) => item.id === effectiveEffort)
  const level = levels[effortIndex] ?? levels[0]
  const max = level.id === 'max'

  // 任务里存着内核不支持的档位时，落盘收敛，避免把非法 effort 发给内核
  useEffect(() => {
    if (kernelLevels === null) return
    if (effectiveEffort === task.effort) return
    useWorkbenchStore.getState().setEffort(task.id, effectiveEffort)
  }, [kernelLevels, effectiveEffort, task.effort, task.id])

  useEffect(() => { if (panel === 'effort') slider.current?.focus() }, [panel])

  return <div className="wb-model-control" ref={root}>
    <button ref={trigger} type="button" className="wb-pill wb-model-trigger"
      aria-label="选择工作页模型" aria-haspopup="dialog" aria-expanded={panel === 'model'} onClick={() => onToggle('model')}>
      <span className="wb-model-name">{selected?.label || '默认模型'}</span><small aria-hidden="true">▾</small>
    </button>
    <button type="button" className={cx('wb-pill', 'wb-effort-chip', max && 'is-max')}
      aria-label="思考深度" aria-haspopup="dialog" aria-expanded={panel === 'effort'} onClick={() => onToggle('effort')}>
      {level.short} <small aria-hidden="true">▾</small>
    </button>
    {panel === 'model' && <div className="wb-model-popover wb-picker" role="dialog" aria-label="选择模型" style={{ right: -panelShift }}>
      <header><strong>选择模型</strong><code>{selected?.model ?? (settings?.ackemcodeIndependentLlm && settings.ackemcodeModel || settings?.model)}</code></header>
      <div className="wb-picker-list">
        <button type="button" disabled={saving} aria-pressed={!selected} onClick={() => void selectModel('')}>
          <span>{!selected && '✓'}</span>使用设置中的默认模型
        </button>
        {models.length > 0 && <small className="wb-picker-group">{(() => {
          try { return new URL(models[0].baseUrl).hostname } catch { return '已注册模型' }
        })()}</small>}
        {models.map(profile => {
          const available = keyState[profile.id] !== false
          return <button key={profile.id} type="button" disabled={saving || !available}
            aria-pressed={selected?.id === profile.id} title={available ? undefined : '未配置密钥，请先在设置中填写'}
            onClick={() => void selectModel(profile.id)}>
            <span>{selected?.id === profile.id && '✓'}</span><b>{profile.label}</b>{!available && <em className="wb-picker-nokey">未配置密钥</em>}<code>{profile.model}</code>
          </button>
        })}
      </div>
      {error && <p className="wb-model-error" role="status">{error}</p>}
      {selected && keyState[selected.id] === false ? (
        <p className="wb-model-error" role="status">当前模型未配置 API Key，请先在「设置 → 模型与 API」中填写。</p>
      ) : null}
    </div>}
    {panel === 'effort' && <div className={cx('wb-model-popover', max && 'is-max')} role="dialog" aria-label="思考深度" style={{ right: -panelShift }}>
      <label className="wb-effort-label" htmlFor={`wb-effort-${task.id}`}>思考深度<span>{level.description}</span></label>
      <div className="wb-effort-slider" style={{ '--effort-progress': `${levels.length > 1 ? effortIndex / (levels.length - 1) * 100 : 0}%` } as CSSProperties}>
        <div className="wb-effort-track" aria-hidden="true">{max && <div className="wb-effort-particles">{Array.from({length:6},(_,index) => <i key={index} style={{'--particle-delay':`${-index * 0.45}s`,'--particle-y':`${[25,58,38,72,45,64][index]}%`} as CSSProperties}/>)}</div>}</div><div className="wb-effort-dots" aria-hidden="true">{levels.map(l => <i key={l.id}/>)}</div>
        <input ref={slider} id={`wb-effort-${task.id}`} type="range" min={0} max={Math.max(0, levels.length - 1)} step={1} value={Math.max(0, effortIndex)}
          aria-valuetext={`${level.label}，${level.description}`} onChange={event => useWorkbenchStore.getState().setEffort(task.id, levels[Number(event.target.value)].id)}/>
      </div>
      <div className="wb-effort-stops">{levels.map(l => <button type="button" key={l.id} className={cx(l.id === level.id && 'is-selected', l.id==='max' && 'is-max')} aria-label={`${l.label}，${l.description}`} aria-pressed={l.id===level.id}
        onClick={() => useWorkbenchStore.getState().setEffort(task.id, l.id)}>{l.label}{l.id==='low' ? <small>Fast</small> : l.id==='max' ? <small>Slow</small> : null}</button>)}</div>
      {task.status==='running'||task.status==='waiting' ? <p className="wb-model-note">调整后用于下一条任务要求</p> : null}
    </div>}
  </div>
}
