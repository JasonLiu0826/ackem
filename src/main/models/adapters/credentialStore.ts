/**
 * 凭证存储适配器：safeStorage 加密后落到 userData 的 JSON 文件。
 *
 * 渲染层永远拿不到明文；解密失败按"未配置"处理，不让进程崩溃。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

import type { CredentialStore } from '../ports'
import {
  decryptSecret,
  encryptSecret,
  isSecretEncryptionAvailable,
  maskSecret,
} from '../../security/safeStorageCodec'
import { createSerialQueue, writeFileAtomic } from '../../storage/atomicWrite'

interface CredentialEntry {
  cipher: string
  updatedAt: number
}

interface CredentialFile {
  version: number
  entries: Record<string, CredentialEntry>
}

const FILE_VERSION = 1

export class FileCredentialStore implements CredentialStore {
  private cache: CredentialFile | null = null
  private readonly queue = createSerialQueue()

  constructor(private readonly explicitPath?: string) {}

  private path(): string {
    return this.explicitPath ?? join(app.getPath('userData'), 'model-credentials.json')
  }

  private load(): CredentialFile {
    if (this.cache) return this.cache
    try {
      const path = this.path()
      if (!existsSync(path)) {
        this.cache = { version: FILE_VERSION, entries: {} }
        return this.cache
      }
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<CredentialFile>
      const entries =
        parsed && typeof parsed.entries === 'object' && parsed.entries !== null ? parsed.entries : {}
      this.cache = { version: FILE_VERSION, entries }
      return this.cache
    } catch {
      // 文件损坏：按空处理，用户重新填写即可，不阻塞启动
      this.cache = { version: FILE_VERSION, entries: {} }
      return this.cache
    }
  }

  private persist(): Promise<void> {
    const data = this.load()
    return this.queue(() => writeFileAtomic(this.path(), JSON.stringify(data, null, 2)))
  }

  async has(id: string): Promise<boolean> {
    return Boolean(id && this.load().entries[id]?.cipher)
  }

  async resolve(id: string): Promise<string | null> {
    if (!id) return null
    const entry = this.load().entries[id]
    if (!entry?.cipher) return null
    return decryptSecret(entry.cipher)
  }

  /** 同步读取：供守护进程启动这类同步上下文使用。 */
  resolveSync(id: string): string | null {
    if (!id) return null
    const entry = this.load().entries[id]
    if (!entry?.cipher) return null
    return decryptSecret(entry.cipher)
  }

  async mask(id: string): Promise<string | null> {
    const secret = await this.resolve(id)
    return secret ? maskSecret(secret) : null
  }

  async save(id: string, secret: string): Promise<void> {
    const trimmed = secret.trim()
    if (!id || !trimmed) return
    const cipher = encryptSecret(trimmed)
    if (!cipher) {
      throw new Error(isSecretEncryptionAvailable() ? 'encrypt_failed' : 'encryption_unavailable')
    }
    this.load().entries[id] = { cipher, updatedAt: Date.now() }
    await this.persist()
  }

  async remove(id: string): Promise<void> {
    if (!id || !this.load().entries[id]) return
    delete this.load().entries[id]
    await this.persist()
  }
}
