import type { Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import rehypeKatex from 'rehype-katex'
import { markdownSchema } from '../sanitize'
import { rehypeBadges } from './plugins/rehypeBadges'
import { rehypeFilePaths } from './plugins/rehypeFilePaths'
import { rehypeHeadingIds } from './plugins/rehypeHeadingIds'
import { rehypeKvTable } from './plugins/rehypeKvTable'
import { remarkMathGuard } from './plugins/remarkMathGuard'
import { remarkSoftBreaks } from './plugins/remarkSoftBreaks'
import { defaultFeatures, type MarkdownFeatures } from '../types'

export type PipelineMode = 'streaming' | 'full'

type RemarkPlugins = NonNullable<Options['remarkPlugins']>
type RehypePlugins = NonNullable<Options['rehypePlugins']>

export type Pipeline = {
  remarkPlugins: RemarkPlugins
  rehypePlugins: RehypePlugins
}

const cache = new Map<string, Pipeline>()

/**
 * 两条管线的唯一定义处。
 *
 * - `streaming`：只解析与排版。不解析原始 HTML，不渲染公式，避免流式期间
 *   反复重建昂贵装饰。此时 `$x^2$` 作为源码显示，消息结束后再排版。
 * - `full`：消息结束后一次性补齐。
 *
 * 顺序有三条硬约束：
 * 1. `rehype-raw` 必须在 sanitize 之前 —— 外来 HTML 要先过白名单；
 * 2. sanitize 必须在 katex 之前 —— katex 输出由本模块生成，不需要也不应该被削；
 * 3. 我们自己的插件（kvTable / filePaths / headingIds / badges）都在 sanitize 之后，
 *    否则 className 与 data-reveal-path 会被白名单剥掉。
 */
export function getPipeline(mode: PipelineMode, features?: MarkdownFeatures): Pipeline {
  const resolved = { ...defaultFeatures, ...features }
  const key = `${mode}:${JSON.stringify(resolved)}`
  const cached = cache.get(key)
  if (cached) return cached

  const full = mode === 'full'

  const remarkPlugins: RemarkPlugins = [remarkGfm, remarkSoftBreaks as RemarkPlugins[number]]
  if (full && resolved.math) {
    remarkPlugins.push(remarkMath as RemarkPlugins[number])
    remarkPlugins.push(remarkMathGuard as RemarkPlugins[number])
  }

  const rehypePlugins: RehypePlugins = []

  if (full && resolved.details) {
    rehypePlugins.push(rehypeRaw as RehypePlugins[number])
  }

  rehypePlugins.push([rehypeSanitize, markdownSchema] as RehypePlugins[number])

  rehypePlugins.push(rehypeKvTable as RehypePlugins[number])
  if (resolved.filePaths) rehypePlugins.push(rehypeFilePaths as RehypePlugins[number])
  rehypePlugins.push(rehypeHeadingIds as RehypePlugins[number])
  rehypePlugins.push(rehypeBadges as RehypePlugins[number])

  if (full && resolved.math) {
    rehypePlugins.push(rehypeKatex as RehypePlugins[number])
  }

  const pipeline: Pipeline = { remarkPlugins, rehypePlugins }
  cache.set(key, pipeline)
  return pipeline
}
