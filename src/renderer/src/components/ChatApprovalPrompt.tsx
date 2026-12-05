import { useEffect, useRef, useState } from 'react'
import type { ApprovalRequest } from '../../../shared/capabilities'

type Prompt = ApprovalRequest & { turnId?: string; sessionId?: string }

interface ResultItem {
  approvalId: string
  sessionId?: string
  text: string
}

/** 聊天内高风险审批条：按 approvalId 排队，批准后恢复执行并把结果回显。 */
export function ChatApprovalPrompt(): JSX.Element | null {
  const [prompts, setPrompts] = useState<Prompt[]>([])
  const [results, setResults] = useState<ResultItem[]>([])
  const [submitting, setSubmitting] = useState<string[]>([])
  const submittingRef = useRef<string[]>([])

  useEffect(() => {
    const off = window.ackem.onApprovalRequired?.((approval) => {
      setPrompts((prev) =>
        prev.some((item) => item.approvalId === approval.approvalId)
          ? prev
          : [...prev, approval as Prompt]
      )
    })
    return off
  }, [])

  // 搜索/Anthropic/路由派发等入口不保证发事件；轮询待审批列表兜底
  useEffect(() => {
    let alive = true
    const load = async (): Promise<void> => {
      try {
        const list = await window.ackem.capabilities.approvals()
        if (!alive) return
        setPrompts((prev) => {
          const known = new Map(prev.map((item) => [item.approvalId, item]))
          for (const approval of list) {
            if (!known.has(approval.approvalId)) known.set(approval.approvalId, approval as Prompt)
          }
          const pendingIds = new Set(list.map((item) => item.approvalId))
          return [...known.values()].filter(
            (item) => pendingIds.has(item.approvalId) || submittingRef.current.includes(item.approvalId)
          )
        })
      } catch {
        /* ignore polling errors */
      }
    }
    const timer = window.setInterval(() => void load(), 3000)
    void load()
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  if (prompts.length === 0 && results.length === 0) return null

  const decide = async (prompt: Prompt, allow: boolean): Promise<void> => {
    if (submitting.includes(prompt.approvalId)) return
    submittingRef.current = [...submittingRef.current, prompt.approvalId]
    setSubmitting((prev) => [...prev, prompt.approvalId])
    try {
      const response = await window.ackem.capabilities.approve(prompt.approvalId, allow)
      let text: string
      if (!response.ok && !response.result) {
        text = `审批失败：${response.error ?? '未知错误'}`
      } else if (response.result?.ok) {
        text = `已执行：${response.result.output ?? '完成'}`
      } else {
        text = `未执行：${response.result?.errorMessage ?? response.result?.errorCode ?? '已拒绝'}`
      }
      setResults((prev) => [
        ...prev,
        { approvalId: prompt.approvalId, sessionId: prompt.sessionId, text }
      ])
      setPrompts((prev) => prev.filter((item) => item.approvalId !== prompt.approvalId))
    } finally {
      submittingRef.current = submittingRef.current.filter((id) => id !== prompt.approvalId)
      setSubmitting((prev) => prev.filter((id) => id !== prompt.approvalId))
    }
  }

  return (
    <div className="fixed bottom-6 left-1/2 z-50 flex w-[min(680px,calc(100%-32px))] -translate-x-1/2 flex-col gap-2">
      {prompts.map((prompt) => (
        <div
          key={prompt.approvalId}
          className="rounded-2xl border border-amber-400/60 bg-surface-raised px-4 py-3 text-xs shadow-lg"
        >
          <div className="font-medium">高风险操作需要确认</div>
          <div className="mt-1 break-all opacity-90">{prompt.summary}</div>
          <div className="mt-1 opacity-60">
            会话：{prompt.sessionId ?? '当前会话'} · 到期：{new Date(prompt.expiresAt).toLocaleTimeString()}
          </div>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="rounded bg-amber-600 px-3 py-1 text-white disabled:opacity-50"
              disabled={submitting.includes(prompt.approvalId)}
              onClick={() => void decide(prompt, true)}
            >
              {submitting.includes(prompt.approvalId) ? '提交中…' : '允许一次'}
            </button>
            <button
              type="button"
              className="rounded border border-line px-3 py-1 disabled:opacity-50"
              disabled={submitting.includes(prompt.approvalId)}
              onClick={() => void decide(prompt, false)}
            >
              拒绝
            </button>
          </div>
        </div>
      ))}
      {results.map((item) => (
        <div
          key={item.approvalId}
          className="rounded-2xl border border-line bg-surface-raised px-4 py-2 text-xs shadow-lg"
        >
          {item.text}
          {item.sessionId ? <span className="ml-2 opacity-60">（会话 {item.sessionId}）</span> : null}
          <button
            type="button"
            className="ml-3 underline"
            onClick={() => setResults((prev) => prev.filter((entry) => entry.approvalId !== item.approvalId))}
          >
            关闭
          </button>
        </div>
      ))}
    </div>
  )
}
