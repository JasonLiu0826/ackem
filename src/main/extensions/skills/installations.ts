// [extensions/skills/installations] — 安装清单与迁移记录

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExtensionOpResult } from '../protocols'
import type {
  SkillManifest,
  SkillInstance,
  SkillHandler,
  SkillInvocation
} from './types'
import { CORE_EXTENSION_DEACTIVATE_ERROR, isCoreSkill } from '../../../shared/coreExtensions'
import { publishSkillExecutionTriggered } from '../../extensionTriggerBus'
import { kvGet, kvSet } from '../../db/repos/kv'
import { getDatabase } from '../../db/database'

const SKILLS_REGISTRY_KV_NS = 'extensions.skills.registry'
const SKILLS_REGISTRY_KV_KEY = 'entries'

export class SkillInstallations {
  private skills = new Map<string, SkillInstance>()
  private skillsDir: string

  constructor(skillsDir: string, private readonly handlers = new Map<string, SkillHandler>()) {
    this.skillsDir = skillsDir
    mkdirSync(skillsDir, { recursive: true })
  }

  bindBuiltins(handlers: readonly SkillHandler[]): void {
    for (const handler of handlers) {
      const { manifest } = handler
      const old = this.skills.get(manifest.id)
      if (this.handlers.has(manifest.id)) throw new Error('重复绑定 ' + manifest.id)
      this.handlers.set(manifest.id, handler)
      this.skills.set(manifest.id, {
        installedAt: old?.installedAt ?? new Date().toISOString(),
        executionCount: old?.executionCount ?? 0, lastExecutedAt: old?.lastExecutedAt,
        manifest, hooks: {}, status: old?.status === 'disabled' ? 'disabled' : 'active'
      })
    }
    this.persistRegistry()
  }

  async register(handler: SkillHandler): Promise<ExtensionOpResult> {
    const { manifest } = handler
    const existing = this.skills.get(manifest.id)
    if (existing) {
      existing.manifest = manifest
      if (existing.status === 'planned') {
        existing.status = 'installed'
      }
      this.handlers.set(manifest.id, handler)
      this.persistRegistry()
      return { ok: true }
    }
    const instance: SkillInstance = {
      manifest,
      status: 'installed',
      installedAt: new Date().toISOString(),
      executionCount: 0,
      hooks: {}
    }
    this.skills.set(manifest.id, instance)
    this.handlers.set(manifest.id, handler)
    this.persistRegistry()
    return { ok: true }
  }

  isRunnable(id: string): boolean {
    return this.handlers.has(id)
  }

  async activate(id: string): Promise<ExtensionOpResult> {
    const instance = this.skills.get(id)
    if (!instance) return { ok: false, error: `Skill '${id}' 未安装` }
    if (instance.status === 'planned' || !this.handlers.has(id)) {
      return { ok: false, error: '该 Skill 尚在规划中，尚未实装' }
    }
    instance.status = 'active'
    this.persistRegistry()
    return { ok: true }
  }

  async deactivate(id: string): Promise<ExtensionOpResult> {
    const instance = this.skills.get(id)
    if (!instance) return { ok: false, error: `Skill '${id}' 未安装` }
    if (isCoreSkill(id)) {
      return { ok: false, error: CORE_EXTENSION_DEACTIVATE_ERROR }
    }
    instance.status = 'disabled'
    this.persistRegistry()
    return { ok: true }
  }

  async unregister(id: string): Promise<ExtensionOpResult> {
    this.skills.delete(id)
    this.handlers.delete(id)
    this.persistRegistry()
    return { ok: true }
  }

  listAll(): SkillInstance[] {
    return Array.from(this.skills.values())
  }

  get(id: string): SkillInstance | undefined {
    return this.skills.get(id)
  }

  getHandler(id: string): SkillHandler | undefined {
    return this.handlers.get(id)
  }

  recordExecution(invocation: SkillInvocation, handler: SkillHandler): void {
    const instance = this.skills.get(invocation.skillId)
    if (!instance || this.handlers.get(invocation.skillId) !== handler) return
    instance.executionCount++
    instance.lastExecutedAt = new Date().toISOString()
    publishSkillExecutionTriggered(invocation, handler.manifest)
    this.persistRegistry()
  }

  private persistRegistry(): void {
    const registryPath = join(this.skillsDir, '_registry.json')
    const data = Array.from(this.skills.entries()).map(([id, instance]) => ({
      id,
      manifest: instance.manifest,
      status: instance.status,
      installedAt: instance.installedAt,
      lastError: instance.lastError,
      executionCount: instance.executionCount,
      lastExecutedAt: instance.lastExecutedAt
    }))
    const body = JSON.stringify(data, null, 2)
    writeFileSync(registryPath, body, 'utf-8')
    const dataRoot = join(this.skillsDir, '..', '..')
    if (getDatabase(dataRoot)) {
      kvSet(dataRoot, SKILLS_REGISTRY_KV_NS, SKILLS_REGISTRY_KV_KEY, body)
    }
  }

  loadRegistry(): void {
    const registryPath = join(this.skillsDir, '_registry.json')
    const dataRoot = join(this.skillsDir, '..', '..')
    if (getDatabase(dataRoot)) {
      const blob = kvGet(dataRoot, SKILLS_REGISTRY_KV_NS, SKILLS_REGISTRY_KV_KEY)
      if (blob) {
        try {
          const data = JSON.parse(blob) as Array<{
            id: string
            manifest: SkillManifest
            status: SkillInstance['status']
            installedAt: string
            lastError?: string
            executionCount?: number
            lastExecutedAt?: string
          }>
          for (const entry of data) {
            this.skills.set(entry.id, {
              manifest: entry.manifest,
              status: entry.status,
              installedAt: entry.installedAt,
              lastError: entry.lastError,
              executionCount: entry.executionCount ?? 0,
              lastExecutedAt: entry.lastExecutedAt,
              hooks: {}
            })
          }
          return
        } catch {
          /* fall through */
        }
      }
    }
    if (!existsSync(registryPath)) return
    try {
      const data = JSON.parse(readFileSync(registryPath, 'utf-8')) as Array<{
        id: string
        manifest: SkillManifest
        status: SkillInstance['status']
        installedAt: string
        lastError?: string
        executionCount?: number
        lastExecutedAt?: string
      }>
      for (const entry of data) {
        this.skills.set(entry.id, {
          manifest: entry.manifest,
          status: entry.status,
          installedAt: entry.installedAt,
          lastError: entry.lastError,
          executionCount: entry.executionCount ?? 0,
          lastExecutedAt: entry.lastExecutedAt,
          hooks: {}
        })
      }
      if (getDatabase(dataRoot)) {
        kvSet(dataRoot, SKILLS_REGISTRY_KV_NS, SKILLS_REGISTRY_KV_KEY, readFileSync(registryPath, 'utf-8'))
      }
    } catch {
      /* registry 损坏 */
    }
  }
}
