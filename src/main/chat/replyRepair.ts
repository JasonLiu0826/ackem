/**
 * 回复修补。
 *
 * 上游模型有时会以 finish_reason = "stop" 结束，但正文明显没写完
 * （停在「和」「以及」、代码围栏没闭合、加粗符号没配平）。
 * 之前我们无条件相信 "stop"，于是既不续写、也不标记不完整，
 * 用户看到的就是一句被切断的话。
 *
 * 这里提供两个纯函数，便于单测：
 * - looksIncomplete：判断正文是否像被截断
 * - collapseDuplicateTail：折叠"同一段连续出现两次"的重复
 */

const TRAILING_CONNECTOR =
  /(?:和|与|及|或者|或|但是|而且|因为|所以|如果|虽然|然后|以及|例如|包括|通过以下|如下|其中|对于|当|把|被|向|给|让|从)\s*$/

const TRAILING_OPEN = /[（(【[「『《<]\s*$/

function countOccurrences(text: string, token: string): number {
  let count = 0
  let index = text.indexOf(token)
  while (index !== -1) {
    count++
    index = text.indexOf(token, index + token.length)
  }
  return count
}

export function looksIncomplete(text: string): boolean {
  const value = text.trimEnd()
  if (!value) return false

  // 围栏代码块没闭合
  if (countOccurrences(value, '```') % 2 === 1) return true

  // 加粗符号没配平（成对出现才合法）
  if (countOccurrences(value, '**') % 2 === 1) return true

  // 行内代码单反引号没配平（排除成对的反引号）
  const safe = value.replace(/```/g, '')
  const singleTicks = (safe.match(/`/g) ?? []).length
  if (singleTicks % 2 === 1) return true

  // 停在连接词或未闭合的括号上
  if (TRAILING_CONNECTOR.test(value)) return true
  if (TRAILING_OPEN.test(value)) return true

  return false
}

/**
 * 同一段内容连续出现两次时留下一次。
 * 只处理"块完全一致"这种明显是生成故障的情况，不做模糊匹配，
 * 以免误删用户确实要求重复的内容。
 */
export function collapseDuplicateTail(text: string): string {
  const value = text.trim()
  if (value.length < 40) return text

  for (const separator of ['\n\n', '\n']) {
    let index = value.indexOf(separator)
    while (index > 20) {
      const head = value.slice(0, index).trim()
      const rest = value.slice(index + separator.length).trim()
      if (head.length > 20 && rest === head) {
        return head
      }
      index = value.indexOf(separator, index + separator.length)
    }
  }

  return text
}

/**
 * 续写时模型经常把已经输出过的内容再吐一遍。
 * 优先剥离"整段重来"，其次剥离与上文重叠的尾部。
 */
export function stripRepeatedPrefix(previous: string, appended: string): string {
  if (!previous || !appended) return appended

  const prev = previous.trimEnd()
  const next = appended

  if (next.trimStart().startsWith(prev) && prev.length > 20) {
    const remainder = next.trimStart().slice(prev.length)
    if (remainder.trim()) return remainder
    return appended
  }

  // 去掉与上文末尾重叠的部分（至少 4 字，且上文足够长，避免误伤短句）
  if (prev.length > 8) {
    const max = Math.min(prev.length, next.length, 400)
    for (let size = max; size >= 4; size--) {
      if (prev.endsWith(next.slice(0, size))) {
        const remainder = next.slice(size)
        // 整段都被判成重叠时必须放弃剥离：
        // "复述用户消息"这类任务里，回复本身就是用户消息的结尾。
        if (remainder.trim()) return remainder
        return appended
      }
    }
  }

  return appended
}
