import {
  CAPABILITY_SCHEMA_VERSION,
  type CapabilityDescriptor
} from '../../../../shared/capabilities'

/**
 * 统一「日程与提醒」能力卡片。
 *
 * 过渡期执行器复用旧 light-schedule skill（runtime.legacyId），
 * 后续 P4 把三个提醒技能合并进同一领域服务后，只替换 executor，不动卡片。
 */
export const SCHEDULE_CAPABILITY_DESCRIPTOR: CapabilityDescriptor = {
  schemaVersion: CAPABILITY_SCHEMA_VERSION,
  id: 'builtin/schedule@1.0.0',
  slug: 'schedule',
  name: '日程与提醒',
  description: '添加/查看/删除日程与提醒；统一承接计划、轻量日程和提醒类需求',
  domain: 'schedule',
  kind: 'tool',
  source: 'builtin',
  activation: 'active',
  triggers: {
    explicit: ['/schedule', '/日程', '/提醒'],
    keywords: ['提醒我', '日程', '安排', '闹钟'],
    modes: ['dispatched']
  },
  input: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['add', 'list', 'remove', 'reminders', 'set-reminder'],
        description: '操作类型'
      },
      content: { type: 'string', description: '日程内容' },
      date: { type: 'string', description: '日期（支持今天/明天）' },
      time: { type: 'string', description: '时间 HH:mm' },
      reminderId: { type: 'string', description: '提醒 id（如 ackem/sedentary-reminder@0.0.1）' },
      enabled: { type: 'boolean', description: '开启/关闭提醒' }
    },
    required: ['action']
  },
  output: { format: 'json' },
  permissions: ['readonly', 'data_write'],
  permissionsByAction: {
    list: ['readonly'],
    reminders: ['readonly'],
    add: ['data_write'],
    remove: ['data_write'],
    'set-reminder': ['data_write']
  },
  limits: { timeoutMs: 5000 },
  risk: 'normal',
  exposeToModel: false,
  invocation: { primary: 'router', fallback: 'model', allowRepeatPerTurn: false },
  runtime: {
    type: 'inprocess',
    engine: 'ackem',
    legacyId: 'ackem/light-schedule@0.0.1',
    legacyIds: [
      'ackem/sedentary-reminder@0.0.1',
      'ackem/drink-water-reminder@0.0.1',
      'ackem/late-night-reminder@0.0.1'
    ]
  },
  version: '1.0.0',
  ui: { group: 'schedule' }
}
