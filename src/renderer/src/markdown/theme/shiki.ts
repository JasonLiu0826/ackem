import type { Highlighter, ThemeRegistration } from 'shiki'

/**
 * 代码高亮：单例 + 懒加载。
 *
 * 只在第一次真正渲染代码块时才 `import('shiki')`，主包不背这部分体积。
 * 主题锁深（#0d0d0d），配色统一在冷色相里，和天蓝 / 藕紫 / 青柠三套强调色都不打架。
 */

export const MD_THEME = 'ackem-cold'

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

/** 只加载常用语言；未知语言退回纯等宽文本。 */
export const MD_CODE_LANGS = [
  'typescript',
  'javascript',
  'tsx',
  'jsx',
  'json',
  'python',
  'bash',
  'sql',
  'html',
  'css',
  'markdown',
  'diff',
  'yaml',
  'go',
  'rust',
  'java',
  'c',
  'cpp',
  'xml'
]

let highlighterPromise: Promise<Highlighter> | null = null

export function loadHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = import('shiki').then(({ createHighlighter, createJavaScriptRegexEngine }) =>
      createHighlighter({
        themes: [coldTheme],
        langs: MD_CODE_LANGS,
        // 默认的 Oniguruma 引擎依赖 WASM，在 Electron 渲染进程里加载会失败，
        // 失败又被上层静默降级成纯文本，表现就是"代码完全没有颜色"。
        engine: createJavaScriptRegexEngine()
      })
    )
  }
  return highlighterPromise
}
