/**
 * 模型注册 IPC：通道注册与错误翻译。
 *
 * 只做三件事：参数收口、调用 service、把异常翻译成错误码。
 * 业务规则全部在 ModelRegistryService 与 shared 校验里。
 */
import { ipcMain } from 'electron'

import { MODEL_IPC } from '../../shared/models'
import type {
  IpcResult,
  ModelDefaultScope,
  ModelTestInput,
  ModelUpsertInput,
  ModelsSnapshot,
} from '../../shared/models'
import { resolveCodeRoot } from '../ackemcode/ensureDaemon'
import { loadSettings } from '../settings'
import { AckemCodeKernelSync } from '../models/adapters/kernelSync'
import { SettingsModelRepository } from '../models/adapters/settingsRepository'
import { ModelRegistryService, ModelServiceError } from '../models/service'
import { modelCredentialStore } from '../models/credentials'
import { attachNativeSearchProbe } from '../models/testNativeSearch'

let cachedService: ModelRegistryService | null = null

export function modelRegistryService(): ModelRegistryService {
  cachedService ??= new ModelRegistryService({
    repository: new SettingsModelRepository(),
    // 与 credentials.ts 共用同一个实例：凭证存储带缓存，多实例会读到过期数据
    credentials: modelCredentialStore(),
    kernel: new AckemCodeKernelSync(() => resolveCodeRoot()),
    fallbackApiKey: () => loadSettings().openaiApiKey ?? '',
  })
  return cachedService
}

function failure(error: unknown): IpcResult<never> {
  if (error instanceof ModelServiceError) {
    return { ok: false, code: error.code, message: error.message }
  }
  return {
    ok: false,
    code: 'internal',
    message: error instanceof Error ? error.message : String(error),
  }
}

async function run<T>(task: () => Promise<T>): Promise<IpcResult<T>> {
  try {
    return { ok: true, data: await task() }
  } catch (error) {
    return failure(error)
  }
}

export function registerModelIpc(): void {
  ipcMain.handle(MODEL_IPC.list, () => run<ModelsSnapshot>(() => modelRegistryService().list()))

  ipcMain.handle(MODEL_IPC.upsert, (_event, input: ModelUpsertInput) =>
    run<ModelsSnapshot>(() => modelRegistryService().upsert(input))
  )

  ipcMain.handle(MODEL_IPC.remove, (_event, id: string) =>
    run<ModelsSnapshot>(() => modelRegistryService().remove(String(id ?? '')))
  )

  ipcMain.handle(MODEL_IPC.setDefault, (_event, scope: ModelDefaultScope, id: string) =>
    run<ModelsSnapshot>(() => modelRegistryService().setDefault(scope, String(id ?? '')))
  )

  ipcMain.handle(MODEL_IPC.test, async (_event, input: ModelTestInput) => {
    const result = await modelRegistryService().test(input ?? {})
    if (result.ok && result.data.ok) {
      const data = await attachNativeSearchProbe(input ?? {}, result.data).catch(() => result.data)
      return { ...result, data }
    }
    return result
  })
}
