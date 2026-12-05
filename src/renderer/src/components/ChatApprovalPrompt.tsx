import { useEffect, useState } from 'react'
import type { ApprovalRequest } from '../../../shared/capabilities'

type Prompt = ApprovalRequest & { turnId?: string; sessionId?: string }

/** 聊天内高风险审批条：批准后立即恢复执行，并把结果回显在当前会话。 */
export function ChatApprovalPrompt(): JSX.Element | null {
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [result, setResult] = useState<string | null>(null)

  useEffect(() => {
    const off = window.ackem.onApprovalRequired?.((approval) => {
      setPrompt(approval)
      setResult(null)
    })
    return off
  }, [])

  if (!prompt) {
    return result ? (
      <div className="fixed bottom-6 left-1/2 z-50 w-[min(560px,calc(100%-32px))] -translate-x-1/2 rounded-2xl border border-line bg-surface-raised px-4 py-3 text-xs shadow-lg">
        {result}
        <button type="button" className="ml-3 underline" onClick={() => setResult(null)}>
          关闭
        </button>
      </div>
    ) : null
  }

  const decide = async (allow: boolean): Promise<void> => {
    const response = await window.ackem.capabilities.approve(prompt.approvalId, allow)
    if (!response.ok) {
      setResult(`审批失败：${response.error ?? '未知错误'}`)
    } else if (response.result?.ok) {
      setResult(`已执行：${response.result.output ?? '完成'}`)
    } else {
      setResult(`未执行：${response.result?.errorMessage ?? response.result?.errorCode ?? '已拒绝'}`)
    }
    setPrompt(null)
  }

  return (
    <div className="fixed bottom-6 left-1/2 z-50 w-[min(620px,calc(100%-32px))] -translate-x-1/2 rounded-2xl border border-amber-400/60 bg-surface-raised px-4 py-3 text-xs shadow-lg">
      <div className="font-medium">高风险操作需要确认</div>
      <div className="mt-1 break-all opacity-90">{prompt.summary}</div>
      <div className="mt-1 opacity-60">
        会话：{prompt.sessionId ?? '当前会话'} · 到期：{new Date(prompt.expiresAt).toLocaleTimeString()}
      </div>
      <div className="mt-2 flex gap-2">
        <button type="button" className="rounded bg-amber-600 px-3 py-1 text-white" onClick={() => void decide(true)}>
          允许一次
        </button>
        <button type="button" className="rounded border border-line px-3 py-1" onClick={() => void decide(false)}>
          拒绝
        </button>
      </div>
    </div>
  )
}
