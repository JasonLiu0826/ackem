/**
 * markdown 显示模块的唯一对外入口。
 *
 * 只暴露渲染组件、宿主注入、管线工厂和 HTML 出口。
 * 内部实现（插件、样式、主题、懒加载）不对外可见，避免宿主耦合到细节。
 */
export { MarkdownProvider, useMarkdownHost } from './react/MarkdownProvider'
export { MarkdownContent } from './react/MarkdownContent'
export { getPipeline } from './core/pipeline'
export { renderMarkdownToHtml, renderInlineToHtml } from './core/renderToHtml'
export type { MarkdownHost, MarkdownOptions, MarkdownFeatures } from './types'
