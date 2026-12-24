// tests/creationAiHook.test.ts — 本物の useCreationAi（新規作成の「このあとチャットで作業するAI」の欄の状態）。
// 偽の React・偽の localStorage で動かす。一覧のフック（useModels・useClaudeModels）は本物（取得は失敗させ、キャッシュから出す）。
// 確かめること: 欄の値は creationAiNow と同じ（K9）・変えたときだけ picked が入る・localStorage に書かない・一覧から消えたら既定へ戻る。

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const rt = vi.hoisted(() => ({
  slots: [] as any[],
  i: 0,
  effects: [] as Array<() => void | (() => void)>,
  token: null as string | null,
}))
vi.mock('react', async () => {
  const actual = await vi.importActual<any>('react')
  const useRef = (init: unknown) => { const s = (rt.slots[rt.i] ??= { current: init }); rt.i++; return s }
  const useState = (init: unknown) => {
    const idx = rt.i++
    const s = (rt.slots[idx] ??= { v: typeof init === 'function' ? (init as () => unknown)() : init })
    return [s.v, (n: unknown) => { s.v = typeof n === 'function' ? (n as (p: unknown) => unknown)(s.v) : n }]
  }
  const useCallback = (fn: unknown) => { rt.i++; return fn }
  const useEffect = (fn: () => void | (() => void), deps?: unknown[]) => {
    const idx = rt.i++
    const prev = rt.slots[idx] as { deps?: unknown[]; cleanup?: () => void } | undefined
    const changed = !deps || !prev || !prev.deps || deps.length !== prev.deps.length || deps.some((d, k) => !Object.is(d, prev.deps![k]))
    const slot: { deps?: unknown[]; cleanup?: () => void } = prev ?? {}
    rt.slots[idx] = slot
    if (changed) {
      rt.effects.push(() => {
        slot.cleanup?.()
        slot.deps = deps
        const c = fn()
        slot.cleanup = typeof c === 'function' ? c : undefined
      })
    }
  }
  const useSyncExternalStore = (_sub: unknown, snap: () => unknown) => { rt.i++; return snap() }
  const hooks = { useRef, useState, useCallback, useEffect, useSyncExternalStore }
  return { ...actual, ...hooks, default: { ...(actual.default ?? actual), ...hooks } }
})
vi.mock('../src/renderer/components/CredentialsModal', () => ({
  getAnthropicToken: async () => rt.token,
}))

let useCreationAi: typeof import('../src/renderer/hooks/useCreationAi').useCreationAi
let creationAiNow: typeof import('../src/renderer/projectAi').creationAiNow
let recordClaudeModelList: typeof import('../src/renderer/claudeMode').recordClaudeModelList

let store: Map<string, string>
let setKeys: string[]
const lm = (...ids: string[]) => ids.map(id => ({ id, label: id }))

beforeEach(async () => {
  vi.resetModules()
  ;({ useCreationAi } = await import('../src/renderer/hooks/useCreationAi'))
  ;({ creationAiNow } = await import('../src/renderer/projectAi'))
  ;({ recordClaudeModelList } = await import('../src/renderer/claudeMode'))
  store = new Map()
  setKeys = []
  rt.slots = []; rt.i = 0; rt.effects = []; rt.token = null
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { setKeys.push(k); store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
  })
  vi.stubGlobal('window', {
    dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {},
    electronAPI: { claude: { models: async () => ({ ok: false }) }, sakura: { models: async () => [] } },
  })
  store.set('sakura_claude_models_cache', JSON.stringify(lm('claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5')))
  store.set('sakura_models_cache', JSON.stringify(['m1', 'm2']))
  store.set('sakura_model_ide', 'm2')
})
afterEach(() => { vi.unstubAllGlobals() })

