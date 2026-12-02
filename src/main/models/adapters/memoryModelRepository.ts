/** 内存仓储：用于单元测试与无 Electron 环境。 */
import type { ModelProfile } from '../../../shared/reasoning'
import type { ModelRepository } from '../ports'

export interface MemoryRepositoryState {
  profiles: ModelProfile[]
  activeChatModelId?: string
  workbenchModelId?: string
}

export class MemoryModelRepository implements ModelRepository {
  constructor(private state: MemoryRepositoryState = { profiles: [] }) {}

  async load(): Promise<MemoryRepositoryState> {
    return structuredClone(this.state)
  }

  async save(state: MemoryRepositoryState): Promise<void> {
    this.state = structuredClone(state)
  }
}
