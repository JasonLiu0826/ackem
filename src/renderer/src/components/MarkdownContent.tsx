import { MarkdownContent as MarkdownContentBase } from '../markdown/react/MarkdownContent'
import { MarkdownProvider } from '../markdown/react/MarkdownProvider'
import { useAckemMarkdownHost } from '../markdown/adapters/ackem'
import type { MarkdownOptions } from '../markdown/types'

type Props = MarkdownOptions & {
  source: string
  className?: string
  /** 聊天气泡：仅影响预处理（[SPLIT] 剥离），不再隐藏分隔线 */
  chat?: boolean
}

/**
 * 应用侧包装：注入 Ackem 的宿主能力。
 *
 * 保留原有的 props 形状，现有调用点无需改动；
 * 真正的渲染逻辑在 markdown/ 内，这里只做接线。
 */
export function MarkdownContent(props: Props): JSX.Element {
  const host = useAckemMarkdownHost()
  return (
    <MarkdownProvider host={host}>
      <MarkdownContentBase
        {...props}
        features={{ filePaths: true, details: true, math: true, ...props.features }}
      />
    </MarkdownProvider>
  )
}
