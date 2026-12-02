/**
 * safeStorage 编解码的唯一封装。
 *
 * 只有这里（以及 models 适配器经由这里）可以接触 Electron 的 safeStorage，
 * 避免加密逻辑散落在设置、凭证、迁移各处。
 */
import { safeStorage } from 'electron'

export function isSecretEncryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

/** 加密成 base64；不可用时返回 null。 */
export function encryptSecret(plain: string): string | null {
  if (!plain) return null
  try {
    if (!safeStorage.isEncryptionAvailable()) return null
    return safeStorage.encryptString(plain).toString('base64')
  } catch {
    return null
  }
}

/** 解密；失败返回 null（调用方按"未配置"降级处理）。 */
export function decryptSecret(cipher: string): string | null {
  if (!cipher) return null
  try {
    const text = safeStorage.decryptString(Buffer.from(cipher, 'base64'))
    return text || null
  } catch {
    return null
  }
}

/** 只保留末尾 4 位用于界面回显。 */
export function maskSecret(secret: string): string {
  const trimmed = secret.trim()
  if (!trimmed) return ''
  const tail = trimmed.slice(-4)
  return `sk-••••${tail}`
}
