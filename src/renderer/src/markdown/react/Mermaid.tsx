import { useEffect, useRef, useState } from 'react'

/**
 * Mermaid 流程图。
 *
 * - 懒加载：第一次遇到 ```mermaid 才 import('mermaid')
 * - 主题跟随：从当前 .md-root 上读 --md-* 变量，映射成 mermaid 的 themeVariables
 * - 兜底：渲染失败退回原始代码 + 提示，绝不吞内容
 * - 流式期间不渲染（由调用方保证），避免半张图反复重排
 */

function readVar(element: Element | null, name: string): string {
  if (!element) return ''
  return getComputedStyle(element).getPropertyValue(name).trim()
}

function themeVariables(element: Element | null): Record<string, string> {
  const ink = readVar(element, '--md-ink') || '#e6e6e6'
  const muted = readVar(element, '--md-ink-muted') || '#9b9b9b'
  const surface = readVar(element, '--md-surface') || '#000000'
  const raised = readVar(element, '--md-surface-raised') || '#0b0b0b'
  const inset = readVar(element, '--md-surface-inset') || '#151515'
  const line = readVar(element, '--md-line') || '#1f1f1f'
  const accent = readVar(element, '--md-accent') || '#86beee'

  return {
    background: surface,
    primaryColor: raised,
    primaryTextColor: ink,
    primaryBorderColor: line,
    secondaryColor: inset,
    tertiaryColor: raised,
    mainBkg: raised,
    nodeBorder: line,
    clusterBkg: raised,
    clusterBorder: line,
    lineColor: line,
    textColor: ink,
    titleColor: ink,
    edgeLabelBackground: surface,
    labelTextColor: ink,
    nodeTextColor: ink,
    noteBkgColor: inset,
    noteTextColor: ink,
    noteBorderColor: line,
    actorBkg: raised,
    actorBorder: line,
    actorTextColor: ink,
    signalColor: accent,
    signalTextColor: ink,
    fontFamily: 'inherit'
  }
}

export function MdMermaid({ code }: { code: string }): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const [svg, setSvg] = useState('')
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)

  // 主题 / 强调色切换后重绘
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(() => setVersion((v) => v + 1))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-accent', 'class']
    })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let alive = true
    setError('')

    void (async () => {
      try {
        const mermaid = (await import('mermaid')).default
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'base',
          themeVariables: themeVariables(hostRef.current)
        })
        const id = `md-mermaid-${Math.random().toString(36).slice(2)}`
        const rendered = await mermaid.render(id, code)
        if (alive) setSvg(rendered.svg)
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      }
    })()

    return () => {
      alive = false
    }
  }, [code, version])

  if (error) {
    return (
      <div className="md-mermaid md-mermaid--error">
        <pre>
          <code>{code}</code>
        </pre>
        <p>图渲染失败：{error}</p>
      </div>
    )
  }

  return (
    <div
      ref={hostRef}
      className="md-mermaid"
      // mermaid 自身已按 securityLevel: 'strict' 处理内容
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
