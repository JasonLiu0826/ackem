// [memory-viz/tokens] — 记忆可视化的共用设计 token（明暗双模式）
//
// 六域配色、子类中文名、衰减 λ 全表。任何视图都必须从这里取，
// 不允许各自再抄一份（此前 AssocNetworkView / KgGraphView / DecayCurveView
// 各有一份硬编码调色板，已经漂移过）。
//
// 两套渲染策略，不是换色值那么简单：
//   · 深色：加色混合 + bloom，靠「发光」建立层次
//   · 浅色：加色混合在白底上会直接消失，所以改为普通混合；
//           bloom 关闭；球体用暗边缘而不是亮边缘；光点用暖褐色而不是发光点

import { getLocale, t } from '../../lib/i18n'

export type VizMode = 'light' | 'dark'

export type DomainKey = 'IDENTITY' | 'SOCIAL' | 'DAILY_LIFE' | 'PURSUITS' | 'INNER_WORLD' | 'TEMPORAL'

export const DOMAIN_KEYS: DomainKey[] = [
  'IDENTITY',
  'SOCIAL',
  'DAILY_LIFE',
  'PURSUITS',
  'INNER_WORLD',
  'TEMPORAL'
]

type DomainMeta = { hue: number; sat: number; light: number; name: string }

// 深色画布：高明度、中等饱和，靠辉光区分
const DOMAIN_DARK: Record<DomainKey, DomainMeta> = {
  IDENTITY: { hue: 0.075, sat: 0.62, light: 0.66, name: '身份' },
  SOCIAL: { hue: 0.93, sat: 0.56, light: 0.63, name: '社交' },
  DAILY_LIFE: { hue: 0.385, sat: 0.5, light: 0.58, name: '日常' },
  PURSUITS: { hue: 0.575, sat: 0.64, light: 0.5, name: '追求' },
  INNER_WORLD: { hue: 0.76, sat: 0.46, light: 0.64, name: '内心' },
  TEMPORAL: { hue: 0.055, sat: 0.19, light: 0.76, name: '此刻' }
}

// 浅色画布：低明度、高饱和。白底上高明度色会糊成一片
const DOMAIN_LIGHT: Record<DomainKey, DomainMeta> = {
  IDENTITY: { hue: 0.075, sat: 0.7, light: 0.45, name: '身份' },
  SOCIAL: { hue: 0.93, sat: 0.62, light: 0.44, name: '社交' },
  DAILY_LIFE: { hue: 0.385, sat: 0.6, light: 0.36, name: '日常' },
  PURSUITS: { hue: 0.575, sat: 0.72, light: 0.36, name: '追求' },
  INNER_WORLD: { hue: 0.76, sat: 0.54, light: 0.46, name: '内心' },
  TEMPORAL: { hue: 0.055, sat: 0.28, light: 0.56, name: '此刻' }
}

const FALLBACK_DARK: DomainMeta = { hue: 0.6, sat: 0.1, light: 0.6, name: '其他' }
const FALLBACK_LIGHT: DomainMeta = { hue: 0.6, sat: 0.18, light: 0.42, name: '其他' }

