/**
 * 模型定义仓储：读写既有 settings 文件。
 *
 * 存储格式保持 `chatModels` 字段不变，因此老版本代码读到的仍是同一份数据。
 */
import { loadSettings, saveSettings } from '../../settings'
import type { ModelProfile } from '../../../shared/reasoning'
import type { ModelRepository } from '../ports'

export class SettingsModelRepository implements ModelRepository {
  async load(): Promise<{
    profiles: ModelProfile[]
    activeChatModelId?: string
    workbenchModelId?: string
  }> {
    const settings = loadSettings()
    return {
      profiles: settings.chatModels ?? [],
      activeChatModelId: settings.activeChatModelId,
      workbenchModelId: settings.workbenchModelId,
    }
  }

  async save(state: {
    profiles: ModelProfile[]
    activeChatModelId?: string
    workbenchModelId?: string
  }): Promise<void> {
    saveSettings({
      chatModels: state.profiles,
      activeChatModelId: state.activeChatModelId,
      workbenchModelId: state.workbenchModelId,
    })
  }
}
