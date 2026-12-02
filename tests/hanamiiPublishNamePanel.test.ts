import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'

// P-154: 公開し直しで、記録の HANAMII のプロジェクト名がフォルダ名に書き換わった。
// 画面（HanamiiPanel）を通して、main へ渡す名前と、記録へ当てる差分の name を見る。
// 偽の main は本物の記録・鍵に裏打ちしてある（tests/ops-hanamiiVercel-harness.ts）。

vi.mock('react', async () => (await import('./ops-hanamiiVercel-harness')).reactModule)
vi.mock('react/jsx-runtime', async () => (await import('./ops-hanamiiVercel-harness')).jsxRuntimeModule)
vi.mock('react/jsx-dev-runtime', async () => (await import('./ops-hanamiiVercel-harness')).jsxDevRuntimeModule)
vi.mock('../src/renderer/components/SecurityCheckSection', () => ({ default: () => null }))
vi.mock('../src/renderer/components/UnusedFilesSection', () => ({ default: () => null }))
vi.mock('../src/renderer/components/AccessKeySection', () => ({ default: () => null }))
vi.mock('../src/renderer/components/CredentialsModal', () => ({
  getHanamiiToken: async () => 'test-only-placeholder-token',
  getHanamiiTokenById: async () => 'test-only-placeholder-token',
  listHanamiiTokenEntries: async () => ({ tokens: [{ id: 't1', label: 'テスト用' }], activeId: 't1' }),
}))

import HanamiiPanel from '../src/renderer/components/HanamiiPanel'
import { makeWorld, installWindow, resetMain, mount, settle, deferred, type World, type Mounted } from './ops-hanamiiVercel-harness'

const onUnhandled = () => {}
process.on('unhandledRejection', onUnhandled)
afterAll(() => { process.off('unhandledRejection', onUnhandled) })

const DIR = '/tmp/koto-ops-test/projH'   // フォルダ名は projH（公開名にすると projh）
const PROJECT_ID = 'prj_test1'
const READY = { ok: true, projectId: PROJECT_ID, deploymentId: 'dpl_test1', deployState: 'ready', readyState: 'READY', url: 'https://app-test.example.test' }

let world: World
let live: Mounted[] = []
beforeEach(() => { resetMain(); world = makeWorld(DIR); installWindow(world); live = [] })
afterEach(() => { for (const m of live) m.unmount(); live = []; resetMain() })

const open = (): Mounted => {
  const m = mount(HanamiiPanel as any, { apiKey: 'k', projectDir: DIR, onOpenCredentials: () => {} })
  live.push(m)
  return m
}
const hanamiiPatches = () => world.calls.merge.map(p => (p as any).publish?.hanamii).filter(Boolean)

describe('HanamiiPanel: 公開名（P-154）', () => {
  it('公開し直し: フォルダ名と違う記録の name を main へ渡し、記録へ name を書かない', async () => {
    world.meta.publish.hanamii = { workspaceId: 'ws1', projectId: PROJECT_ID, name: 'r7-data-1127' }
    world.publishReply = { ...READY }
    const screen = open()
    await settle()
    screen.button('🚀 公開する')!.click()
    await settle()
    expect((world.calls.hanamiiPublish[0] as any).name).toBe('r7-data-1127')
    expect(hanamiiPatches().length).toBeGreaterThan(0)
    for (const p of hanamiiPatches()) expect('name' in p).toBe(false)
  })

  it('画面の写しが古くても（開いたあとに記録へ projectId と name が入った）、ディスクの記録の name を渡す', async () => {
    world.meta.publish.hanamii = { workspaceId: 'ws1' }
    world.publishReply = { ...READY }
    const screen = open()
    await settle()
    world.meta.publish.hanamii = { workspaceId: 'ws1', projectId: PROJECT_ID, name: 'r7-data-1127' }
    screen.button('🚀 公開する')!.click()
    await settle()
    expect((world.calls.hanamiiPublish[0] as any).name).toBe('r7-data-1127')
    for (const p of hanamiiPatches()) expect('name' in p).toBe(false)
  })

  it('最初の公開: 作れた回の差分に name が入る', async () => {
    world.meta.publish.hanamii = { workspaceId: 'ws1' }
    world.publishReply = { ...READY }
    const screen = open()
    await settle()
    screen.button('🚀 公開する')!.click()
    await settle()
    expect((world.calls.hanamiiPublish[0] as any).name).toBe('projh')
    expect(hanamiiPatches().some(p => p.name === 'projh')).toBe(true)
  })

  it('公開し直しが失敗した回は、記録へ何も書かない', async () => {
    world.meta.publish.hanamii = { workspaceId: 'ws1', projectId: PROJECT_ID, name: 'r7-data-1127' }
    world.publishReply = { ok: false, message: '公開に失敗しました' }
    const screen = open()
    await settle()
    screen.button('🚀 公開する')!.click()
    await settle()
    expect(world.calls.hanamiiPublish).toHaveLength(1)
    expect(world.calls.merge).toEqual([])
  })

  it('最初の公開のあと、読みが遅れて古い中身で届いても、公開名の欄は作った名前のまま', async () => {
    world.meta.publish.hanamii = { workspaceId: 'ws1' }
    world.applyMerge = true
    world.syncPush = true
    const gate = deferred()
    // 公開の本体が返り値を出すところで、main が projectId を記録へ書き、記録の読みを止める
    // （押し出しの読みは、画面が name を書く前の中身のまま遅れて届く）
    Object.defineProperty(world, 'publishReply', {
      configurable: true,
      get: () => { world.meta.publish.hanamii.projectId = PROJECT_ID; world.readGate = gate; return { ...READY } },
    })
    const screen = open()
    await settle()
    screen.button('🚀 公開する')!.click()
    await settle()
    expect(hanamiiPatches().some(p => p.name === 'projh'), '前提: 記録へ name が書かれた').toBe(true)
    gate.resolve()
    await settle()
    const field = screen.inputs()[0]
    expect(field.value).toBe('projh')
  })
})
