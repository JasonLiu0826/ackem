import { DRINK_WATER_REMINDER_MANIFEST } from '../extensions/skills/builtin/scheduled/drink-water-reminder/manifest'
import { DIARY_AUTO_MANIFEST } from '../extensions/skills/builtin/diary-auto/manifest'
import { LATE_NIGHT_REMINDER_MANIFEST } from '../extensions/skills/builtin/scheduled/late-night-reminder/manifest'
import { capabilityCatalogOverrides } from './routing/catalog'
import { afterEach, it, expect, vi } from 'vitest'
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CapabilityBindings } from './bindings'
import { publishUserExtension, bootCapabilityRegistry, setCapabilityInvoker, setCapabilityRegistry, executeScheduledLegacySkill } from './runtime'
import { funProfileSkill } from '../extensions/skills/builtin/tool/fun-profile/skill'
import { recordDispatchReject, resetAllDispatchSessions } from '../extensions/dispatch/dispatchSession'
import { executeDispatchedExtension } from '../extensions/dispatch/dispatchExecutor'
import { createUpluginLifecycleHooks } from '../extensions/openforu/upluginRuntime'
import { changeCapabilityStatus } from './status'
import { toCatalogEntry } from '../channel/matchCatalog'
import type { EngineSnapshot } from '../extensions/protocols'
import type { PluginInstance } from '../extensions/plugins/types'