const flush = async () => { for (let i = 0; i < 10; i++) await new Promise<void>(r => setTimeout(r, 0)) }
function render(apiKey: string) {
  rt.i = 0; rt.effects = []
  const r = useCreationAi(apiKey)
  for (const e of rt.effects) e()
  return r
}
async function settle(apiKey: string) {
  render(apiKey)
  await flush()
  return render(apiKey)
}
/** どの描画でも、欄の値は creationAiNow の選んだ側の値と同じ（K9） */
function expectSameAsNow(r: ReturnType<typeof render>) {
  const n = creationAiNow({ brain: r.brain, pickedClaude: r.pickedClaude, pickedSakura: r.pickedSakura })
  expect(r.field!.value).toBe(r.brain === 'claude' ? n.claudeModelId : n.sakuraModelId)
}

describe('useCreationAi', () => {
  it('T8a: Claude のキーだけ・設定 sonnet → claude・欄は sonnet', async () => {
    rt.token = 'ck'
    store.set('sakura_claude_model', 'claude-sonnet-5-5')
    const r = await settle('')
    expect(r.brain).toBe('claude')
    expect(r.field!.value).toBe('claude-sonnet-5-5')
    expectSameAsNow(r)
  })

  it('T8b・T8c: 欄を変えると picked と欄と作成の値が変わる・localStorage には書かない・AI を選ぶと次回の初期値だけ書く', async () => {
    rt.token = 'ck'
    let r = await settle('')
    r.field!.onChange('claude-haiku-5-5')
    r = render('')
    expect(r.pickedClaude).toBe('claude-haiku-5-5')
    expect(r.field!.value).toBe('claude-haiku-5-5')
    expect(creationAiNow({ brain: r.brain, pickedClaude: r.pickedClaude, pickedSakura: r.pickedSakura }).claudeModelId).toBe('claude-haiku-5-5')
    expectSameAsNow(r)
    expect(setKeys).toEqual([])
    r.field!.chooseBrain('sakura')
    expect(setKeys).toEqual(['sakura_newproject_agent'])
  })

  it('T8d: さくらのキーだけ → 欄は設定の m2・変えると m1', async () => {
    let r = await settle('sk')
    expect(r.brain).toBe('sakura')
    expect(r.field!.value).toBe('m2')
    r.field!.onChange('m1')
    r = render('sk')
    expect(r.field!.value).toBe('m1')
    expectSameAsNow(r)
  })

  it('T8e: 選んだ Haiku が一覧から消えたら、欄は設定の既定へ戻る', async () => {
    rt.token = 'ck'
    store.set('sakura_claude_model', 'claude-sonnet-5-5')
    let r = await settle('')
    r.field!.onChange('claude-haiku-5-5')
    r = render('')
    expect(r.field!.value).toBe('claude-haiku-5-5')
    recordClaudeModelList(lm('claude-opus-5-5', 'claude-sonnet-5-5'))
    r = render('')
    expect(r.field!.value).toBe('claude-sonnet-5-5')
    expectSameAsNow(r)
  })

  it('T8f: 設定なし → 欄は opus-5-5（一覧の先頭の Fable 5.2 ではない）', async () => {
    rt.token = 'ck'
    const r = await settle('')
    expect(r.field!.value).toBe('claude-opus-5-5')
  })

  it('単価の印: さくらを選んだ field.models の全行が sakura: true、Claude を選んだ行には無い（本物の useModels・useClaudeModels を通す）', async () => {
    rt.token = 'ck'
    let r = await settle('sk')
    r.field!.chooseBrain('sakura')
    r = render('sk')
    expect(r.brain).toBe('sakura')
    expect(r.field!.models.length).toBeGreaterThan(0)
    for (const m of r.field!.models) expect((m as { sakura?: true }).sakura).toBe(true)
    r.field!.chooseBrain('claude')
    r = render('sk')
    expect(r.brain).toBe('claude')
    expect(r.field!.models.length).toBeGreaterThan(0)
    for (const m of r.field!.models) expect('sakura' in m).toBe(false)
  })

  it('キーが無ければ field は null', async () => {
    const r = await settle('')
    expect(r.field).toBeNull()
  })
})
