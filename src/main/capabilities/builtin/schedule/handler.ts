import {
  addScheduleItem,
  formatScheduleList,
  isAllowedScheduleDate,
  listScheduleForDate,
  normalizeScheduleDate,
  removeScheduleItem,
  type ScheduleAction
} from './storage'
import { isReminderId, listReminderSettings, reminderLabel, setReminderEnabled } from './reminders'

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

const EXTENDED_ACTIONS = new Set(['reminders', 'set-reminder'])

/**
 * 统一「日程与提醒」执行逻辑。
 * 旧 light-schedule skill 与本执行器共用同一份 storage，保证行为一致。
 */
export function executeScheduleAction(input: ScheduleExecutionInput): ScheduleExecutionResult {
  const action = String(input.args.action ?? 'list').trim() as ScheduleAction | 'reminders' | 'set-reminder'

  if (action === 'reminders') {
    const items = listReminderSettings(input.dataRoot)
    return {
      ok: true,
      output: items
        .map((item) => `${item.enabled ? '开启' : '关闭'} · ${reminderLabel(item.id)}`)
        .join('\n'),
      data: { action, reminders: items }
    }
  }

  if (action === 'set-reminder') {
    const id = typeof input.args.reminderId === 'string' ? input.args.reminderId : ''
    const enabled = input.args.enabled !== false
    if (!isReminderId(id)) return { ok: false, output: '', error: `未知提醒：${id || '(空)'}` }
    setReminderEnabled(input.dataRoot, id, enabled)
    return {
      ok: true,
      output: `${enabled ? '已开启' : '已关闭'}提醒：${reminderLabel(id)}`,
      data: { action, reminderId: id, enabled }
    }
  }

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