/** 未显式传 mode 时，跟随当前 document 主题（组件里就不用层层传参） */
function currentMode(): VizMode {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

export function domainMeta(domain: string, mode: VizMode = currentMode()): DomainMeta {
  const table = mode === 'light' ? DOMAIN_LIGHT : DOMAIN_DARK
  return table[domain as DomainKey] ?? (mode === 'light' ? FALLBACK_LIGHT : FALLBACK_DARK)
}

/** 领域的显示名。优先走 i18n（domain.*），没有翻译再回落到内置中文名 */
export function domainName(domain: string): string {
  const key = `domain.${domain}`
  const translated = t(key)
  if (translated && translated !== key) return translated
  return domainMeta(domain).name
}

/** 深空底色。浅色场景请用 scenePalette(mode).bg，不要用这个常量 */
export const SURFACE_BG = '#05060a'

export function domainColor(domain: string, mode?: VizMode): string {
  const dm = domainMeta(domain, mode)
  const m = mode ?? currentMode()
  const light = m === 'light' ? dm.light : Math.min(74, dm.light * 100) / 100
  return `hsl(${Math.round(dm.hue * 360)} ${Math.round(dm.sat * 100)}% ${Math.round(light * 100)}%)`
}

/** 子类中文名（与 taxonomy.ts 的 25 个子类一一对应） */
export const SUB_LABEL: Record<string, string> = {
  BASIC_PROFILE: '基本档案',
  LIFE_STORY: '人生经历',
  VALUES_BELIEFS: '价值信念',
  SELF_PERCEPTION: '自我认知',
  OUR_BOND: '我们的关系',
  FAMILY: '家人',
  FRIENDS: '朋友',
  PARTNER: '伴侣',
  ROUTINES: '作息',
  HEALTH: '健康',
  LIVING_SPACE: '居住空间',
  LIFESTYLE: '生活方式',
  CAREER: '职业',
  LEARNING: '学习',
  GOALS: '目标',
  PROJECTS: '项目',
  PROCEDURES: '做事方式',
  MOOD: '情绪',
  TASTES: '偏好',
  VULNERABILITIES: '脆弱处',
  INSIDE_JOKES: '默契',
  NOW: '此刻',
  COMMITMENTS: '承诺',
  PLANS: '计划',
  WORLD: '外部世界'
}

export function subLabel(sub: string): string {
  const key = `sub.${sub}`
  const translated = t(key)
  if (translated && translated !== key) return translated
  // 英文环境下没有子类翻译时，用可读的枚举名而不是中文
  if (getLocale() === 'en') return sub.toLowerCase().replace(/_/g, ' ')
  return SUB_LABEL[sub] ?? sub.toLowerCase().replace(/_/g, ' ')
}

/**
 * 衰减 λ 全表（来自 main 侧 taxonomy.ts 的 CATEGORY_META）。
 * 注意：这是渲染层唯一的副本，改 λ 时必须同步 taxonomy.ts；
 * 更彻底的做法是让 memory:list 顺带返回 decayLambda。
 * 另外这里**没有**体现巩固规则（consolidated 取 min(λ, 0.003)），
 * 所以巩固过的事实，浮卡里的曲线会比真实衰减更快 —— 待后端补字段后修掉。
 */
export const DECAY_LAMBDA: Record<string, number> = {
  BASIC_PROFILE: 0.001,
  LIFE_STORY: 0.001,
  VALUES_BELIEFS: 0.003,
  SELF_PERCEPTION: 0.005,
  OUR_BOND: 0.001,
  FAMILY: 0.002,
  FRIENDS: 0.005,
  PARTNER: 0.003,
  ROUTINES: 0.008,
  HEALTH: 0.002,
  LIVING_SPACE: 0.01,
  LIFESTYLE: 0.01,
  CAREER: 0.005,
  LEARNING: 0.008,
  GOALS: 0.005,
  PROJECTS: 0.008,
  PROCEDURES: 0.002,
  MOOD: 0.05,
  TASTES: 0.005,
  VULNERABILITIES: 0.003,
  INSIDE_JOKES: 0.005,
  NOW: 0.1,
  COMMITMENTS: 0,
  PLANS: 0.02,
  WORLD: 0.1
}

export function decayLambda(sub: string): number {
  return DECAY_LAMBDA[sub] ?? 0.01
}

export function halfLifeOf(lambda: number): number {
  return lambda === 0 ? Infinity : Math.LN2 / lambda
}

/* ───────────────── 场景级配色 ───────────────── */

export type ScenePalette = {
  bg: string
  /** 加色混合只适合深色底；浅色必须走普通混合，否则什么都看不见 */
  additive: boolean
  fogDensity: number
  edgeColor: number
  edgeOpacity: number
  /** 聚焦时其他边降到多少 */
  edgeDimOpacity: number
  focusEdgeColor: number
  particleColor: number
  particleOpacity: number
  labelInk: [number, number, number]
  labelAlpha: number
  coreInner: string
  coreMid: string
  coreScale: number
  haloAlpha: number
  haloScale: number
  /** 球体着色：浅色模式用暗边缘建立轮廓 */
  sphereRimDarken: number
  sphereAmbient: number
  bloom: { strength: number; radius: number; threshold: number } | null
  dustColor: number
  dustOpacity: number
  /** 雾（私密记忆）的色 */
  fogColor: string
}

// 「纸上星图」：白底、高饱和、暗边缘、无辉光
const LIGHT_PALETTE: ScenePalette = {
  bg: '#f7f6f3',
  additive: false,
  fogDensity: 0.00052,
  edgeColor: 0x8b95a7,
  // 白底上线条一多就脏：普通连线压淡，靠「点中后高亮」来表达关系
  edgeOpacity: 0.28,
  edgeDimOpacity: 0.05,
  focusEdgeColor: 0x8a5620,
  particleColor: 0x8a5a2b,
  particleOpacity: 0.4,
  // 标签必须压得住白底，否则整个空间没有可读的锚点
  labelInk: [28, 28, 28],
  labelAlpha: 0.62,
  coreInner: 'rgba(255,214,160,0.16)',
  coreMid: 'rgba(248,224,190,0.07)',
  coreScale: 620,
  haloAlpha: 0.2,
  haloScale: 4.2,
  sphereRimDarken: 0.38,
  sphereAmbient: 0.62,
  bloom: null,
  dustColor: 0xb9b2a6,
  dustOpacity: 0.5,
  fogColor: '#f7f6f3'
}

// 「深空」：黑底、发光、加色、bloom
const DARK_PALETTE: ScenePalette = {
  bg: '#05060a',
  additive: true,
  fogDensity: 0.00042,
  edgeColor: 0x9aa8c4,
  edgeOpacity: 0.15,
  edgeDimOpacity: 0.018,
  focusEdgeColor: 0xffd9a8,
  particleColor: 0xffe6c0,
  particleOpacity: 0.95,
  labelInk: [198, 206, 224],
  labelAlpha: 0.2,
  coreInner: 'rgba(255,244,224,0.20)',
  coreMid: 'rgba(255,232,204,0.075)',
  coreScale: 620,
  haloAlpha: 1,
  haloScale: 4.8,
  sphereRimDarken: 0,
  sphereAmbient: 0.28,
  bloom: { strength: 0.52, radius: 0.55, threshold: 0.34 },
  dustColor: 0x5a6274,
  dustOpacity: 0.5,
  fogColor: '#05060a'
}

export function scenePalette(mode: VizMode): ScenePalette {
  return mode === 'light' ? LIGHT_PALETTE : DARK_PALETTE
}

/* ───────────────── 热力图 ───────────────── */

/**
 * 情绪效价 → 冷暖色。
 * strong=true 时返回实色（格子用，配深色文字，深浅主题都成立）；
 * 否则返回带透明度的版本（图例渐变用）。
 * intensity 越大，实色越深。
 */
export function heatColor(valence: number, intensity: number, strong = false): string {
  const t01 = (Math.max(-1, Math.min(1, valence)) + 1) / 2
  // 实色格子配深色数字：蓝色一端不能压太深，否则数字读不出来
  const cool = strong ? [124, 156, 196] : [110, 146, 190]
  const warm = strong ? [224, 176, 112] : [232, 176, 109]
  const c = warm.map((w, k) => Math.round(cool[k] + (w - cool[k]) * t01))
  if (strong) {
    // 越强越深，但整体提亮，保住深色文字的对比度
    const k = 0.92 + 0.08 * (1 - Math.min(1, Math.max(0, intensity)))
    const s = c.map((v) => Math.round(Math.min(255, v * k + 16 * (1 - k) + 6)))
    return `rgb(${s[0]},${s[1]},${s[2]})`
  }
  const a = 0.24 + 0.66 * Math.min(1, intensity)
  return `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`
}

export function privacyIsHidden(privacyLevel: string | undefined): boolean {
  return privacyLevel === 'intimate' || privacyLevel === 'explicit'
}
