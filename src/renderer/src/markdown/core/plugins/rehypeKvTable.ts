import type { Element, ElementContent, Root, Text } from 'hast'

/**
 * 无表头键值表。
 *
 * GFM 只认"表头 + 分隔行"的表格，而计划面板这类场景经常是：
 *
 *   | 目标 | 修复登录超时 |
 *   | 范围 | 2 个文件 |
 *
 * 这类内容以前由自研渲染器兜住，换成标准解析后需要单独补回来。
 * 与 filePaths 一样放在 sanitize 之后：表格由本模块生成，属性可信。
 */

const PIPE_ROW = /^\s*\|.+\|\s*$/

function textOf(children: ElementContent[]): string | null {
  let text = ''
  for (const child of children) {
    if (child.type === 'text') {
      text += child.value
    } else if (child.type === 'element' && child.tagName === 'br') {
      // 软换行插件会把段落内的换行转成 <br>，这里还原成换行再判断表格
      text += '\n'
    } else {
      return null
    }
  }
  return text
}

function parseCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

function buildTable(rows: string[][]): Element {
  const body: Element = {
    type: 'element',
    tagName: 'tbody',
    properties: {},
    children: rows.map((cells) => {
      const key = cells[0] ?? ''
      const value = cells.slice(1).join(' | ')
      return {
        type: 'element',
        tagName: 'tr',
        properties: {},
        children: [
          {
            type: 'element',
            tagName: 'th',
            properties: { className: ['md-kv-key'] },
            children: [{ type: 'text', value: key } as Text]
          },
          {
            type: 'element',
            tagName: 'td',
            properties: {},
            children: [{ type: 'text', value } as Text]
          }
        ]
      } as Element
    })
  }

  return {
    type: 'element',
    tagName: 'table',
    properties: { className: ['md-kv-table'] },
    children: [body]
  }
}

function walk(node: Element | Root): void {
  if (!node.children) return
  const next: ElementContent[] = []

  for (const child of node.children as ElementContent[]) {
    if (child.type === 'element' && child.tagName === 'p') {
      const text = textOf(child.children ?? [])
      if (text !== null && text.includes('|')) {
        const lines = text.split('\n').filter((line) => line.trim() !== '')
        if (lines.length > 0 && lines.every((line) => PIPE_ROW.test(line))) {
          next.push(buildTable(lines.map(parseCells)))
          continue
        }
      }
    }
    if (child.type === 'element') walk(child)
    next.push(child)
  }

  node.children = next as typeof node.children
}

export function rehypeKvTable() {
  return (tree: Root): void => {
    walk(tree)
  }
}
