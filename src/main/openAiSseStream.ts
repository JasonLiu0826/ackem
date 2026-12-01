import type { WebContents } from 'electron'
import { createReasoningStream } from './reasoningStream'
import { createLogger } from './logger'
const log = createLogger('llm-stream')
import { createPacedStreamEmitter } from './chat/pacedStreamEmitter'
import { REPLY_INTER_SENTENCE_GAP_MS } from '../shared/replyPacing'

export type ToolCallAcc = {
  id?: string
  name?: string
  arguments: string
}

function mergeToolCalls(
  acc: Map<number, ToolCallAcc>,
  deltas: Array<{
    index?: number
    id?: string
    function?: { name?: string; arguments?: string }
  }>
): void {
  for (const d of deltas) {
    const idx = d.index ?? 0
    let cur = acc.get(idx)
    if (!cur) {
      cur = { arguments: '' }
      acc.set(idx, cur)
    }
    if (d.id) cur.id = d.id
    if (d.function?.name) cur.name = d.function.name
    if (d.function?.arguments) cur.arguments += d.function.arguments
  }
}

export function notifyChatStreamStart(webContents: WebContents): void {
  webContents.send('chat:stream-start', {})
}

function processSseLine(
  webContents: WebContents,
  trimmed: string,
  toolAcc: Map<number, ToolCallAcc>,
  streamToUi: boolean,
  onStreamStart: () => void,
  onTextDelta?: (s: string) => void,
  pacedEmitter?: ReturnType<typeof createPacedStreamEmitter>,
  onFinish?: (reason: string) => void
): void {
  if (!trimmed.startsWith('data:')) return
  const data = trimmed.slice(5).trim()
  if (data === '[DONE]') { onFinish?.('done'); return }
  try {
    const json = JSON.parse(data) as {
      choices?: Array<{
        finish_reason?: string | null
        delta?: {
          content?: string
          /** DeepSeek-R1 类思考模型的权衡文本 — 单独通道, 不进正文气泡。 */
          reasoning_content?: string | null
          reasoning?: string | null
          tool_calls?: Array<{
            index?: number
            id?: string
            function?: { name?: string; arguments?: string }
          }>
        }
      }>
    }
    const choice = json.choices?.[0]
    if (choice?.finish_reason) onFinish?.(choice.finish_reason)
    const delta = choice?.delta
    if (delta?.reasoning_content || delta?.reasoning) {
      // 思考中内容走独立事件 — 渲染层折叠灰度显示 (DeepSeek 式), 不进气泡。
      webContents.send('chat:reasoning', delta.reasoning_content || delta.reasoning)
    }
    if (delta?.content) {
      onTextDelta?.(delta.content)
    }
    if (delta?.tool_calls?.length) {
      mergeToolCalls(toolAcc, delta.tool_calls)
    }
  } catch {
    /* ignore */
  }
}

function flushSseBuffer(
  webContents: WebContents,
  buffer: string,
  toolAcc: Map<number, ToolCallAcc>,
  streamToUi: boolean,
  final: boolean,
  onStreamStart: () => void,
  onTextDelta?: (s: string) => void,
  pacedEmitter?: ReturnType<typeof createPacedStreamEmitter>,
  onFinish?: (reason: string) => void
): string {
  const parts = buffer.split('\n')
  if (!final) {
    const incomplete = parts.pop() ?? ''
    for (const line of parts) {
      processSseLine(
        webContents,
        line.trim(),
        toolAcc,
        streamToUi,
        onStreamStart,
        onTextDelta,
        pacedEmitter,
        onFinish
      )
    }
    return incomplete
  }
  for (const line of parts) {
    const t = line.trim()
    if (t) {
      processSseLine(
        webContents,
        t,
        toolAcc,
        streamToUi,
        onStreamStart,
        onTextDelta,
        pacedEmitter,
        onFinish
      )
    }
  }
  return ''
}

/** 读取 OpenAI Chat Completions SSE，首 token 即推送到 UI */
export async function readOpenAiChatCompletionStream(
  webContents: WebContents,
  res: Response,
  options: {
    suppressStreamStart?: boolean
    streamToUi?: boolean
    /** 句与句之间插入展示间隔（默认 0.9s） */
    pacedSentences?: boolean
    interSentenceGapMs?: number
    onTextDelta?: (s: string) => void
    toolAcc?: Map<number, ToolCallAcc>
    signal?: AbortSignal
    onFinish?: (reason: string) => void
  } = {}
): Promise<string> {
  const {
    streamToUi = true,
    pacedSentences = false,
    interSentenceGapMs = REPLY_INTER_SENTENCE_GAP_MS,
    onTextDelta,
    toolAcc = new Map(),
    signal
  } = options
  if (!res.body) return ''

  let streamStarted = false
  const onStreamStart = () => {
    if (streamStarted || options.suppressStreamStart) return
    if (pacedSentences) return
    streamStarted = true
    notifyChatStreamStart(webContents)
  }

  const pacedEmitter =
    streamToUi && pacedSentences
      ? createPacedStreamEmitter(webContents, { gapMs: interSentenceGapMs, signal })
      : undefined

  let round1Text = ''
  let finishReason: string | undefined
  const onFinish = (reason: string) => {
    if (reason === 'done' && finishReason) return
    finishReason = reason === 'done' ? 'stop' : reason
    options.onFinish?.(finishReason)
  }
  const splitter = createReasoningStream((s) => {
    round1Text += s
    onTextDelta?.(s)
    onStreamStart()
    if (streamToUi) {
      if (pacedEmitter) pacedEmitter.onDelta(s)
      else webContents.send('chat:chunk', s)
    }
  }, (s) => webContents.send('chat:reasoning', s))
  const onDelta = (s: string) => splitter.push(s)

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    buffer = flushSseBuffer(
      webContents,
      buffer,
      toolAcc,
      streamToUi,
      false,
      onStreamStart,
      onDelta,
      pacedEmitter,
      onFinish
    )
  }
  buffer += decoder.decode()
  flushSseBuffer(
    webContents,
    buffer,
    toolAcc,
    streamToUi,
    true,
    onStreamStart,
    onDelta,
    pacedEmitter,
    onFinish
  )
  splitter.finish()
  if (pacedEmitter) {
    await pacedEmitter.markDone()
  }
  log.info('stream.finished', { finishReason: finishReason ?? 'disconnected', answerChars: round1Text.length })
  if (!finishReason) throw new Error("回复连接提前结束，已保留收到的内容，请重试。")
  return round1Text
}
