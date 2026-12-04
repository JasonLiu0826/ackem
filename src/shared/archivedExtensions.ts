/**
 * 已封存/下架的内置能力 ID。
 *
 * 代码与注册入口已删除或下架，但用户数据目录里的注册表可能残留旧条目；
 * 启动时统一清理，保证这些能力不再出现在能力菜单中。
 *
 * 封存记录见 _design/能力封存清单-2026-12-04.md
 */

export const ARCHIVED_SKILL_IDS: readonly string[] = [
  'ackem/markdown-table@1.0.0',
  'ackem/pet-interaction@0.0.1',
  'ackem/shared-experience@0.0.1',
  'ackem/backup-migrate@0.0.1'
]

export const ARCHIVED_PLUGIN_IDS: readonly string[] = [
  'ackem/desktop-float@0.0.1',
  'ackem/speech-bubble@0.0.1',
  'ackem/proactive-notify@0.0.1',
  'ackem/recycle-bin-meta@0.0.1',
  'ackem/browser-history@0.0.1',
  'ackem/clipboard-read@0.0.1',
  'ackem/bgm-music@0.0.1',
  'ackem/personality-pack@0.0.1',
  'ackem/prompt-mod@0.0.1',
  'ackem/plugin-marketplace@0.0.1',
  'ackem/screenshot@0.0.1',
  // 暂未完成、先下架；代码保留，未来可能重启
  'ackem/screen-effects@0.0.1',
  'ackem/live2d-desktop@0.0.1'
]
