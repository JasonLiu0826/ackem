/**
 * markdown 显示模块的唯一对外入口。
 *
 * 只暴露三样东西：渲染组件、宿主注入、管线工厂。
 * 内部实现（插件、样式、主题、懒加载）不对外可见，避免宿主耦合到细节。
 */
export { MarkdownProvider, useMarkdownHost } from './react/MarkdownProvider'
export { getPipeline } from './core/pipeline'
export type { MarkdownHost, MarkdownOptions, MarkdownFeatures } from './types'
