import type { Element, ElementContent, Root } from 'hast'
import { uniqueSlugger } from '../slug'

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

function textOf(node: ElementContent): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return (node.children ?? []).map(textOf).join('')
  return ''
}

function walk(node: Element | Root, slug: (text: string) => string): void {
  for (const child of (node.children ?? []) as ElementContent[]) {
    if (child.type !== 'element') continue

    if (HEADING_TAGS.has(child.tagName)) {
      const id = slug(textOf(child))
      child.properties = { ...(child.properties ?? {}), id }
    }

    walk(child, slug)
  }
}

/**
 * 给标题加锚点 id，供大纲导航跳转。
 * 放在 sanitize 之后：id 由本模块生成，且不会被白名单剥掉。
 */
export function rehypeHeadingIds() {
  return (tree: Root): void => {
    walk(tree, uniqueSlugger())
  }
}
