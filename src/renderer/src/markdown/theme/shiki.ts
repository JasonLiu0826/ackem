import type { HighlighterCore, ThemeRegistration } from 'shiki'

import { isPlainTextLanguage, normalizeCodeLanguage } from '../core/languages'

/**
 * 代码高亮：单例 + 按语言懒加载。
 *
 * - 主包不背 shiki：只在第一次真正渲染代码块时才 import。
 * - 语言包也按需加载：借用 shiki 的 `bundledLanguages` 动态入口，
 *   因此理论上 shiki 收录的全部语言都能用，但只有实际出现的语言才会下载对应 chunk。
 * - 主题锁深色，配色统一在冷色相里，和天蓝 / 藕紫 / 青柠三套强调色都不打架。
 */

export const MD_THEME = 'ackem-cold'
export const MD_LIGHT_THEME = 'ackem-cold-light'

const lightTheme: ThemeRegistration = {
  name: MD_LIGHT_THEME,
  type: 'light',
  colors: {
    'editor.background': '#f6f7f9',
    'editor.foreground': '#24292f'
  },
  settings: [
    { settings: { foreground: '#24292f', background: '#f6f7f9' } },
    {
      scope: ['comment', 'punctuation.definition.comment'],
      settings: { foreground: '#6e7781', fontStyle: 'italic' }
    },
    {
      scope: ['keyword', 'storage', 'storage.type', 'modifier'],
      settings: { foreground: '#0550ae' }
    },
    {
      scope: ['string', 'constant.character', 'string.quoted'],
      settings: { foreground: '#0a7d33' }
    },
    {
      scope: ['constant.numeric', 'constant.language', 'constant.other'],
      settings: { foreground: '#8250df' }
    },
    {
      scope: ['entity.name.function', 'support.function', 'meta.function-call'],
      settings: { foreground: '#0969da' }
    },
    {
      scope: ['entity.name.type', 'support.type', 'entity.other.inherited-class'],
      settings: { foreground: '#0f766e' }
    },
    {
      scope: ['variable', 'variable.other', 'meta.object-literal.key'],
      settings: { foreground: '#24292f' }
    },
    {
      scope: ['keyword.operator', 'punctuation', 'punctuation.separator'],
      settings: { foreground: '#57606a' }
    },
    {
      scope: ['entity.name.tag', 'punctuation.definition.tag'],
      settings: { foreground: '#0550ae' }
    },
    {
      scope: ['attribute.name', 'entity.other.attribute-name'],
      settings: { foreground: '#8250df' }
    },
    {
      scope: ['markup.heading', 'markup.bold'],
      settings: { foreground: '#0969da', fontStyle: 'bold' }
    },
    {
      scope: ['markup.inserted'],
      settings: { foreground: '#0a7d33' }
    },
    {
      scope: ['markup.deleted'],
      settings: { foreground: '#cf222e' }
    }
  ]
}

const coldTheme: ThemeRegistration = {
  name: MD_THEME,
  type: 'dark',
  colors: {
    'editor.background': '#0d0d0d',
    'editor.foreground': '#e6e6e6'
  },
  settings: [
    { settings: { foreground: '#e6e6e6', background: '#0d0d0d' } },
    {
      scope: ['comment', 'punctuation.definition.comment'],
      settings: { foreground: '#6b7280', fontStyle: 'italic' }
    },
    {
      scope: ['keyword', 'storage', 'storage.type', 'modifier'],
      settings: { foreground: '#8ecbff' }
    },
    {
      scope: ['string', 'constant.character', 'string.quoted'],
      settings: { foreground: '#9bc58d' }
    },
    {
      scope: ['constant.numeric', 'constant.language', 'constant.other'],
      settings: { foreground: '#c0abe9' }
    },
    {
      scope: ['entity.name.function', 'support.function', 'meta.function-call'],
      settings: { foreground: '#86beee' }
    },
    {
      scope: ['entity.name.type', 'support.type', 'entity.other.inherited-class'],
      settings: { foreground: '#7fd4c8' }
    },
    {
      scope: ['variable', 'variable.other', 'meta.object-literal.key'],
      settings: { foreground: '#d8d8d8' }
    },
    {
      scope: ['keyword.operator', 'punctuation', 'punctuation.separator'],
      settings: { foreground: '#9b9b9b' }
    },
    {
      scope: ['entity.name.tag', 'punctuation.definition.tag'],
      settings: { foreground: '#8ecbff' }
    },
    {
      scope: ['attribute.name', 'entity.other.attribute-name'],
      settings: { foreground: '#c0abe9' }
    },
    {
      scope: ['markup.heading', 'markup.bold'],
      settings: { foreground: '#86beee', fontStyle: 'bold' }
    },
    {
      scope: ['markup.inserted'],
      settings: { foreground: '#9bc58d' }
    },
    {
      scope: ['markup.deleted'],
      settings: { foreground: '#f3a0a9' }
    }
  ]
}

type LanguageLoader = () => Promise<unknown>

let corePromise: Promise<HighlighterCore> | null = null
const loadedLanguages = new Set<string>()

async function ensureCore(): Promise<HighlighterCore> {
  corePromise ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript')
    ])
    return createHighlighterCore({
      themes: [coldTheme, lightTheme],
      langs: [],
      // 默认的 Oniguruma 引擎依赖 WASM，在 Electron 渲染进程里加载会失败，
      // 失败又被上层静默降级成纯文本，表现就是"代码完全没有颜色"。
      engine: createJavaScriptRegexEngine()
    })
  })()
  return corePromise
}

/** shiki 收录语言的动态入口：全部语言都能按需加载，但只有用到的才下载。 */
async function languageLoader(id: string): Promise<LanguageLoader | null> {
  const { bundledLanguages } = await import('shiki')
  const map = bundledLanguages as unknown as Record<string, LanguageLoader | undefined>
  return map[id] ?? null
}

/**
 * 高亮一段代码；语言不可用或高亮失败时返回 null（调用方保留纯文本）。
 */
export async function highlightCode(code: string, rawLang: string): Promise<string | null> {
  if (isPlainTextLanguage(rawLang)) return null
  const id = normalizeCodeLanguage(rawLang)
  if (!id) return null

  try {
    const core = await ensureCore()
    if (!loadedLanguages.has(id)) {
      const loader = await languageLoader(id)
      if (!loader) return null
      await core.loadLanguage(loader as Parameters<HighlighterCore['loadLanguage']>[0])
      loadedLanguages.add(id)
    }
    // 双主题输出：颜色写成 CSS 变量，深浅主题切换时无需重新高亮
    const full = core.codeToHtml(code, {
      lang: id,
      themes: { light: MD_LIGHT_THEME, dark: MD_THEME },
      defaultColor: false
    })
    const open = full.indexOf('<code')
    const start = full.indexOf('>', open) + 1
    const end = full.lastIndexOf('</code>')
    return start > 0 && end > start ? full.slice(start, end) : null
  } catch {
    // 语言未收录 / 加载失败：保持纯文本，不报错
    return null
  }
}

/** 该语言是否已经加载过（测试与调试用）。 */
export function isLanguageLoaded(rawLang: string): boolean {
  const id = normalizeCodeLanguage(rawLang)
  return Boolean(id && loadedLanguages.has(id))
}
