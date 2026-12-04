import {
  addScheduleItem,
  formatScheduleList,
  isAllowedScheduleDate,
  listScheduleForDate,
  normalizeScheduleDate,
  removeScheduleItem,
  type ScheduleAction
} from './storage'

export interface ScheduleExecutionInput {
  dataRoot: string
  args: Record<string, unknown>
  userMessage?: string
}

export interface ScheduleExecutionResult {
  ok: boolean
  output: string
  data?: Record<string, unknown>
  error?: string
}

/**
 * 统一「日程与提醒」执行逻辑。
 * 旧 light-schedule skill 与本执行器共用同一份 storage，保证行为一致。
 */
export function executeScheduleAction(input: ScheduleExecutionInput): ScheduleExecutionResult {
  const action = String(input.args.action ?? 'list').trim() as ScheduleAction
  const content = typeof input.args.content === 'string' ? input.args.content : ''
  const time = typeof input.args.time === 'string' ? input.args.time : undefined
  const date = normalizeScheduleDate(
    typeof input.args.date === 'string' ? input.args.date : undefined
  )

  if (!isAllowedScheduleDate(date)) {
    return { ok: false, output: '', error: '仅支持今天或明天的日程' }
  }

  if (action === 'add') {
    if (!content.trim()) return { ok: false, output: '', error: 'content required for add' }
    const line = addScheduleItem(input.dataRoot, date, time, content)
    return {
      ok: true,
      output: `已记下：${line.replace(/^- \[ \] /, '')}`,
      data: { action, date, line }
    }
  }

  if (action === 'remove') {
    const removed = removeScheduleItem(
      input.dataRoot,
      date,
      content || input.userMessage || ''
    )
    return {
      ok: removed,
      output: removed ? '已从日程中移除该项。' : '未找到匹配的日程项。',
      data: { action, date, removed }
    }
  }

  const items = listScheduleForDate(input.dataRoot, date)
  return {
    ok: true,
    output: formatScheduleList(date, items),
    data: { action: 'list', date, items }
  }
}
