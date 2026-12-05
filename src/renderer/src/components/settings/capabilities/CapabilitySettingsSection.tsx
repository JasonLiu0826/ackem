import type { CapabilityDomain, CapabilityView } from '../../../../../shared/capabilities'
import { useCapabilities } from './useCapabilities'

const DOMAIN_LABELS: Record<CapabilityDomain, string> = {
  info: '信息',
  memory: '记忆',
  schedule: '日程',
  action: '行动',
  creation: '创作',
  health: '健康',
  communication: '沟通',
  system: '系统',
  experiment: '实验'
}

const STATUS_LABELS: Record<string, string> = {
  active: '已启用',
  pending: '待确认',
  suspended: '已挂起',
  disabled: '已关闭',
  deprecated: '已封存',
  error: '异常',
  draft: '草稿'
}

/**
 * 设置 · 能力：最小可用版本。
 * 只负责展示与启停/回滚，不提供“新建能力”（创写属于 Work）。
 */
export function CapabilitySettingsSection(): JSX.Element {
  const {
    views,
    counts,
    scanErrors,
    approvals,
    approvalResult,
    loading,
    error,
    refresh,
    setStatus,
    rollback,
    approve
  } = useCapabilities()

  if (loading && views.length === 0) {
    return <div className="settings-callout">正在读取能力…</div>
  }

  return (
    <div className="settings-section capability-section">
      <header className="settings-section-head">
        <div>
          <h2>能力</h2>
          <p>所有能力统一从这里查看与管理；创建与升级由 AckemCode 工作页负责。</p>
        </div>
        <button type="button" className="settings-btn" onClick={() => void refresh()}>
          刷新
        </button>
      </header>

      {error ? <div className="settings-callout-warn">{error}</div> : null}

      {approvals.length > 0 ? (
        <div className="settings-callout-warn">
          <strong>待审批的高风险操作</strong>
          <ul>
            {approvals.map((item) => (
              <li key={item.approvalId}>
                <div>{item.summary || item.capabilityId}</div>
                <div>
                  <small>{item.capabilityId} · {item.capabilityVersion} · {new Date(item.expiresAt).toLocaleTimeString()}</small>
                </div>
                <button type="button" className="settings-btn" onClick={() => void approve(item.approvalId, true)}>
                  允许一次
                </button>
                <button type="button" className="settings-btn" onClick={() => void approve(item.approvalId, false)}>
                  拒绝
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {approvalResult ? <div className="settings-callout">{approvalResult}</div> : null}

      {scanErrors.length > 0 ? (
        <details className="settings-details">
          <summary>{scanErrors.length} 个能力卡片未通过校验</summary>
          <ul>
            {scanErrors.map((item) => (
              <li key={item.path}>
                <code>{item.path}</code>
                <span>：{item.issues.join('；')}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="capability-counts">
        {Object.entries(counts.domains)
          .filter(([, value]) => value > 0)
          .map(([domain, value]) => (
            <span key={domain} className="capability-count">
              {DOMAIN_LABELS[domain as CapabilityDomain] ?? domain} {value}
            </span>
          ))}
        <span className="capability-count">模型工具 {counts.exposedTools}/6</span>
      </div>

      {views.length === 0 ? (
        <div className="settings-callout">暂无已登记能力。</div>
      ) : (
        <ul className="capability-list">
          {views.map((view) => (
            <CapabilityRow key={view.descriptor.id} view={view} onStatus={setStatus} onRollback={rollback} />
          ))}
        </ul>
      )}
    </div>
  )
}

function CapabilityRow(props: {
  view: CapabilityView
  onStatus: (id: string, status: 'active' | 'suspended' | 'disabled') => Promise<boolean>
  onRollback: (id: string, version: string) => Promise<boolean>
}): JSX.Element {
  const { view } = props
  const { descriptor, state } = view
  const status = STATUS_LABELS[state.status] ?? state.status
  const canEnable = state.status !== 'active' && state.status !== 'deprecated'
  const canSuspend = state.status === 'active'
  const canRollback = state.versions.length > 1 && state.activeVersion !== state.versions[0]

  return (
    <li className="capability-row">
      <div className="capability-main">
        <div className="capability-title">
          <strong>{descriptor.name}</strong>
          <span className={`capability-status is-${state.status}`}>{status}</span>
          <span className="capability-domain">{DOMAIN_LABELS[descriptor.domain] ?? descriptor.domain}</span>
          <span className="capability-kind">{descriptor.kind}</span>
        </div>
        <p className="capability-desc">{descriptor.description}</p>
        <div className="capability-meta">
          <span>v{state.activeVersion}</span>
          <span>使用 {state.useCount} 次</span>
          {state.lastUsedAt ? <span>最近 {new Date(state.lastUsedAt).toLocaleDateString()}</span> : <span>尚未使用</span>}
          {descriptor.risk === 'restricted' ? <span className="capability-risk">高风险</span> : null}
        </div>
      </div>
      <div className="capability-actions">
        {canEnable ? (
          <button type="button" className="settings-btn" onClick={() => void props.onStatus(descriptor.id, 'active')}>
            启用
          </button>
        ) : null}
        {canSuspend ? (
          <button type="button" className="settings-btn" onClick={() => void props.onStatus(descriptor.id, 'suspended')}>
            挂起
          </button>
        ) : null}
        {canRollback ? (
          <button type="button" className="settings-btn" onClick={() => void props.onRollback(descriptor.id, state.versions[0])}>
            回滚
          </button>
        ) : null}
      </div>
    </li>
  )
}
