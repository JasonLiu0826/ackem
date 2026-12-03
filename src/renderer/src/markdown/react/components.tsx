import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Components } from 'react-markdown'
import { useMarkdownHost } from './MarkdownProvider'
import { highlightCode } from '../theme/shiki'
import { codeLanguageLabel } from '../core/languages'
import { MdMermaid } from './Mermaid'

type BasicProps = { children?: ReactNode; className?: string; node?: unknown }

function textOf(children: ReactNode): string {
  if (children === null || children === undefined || typeof children === 'boolean') return ''
  if (typeof children === 'string' || typeof children === 'number') return String(children)
  if (Array.isArray(children)) return children.map(textOf).join('')
  if (typeof children === 'object' && 'props' in (children as never)) {
    return textOf((children as { props?: { children?: ReactNode } }).props?.children)
  }
  return ''
}

function domainOf(src: string): string {
  try {
    return new URL(src).host
  } catch {
    return ''
  }
}

function MdLink(props: BasicProps & Record<string, unknown>): JSX.Element {
  const host = useMarkdownHost()
  const href = typeof props.href === 'string' ? props.href : undefined
  const revealPath = props['data-reveal-path']
  const className = [props.className, 'md-link'].filter(Boolean).join(' ')

  if (typeof revealPath === 'string' && revealPath) {
    return (
      <a
        href="#"
        className={[props.className, 'md-file-link'].filter(Boolean).join(' ')}
        data-reveal-path={revealPath}
        title="预览文件"
        onClick={(event) => {
          event.preventDefault()
          host.onFileClick?.(revealPath)
        }}
      >
        {props.children as ReactNode}
      </a>
    )
  }

  const isMail = href?.startsWith('mailto:') === true

  return (
    <a
      href={href}
      className={isMail ? [className, 'md-mail'].filter(Boolean).join(' ') : className}
      {...(isMail ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
      onClick={(event) => {
        if (!href) return
        // 宿主接管则阻止默认行为，避免再开一个 Electron 窗口
        if (host.onLinkClick?.(href)) event.preventDefault()
      }}
    >
      {props.children as ReactNode}
    </a>
  )
}

type HastLike = {
  children?: Array<{
    tagName?: string
    properties?: Record<string, unknown>
    children?: Array<{ value?: string }>
  }>
}

/** 从 pre 节点里认出 ```mermaid，交由图组件渲染，不再套代码框和复制按钮 */
function mermaidSource(node: unknown): string | null {
  const pre = node as HastLike | undefined
  const code = pre?.children?.find((child) => child.tagName === 'code')
  if (!code) return null
  const className = code.properties?.className
  const classes = Array.isArray(className) ? className.map(String) : []
  if (!classes.includes('language-mermaid')) return null
  return (code.children ?? []).map((child) => child.value ?? '').join('')
}

/** 从 pre 节点里的 code 上读出围栏语言；没有则返回 null。 */
function codeLanguageOf(node: unknown): string | null {
  const pre = node as HastLike | undefined
  const code = pre?.children?.find((child) => child.tagName === 'code')
  const className = code?.properties?.className
  const classes = Array.isArray(className) ? className.map(String) : []
  const marker = classes.find((name) => name.startsWith('language-'))
  return marker ? marker.slice('language-'.length) : null
}

function MdPre(props: BasicProps & { streaming?: boolean }): JSX.Element {
  const ref = useRef<HTMLPreElement>(null)
  const host = useMarkdownHost()

  const mermaid = mermaidSource(props.node)
  if (mermaid && !props.streaming) {
    return <MdMermaid code={mermaid.replace(/\n$/, '')} />
  }

  const copy = (): void => {
    const text = ref.current?.textContent ?? ''
    if (!text) return
    void navigator.clipboard
      .writeText(text)
      .then(() => host.onCopied?.(text))
      .catch(() => host.onCopied?.(''))
  }

  return (
    <div className="md-pre" data-language={codeLanguageOf(props.node) ?? undefined}>
      <div className="md-pre-head">
        <span className="md-pre-lang" title={codeLanguageOf(props.node) ?? '纯文本'}>
          {codeLanguageLabel(codeLanguageOf(props.node))}
        </span>
        <button type="button" className="md-pre-copy" onClick={copy} aria-label="复制代码">
          复制代码
        </button>
      </div>
      <pre ref={ref}>{props.children as ReactNode}</pre>
    </div>
  )
}

function MdHighlighted(props: {
  code: string
  lang: string
  className?: string
  fallback: ReactNode
}): JSX.Element {
  const [html, setHtml] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setHtml(null)
    void highlightCode(props.code, props.lang).then((result) => {
      if (alive && result) setHtml(result)
    })
    return () => {
      alive = false
    }
  }, [props.code, props.lang])

  if (html === null) return <code className={props.className}>{props.fallback}</code>
  return (
    <code
      className={[props.className, 'md-code'].filter(Boolean).join(' ')}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

function MdCode(props: BasicProps & { streaming?: boolean }): JSX.Element {
  const text = textOf(props.children)
  const isFenced = props.className?.includes('language-') === true
  const lang = props.className?.match(/language-([\w-]+)/)?.[1]
  const isTree =
    props.className?.includes('language-tree') === true || /(^|\n)\s*[├└]──/.test(text)

  if (isTree) return <code className="md-tree">{props.children as ReactNode}</code>

  if (isFenced && lang && !props.streaming) {
    return (
      <MdHighlighted
        code={text.replace(/\n$/, '')}
        lang={lang}
        className={props.className}
        fallback={props.children as ReactNode}
      />
    )
  }

  if (isFenced) return <code className={props.className}>{props.children as ReactNode}</code>
  return <code className="md-inline-code">{props.children as ReactNode}</code>
}

function MdTable(props: BasicProps): JSX.Element {
  return (
    <div className="md-table-wrap">
      {/* className 要透传：无表头键值表靠 md-kv-table 区分样式 */}
      <table className={props.className}>{props.children as ReactNode}</table>
    </div>
  )
}

function MdImage(props: BasicProps & { alt?: string; src?: string }): JSX.Element | null {
  const host = useMarkdownHost()
  const src = props.src
  const alt = props.alt ?? ''
  const remote = typeof src === 'string' && /^https?:\/\//i.test(src)

  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState(false)
  const [scale, setScale] = useState(1)

  useEffect(() => {
    if (!remote || !src) return
    if (host.allowRemoteImage?.(src)) setLoaded(true)
  }, [remote, src, host])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!src) return null

  if (!remote) {
    return (
      <a
        href="#"
        className="md-image-pending"
        onClick={(event) => {
          event.preventDefault()
          host.onFileClick?.(src)
        }}
      >
        [图片] {alt || src}
      </a>
    )
  }

  // 默认不加载远程图：点击才发起请求，避免泄漏浏览行为
  if (!loaded) {
    return (
      <button type="button" className="md-image-pending" onClick={() => setLoaded(true)}>
        🖼 {domainOf(src)} · 点击加载
      </button>
    )
  }

  return (
    <>
      <button type="button" className="md-image" onClick={() => setOpen(true)} aria-label={alt || '放大图片'}>
        <img src={src} alt={alt} loading="lazy" />
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div className="md-lightbox" role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
              <img
                src={src}
                alt={alt}
                style={{ transform: `scale(${scale})` }}
                onClick={(event) => event.stopPropagation()}
                onWheel={(event) => {
                  event.preventDefault()
                  setScale((current) => Math.min(3, Math.max(0.5, current - event.deltaY * 0.001)))
                }}
              />
              <span className="md-lightbox-hint">滚轮缩放 · Esc 关闭</span>
            </div>,
            document.body
          )
        : null}
    </>
  )
}

export function buildComponents(overrides?: Partial<Components>, streaming = false): Components {
  return {
    a: MdLink as Components['a'],
    pre: ((props: BasicProps) => <MdPre {...props} streaming={streaming} />) as Components['pre'],
    code: ((props: BasicProps) => <MdCode {...props} streaming={streaming} />) as Components['code'],
    table: MdTable as Components['table'],
    img: MdImage as Components['img'],
    ...overrides
  }
}
