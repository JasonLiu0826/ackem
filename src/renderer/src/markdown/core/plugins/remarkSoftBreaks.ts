/**
 * 软换行。
 *
 * CommonMark 里段落内的单个换行是"软换行"，渲染成空格。
 * 但聊天场景中用户和模型都习惯用换行表达分行（引用块里的多行、
 * 价格清单的逐行列举），合并成一行会丢信息。
 *
 * 这里把段落内的换行转成 <br>：仍然是同一个段落，但保留分行。
 * 代码块、行内代码、公式不动。
 */

type AnyNode = {
  type?: string
  value?: string
  children?: AnyNode[]
}

const SKIP = new Set(['code', 'inlineCode', 'math', 'inlineMath', 'html'])

function walk(node: AnyNode): void {
  if (!node.children) return
  const next: AnyNode[] = []

  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string' && child.value.includes('\n')) {
      const lines = child.value.split('\n')
      lines.forEach((line, index) => {
        if (index > 0) next.push({ type: 'break' })
        if (line) next.push({ type: 'text', value: line })
      })
      continue
    }

    if (!SKIP.has(child.type ?? '')) walk(child)
    next.push(child)
  }

  node.children = next
}

export function remarkSoftBreaks() {
  return (tree: AnyNode): void => {
    walk(tree)
  }
}
