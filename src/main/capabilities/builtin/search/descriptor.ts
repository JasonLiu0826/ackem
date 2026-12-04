import {
  CAPABILITY_SCHEMA_VERSION,
  type CapabilityDescriptor
} from '../../../../shared/capabilities'

/** 统一搜索能力卡片（P2 接入 Invoker 后正式注册；P1 先作为能力实现的单一描述）。 */
export const SEARCH_CAPABILITY_DESCRIPTOR: CapabilityDescriptor = {
  schemaVersion: CAPABILITY_SCHEMA_VERSION,
  id: 'builtin/search@1.0.0',
  slug: 'search',
  name: '网页搜索',
  description: '搜索互联网并返回带来源的结果；优先模型原生搜索，失败自动降级外部搜索',
  domain: 'info',
  kind: 'tool',
  source: 'builtin',
  activation: 'active',
  triggers: {
    explicit: ['/search'],
    keywords: ['搜索', '查一下', '最新消息', '搜一下'],
    modes: ['dispatched']
  },
  input: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '搜索词' },
      recencyDays: { type: 'number', description: '只要最近 N 天' },
      allowed_domains: { type: 'array', items: { type: 'string' }, description: '限定域名' }
    },
    required: ['query']
  },
  output: { format: 'json' },
  permissions: ['network_outbound'],
  limits: { timeoutMs: 20_000, maxOutputChars: 8_000 },
  risk: 'normal',
  exposeToModel: true,
  invocation: { primary: 'model', fallback: 'router', allowRepeatPerTurn: false, toolName: 'web_search' },
  runtime: { type: 'inprocess', engine: 'ackem', legacyId: 'ackem/web-search@1.0.0' },
  version: '1.0.0',
  ui: { group: 'info' }
}
