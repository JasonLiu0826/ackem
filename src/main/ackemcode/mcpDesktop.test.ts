import { afterEach, expect, it, vi } from 'vitest'
import { manageMcp } from './mcpDesktop'
import { ackemCodeBaseUrl } from './ensureDaemon'

vi.mock('./ensureDaemon', () => ({
  ackemCodeBaseUrl: vi.fn(() => 'http://127.0.0.1:8787'),
  ensureDaemon: vi.fn(async () => ({ ok: true }))
}))

afterEach(() => vi.unstubAllGlobals())

const snapshot = {
  ok: true,
  servers: [{ name: 'docs', transport: 'http', state: 'connected', toolCount: 1, resourceCount: 0,
    authUrl: 'secret', error: 'secret', command: 'secret' }],
  tools: ['mcp__docs__read', 'secret'],
  elicitationPending: ['secret']
}

it('returns a safe projection and reconnects only a known name', async () => {
  const fetch = vi.fn(async () => Response.json(snapshot))
  vi.stubGlobal('fetch', fetch)
  const result = await manageMcp('docs')
  expect(result).toMatchObject({ok:true,tools:['mcp__docs__read'],servers:[{name:'docs',toolCount:1}]})
  expect(JSON.stringify(result)).not.toContain('secret')
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenLastCalledWith('http://127.0.0.1:8787/api/mcp/docs/reconnect',
    expect.objectContaining({method:'POST',redirect:'error'}))
})

it('rejects paths, remote endpoints, missing names and disabled servers before POST', async () => {
  const fetch = vi.fn(async () => Response.json({ ...snapshot, servers: [{name:'docs',state:'disabled'}] }))
  vi.stubGlobal('fetch', fetch)
  expect((await manageMcp('../docs')).ok).toBe(false)
  vi.mocked(ackemCodeBaseUrl).mockReturnValueOnce('https://example.org')
  expect((await manageMcp()).ok).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
  expect((await manageMcp('missing')).ok).toBe(false)
  expect((await manageMcp('docs')).ok).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({method:'GET'}))
})
