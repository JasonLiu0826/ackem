/**
 * 行内公式防误判。
 *
 * `$...$` 在中文语境里很容易把金额吃掉：`价格 $5 到 $10` 会被解析成
 * 一段行内公式 "5 到 "。这里在 mdast 层做最后一道拦截，
 * 可疑的 inlineMath 原样退回文本，块级 `$$...$$` 不受影响。
 */

const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/
const PURE_NUMBER = /^[\s\d.,%+-]+$/
const UNIT_ONLY = /^[\s\d.,]*(元|块|美元|元到|到)?[\s\d.,]*$/

type AnyNode = {
  type?: string
  value?: string
  children?: AnyNode[]
}

function suspicious(value: string): boolean {
  const v = value.trim()
  if (v.length < 2) return true
  if (CJK.test(v)) return true
  if (PURE_NUMBER.test(v)) return true
  if (UNIT_ONLY.test(v)) return true
  return false
}

function walk(node: AnyNode): void {
  if (!node.children) return
  const next: AnyNode[] = []

  for (const child of node.children) {
    if (child.type === 'inlineMath' && suspicious(String(child.value ?? ''))) {
      next.push({ type: 'text', value: `$${child.value ?? ''}$` })
      continue
    }
    walk(child)
    next.push(child)
  }

  node.children = next
}

export function remarkMathGuard() {
  return (tree: AnyNode): void => {
    walk(tree)
  }
}
