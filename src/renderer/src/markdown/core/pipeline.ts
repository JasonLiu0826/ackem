import type { Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'
import { rehypeFilePaths } from './plugins/rehypeFilePaths'
import { rehypeKvTable } from './plugins/rehypeKvTable'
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
 * - `streaming`：只解析与排版。不解析原始 HTML，不渲染公式 / 高亮 / 图表，
 *   避免流式期间反复重建昂贵装饰。
 * - `full`：消息结束后一次性补齐。
 *
 * 顺序约定：sanitize 必须是 rehype 阶段的第一个，先于任何由我们生成的富内容；
 * 否则既挡不住外来 HTML，又会把我们自己的输出削掉。
 */
export function getPipeline(mode: PipelineMode, features?: MarkdownFeatures): Pipeline {
  const resolved = { ...defaultFeatures, ...features }
  const key = `${mode}:${JSON.stringify(resolved)}`
  const cached = cache.get(key)
  if (cached) return cached

  const remarkPlugins: RemarkPlugins = [remarkGfm]
  const rehypePlugins: RehypePlugins = [rehypeSanitize]

  // 以下两个都在 sanitize 之后：产出由本模块生成、属性可信，
  // 同时避免 data-reveal-path / className 被白名单剥掉。
  rehypePlugins.push(rehypeKvTable)
  if (resolved.filePaths) rehypePlugins.push(rehypeFilePaths)

  // 后续阶段在此接入（保持顺序）：
  // remark: kvTable → mathGuard → math
  // rehype: raw（仅 full 且 details 开启）→ katex（仅 full）→ …
  void mode

  const pipeline: Pipeline = { remarkPlugins, rehypePlugins }
  cache.set(key, pipeline)
  return pipeline
}
