import type { WebContents } from 'electron'
import { readOpenAiChatCompletionStream, type ToolCallAcc } from './openAiSseStream'
import { collapseDuplicateTail, looksIncomplete, continuationDelta } from './chat/replyRepair'

/** A bounded prose continuation within the same reply; never replays tool execution. */
export async function readOpenAiReplyWithContinuation(
  webContents: WebContents,
  url: string,
  requestBody: Record<string, unknown>,
  options: {
    headers: Record<string, string>
    signal?: AbortSignal
    streamToUi: boolean
    onTextDelta?: (text: string) => void
    toolAcc: Map<number, ToolCallAcc>
    fetcher?: typeof fetch
  }
): Promise<{ text: string; truncated: boolean }> {
  const toolAcc = options.toolAcc
  let text = ''
  let responseTruncated = false

  for (let continuation = 0; continuation <= 2; continuation++) {
    const request =
      continuation === 0
        ? requestBody
        : {
            ...requestBody,
            // Continue prose only; never replay tools or dispatch a partial tool call.
            tools: undefined,
            tool_choice: undefined,
            messages: [
              ...(requestBody.messages as unknown[]),
              ...(text ? [{ role: 'assistant', content: text }] : []),
              {
                role: 'user',
                content:
                  '上次回答因输出长度限制中断。请从断点直接接着写正文，不重复已输出内容，不重做任务，不输出思考过程。'
              }
            ]
          }

    const res = await (options.fetcher ?? fetch)(url, {
      method: 'POST',
      headers: options.headers,
      body: JSON.stringify(request),
      signal: options.signal
    })
    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => res.statusText)
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 500)}`)
    }

    let finishReason = ''
    const resuming = continuation > 0 && text.length > 0
    const segmentTools = continuation === 0 ? toolAcc : new Map<number, ToolCallAcc>()
    let buffered = ''
    const publishContinuation = (segment: string): string => {
      const delta = continuationDelta(text, collapseDuplicateTail(segment))
      if (delta.trim() && !options.signal?.aborted) {
        options.onTextDelta?.(delta)
        if (options.streamToUi) webContents.send('chat:chunk', delta)
      }
      return delta
    }

    let segment: string
    try {
      segment = await readOpenAiChatCompletionStream(webContents, res, {
        streamToUi: options.streamToUi && !resuming,
        suppressStreamStart: resuming,
        pacedSentences: false,
        signal: options.signal,
        toolAcc: segmentTools,
        onTextDelta: resuming ? delta => { buffered += delta } : options.onTextDelta,
        onFinish: reason => { finishReason = reason }
      })
    } catch (error) {
      if (resuming && buffered && !options.signal?.aborted && !text.startsWith(buffered)) {
        publishContinuation(buffered)
      }
      throw error
    }
    options.signal?.throwIfAborted()
    if (continuation > 0 && segmentTools.size) {
      throw new Error('续写中收到意外工具调用，已停止生成。')
    }
    if (toolAcc.size && finishReason === 'tool_calls') {
      return { text: segment, truncated: false }
    }
    if (resuming) {
      const delta = publishContinuation(segment)
      if (!delta.trim()) break // No progress: keep the previous incomplete state.
      text += delta
    } else {
      text = segment
    }

    // 上游有时以 "stop" 结束但正文明显没写完，不能只看 finishReason。
    responseTruncated = finishReason === 'length' || looksIncomplete(text)

    if (!responseTruncated) break
    if (toolAcc.size) throw new Error('工具调用因输出长度限制中断，未执行不完整调用，请重试。')
    if (continuation < 2) webContents.send('chat:status', '回答较长，正在接着生成…')
  }

  return { text, truncated: responseTruncated }
}
