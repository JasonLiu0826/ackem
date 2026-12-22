export interface McpDesktopServer {
  name: string
  state: 'connected' | 'error' | 'disconnected' | 'disabled' | 'needs_auth' | 'unknown'
  transport: 'http' | 'sse' | 'stdio' | 'unknown'
  toolCount: number
  resourceCount: number
}

export type McpDesktopResult =
  | { ok: true; servers: McpDesktopServer[]; tools: string[] }
  | { ok: false; error: string }
