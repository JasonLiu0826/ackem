import { useMemo } from 'react'
import ReactMarkdown from 'react-markdown'
import { getPipeline } from '../core/pipeline'
import { preprocess } from '../core/preprocess'
import { buildComponents } from './components'
import type { MarkdownFeatures, MarkdownOptions } from '../types'
import '../styles/markdown.css'

type Props = MarkdownOptions & {
  source: string
  className?: string
  /** 聊天气泡：仅影响预处理，不再隐藏分隔线 */
  chat?: boolean
}

export function MarkdownContent({
  source,
  className,
  chat,
  streaming,
  features,
  components
}: Props): JSX.Element {
  const text = useMemo(() => preprocess(source, { chat }), [source, chat])

  const featureKey = JSON.stringify(features ?? null)
  const pipeline = useMemo(
    () => getPipeline(streaming ? 'streaming' : 'full', features),
    // features 以序列化键比较，避免调用方每次渲染传新对象导致管线重建
    [streaming, featureKey]
  )

  const resolved = useMemo(() => buildComponents(components), [components])

  return (
    <div className={['md-root', className].filter(Boolean).join(' ')}>
      <ReactMarkdown
        remarkPlugins={pipeline.remarkPlugins}
        rehypePlugins={pipeline.rehypePlugins}
        components={resolved}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}

export type { MarkdownFeatures }
