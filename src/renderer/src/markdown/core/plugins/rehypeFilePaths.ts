import type { Element, ElementContent, Root, Text } from 'hast'

/**
 * 产出文件路径 → 可点击链接。
 *
 * 这是 Ackem 的产品特性，不是 markdown 标准，因此做成可选插件：
 * 由宿主在 features.filePaths 打开时才挂载。
 *
 * 放在 sanitize 之后执行：链接由本模块生成、属性可信，不需要再过白名单；
 * 同时避免 `data-reveal-path` 这类自定义属性被 sanitize 剥掉。
 */

const FILE_EXT =
  '(?:txt|md|log|json|csv|ts|tsx|js|jsx|html|css|yaml|yml|xml|py|rs|go|sql|sh|bat|ps1|toml|ini|env|c|cpp|h|pdf|png|jpg|jpeg|svg|docx|xlsx)'

const FILE_PATH_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_@:/.-])((?:[A-Za-z]:[\\\\/])?(?:[\\p{L}\\p{N}_().~@-]+[\\\\/])*[\\p{L}\\p{N}_().~-]+\\.${FILE_EXT})(?![\\p{L}\\p{N}_])`,
  'giu'
)

const EXACT_FILE_RE = new RegExp(`^(?![a-z]+://).+\\.${FILE_EXT}$`, 'iu')

const SKIP_TAGS = new Set(['a', 'pre', 'script', 'style', 'textarea'])

function link(path: string, label: string): Element {
  return {
    type: 'element',
    tagName: 'a',
    properties: {
      href: '#',
      className: ['md-file-link'],
      title: '预览文件',
      'data-reveal-path': path
    },
    children: [{ type: 'text', value: label } as Text]
  }
}

function splitText(value: string): Array<Text | Element> {
  const parts: Array<Text | Element> = []
  let last = 0
  FILE_PATH_RE.lastIndex = 0
  for (const match of value.matchAll(FILE_PATH_RE)) {
    const index = match.index ?? 0
    if (index > last) parts.push({ type: 'text', value: value.slice(last, index) })
    parts.push(link(match[0], match[0]))
    last = index + match[0].length
  }
  if (last < value.length) parts.push({ type: 'text', value: value.slice(last) })
  return parts.length > 0 ? parts : [{ type: 'text', value }]
}

function textOf(node: Element): string {
  return (node.children ?? [])
    .map((child) => (child.type === 'text' ? child.value : ''))
    .join('')
}

function walk(node: Element | Root, insideLink: boolean): void {
  if (!node.children) return
  const next: ElementContent[] = []

  for (const child of node.children as ElementContent[]) {
    if (child.type === 'element') {
      const tag = child.tagName
      // 代码块保持字面量；行内代码里若整体就是路径，则单独加链接。
      if (tag === 'code' && !insideLink) {
        const raw = textOf(child)
        if (raw && EXACT_FILE_RE.test(raw.trim())) {
          child.children = [link(raw.trim(), raw.trim())]
        } else {
          walk(child, true)
        }
        next.push(child)
        continue
      }
      walk(child, insideLink || SKIP_TAGS.has(tag))
      next.push(child)
      continue
    }

    if (child.type === 'text' && !insideLink) {
      const replaced = splitText(child.value)
      if (replaced.length === 1 && replaced[0].type === 'text') {
        next.push(child)
      } else {
        next.push(...replaced)
      }
      continue
    }

    next.push(child)
  }

  node.children = next as typeof node.children
}

export function rehypeFilePaths() {
  return (tree: Root): void => {
    walk(tree, false)
  }
}
