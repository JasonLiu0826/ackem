import type { CapabilityDescriptor } from '../../../shared/capabilities'
import { SEARCH_CAPABILITY_DESCRIPTOR } from './search/descriptor'
import { SCHEDULE_CAPABILITY_DESCRIPTOR } from './schedule/descriptor'
import { MEMORY_CAPABILITY_DESCRIPTOR } from './memory/descriptor'

/**
 * 代码内置能力（规范卡片）。
 * 注册表启动时优先登记这些卡片；旧 Skill/Plugin 若声明了相同 legacyId，会被跳过，
 * 从而保证一个能力只有一张卡（P4 逐步把更多能力迁到 builtin/）。
 */
export const BUILTIN_CAPABILITY_DESCRIPTORS: CapabilityDescriptor[] = [
  SEARCH_CAPABILITY_DESCRIPTOR,
  SCHEDULE_CAPABILITY_DESCRIPTOR,
  MEMORY_CAPABILITY_DESCRIPTOR
]
