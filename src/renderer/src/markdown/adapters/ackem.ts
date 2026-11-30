import { useContext, useMemo } from 'react'
import { ChatFilePreviewContext } from '../../components/ChatFilePreview'
import { useAppStore } from '../../store/appStore'
import type { MarkdownHost } from '../types'

/**
 * Ackem 的宿主适配。
 *
 * 这是整个模块里唯一允许反向依赖应用（store / Electron / 预览面板）的地方；
 * 换成别的宿主时，只需要另写一个同形状的 hook。
 */
export function useAckemMarkdownHost(): MarkdownHost {
  const openPreview = useContext(ChatFilePreviewContext)

  return useMemo<MarkdownHost>(
    () => ({
      onFileClick(path) {
        if (openPreview) {
          openPreview(path)
          return true
        }
        void window.ackem
          .revealPath(path)
          .then((result) => {
            if (!result?.ok) useAppStore.getState().pushToast(`文件不存在或不可访问：${path}`)
          })
          .catch(() => useAppStore.getState().pushToast(`文件不存在或不可访问：${path}`))
        return true
      },
      onLinkClick(href) {
        void window.ackem.openExternal(href)
        return true
      },
      onCopied(text) {
        useAppStore.getState().pushToast(text ? '内容已复制' : '复制失败，请选中后复制')
      }
    }),
    [openPreview]
  )
}
