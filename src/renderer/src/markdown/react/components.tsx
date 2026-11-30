import { useRef, type ReactNode } from 'react'
import type { Components } from 'react-markdown'
import { useMarkdownHost } from './MarkdownProvider'

type BasicProps = { children?: ReactNode; className?: string; node?: unknown }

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

function MdPre(props: BasicProps): JSX.Element {
  const ref = useRef<HTMLPreElement>(null)
  const host = useMarkdownHost()

  const copy = (): void => {
    const text = ref.current?.textContent ?? ''
    if (!text) return
    void navigator.clipboard
      .writeText(text)
      .then(() => host.onCopied?.(text))
      .catch(() => host.onCopied?.(''))
  }

  return (
    <div className="md-pre">
      <button type="button" className="md-pre-copy" onClick={copy} aria-label="复制代码">
        复制代码
      </button>
      <pre ref={ref}>{props.children as ReactNode}</pre>
    </div>
  )
}

function MdCode(props: BasicProps): JSX.Element {
  // 围栏代码会给 language-*；行内代码没有
  if (props.className?.includes('language-')) {
    return <code className={props.className}>{props.children as ReactNode}</code>
  }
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

function MdImage(props: BasicProps & { alt?: string; src?: string }): JSX.Element {
  // 一期先占位，不自动加载远程图片；二期的点击加载与灯箱接这里
  const label = props.alt || props.src || ''
  return (
    <span className="md-image-pending" title={props.src ?? ''}>
      [图片] {label}
    </span>
  )
}

export function buildComponents(overrides?: Partial<Components>): Components {
  return {
    a: MdLink as Components['a'],
    pre: MdPre as Components['pre'],
    code: MdCode as Components['code'],
    table: MdTable as Components['table'],
    img: MdImage as Components['img'],
    ...overrides
  }
}
