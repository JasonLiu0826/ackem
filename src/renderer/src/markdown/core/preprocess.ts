/**
 * 渲染前的文本规整。
 *
 * 只做两件事，且都必须在解析之前完成：
 * 1. 去掉 [SPLIT] 节奏标记（它只服务于流式分批，不属于正文）。
 * 2. 给独立成行的 `---` / `***` / `___` 补一个前导空行。
 *    CommonMark 里"上一行文字 + ---"会被解析成 setext 二级标题，
 *    模型又习惯用它当分隔线，不补空行就会变成一个大标题。
 */

const SPLIT_MARKER = '[SPLIT]'
const HR_ONLY = /^\s{0,3}(-{3,}|\*{3,}|_{3,})\s*$/

export type PreprocessOptions = {
  /** 聊天气泡：原本会隐藏分隔线，现在按设计稿保留，仅做规整 */
  chat?: boolean
}

export function preprocess(source: string, _options?: PreprocessOptions): string {
  const normalized = source.replace(/\r\n?/g, '\n').split(SPLIT_MARKER).join('')
  const lines = normalized.split('\n')
  const out: string[] = []

  for (const line of lines) {
    if (HR_ONLY.test(line) && out.length > 0 && out[out.length - 1].trim() !== '') {
      out.push('')
    }
    out.push(line)
  }

  return out.join('\n')
}
