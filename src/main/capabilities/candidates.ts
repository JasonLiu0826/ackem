import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { CapabilityIdea, CapabilityIdeaInput, CapabilityIdeaStatus } from '../../shared/capabilities'

/**
 * 候选箱：只做收集/评估，不授予执行权限。
 * 文件：data/capabilities/candidates.json（原子写）。
 */
export class CapabilityCandidateStore {
  constructor(private readonly dataRoot: string) {}

  private get path(): string {
    return join(this.dataRoot, 'capabilities', 'candidates.json')
  }

  list(status?: CapabilityIdeaStatus): CapabilityIdea[] {
    const all = this.readAll()
    return (status ? all.filter((item) => item.status === status) : all).sort((a, b) =>
      b.lastSeenAt.localeCompare(a.lastSeenAt)
    )
  }

  add(input: CapabilityIdeaInput, now = new Date()): CapabilityIdea {
    const title = input.title.trim()
    if (!title) throw new Error('候选标题不能为空')
    const all = this.readAll()
    const existing = all.find((item) => item.title === title && item.status !== 'rejected')
    if (existing) {
      existing.evidenceCount += input.evidenceCount ?? 1
      existing.lastSeenAt = now.toISOString()
      existing.updatedAt = now.toISOString()
      this.writeAll(all)
      return existing
    }
    const candidate: CapabilityIdea = {
      id: randomUUID(),
      title,
      description: input.description?.trim() ?? '',
      domain: input.domain ?? 'info',
      reason: input.reason?.trim() ?? '',
      evidenceCount: input.evidenceCount ?? 1,
      lastSeenAt: now.toISOString(),
      status: 'new',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    }
    all.push(candidate)
    this.writeAll(all)
    return candidate
  }

  update(
    id: string,
    patch: { status?: CapabilityIdeaStatus; description?: string; domain?: string },
    now = new Date()
  ): CapabilityIdea | { error: string } {
    const all = this.readAll()
    const target = all.find((item) => item.id === id)
    if (!target) return { error: '候选不存在' }
    if (patch.status) target.status = patch.status
    if (patch.description !== undefined) target.description = patch.description
    if (patch.domain !== undefined) target.domain = patch.domain
    target.updatedAt = now.toISOString()
    this.writeAll(all)
    return target
  }

  private readAll(): CapabilityIdea[] {
    if (!existsSync(this.path)) return []
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
      if (Array.isArray(parsed)) return parsed as CapabilityIdea[]
      this.quarantineCorrupt()
      return []
    } catch {
      this.quarantineCorrupt()
      return []
    }
  }

  /** 损坏文件不覆盖：改名为 .corrupt-<timestamp>.json 保留证据，避免下次 add 覆盖历史。 */
  private quarantineCorrupt(): void {
    try {
      const target = `${this.path}.corrupt-${Date.now()}.json`
      renameSync(this.path, target)
    } catch {
      /* ignore */
    }
  }

  private writeAll(all: CapabilityIdea[]): void {
    const dir = join(this.dataRoot, 'capabilities')
    mkdirSync(dir, { recursive: true })
    const tmp = `${this.path}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(all, null, 2), 'utf8')
    try {
      renameSync(tmp, this.path)
    } catch (error) {
      try {
        rmSync(tmp, { force: true })
      } catch {
        /* ignore */
      }
      throw error
    }
  }
}
