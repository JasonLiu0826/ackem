/**
 * 思考强度：类型、档位折叠、厂商参数映射。
 *
 * 该模块是纯函数集合，不导入 React / Electron，
 * 主进程、渲染进程与嵌入式工作页共用同一套实现。
 */
export type {
  EffortLevel,
  ModelKind,
  ModelProfile,
  ReasoningCapability,
  ReasoningLevel,
  ReasoningStyle,
} from './types'
export {
  EFFORT_ORDER,
  REASONING_LEVELS,
  clampLevel,
  isEffortLevel,
  isFolded,
  isReasoningLevel,
  selectableLevels,
} from './levels'
export {
  buildReasoningParams,
  describeReasoningParams,
  resolveLevel,
  type ReasoningRequestParams,
} from './params'
export {
  NO_REASONING,
  REASONING_PRESETS,
  capabilityForStyle,
  detectStyleFromBaseUrl,
} from './presets'
