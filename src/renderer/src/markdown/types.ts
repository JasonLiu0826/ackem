import type { Components } from 'react-markdown'

/**
 * 宿主能力注入点。
 *
 * 默认全部未实现 —— 模块在没有任何宿主适配的情况下也能独立渲染，
 * 这是"可复用 / 可移植"的前提：模块不反向依赖应用。
 */
export type MarkdownHost = {
  /** 返回 true 表示宿主已接管该点击，模块不再处理 */
  onLinkClick?: (href: string) => boolean | void
  onFileClick?: (path: string) => boolean | void
  onCopied?: (text: string) => void
  /** 远程图片是否允许自动加载；默认 false（本地优先，不泄漏浏览行为） */
  allowRemoteImage?: (src: string) => boolean
  onImageOpen?: (src: string) => void
}

/** 可选能力开关。全部默认关闭，由宿主按场景显式开启。 */
export type MarkdownFeatures = {
  filePaths?: boolean
  details?: boolean
  math?: boolean
  highlight?: boolean
  mermaid?: boolean
}

export const defaultFeatures: Required<MarkdownFeatures> = {
  filePaths: false,
  details: false,
  math: false,
  highlight: false,
  mermaid: false
}

export type MarkdownOptions = {
  /** 流式输出中：只做解析与排版，跳过富内容装饰 */
  streaming?: boolean
  host?: MarkdownHost
  features?: MarkdownFeatures
  /** react-markdown 的元素覆盖点，供宿主定制个别节点 */
  components?: Partial<Components>
}