const roots: string[] = []
afterEach(() => {
  resetAllDispatchSessions()
  setCapabilityInvoker(null)
  setCapabilityRegistry(null)
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const snapshot = { sessionId:'a', relationship:{ trust: 65 }, memory: { recentFactSummaries: ['测试事实'] } } as EngineSnapshot
async function setup() {
  const dataRoot = mkdtempSync(join(tmpdir(), 'ackem-p55-'))
  roots.push(dataRoot)
  const executed = vi.fn()
  const bindings = new CapabilityBindings({
    snapshot: () => ({ ...snapshot, sessionId:'b' }), context: () => ({} as never),
    emit: vi.fn(), executed, phrases: () => ['试试插件']
  })
  const id = funProfileSkill.manifest.id
  bindings.skills.set(id, funProfileSkill)
  const plugin = {
    status: 'active', installedAt: new Date().toISOString(), grantedPermissions: ['engine_read'],
    manifest: { id:'u/test-hook@1.0.0', version:'1.0.0', name:'测试插件', description:'注入测试', permissions:['engine_read'], dispatch:funProfileSkill.manifest.dispatch },
    hooks: createUpluginLifecycleHooks({}, { version:'1', injectTemplate:'来自模板' })
  } as PluginInstance
  bindings.plugins.set(plugin.manifest.id,plugin)
  for (const manifest of [DRINK_WATER_REMINDER_MANIFEST, DIARY_AUTO_MANIFEST, LATE_NIGHT_REMINDER_MANIFEST]) {
    bindings.skills.set(manifest.id, { ...funProfileSkill, manifest })
  }
  const { registry, invoker } = await bootCapabilityRegistry({dataRoot, skills:[], plugins:[plugin], bindings})
  const run = (ref: string, turnId:string) => executeDispatchedExtension({bindings} as never,ref,'测试','a',snapshot,{},turnId)
  return {dataRoot,id,bindings,plugin,executed,registry,invoker,run}
}

it('runs the bound skill once for the original session without an installation registry', async () => {
  const {id,run,executed,registry,bindings,dataRoot} = await setup()
  expect((await run(id,'T')).contextInjection).toContain('测试事实')
  await run(id,'T')
  expect(executed).toHaveBeenCalledTimes(1)
  const audit = readFileSync(join(dataRoot,'capabilities','audit.jsonl'),'utf8')
  expect(audit).toContain('"sessionId":"a"')
  expect(await changeCapabilityStatus(id,'disabled')).toMatchObject({ok:true})
  expect(bindings.catalog(registry).find(e=>e.id===id)?.status).toBe('disabled')
  expect((await run(id,'T2')).ok).toBe(false)
  await changeCapabilityStatus(id,'active')
  await registry.revokePermissions('builtin/fun-profile',['engine_read'])
  await changeCapabilityStatus(id,'disabled')
  await changeCapabilityStatus(id,'active')
  expect(registry.get(id)?.state.grantedPermissions).not.toContain('engine_read')
  expect((await run(id,'T3')).ok).toBe(false)
  expect(executed).toHaveBeenCalledTimes(1)
})

it('retains user invocation and per-session rejection and drops uninstalled hooks', async () => {
  const {plugin,run,bindings,registry} = await setup()
  const id = plugin.manifest.id
  recordDispatchReject('b',id)
  const entry = (session:string) => toCatalogEntry(bindings.catalog(registry,session).find(e=>e.id===id)!)
  expect(entry('b')).toMatchObject({rejectedInSession:true,isUserPlugin:true})
  expect(entry('a').rejectedInSession).toBe(false)
  expect(entry('a').invocationPatterns).toContain('试试插件')
  expect((await run(id,'T')).contextInjection).toBe('来自模板')
  bindings.plugins.delete(id)
  expect((await run(id,'T2')).ok).toBe(false)
  expect(bindings.catalog(registry).some(e=>e.id===id)).toBe(false)
})

it('rejects a tool when the cached snapshot belongs to another session',async()=>{
  const {invoker,executed}=await setup()
  const result=await invoker.invoke({capabilityId:'builtin/fun-profile@0.0.1',input:{},trigger:{type:'tool_call',detail:'test'},turnId:'t',sessionId:'a'})
  expect(result.ok).toBe(false)
  expect(executed).not.toHaveBeenCalled()
})

it('accepts a scheduled memory operation but keeps the public action schema strict',async()=>{
  const {invoker,registry,dataRoot}=await setup()
  const executeSkill=vi.fn(async()=>({ok:true,output:'done'}))
  const invocation={skillId:'ackem/diary-auto@0.1.0',trigger:'scheduled' as const,triggerDetail:'daily',snapshot,invocationId:'d'}
  expect((await executeScheduledLegacySkill({executeSkill},invocation,dataRoot)).ok).toBe(true)
  const result=await invoker.invoke({capabilityId:'builtin/memory@1.0.0',input:{},trigger:{type:'event',detail:'test'},operation:invocation.skillId,turnId:'t',sessionId:'a'})
  expect(result.errorCode).toBe('invalid_input')
  await registry.disable('builtin/memory')
  expect((await executeScheduledLegacySkill({executeSkill},invocation,dataRoot)).ok).toBe(false)
  expect(executeSkill).toHaveBeenCalledTimes(1)
})

it('keeps schedules independent, including a secondary memory operation and overnight hours',async()=>{
  const {registry,bindings,id}=await setup()
  const schedule = () => bindings.scheduled(registry).map(e=>e.id)
  const water = DRINK_WATER_REMINDER_MANIFEST.id
  const diary = DIARY_AUTO_MANIFEST.id
  const night = LATE_NIGHT_REMINDER_MANIFEST.id
  expect(schedule().sort()).toEqual([water,diary,night].sort())
  expect(registry.get(diary)?.descriptor.triggers.schedules).toMatchObject([{operation:diary,ruleType:'daily_at'}])
  expect(registry.get(night)?.descriptor.triggers.schedules).toMatchObject([{active_hours:'22:00-02:00'}])
  expect(await changeCapabilityStatus(water, 'suspended')).toMatchObject({ok:true})
  expect(schedule().sort()).toEqual([diary,night].sort())
  await registry.disable('builtin/memory')
  expect(schedule()).toEqual([night])
  expect(await changeCapabilityStatus(id, 'disabled')).toMatchObject({ok:true})
  expect(capabilityCatalogOverrides(bindings,registry,'a').find(e=>e.id===id)?.status).toBe('disabled')
})

vi.mock('../extensions/plugins/builtin/tool/tts-voice/bootstrap', () => ({
  ensureVoiceIpc: vi.fn(), stopVoiceService: vi.fn()
}))

it('publishes all shipped handlers from empty storage and preserves a suspended reminder after restart',async()=>{
  const { ExtensionSources } = await import('../extensions/sources')
  const dataRoot = mkdtempSync(join(tmpdir(), 'ackem-sources-'))
  roots.push(dataRoot)
  async function start() {
    const sources = new ExtensionSources(dataRoot, () => null, () => ({} as never), vi.fn())
    await sources.boot()
    const { registry } = await bootCapabilityRegistry({
      dataRoot, bindings: sources.bindings, skills: sources.skills.listAll(), plugins: sources.plugins.listInstalled()
    })
    return { bindings: sources.bindings, registry }
  }
  const { bindings, registry } = await start()
  expect(bindings.skills.size).toBe(20)
  expect(registry.errors()).toEqual([])
  const ids = [...bindings.skills.keys(), ...bindings.plugins.keys()]
  expect(ids.filter(id => !registry.get(id))).toEqual([])
  const timed = bindings.scheduled(registry).map(entry => entry.id)
  expect(timed).toEqual(expect.arrayContaining([
    DRINK_WATER_REMINDER_MANIFEST.id, DIARY_AUTO_MANIFEST.id, LATE_NIGHT_REMINDER_MANIFEST.id,
    'ackem/sedentary-reminder@0.0.1', 'ackem/ambient-recall@0.0.1'
  ]))
  const water = DRINK_WATER_REMINDER_MANIFEST.id
  expect(await changeCapabilityStatus(water,'suspended')).toMatchObject({ok:true})
  registry.dispose()
  const reboot = await start()
  expect(reboot.registry.get(water)?.state.status).toBe('suspended')
  expect(reboot.bindings.scheduled(reboot.registry).map(entry => entry.id)).toEqual(timed.filter(id=>id!==water))
  reboot.registry.dispose()
})

it('publishes a newly installed hook under work without restarting or reactivating unrelated cards',async()=>{
  const {plugin, bindings,registry, dataRoot,run,id}=await setup()
  await changeCapabilityStatus(id,'suspended')
  const alias = 'u/new-hook@1.0.0'
  const next = {...plugin,manifest:{...plugin.manifest,id:alias}}
  bindings.plugins.set(alias,next)
  expect(publishUserExtension(dataRoot,bindings,[],[next])).toBe(true)
  expect(registry.get(alias)?.descriptor).toMatchObject({source:'work',runtime:{type:'sandbox'}})
  expect((await run(alias,'deploy')).contextInjection).toBe('来自模板')
  expect(registry.get(id)?.state.status).toBe('suspended')
})

it('keeps disabled state and revoked grants during migration of a user hook previously marked builtin',async()=>{
  const {plugin,bindings}=await setup()
  const dataRoot=mkdtempSync(join(tmpdir(),'ackem-user-migration-'))
  roots.push(dataRoot)
  const path=join(dataRoot,'capabilities','builtin','test-hook')
  mkdirSync(join(path,'1.0.0'),{recursive:true})
  const original=await import('./adapters/legacy').then(m=>m.adaptLegacyPlugin(plugin))
  writeFileSync(join(path,'1.0.0','capability.json'),JSON.stringify({
    ...original.descriptor,source:'builtin',id:'builtin/test-hook@1.0.0'
  }))
  writeFileSync(join(path,'state.json'),JSON.stringify({...original.state,status:'disabled',grantedPermissions:[]}))
  const {registry}=await bootCapabilityRegistry({dataRoot,skills:[],plugins:[plugin],bindings})
  expect(registry.get('builtin/test-hook')).toBeNull()
  expect(registry.get(plugin.manifest.id)?.state).toMatchObject({status:'disabled',grantedPermissions:[]})
  registry.dispose()
})
