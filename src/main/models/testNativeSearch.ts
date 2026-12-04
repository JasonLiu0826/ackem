import type { ModelTestInput, ModelTestResult } from '../../shared/models'
import { resolveDataRoot } from '../paths'
import { loadSettings } from '../settings'
import { probeNativeSearch } from '../capabilities/builtin/search/providers/native'
import { getModelSearchProbeStore } from '../capabilities/builtin/search/probeStore'
import { resolveConnectionForTest } from './connections'

/**
 * 模型连接测试成功后，顺带探测一次原生搜索能力（允许一次极小请求）。
 * 结果写入 model-capabilities.json，并在设置页提示“原生搜索：支持/不支持/未探测”。
 */
export async function attachNativeSearchProbe(
  input: ModelTestInput,
  result: ModelTestResult
): Promise<ModelTestResult> {
  if (!result.ok) return result
  const connection = await resolveConnectionForTest(input).catch(() => null)
  if (!connection) {
    return { ...result, nativeSearch: 'unknown', nativeSearchMessage: '未探测：缺少可用连接信息' }
  }
  const probe = await probeNativeSearch(connection, { timeoutMs: 15_000 }).catch(() => ({
    status: 'unknown' as const,
    latencyMs: 0,
    error: '原生搜索探测异常'
  }))
  if (probe.status !== 'unknown') {
    try {
      getModelSearchProbeStore(resolveDataRoot(loadSettings())).record(connection, probe.status, {
        latencyMs: probe.latencyMs,
        error: probe.error
      })
    } catch {
      /* 探测结果缓存失败不影响测试结果 */
    }
  }
  return {
    ...result,
    nativeSearch: probe.status,
    nativeSearchMessage:
      probe.status === 'supported'
        ? '原生搜索：支持'
        : probe.status === 'unsupported'
          ? '原生搜索：不支持（搜索时使用外部服务）'
          : '原生搜索：未探测（首次搜索时会再试一次）'
  }
}
