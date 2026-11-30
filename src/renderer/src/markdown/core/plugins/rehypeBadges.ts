import type { Element, ElementContent, Root, Text } from 'hast'

/**
 * 状态徽章。
 *
 * 两种写法都认：
 * - 显式标记：单元格里写 `[ok]` / `[warn]` / `[bad]` / `[info]`
 * - 单个 emoji：✅ / ⚠️ / ❌ / ⏳（模型自然输出，顺手升级成徽章）
 *
 * 只处理表格单元格里"整格就是标记"的情况，正文里的 emoji 原样保留。
 */

type Badge = { status: 'ok' | 'warn' | 'bad' | 'info' | 'progress'; label: string }

const TOKENS: Record<string, Badge> = {
  '[ok]': { status: 'ok', label: '正常' },
  '[warn]': { status: 'warn', label: '注意' },
  '[bad]': { status: 'bad', label: '失败' },
  '[info]': { status: 'info', label: '提示' },
  '[progress]': { status: 'progress', label: '进行中' }
}

const EMOJI: Record<string, string> = {
  '✅': '[ok]',
  '⚠️': '[warn]',
  '⚠': '[warn]',
  '❌': '[bad]',
  '⏳': '[progress]'
}

const CELL_TAGS = new Set(['td', 'th'])

function textOf(node: ElementContent): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return (node.children ?? []).map(textOf).join('')
  return ''
}

function badgeElement(badge: Badge): Element {
  return {
    type: 'element',
    tagName: 'span',
    properties: { className: ['md-badge', `md-badge--${badge.status}`] },
    children: [{ type: 'text', value: badge.label } as Text]
  }
}

function walk(node: Element | Root): void {
  for (const child of (node.children ?? []) as ElementContent[]) {
    if (child.type !== 'element') continue

    if (CELL_TAGS.has(child.tagName)) {
      const raw = textOf(child).trim()
      const key = TOKENS[raw] ? raw : EMOJI[raw]
      const badge = key ? TOKENS[key] : undefined
      if (badge) {
        child.children = [badgeElement(badge)]
        continue
      }
    }

    walk(child)
  }
}

export function rehypeBadges() {
  return (tree: Root): void => {
    walk(tree)
  }
}
