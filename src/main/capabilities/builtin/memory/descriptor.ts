import {
  CAPABILITY_SCHEMA_VERSION,
  type CapabilityDescriptor
} from '../../../../shared/capabilities'

/**
 * 统一「记忆」服务卡。
 *
 * 过渡期：这些旧能力仍由各自 handler/引擎事件执行；
 * 能力菜单只保留一张「记忆」服务，不再把 5 个后台技能分别列出。
 * 后续记忆引擎包装完成后，再把 remember/recall 等动作挂到这张卡上。
 */
export const MEMORY_CAPABILITY_DESCRIPTOR: CapabilityDescriptor = {
  schemaVersion: CAPABILITY_SCHEMA_VERSION,
  id: 'builtin/memory@1.0.0',
  slug: 'memory',
  name: '记忆',
  description: '长期记忆的写入、召回与维护；统一承接日记、回忆、生日与程序性记忆',
  domain: 'memory',
  kind: 'tool',
  source: 'builtin',
  activation: 'active',
  triggers: {
    explicit: ['/memory', '/记忆'],
    keywords: ['记住', '回忆', '生日', '日记'],
    modes: ['engine_event', 'scheduled', 'dispatched']
  },
  input: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['remember', 'recall'], description: '记 / 回忆' },
      content: { type: 'string', description: '要记住的内容（remember）' },
      query: { type: 'string', description: '回忆关键词（recall）' },
      limit: { type: 'number', description: '返回条数，默认 8' }
    },
    required: ['action']
  },
  output: { format: 'text' },
  permissions: ['data_write'],
  limits: { timeoutMs: 10_000, maxOutputChars: 8_000 },
  risk: 'normal',
  exposeToModel: false,
  invocation: { primary: 'router', allowRepeatPerTurn: false },
  runtime: {
    type: 'inprocess',
    engine: 'ackem',
    legacyIds: [
      'ackem/procedural-memory@0.0.1',
      'ackem/ambient-recall@0.0.1',
      'ackem/mood-diary-detail@0.0.1',
      'ackem/diary-auto@0.1.0',
      'ackem/birthday-detect@0.0.1'
    ]
  },
  version: '1.0.0',
  ui: { group: 'memory' }
}
