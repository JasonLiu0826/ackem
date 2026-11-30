import { defaultSchema } from 'rehype-sanitize'

/**
 * markdown 白名单。
 *
 * 原则：只放行我们明确会渲染的东西，其余一律丢弃。
 * - `<details>/<summary>`：折叠块，且只允许这两个标签；
 * - `input`：GFM 任务列表的只读勾选框，禁用状态由渲染层控制；
 * - `className`：模块自己的样式标记（md-*）；
 * - 协议只认 http / https / mailto，`file:`、`data:`、`javascript:` 全部拒绝。
 */
const base = defaultSchema as unknown as {
  tagNames?: string[]
  attributes?: Record<string, string[]>
  protocols?: Record<string, string[]>
}

const attrs = base.attributes ?? {}
const withClass = (name: string): string[] => [...(attrs[name] ?? []), 'className']

export const markdownSchema = {
  ...defaultSchema,
  tagNames: [...(base.tagNames ?? []), 'details', 'summary'],
  attributes: {
    ...attrs,
    a: [...withClass('a'), 'target', 'rel'],
    code: withClass('code'),
    span: withClass('span'),
    div: withClass('div'),
    table: withClass('table'),
    thead: withClass('thead'),
    tbody: withClass('tbody'),
    tr: withClass('tr'),
    th: withClass('th'),
    td: withClass('td'),
    li: withClass('li'),
    ul: withClass('ul'),
    ol: withClass('ol'),
    img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
    input: ['type', 'checked', 'disabled'],
    details: ['open'],
    summary: []
  },
  protocols: {
    ...(base.protocols ?? {}),
    href: ['http', 'https', 'mailto'],
    src: ['http', 'https']
  }
}
