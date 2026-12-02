/** 内存凭证实现：用于单元测试与无 Electron 环境。 */
import type { CredentialStore } from '../ports'

function mask(secret: string): string {
  return `sk-••••${secret.slice(-4)}`
}

export class MemoryCredentialStore implements CredentialStore {
  private readonly entries = new Map<string, string>()

  async has(id: string): Promise<boolean> {
    return this.entries.has(id)
  }

  async resolve(id: string): Promise<string | null> {
    return this.entries.get(id) ?? null
  }

  async mask(id: string): Promise<string | null> {
    const secret = this.entries.get(id)
    return secret ? mask(secret) : null
  }

  async save(id: string, secret: string): Promise<void> {
    const trimmed = secret.trim()
    if (!id || !trimmed) return
    this.entries.set(id, trimmed)
  }

  async remove(id: string): Promise<void> {
    this.entries.delete(id)
  }
}
