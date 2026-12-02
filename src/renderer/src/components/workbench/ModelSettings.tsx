import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useWorkbenchStore, type EffortLevel, type WorkbenchTask } from '../../store/workbenchStore'
import { cx } from './ui/cx'
import { resolveModelSettings } from '../../../../shared/models'
import { useAppStore } from '../../store/appStore'
import { useDismiss } from './ui/useDismiss'

const LEVELS: { id: EffortLevel; label: string; description: string }[] = [
  { id: 'low', label: 'Low', description: '快速思考' },
  { id: 'medium', label: 'Medium', description: '兼顾速度与深度' },
  { id: 'high', label: 'High', description: '深入思考与核验' },
  { id: 'max', label: 'Max', description: '最高思考深度' }
]

export function ModelSettings({ task, panel, onToggle, onClose }: { task: WorkbenchTask; panel: 'model' | 'effort' | null; onToggle: (panel: 'model' | 'effort') => void; onClose: () => void }): JSX.Element {
  const open = panel !== null
  const [model, setModel] = useState('')
  const [error, setError] = useState('')
  const settings = useAppStore(state => state.settings)
  const models = resolveModelSettings(settings ?? {}).models.filter(profile => profile.kind === 'chat')
  const selected = models.find(profile => profile.id === settings?.workbenchModelId)
  const [saving, setSaving] = useState(false)
  async function selectModel(id: string): Promise<void> {
    setSaving(true)
    try {
      const next = await window.ackem.setSettings({ workbenchModelId: id })
      useAppStore.getState().setSettings(next)
      onClose()
      trigger.current?.focus()
    } catch {
      setError('模型选择保存失败，请重试。')
    } finally {
      setSaving(false)
    }
  }
  const slider = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)
  useDismiss(open, onClose, root)
  const effortIndex = Math.max(0, LEVELS.findIndex(level => level.id === task.effort))
  const level = LEVELS[effortIndex]
  const max = level.id === 'max'
  useEffect(() => { setModel('') }, [task.id, task.runtimeSessionId])
  useEffect(() => {
    let disposed = false
    setError('')
    window.ackem.workbench.modelInfo(task.runtimeSessionId).then(info => {
      if (!disposed) setModel(info.model)
    }).catch(() => { if (!disposed) setError('暂时无法读取模型，请确认 AckemCode 已连接。') })
    return () => { disposed = true }
  }, [task.id, task.runtimeSessionId, open, selected?.id])
  useEffect(() => { if (panel === 'effort') slider.current?.focus() }, [panel])
  return <div className="wb-model-control" ref={root}>
    <button ref={trigger} type="button" className="wb-pill wb-model-trigger"
      aria-label="选择工作页模型" aria-haspopup="dialog" aria-expanded={panel === 'model'} onClick={() => onToggle('model')}>
      <span className="wb-model-name">{selected?.label || model || '选择模型'}</span><small aria-hidden="true">▾</small>
    </button>
    <button type="button" className={cx('wb-pill', 'wb-effort-chip', max && 'is-max')}
      aria-label="思考深度" aria-haspopup="dialog" aria-expanded={panel === 'effort'} onClick={() => onToggle('effort')}>
      {{low:'低', medium:'中', high:'高', max:'最高'}[level.id]} <small aria-hidden="true">▾</small>
    </button>
    {panel === 'model' && <div className="wb-model-popover wb-picker" role="dialog" aria-label="选择模型">
      <header><strong>选择模型</strong><code>{model}</code></header>
      <div className="wb-picker-list">
        <button type="button" disabled={saving} aria-pressed={!selected} onClick={() => void selectModel('')}>
          <span>{!selected && '✓'}</span>使用设置中的默认模型
        </button>
        {models.length > 0 && <small className="wb-picker-group">{(() => {
          try { return new URL(models[0].baseUrl).hostname } catch { return '已注册模型' }
        })()}</small>}
        {models.map(profile => <button key={profile.id} type="button" disabled={saving}
          aria-pressed={selected?.id === profile.id} onClick={() => void selectModel(profile.id)}>
          <span>{selected?.id === profile.id && '✓'}</span><b>{profile.label}</b><code>{profile.model}</code>
        </button>)}
      </div>
      {error && <p className="wb-model-error" role="status">{error}</p>}
    </div>}
    {panel === 'effort' && <div className={cx('wb-model-popover', max && 'is-max')} role="dialog" aria-label="思考深度">
      <label className="wb-effort-label" htmlFor={`wb-effort-${task.id}`}>思考深度<span>{level.description}</span></label>
      <div className="wb-effort-slider" style={{ '--effort-progress': `${effortIndex / (LEVELS.length - 1) * 100}%` } as CSSProperties}>
        <div className="wb-effort-track" aria-hidden="true">{max && <div className="wb-effort-particles">{Array.from({length:6},(_,index) => <i key={index} style={{'--particle-delay':`${-index * 0.45}s`,'--particle-y':`${[25,58,38,72,45,64][index]}%`} as CSSProperties}/>)}</div>}</div><div className="wb-effort-dots" aria-hidden="true">{LEVELS.map(l => <i key={l.id}/>)}</div>
        <input ref={slider} id={`wb-effort-${task.id}`} type="range" min={0} max={LEVELS.length - 1} step={1} value={effortIndex}
          aria-valuetext={`${level.label}，${level.description}`} onChange={event => useWorkbenchStore.getState().setEffort(task.id, LEVELS[Number(event.target.value)].id)}/>
      </div>
      <div className="wb-effort-stops">{LEVELS.map(l => <button type="button" key={l.id} className={cx(l.id === level.id && 'is-selected', l.id==='max' && 'is-max')} aria-label={`${l.label}，${l.description}`} aria-pressed={l.id===level.id}
        onClick={() => useWorkbenchStore.getState().setEffort(task.id, l.id)}>{l.label}{l.id==='low' ? <small>Fast</small> : l.id==='max' ? <small>Slow</small> : null}</button>)}</div>
      {task.status==='running'||task.status==='waiting' ? <p className="wb-model-note">调整后用于下一条任务要求</p> : null}
    </div>}
  </div>
}
