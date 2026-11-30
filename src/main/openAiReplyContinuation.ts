import type { WebContents } from 'electron'
import { readOpenAiChatCompletionStream, type ToolCallAcc } from './openAiSseStream'
import { collapseDuplicateTail, looksIncomplete, stripRepeatedPrefix } from './chat/replyRepair'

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

  // 续写重来时，模型有时会从「用户最后一条消息」开始重念，这里一并剥掉
  const messageList = (requestBody.messages ?? []) as Array<{ role?: string; content?: unknown }>
  const lastUserText = [...messageList]
    .reverse()
    .find((message) => message.role === 'user' && typeof message.content === 'string')?.content as
    | string
    | undefined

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
    const segment = await readOpenAiChatCompletionStream(webContents, res, {
      streamToUi: options.streamToUi,
      pacedSentences: false,
      signal: options.signal,
      toolAcc,
      onTextDelta: options.onTextDelta,
      onFinish: (reason) => {
        finishReason = reason
      }
    })

    // 续写常见故障：模型把已经输出过的内容又吐一遍。先剥重复前缀再拼接。
    let cleaned = stripRepeatedPrefix(text, segment)
    // 只有"续写"才需要剥离用户原话；首轮绝不能按用户消息去剥，
    // 否则"逐字复述用户消息"这类任务会被整条删空。
    if (lastUserText && continuation > 0) cleaned = stripRepeatedPrefix(lastUserText, cleaned)
    text = collapseDuplicateTail(text + cleaned)

    // 上游有时以 "stop" 结束但正文明显没写完，不能只看 finishReason。
    responseTruncated = finishReason === 'length' || looksIncomplete(text)

    if (!responseTruncated) break
    if (toolAcc.size) throw new Error('工具调用因输出长度限制中断，未执行不完整调用，请重试。')
    if (continuation < 2) webContents.send('chat:status', '回答较长，正在接着生成…')
  }

  return { text: collapseDuplicateTail(text), truncated: responseTruncated }
}
