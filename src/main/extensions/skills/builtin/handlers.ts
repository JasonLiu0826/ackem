import type { SkillHandler } from '../types'
import { webSearchSkill } from './tool/web-search/skill'
import { planDocumentSkill } from './tool/plan-document/skill'
import { emergencyCompanionSkill } from './keyword/emergency-companion/skill'
import { sedentaryReminderSkill } from './scheduled/sedentary-reminder/skill'
import { drinkWaterReminderSkill } from './scheduled/drink-water-reminder/skill'
import { lateNightReminderSkill } from './scheduled/late-night-reminder/skill'
import { weatherSenseSkill } from './tool/weather-sense/skill'
import { diaryAutoSkill } from './diary-auto/skill'
import { focusModeSyncSkill } from './system_event/focus-mode-sync/skill'
import { offlineThoughtSkill } from './offline-thought/skill'
import { moodDiaryDetailSkill } from './engine_event/mood-diary-detail/skill'
import { birthdayDetectSkill } from './keyword/birthday-detect/skill'
import { lightScheduleSkill } from './tool/light-schedule/skill'
import { funProfileSkill } from './tool/fun-profile/skill'
import { dreamGeneratorSkill } from './tool/dream-generator/skill'
import { fileOpsSkill } from './tool/file-ops/skill'
import { ambientRecallSkill } from './scheduled/ambient-recall/skill'
import { proceduralMemorySkill } from './engine_event/procedural-memory/skill'
import { growthUnlockSkill } from './engine_event/growth-unlock/skill'
import { mediaCoWatchSkill } from './system_event/media-co-watch/skill'

/** Builtins supply handlers only. Availability belongs to the capability card. */
export const builtinSkillHandlers: readonly SkillHandler[] = [
  webSearchSkill,
  planDocumentSkill,
  emergencyCompanionSkill,
  sedentaryReminderSkill,
  drinkWaterReminderSkill,
  lateNightReminderSkill,
  weatherSenseSkill,
  diaryAutoSkill,
  focusModeSyncSkill,
  offlineThoughtSkill,
  moodDiaryDetailSkill,
  birthdayDetectSkill,
  lightScheduleSkill,
  funProfileSkill,
  dreamGeneratorSkill,
  fileOpsSkill,
  ambientRecallSkill,
  proceduralMemorySkill,
  growthUnlockSkill,
  mediaCoWatchSkill
]
