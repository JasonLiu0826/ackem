import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** 三个提醒能力归入统一 schedule 服务后，用同一份开关配置。 */
export const REMINDER_IDS = [
  'ackem/sedentary-reminder@0.0.1',
  'ackem/drink-water-reminder@0.0.1',
  'ackem/late-night-reminder@0.0.1'
] as const

export type ReminderId = (typeof REMINDER_IDS)[number]

const REMINDER_LABELS: Record<ReminderId, string> = {
  'ackem/sedentary-reminder@0.0.1': '久坐提醒',
  'ackem/drink-water-reminder@0.0.1': '喝水提醒',
  'ackem/late-night-reminder@0.0.1': '深夜提醒'
}

export function reminderLabel(id: ReminderId): string {
  return REMINDER_LABELS[id]
}

export interface ReminderSettings {
  enabled: Record<string, boolean>
}

const FILE = 'reminders.json'

function settingsPath(dataRoot: string): string {
  return join(dataRoot, 'schedule', FILE)
}

export function isReminderId(id: string): id is ReminderId {
  return (REMINDER_IDS as readonly string[]).includes(id)
}

export function readReminderSettings(dataRoot: string): ReminderSettings {
  const path = settingsPath(dataRoot)
  if (!existsSync(path)) {
    return { enabled: Object.fromEntries(REMINDER_IDS.map((id) => [id, true])) }
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<ReminderSettings>
    const enabled = { ...Object.fromEntries(REMINDER_IDS.map((id) => [id, true])) }
    if (parsed?.enabled && typeof parsed.enabled === 'object') {
      for (const id of REMINDER_IDS) {
        if (typeof parsed.enabled[id] === 'boolean') enabled[id] = parsed.enabled[id]!
      }
    }
    return { enabled }
  } catch {
    return { enabled: Object.fromEntries(REMINDER_IDS.map((id) => [id, true])) }
  }
}

export function isReminderEnabled(dataRoot: string, id: string): boolean {
  if (!isReminderId(id)) return true
  return readReminderSettings(dataRoot).enabled[id] !== false
}

export function setReminderEnabled(dataRoot: string, id: string, enabled: boolean): ReminderSettings {
  if (!isReminderId(id)) throw new Error(`未知提醒：${id}`)
  const settings = readReminderSettings(dataRoot)
  settings.enabled[id] = enabled
  const path = settingsPath(dataRoot)
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8')
  try {
    renameSync(tmp, path)
  } catch {
    try {
      rmSync(path, { force: true })
    } catch {
      /* ignore */
    }
    renameSync(tmp, path)
  }
  return settings
}

export function listReminderSettings(dataRoot: string): Array<{ id: ReminderId; enabled: boolean }> {
  const settings = readReminderSettings(dataRoot)
  return REMINDER_IDS.map((id) => ({ id, enabled: settings.enabled[id] !== false }))
}
