import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ── 【公開】の共用型の 🗑（useSharedTeardown）は、破棄が終わったら「破棄が済んだ知らせ」を1回出す（双子 useTeardownFlow と同じ条件）─────────
// 保存場所ごと消えたのに、同じ【公開】の「💾 データの保存」の枠が「（用意済み）・保存場所: <消した名前>」のまま残った（5C 回8・P-150）。
// 流れ（runTeardownFlow）は偽にして、返す結果だけを決める。フックは本物。出た知らせは window.dispatchEvent の呼び出しで数える。
//   ・済んだ回・一部残った回・何も消さなかった回（nothingToDo）・失敗の回（流れが投げた回を含む）→ 知らせが1回
//   ・やめた回 → 知らせは出ない
// 変異: 知らせを送る行を消す／やめた回にも送る／切り替わった回は送らない（`if (!stale()) notifyTeardownFinished()`）。

const rt = vi.hoisted(() => ({
  refs: [] as Array<{ current: unknown }>,
  r: 0,
}))
const flow = vi.hoisted(() => ({ next: null as unknown, throws: false, during: null as null | (() => void) }))

vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>()
  return {
    ...real,
    useRef: (init: unknown) => {
      const idx = rt.r++
      if (!rt.refs[idx]) rt.refs[idx] = { current: init }
      return rt.refs[idx]
    },
  }
})
vi.mock('../src/renderer/useConfirmChoices', () => ({
  useConfirmChoices: () => ({ confirm: async () => true, confirmWithChoices: async () => ({ confirmed: true, choices: {} }), element: null }),
}))
vi.mock('../src/renderer/teardown/flow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/renderer/teardown/flow')>()),
  electronFlowDeps: () => ({}),
  runTeardownFlow: async () => { flow.during?.(); if (flow.throws) throw new Error('テスト用の失敗'); return flow.next },
}))

import { useSharedTeardown } from '../src/renderer/components/SharedTeardownSection'

let events: string[] = []
beforeEach(() => {
  events = []
  ;(globalThis as any).window = {
    dispatchEvent: (e: { type: string }) => { events.push(e.type); return true },
    electronAPI: {},
  }
})
afterEach(() => {
  delete (globalThis as any).window
  rt.refs = []; flow.next = null; flow.throws = false; flow.during = null
})

/** 押す。`otherDir` を渡すと、流れの間にそのプロジェクトへ切り替わる（同じ画面の口のまま、渡す projectDir だけ変わる）。 */
async function press(otherDir?: string) {
  const order: string[] = []
  const panel = {
    onStart: () => 1,
    onDone: async (_view: unknown, _began: unknown, _nothingToDo: boolean, stale: boolean) => { order.push(`onDone(知らせ ${events.length} 件${stale ? '・切り替わり後' : ''})`) },
  }
  if (otherDir) flow.during = () => { rt.r = 0; useSharedTeardown(otherDir, panel) }
  rt.r = 0
  const t = useSharedTeardown('/tmp/koto-shared-notify', panel)
  await t.start()
  return order
}
const metaChanged = () => events.filter(e => e === 'sakura-meta-changed').length

describe('★★★ useSharedTeardown: 破棄が終わったら知らせを出す', () => {
  it('★★★ 保存場所まで消えた回: 知らせが1回。画面の後始末（onDone）より前に出る', async () => {
    flow.next = { cancelled: false, result: { ok: true, appDeleted: true, executed: ['x'] } }
    const order = await press()
    expect(metaChanged()).toBe(1)
    expect(order).toEqual(['onDone(知らせ 1 件)'])
  })

  it('★★ 一部残った回（ok:false）・何も消さなかった回（nothingToDo）: どちらも1回', async () => {
    flow.next = { cancelled: false, result: { ok: false, message: '保存場所だけ残りました' } }
    await press()
    expect(metaChanged()).toBe(1)
    flow.next = { cancelled: false, result: { ok: false, message: 'なし' }, nothingToDo: true }
    await press()
    expect(metaChanged()).toBe(2)
  })

  it('★★ 流れが投げた失敗の回: 1回', async () => {
    flow.throws = true
    await press()
    expect(metaChanged()).toBe(1)
  })

  it('★★ 流れの間に別のプロジェクトへ切り替わった回: 知らせは1回出る（読み直すだけ・双子の useTeardownFlow と同じ）。画面へは stale で渡る', async () => {
    flow.next = { cancelled: false, result: { ok: true, appDeleted: true, executed: ['x'] } }
    const order = await press('/tmp/koto-shared-notify-other')
    expect(metaChanged()).toBe(1)
    expect(order).toEqual(['onDone(知らせ 1 件・切り替わり後)'])
  })

  it('★★★ やめた回: 知らせは出ない', async () => {
    flow.next = { cancelled: true }
    await press()
    expect(metaChanged()).toBe(0)
  })
})
