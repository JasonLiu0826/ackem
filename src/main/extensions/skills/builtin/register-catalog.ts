// 规划中 Skill 占位注册表
// 当前无规划项；封存记录见 _design/能力封存清单-2026-12-04.md
import type { SkillRegistry } from '../registry'

const PLACEHOLDER_SKILL_MANIFESTS_RAW: ReadonlyArray<never> = []

export const CATALOG_PLANNED_SKILL_MANIFESTS = PLACEHOLDER_SKILL_MANIFESTS_RAW
export const CATALOG_PLANNED_SKILL_IDS: readonly string[] = []
export const PLACEHOLDER_SKILL_IDS: readonly string[] = []

/** 规划项已封存，暂无需要注册的占位 Skill */
export async function registerSkillCatalogPlaceholders(_registry: SkillRegistry): Promise<void> {
  void _registry
}
