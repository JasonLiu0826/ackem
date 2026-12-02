/**
 * 思考强度的领域类型。
 *
 * 这一层不依赖 React、Electron 或任何宿主代码，因此 Web 端、工作页、
 * 甚至将来的移动端都可以直接复用同一套语义。
 */

/** 用户可选的四档 + 关闭。 */
export type ReasoningLevel = 'off' | 'low' | 'medium' | 'high' | 'max'

/** 厂商侧真正意义上的"档位"（不含关闭）。 */
export type EffortLevel = Exclude<ReasoningLevel, 'off'>

/** 推理参数方言：决定请求体里拼什么样的字段。 */
export type ReasoningStyle =
  | 'deepseek'
  | 'openai'
  | 'qwen'
  | 'glm'
  | 'kimi'
  | 'anthropic'
  | 'gemini'
  | 'none'

/** 一个模型对思考强度的支持能力。 */
export interface ReasoningCapability {
  style: ReasoningStyle
  /** 该模型真实支持的档位，升序。空数组表示不支持思考。 */
  levels: EffortLevel[]
  /** 能否关闭思考。GLM-5.3 这类强制思考的模型为 false。 */
  canDisable: boolean
  /** 打开思考时的默认档位。 */
  defaultLevel: EffortLevel
}

/** 模型用途：文本对话 / 图片生成。 */
export type ModelKind = 'chat' | 'image'

/** 用户注册的一个模型槽位。 */
export interface ModelProfile {
  id: string
  kind: ModelKind
  label: string
  baseUrl: string
  /** 厂商侧 model id。 */
  model: string
  /** 凭证存储中的密钥引用；缺省表示回退到全局 key。 */
  credentialId?: string
  reasoning: ReasoningCapability
  contextWindow?: number
  vision?: boolean
}
