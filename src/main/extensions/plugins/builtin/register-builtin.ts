// 内置 Plugin 注册表
// stub.ts 非运行时 — 见 extensions/STUB_FILES.md（FIX-033）

import type { PluginInstallations } from '../installations'
import { registerBuiltinThemeToggle } from './theme/theme-toggle/register'
import { registerBuiltinTtsVoice } from './tool/tts-voice/register'
// P-05 screenshot: deprecated 2026-06-06，代码保留作底层能力，不再注册
// import { registerBuiltinScreenshot } from './tool/screenshot/register'
import { registerBuiltinForegroundDetect } from './behavior/foreground-detect/register'

/** 注册所有已实装的内置 Plugin */
export async function registerBuiltinPlugins(registry: PluginInstallations): Promise<void> {
  await registerBuiltinThemeToggle(registry)
  await registerBuiltinTtsVoice(registry)
  // P-05 screenshot: deprecated 2026-06-06
  // await registerBuiltinScreenshot(registry)
  // 屏幕特效：暂时下架，代码保留，未来可能重启
  // Live2D 桌宠：暂时下架，代码保留，未来可能重启
  await registerBuiltinForegroundDetect(registry)
}

/** 内置 Plugin 注册入口（规划/下线占位已封存，见 _design/能力封存清单） */
