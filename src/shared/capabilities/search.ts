/** 搜索能力的共享类型：多 provider、原生探测状态、统一结果结构。 */

export type SearchProviderId = 'model-native' | 'external-service' | 'work-browser'

export type NativeSearchStatus = 'unknown' | 'supported' | 'unsupported' | 'degraded'

export interface SearchResult {
  title: string
  url: string
  snippet: string
  publishedAt?: string
}

/** 模型连接信息（只用于探测/调用，不落盘密钥）。 */
export interface NativeSearchConnection {
  baseUrl: string
  apiKey: string
  model: string
  style?: string
  provider?: string
}

/** 每个模型配置的原生搜索探测记录；key 为连接指纹。 */
export interface ModelSearchProbeEntry {
  key: string
  baseUrl: string
  model: string
  keyFingerprint: string
  status: NativeSearchStatus
  checkedAt?: string
  latencyMs?: number
  error?: string
  degradedUntil?: string
}

export interface SearchOutcome {
  results: SearchResult[]
  provider: SearchProviderId
  /** 是否发生降级（原生失败 → 外部） */
  degraded: boolean
  /** 本轮原生搜索状态（用于审计/详情） */
  nativeStatus: NativeSearchStatus
}
