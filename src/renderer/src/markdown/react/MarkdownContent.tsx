import { useMemo } from 'react'
import ReactMarkdown from 'react-markdown'
import 'katex/dist/katex.min.css'
import { getPipeline } from '../core/pipeline'
import { preprocess } from '../core/preprocess'
import { uniqueSlugger } from '../core/slug'
import { buildComponents } from './components'
import type { MarkdownFeatures, MarkdownOptions } from '../types'
import '../styles/markdown.css'

type Props = MarkdownOptions & {
  source: string
  className?: string
  /** 聊天气泡：仅影响预处理，不再隐藏分隔线 */
  chat?: boolean
}

type Heading = { id: string; text: string; level: number }

/** 找到最近的可滚动祖先，避免 scrollIntoView 连页面一起滚 */
function scrollParentOf(element: HTMLElement | null): HTMLElement | null {
  let current = element?.parentElement ?? null
  while (current) {
    const style = getComputedStyle(current)
    if (/(auto|scroll)/.test(style.overflowY)) return current
    current = current.parentElement
  }
  return null
}

/** 从源码抽取标题，供大纲导航使用；与 rehypeHeadingIds 共用 slug 规则。 */
function collectHeadings(source: string): Heading[] {
  const slug = uniqueSlugger()
  const out: Heading[] = []
  let inFence = false

  for (const raw of source.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('```')) {
      inFence = !inFence
      continue
    }
    if (inFence) continue

    const matched = line.match(/^(#{1,3})\s+(.+)$/)
    if (!matched) continue

    const text = matched[2]
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_~]/g, '')
      .trim()
    if (!text) continue
    out.push({ id: slug(text), text, level: matched[1].length })
  }

  return out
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

  const resolved = useMemo(
    () => buildComponents(components, streaming === true),
    [components, streaming]
  )

  // 大纲只在长文出现，且默认收起，避免短消息里抢注意力
  const outline = useMemo(() => {
    if (streaming) return []
    const headings = collectHeadings(text)
    return headings.length >= 3 && text.length > 400 ? headings : []
  }, [text, streaming])

  return (
    <div className={['md-root', className].filter(Boolean).join(' ')}>
      {outline.length > 0 ? (
        <details className="md-outline">
          <summary>本文 {outline.length} 节</summary>
          <ol>
            {outline.map((heading) => (
              <li key={heading.id} className={`md-outline-l${heading.level}`}>
                <a
                  href={`#${heading.id}`}
                  onClick={(event) => {
                    event.preventDefault()
                    const target = document.getElementById(heading.id)
                    if (!target) return
                    const container = scrollParentOf(target)
                    if (!container) {
                      target.scrollIntoView({ block: 'start' })
                      return
                    }
                    // 只滚正文容器，不动外层页面
                    const top =
                      target.getBoundingClientRect().top -
                      container.getBoundingClientRect().top +
                      container.scrollTop
                    container.scrollTo({ top, behavior: 'smooth' })
                  }}
                >
                  {heading.text}
                </a>
              </li>
            ))}
          </ol>
        </details>
      ) : null}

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
