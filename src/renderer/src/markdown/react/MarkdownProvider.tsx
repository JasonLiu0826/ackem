import { createContext, useContext, type ReactNode } from 'react'
import type { MarkdownHost } from '../types'

const MarkdownContext = createContext<MarkdownHost>({})

export function MarkdownProvider(props: {
  host?: MarkdownHost
  children: ReactNode
}): JSX.Element {
  return <MarkdownContext.Provider value={props.host ?? {}}>{props.children}</MarkdownContext.Provider>
}

/** 取宿主适配器；未包 Provider 时返回空实现，模块仍可正常工作。 */
export function useMarkdownHost(): MarkdownHost {
  return useContext(MarkdownContext)
}
