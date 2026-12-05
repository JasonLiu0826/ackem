import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CAPABILITY_STATUSES,
  type CapabilityState
} from '../../../shared/capabilities'

export type CapabilityStateReadResult =
  | { kind: 'missing' }
  | { kind: 'valid'; state: CapabilityState }
  | { kind: 'unreadable'; error: string }

/**
 * 每个能力目录一份 state.json 的读写器。
 *
 * 安全约定（P0-A）：
 * - 缺失（missing）≠ 损坏（unreadable）。缺失可按首次安装初始化；损坏必须隔离为 error，禁止默认 active
 * - 写入失败不能删除旧文件：先写临时文件，rename 失败时保留原文件并报错
 * - 批量刷盘失败时保留待写项，不能静默丢失
 */
export class CapabilityStateStore {
  private readonly pending = new Map<string, { source: string; slug: string; state: CapabilityState }>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    private readonly dataRoot: string,
    private readonly flushIntervalMs = 60_000
  ) {
    if (this.flushIntervalMs > 0) {
      this.timer = setInterval(() => this.flush(), this.flushIntervalMs)
      this.timer.unref?.()
    }
  }

  slugDir(source: string, slug: string): string {
    return join(this.dataRoot, 'capabilities', source, slug)
  }

  statePath(source: string, slug: string): string {
    return join(this.slugDir(source, slug), 'state.json')
  }

  readResult(source: string, slug: string): CapabilityStateReadResult {
    const path = this.statePath(source, slug)
    if (!existsSync(path)) return { kind: 'missing' }
    let raw: string
    try {
      raw = readFileSync(path, 'utf8')
    } catch (error) {
      return { kind: 'unreadable', error: error instanceof Error ? error.message : String(error) }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      return { kind: 'unreadable', error: `state.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}` }
    }
    if (!isCapabilityState(parsed)) return { kind: 'unreadable', error: 'state.json 校验失败' }
    return { kind: 'valid', state: parsed }
  }

  /** 兼容旧调用：只返回有效状态。新代码应使用 readResult 区分损坏。 */
  read(source: string, slug: string): CapabilityState | null {
    const result = this.readResult(source, slug)
    return result.kind === 'valid' ? result.state : null
  }

  /** 原子写；失败时保留旧文件并抛出，由 Registry 回滚内存状态。 */
  write(source: string, slug: string, state: CapabilityState): void {
    const dir = this.slugDir(source, slug)
    mkdirSync(dir, { recursive: true })
    const path = this.statePath(source, slug)
    const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    try {
      renameSync(tmp, path)
    } catch (error) {
      // 绝不删除旧文件；失败时清理临时文件并让调用方回滚/报错
      try {
        rmSync(tmp, { force: true })
      } catch {
        /* ignore */
      }
      throw error
    }
    this.pending.delete(this.key(source, slug))
  }

  /** 高频更新（lastUsedAt 等）延迟批量落盘；保存快照，避免后续事务修改同一对象。 */
  scheduleWrite(source: string, slug: string, state: CapabilityState): void {
    this.pending.set(this.key(source, slug), {
      source,
      slug,
      state: JSON.parse(JSON.stringify(state)) as CapabilityState
    })
  }

  /** 批量刷盘：失败项保留，下次继续重试。返回本轮成功/失败数量。 */
  flush(): { written: number; failed: number } {
    let written = 0
    let failed = 0
    const failedKeys: string[] = []
    for (const [key, item] of this.pending) {
      try {
        this.write(item.source, item.slug, item.state)
        written += 1
      } catch {
        failed += 1
        failedKeys.push(key)
      }
    }
    for (const key of this.pending.keys()) {
      if (!failedKeys.includes(key)) this.pending.delete(key)
    }
    return { written, failed }
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.flush()
  }

  private key(source: string, slug: string): string {
    return `${source}/${slug}`
  }
}

function isCapabilityState(value: unknown): value is CapabilityState {
  if (!value || typeof value !== 'object') return false
  const state = value as Record<string, unknown>
  return (
    typeof state.slug === 'string' &&
    typeof state.status === 'string' &&
    (CAPABILITY_STATUSES as readonly string[]).includes(state.status) &&
    typeof state.activeVersion === 'string' &&
    Array.isArray(state.versions) &&
    state.versions.every((v) => typeof v === 'string') &&
    state.versions.includes(state.activeVersion) &&
    Array.isArray(state.grantedPermissions) &&
    state.grantedPermissions.every((p) => typeof p === 'string') &&
    typeof state.autoAllow === 'boolean' &&
    typeof state.useCount === 'number' &&
    typeof state.installedAt === 'string' &&
    Array.isArray(state.history)
  )
}
