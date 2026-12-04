import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CAPABILITY_STATUSES,
  type CapabilityState
} from '../../../shared/capabilities'

/**
 * 每个能力目录一份 state.json 的读写器。
 *
 * 约定：
 * - 只有 Ackem 主进程写 state.json；创作方只写版本目录
 * - 原子写：临时文件 + rename，避免半截文件
 * - lastUsedAt 这类高频字段先在内存累积，定时批量刷盘，不阻塞请求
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

  read(source: string, slug: string): CapabilityState | null {
    const path = this.statePath(source, slug)
    if (!existsSync(path)) return null
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown
      if (!isCapabilityState(raw)) return null
      return raw
    } catch {
      return null
    }
  }

  write(source: string, slug: string, state: CapabilityState): void {
    const dir = this.slugDir(source, slug)
    mkdirSync(dir, { recursive: true })
    const path = this.statePath(source, slug)
    const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    try {
      renameSync(tmp, path)
    } catch {
      // Windows 上目标存在时 rename 可能失败，退回先删后改名
      try {
        rmSync(path, { force: true })
      } catch {
        /* ignore */
      }
      renameSync(tmp, path)
    }
    this.pending.delete(this.key(source, slug))
  }

  /** 高频更新（如 lastUsedAt）走这里，延迟批量落盘。 */
  scheduleWrite(source: string, slug: string, state: CapabilityState): void {
    this.pending.set(this.key(source, slug), { source, slug, state })
  }

  flush(): void {
    for (const item of this.pending.values()) {
      try {
        this.write(item.source, item.slug, item.state)
      } catch {
        // 写盘失败不阻塞主流程；下一次更新会重试
      }
    }
    this.pending.clear()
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
    Array.isArray(state.grantedPermissions) &&
    typeof state.useCount === 'number' &&
    typeof state.installedAt === 'string' &&
    Array.isArray(state.history)
  )
}
