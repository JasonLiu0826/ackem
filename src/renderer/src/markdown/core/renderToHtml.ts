import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import rehypeStringify from 'rehype-stringify'
import { getPipeline } from './pipeline'
import { preprocess } from './preprocess'
import type { MarkdownFeatures } from '../types'

/**
 * 同一套插件的 HTML 出口。
 *
 * 给暂时还不能改成 React 组件的调用方用（例如按钮里的一段说明文字）。
 * 与 React 入口共用 pipeline，不存在第二套解析规则。
 */
export function renderMarkdownToHtml(
  source: string,
  options?: { features?: MarkdownFeatures; chat?: boolean }
): string {
  const pipeline = getPipeline('full', options?.features)
  const processor = unified()
    .use(remarkParse)
    // 两个插件数组来自同一个 pipeline 工厂，顺序与 React 入口完全一致
    .use(pipeline.remarkPlugins as never)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(pipeline.rehypePlugins as never)
    .use(rehypeStringify, { allowDangerousHtml: true })

  return String(processor.processSync(preprocess(source, { chat: options?.chat })))
}

/** 行内片段（按钮标题、选项说明等）：去掉包裹段落。 */
export function renderInlineToHtml(source: string, options?: { features?: MarkdownFeatures }): string {
  return renderMarkdownToHtml(source, options)
    .trim()
    .replace(/^<p>/, '')
    .replace(/<\/p>$/, '')
}
