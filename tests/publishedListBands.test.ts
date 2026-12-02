import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'

// ── 📡 公開したもの一覧の見た目（0.6.41）: 区画の名札・おしらせの帯・おしらせが無いとき・P-162・💰 の窓への入口を、振る舞いで固定する ──────
// 一覧（PublishedListModal）を react の小さな代役の上で実際に動かし、描いた要素を見る（tests/publishedListSharedRow.test.ts と同じ作り方）。

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  effects: [] as { fn: () => void | (() => void); deps: unknown[] | undefined }[],
  /** React と同じく、前の描画と依存が変わった effect だけを動かすための、前回の依存（effect の位置ごと）。 */
  prevDeps: [] as Array<unknown[] | undefined>,
  index: 0,
  rendered: [] as { type: unknown; props: any; key: unknown }[],
}))

vi.mock('react', () => ({
  useState: (init: unknown) => {
    const i = hooks.index++
    if (hooks.states.length <= i) hooks.states.push(typeof init === 'function' ? (init as () => unknown)() : init)
    return [hooks.states[i], (v: unknown) => { hooks.states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(hooks.states[i]) : v }]
  },
  useEffect: (fn: () => void | (() => void), deps: unknown[] | undefined) => { hooks.effects.push({ fn, deps }) },
  useCallback: (fn: unknown) => fn,
  useMemo: (fn: () => unknown) => fn(),
  useRef: (v: unknown) => ({ current: v }),
  default: {},
}))
vi.mock('react/jsx-runtime', () => {
  const jsx = (type: unknown, props: any, key?: unknown) => { hooks.rendered.push({ type, props, key }); return null }
  return { jsx, jsxs: jsx, Fragment: () => null }
})
vi.mock('react/jsx-dev-runtime', () => {
  const jsxDEV = (type: unknown, props: any, key?: unknown) => { hooks.rendered.push({ type, props, key }); return null }
  return { jsxDEV, Fragment: () => null }
})

let records: any = { ok: true, projects: [] }
let publishedRecordsCalls = 0
/** 画面が公開の記録を消そうとした回数（forgetTarget）。共用型の行のどの経路でも 0。 */
let forgetCalls: unknown[][] = []

function fakeElectronApi(): any {
  const anything: any = new Proxy(() => {}, {
    get: (_t, key) => (key === 'then' ? undefined : anything),
    apply: () => Promise.resolve({}),
  })
  return new Proxy({
    fs: new Proxy({ publishedRecords: async () => { publishedRecordsCalls++; return records } } as any, {
      get: (t, key) => (key in t ? t[key] : anything),
    }),
    publishMeta: new Proxy({ forgetTarget: async (...a: unknown[]) => { forgetCalls.push(a); return { ok: true, meta: {} } } } as any, {
      get: (t, key) => (key in t ? t[key] : anything),
    }),
  } as any, { get: (t, key) => (key in t ? (t as any)[key] : anything) })
}

const store = new Map<string, string>()
const win: any = new EventTarget()
win.electronAPI = fakeElectronApi()
win.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
}
win.addEventListener = EventTarget.prototype.addEventListener.bind(win)
win.removeEventListener = EventTarget.prototype.removeEventListener.bind(win)
win.dispatchEvent = EventTarget.prototype.dispatchEvent.bind(win)
;(globalThis as any).window = win
;(globalThis as any).localStorage = win.localStorage

const onUnhandled = () => {}
process.on('unhandledRejection', onUnhandled)
afterAll(() => { process.off('unhandledRejection', onUnhandled) })

import PublishedListModal from '../src/renderer/components/PublishedListModal'
import TeardownRow from '../src/renderer/components/teardown/TeardownRow'
import OutcomeBand from '../src/renderer/components/teardown/OutcomeBand'
import SectionHeading from '../src/renderer/ui/SectionHeading'
import KeptNothingHint, { LIST_ROW_FORGET_HINT } from '../src/renderer/components/teardown/KeptNothingHint'
import PublishedListRow from '../src/renderer/components/PublishedListRow'
import PublishedInventoryCard from '../src/renderer/components/PublishedInventoryCard'
import TeardownResultView from '../src/renderer/components/teardown/TeardownResultView'
import ManualTeardownNote from '../src/renderer/components/teardown/ManualTeardownNote'
import { hanamiiTeardownSpec } from '../src/renderer/teardown/targets/hanamii'
import { dedicatedTeardownSpec } from '../src/renderer/teardown/targets/dedicated'
import { sharedTeardownSpec, SHARED_KEY_MISSING_MESSAGE } from '../src/renderer/teardown/targets/shared'
import { toTeardownView } from '../src/shared/teardownResult'
import type { TeardownFlowOutcome } from '../src/renderer/teardown/useTeardownFlow'

const spy = { opened: [] as string[], order: [] as string[] }
const props = {
  onClose: () => { spy.order.push('close') },
  onOpenProject: (dir: string) => { spy.opened.push(dir); spy.order.push('open') },
  onOpenCost: () => { spy.order.push('cost') },
}

const T = '2026-09-26T00:00:00.000Z'
const sharedProject = (name: string) => ({
  dir: `/tmp/ws/${name}`, name,
  publish: { targets: { 'sakura-apprun': { publishedAt: T, url: `https://${name}.example.com/` } } },
})
const hanamiiProject = (name: string) => ({
  dir: `/tmp/ws/${name}`, name,
  publish: { hanamii: { projectId: `prj-${name}` }, targets: { hanamii: { publishedAt: T, url: `https://${name}.example.com/` } } },
})
const dedicatedProject = (name: string) => ({
  dir: `/tmp/ws/${name}`, name,
  publish: { targets: { 'sakura-apprun-dedicated': { publishedAt: T, url: `https://${name}.example.com/` } } },
})
const rentalProject = (name: string) => ({
  dir: `/tmp/ws/${name}`, name,
  publish: { targets: { 'sakura-rental': { publishedAt: T, url: `https://${name}.example.com/` } } },
})

let mounted: Array<() => void> = []
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
  await new Promise(r => setTimeout(r, 0))
}
/** 描いて、React と同じく依存が変わった effect だけを動かす。effect が state を変えたら（React と同じく）もう一度描く（最大5回）。 */
function renderOnce(): void {
  for (let pass = 0; pass < 5; pass++) {
    hooks.index = 0; hooks.effects = []; hooks.rendered = []
    PublishedListModal(props)
    const statesBefore = JSON.stringify(hooks.states, (_k, v) => (typeof v === 'function' ? 'fn' : v))
    let ran = false
    hooks.effects.forEach((e, i) => {
      const prev = hooks.prevDeps[i]
      const changed = !(i in hooks.prevDeps) || !e.deps || !prev || e.deps.length !== prev.length || e.deps.some((d, k) => !Object.is(d, prev[k]))
      hooks.prevDeps[i] = e.deps
      if (!changed) return
      ran = true
      try { const c = e.fn(); if (typeof c === 'function') mounted.push(c) } catch { /* この画面の別の配線は見送る */ }
    })
    if (!ran || JSON.stringify(hooks.states, (_k, v) => (typeof v === 'function' ? 'fn' : v)) === statesBefore) return
  }
}
async function openList(): Promise<void> {
  hooks.states = []; hooks.prevDeps = []
  renderOnce()
  await settle()
  renderOnce()
}
/** 今の状態のまま描き直す（state は持ち越す。変わった effect は動かす）。 */
const rerender = renderOnce

const teardownRows = () => hooks.rendered.filter(el => el.type === TeardownRow)
const rowOf = (name: string) => teardownRows().find(el => el.props.spec === sharedTeardownSpec && el.props.entry.projectName === name)!
const hanamiiRowOf = (name: string) => teardownRows().find(el => el.props.spec === hanamiiTeardownSpec && el.props.entry.projectName === name)!
const dedicatedRowOf = (name: string) => teardownRows().find(el => el.props.spec === dedicatedTeardownSpec && el.props.entry.projectName === name)!
const textOf = (p: any): string => {
  const c = p?.children
  return (Array.isArray(c) ? c : [c]).filter(x => typeof x === 'string' || typeof x === 'number').join('')
}
const nothingToDoNote = () => hooks.rendered.find(el => el.props?.['data-shared-nothing-to-do'])
const resultView = () => hooks.rendered.find(el => el.type === TeardownResultView && el.props.words === sharedTeardownSpec.words)

const DONE = toTeardownView('sakura-apprun', { ok: true, appDeleted: true, executed: [] })
const LEFTOVER = toTeardownView('sakura-apprun', { ok: false, appDeleted: true, remainingBuckets: ['koto-data-x'], message: '保存場所を削除できませんでした' })
const NOTHING = toTeardownView('sakura-apprun', { ok: false, message: sharedTeardownSpec.words.nothingToDo })
const outcomeOf = (view = LEFTOVER, over: Partial<TeardownFlowOutcome> = {}): TeardownFlowOutcome => ({ view, notes: [], ...over })

beforeEach(() => {
  store.set('sakura_workspace', '/tmp/ws')
  records = { ok: true, projects: [sharedProject('alpha'), sharedProject('beta')] }
  publishedRecordsCalls = 0
  forgetCalls = []
  spy.opened = []; spy.order = []
})
afterEach(() => { for (const c of mounted) { try { c() } catch { /* 片づけの失敗は無視 */ } } mounted = [] })

const bands = () => hooks.rendered.filter(el => el.type === OutcomeBand)
const textsOf = () => hooks.rendered.filter(el => el.type === 'p' || el.type === 'span').map(el => textOf(el.props))
const EMPTY = '（なし）'
const hintOf = () => hooks.rendered.filter(el => el.type === KeptNothingHint)

describe('📡 一覧: 区画の名札とおしらせ', () => {
  it('★★ 見出し（SectionHeading）は「おしらせ」「記録」の2つ。この順で、いつも出る。「説明」の区画は無い', async () => {
    await openList()
    const labels = hooks.rendered.filter(el => el.type === SectionHeading).map(el => el.props.text)
    expect(labels).toEqual(['おしらせ', '記録'])
    // 説明の文・「対象:」の行も出ない
    const all = hooks.rendered.map(el => textOf(el.props)).join('\n')
    expect(all).not.toContain('Koto から公開したときの')
    expect(all).not.toContain('対象:')
    expect(all).not.toContain('各サービスの管理画面でご確認ください')
    // 帯が出ているときも、同じ2つ
    records = { ok: true, projects: [sharedProject('alpha')] }
    await openList()
    const alpha = rowOf('alpha')
    alpha.props.onOutcome(alpha.props.entry, outcomeOf(DONE))
    rerender()
    expect(hooks.rendered.filter(el => el.type === SectionHeading).map(el => el.props.text)).toEqual(['おしらせ', '記録'])
  })

  it('★★ おしらせが無いとき（窓を開いた直後）は、見出しの右に「（なし）」だけ（同じ行・text-sm）。帯は出さない', async () => {
    await openList()
    expect(textsOf().filter(t => t === EMPTY)).toHaveLength(1)
    const empty = hooks.rendered.find(el => el.type === 'span' && textOf(el.props) === EMPTY)!
    expect(empty.props.className).toContain('text-sm text-ink-secondary')
    expect(bands()).toHaveLength(0)
  })

  it('★★ 結果が届くと帯が1本出て、「（なし）」は消える。帯に data-shared-outcome が残り、トーンは結果から決まる', async () => {
    await openList()
    const alpha = rowOf('alpha')
    alpha.props.onOutcome(alpha.props.entry, outcomeOf(DONE))
    rerender()
    expect(bands()).toHaveLength(1)
    expect(bands()[0].props['data-shared-outcome']).toBe(true)
    expect(bands()[0].props.tone).toBe('green')
    expect(textsOf()).not.toContain(EMPTY)
    // 結果の部品は帯の中の見た目（入れ子の箱を外す）で描かれる
    expect(resultView()!.props.look).toBe('band')
  })

  it('★★ 失敗は赤・何も消さなかったは黄・消すものが無かったは灰。HANAMII・専有型の帯にも data-* が残る', async () => {
    await openList()
    records = { ok: true, projects: [sharedProject('alpha'), hanamiiProject('eta'), dedicatedProject('gamma')] }
    await openList()
    const alpha = rowOf('alpha')
    alpha.props.onOutcome(alpha.props.entry, outcomeOf(LEFTOVER))
    rerender()
    expect(bands()[0].props.tone).toBe('red')
    alpha.props.onOutcome(alpha.props.entry, outcomeOf(NOTHING, { nothingToDo: true }))
    rerender()
    expect(bands()[0].props.tone).toBe('muted')
    const eta = hanamiiRowOf('eta')
    eta.props.onOutcome(eta.props.entry, outcomeOf(toTeardownView('hanamii', { ok: true, appDeleted: true, executed: [] })))
    const gamma = dedicatedRowOf('gamma')
    gamma.props.onOutcome(gamma.props.entry, outcomeOf(LEFTOVER))
    rerender()
    expect(bands().some(b => b.props['data-hanamii-outcome'] === true)).toBe(true)
    expect(bands().some(b => b.props['data-dedicated-outcome'] === true)).toBe(true)
    expect(hooks.rendered.some(el => el.type === TeardownResultView && el.props.look !== 'band'), '帯の中の結果が、入れ子の箱の見た目のまま').toBe(false)
  })

  it('★ 読み込みに失敗した回は、記録の区画の赤い帯に出す（文はいまのまま）', async () => {
    records = { ok: false, message: '読めませんでした' }
    await openList()
    const red = bands().filter(b => b.props.tone === 'red')
    expect(red).toHaveLength(1)
    // 見出し「読み込みに失敗しました:」は付けない（原文だけを出す）
    expect(hooks.rendered.find(el => el.type === 'span' && textOf(el.props) === '読み込みに失敗しました:')).toBeUndefined()
  })

  it('★★ 公開の記録が1件も無いとき、「※ 別のパソコン…表示されません。」は出ない（説明の1文が言う）', async () => {
    records = { ok: true, projects: [] }
    await openList()
    expect(textsOf().some(t => t.includes('【公開】から公開すると'))).toBe(false)
    const all = hooks.rendered.map(el => textOf(el.props)).join('\n')
    expect(all).not.toContain('別のパソコンや各サービスの管理画面から公開したものは、ここには表示されません')
  })
})

describe('📡 一覧: 行の見た目（PublishedListRow）へ、🗑 のボタンと行の下のものと走っている印を渡す', () => {
  it('★★★ 3つの公開先の行（共用型・HANAMII・専有型）は、render で受けた button・below・busy を行の部品へそのまま渡す。🗑 の無い公開先は null', async () => {
    records = { ok: true, projects: [sharedProject('alpha'), hanamiiProject('eta'), dedicatedProject('gamma'), rentalProject('rho')] }
    await openList()
    const rowEls = () => hooks.rendered.filter(el => el.type === PublishedListRow)
    for (const row of [rowOf('alpha'), hanamiiRowOf('eta'), dedicatedRowOf('gamma')]) {
      const before = rowEls().length
      row.props.render({ button: 'BTN', below: 'BELOW', busy: true })
      const el = rowEls()[before]
      expect(el, `${row.props.entry.projectName} の行の部品が描かれない`).toBeTruthy()
      expect(el.props.teardownButton).toBe('BTN')
      expect(el.props.below).toBe('BELOW')
      expect(el.props.rowBusy).toBe(true)
      expect(el.props.entry).toBe(row.props.entry)
    }
    // 🗑 の無い公開先（レンタルサーバ）は、button も below も null で行の部品を描く
    const rental = rowEls().find(el => el.props.entry.projectName === 'rho')
    expect(rental, 'レンタルサーバの行').toBeTruthy()
    expect(rental!.props.teardownButton).toBeNull()
    expect(rental!.props.below).toBeNull()
    expect(rental!.props.rowBusy).toBe(false)
    // 「一覧から削除」のツールチップは公開先ごとの文、開く・削除は一覧の関数
    expect(rental!.props.forgetTitle).toBe('記録を消去')
    rental!.props.onOpenProject('/tmp/ws/rho')
    expect(spy.order).toEqual(['open', 'close'])
  })
})

describe('📡 一覧: 💰 は新しい窓へ移った', () => {
  it('★★★ 一覧に棚卸しのカードは無い。窓の下の「💰 費用と上限」を押すと onOpenCost が呼ばれる', async () => {
    await openList()
    expect(hooks.rendered.some(el => el.type === PublishedInventoryCard)).toBe(false)
    const link = hooks.rendered.find(el => el.type === 'button' && el.props['data-open-cost'])
    expect(link, '窓の下の「💰 費用と上限」のボタンが無い').toBeTruthy()
    expect(link!.props.className).toContain('bg-ink/[0.08]')
    expect(textOf(link!.props)).toBe('💰 費用と上限')
    link!.props.onClick()
    expect(spy.order).toEqual(['cost'])
  })
})

describe('P-162: 結果欄の「「一覧から削除」で、記録を消去できます。」は、その行がまだ一覧にあるときだけ', () => {
  const KEPT = { view: { keptOnly: true }, notes: [] }
  it('★★ 行が一覧にある間は出す。「一覧から削除」で行が消えたら出さない（部品の振る舞い）', () => {
    const rendersHint = (props: any): boolean => { hooks.rendered = []; KeptNothingHint(props); return hooks.rendered.some(el => el.props?.['data-kept-nothing-hint']) }
    expect(rendersHint({ outcome: KEPT, rowListed: true })).toBe(true)
    expect(rendersHint({ outcome: KEPT, rowListed: false })).toBe(false)
    expect(rendersHint({ outcome: KEPT })).toBe(true)
  })

  it('★★ 一覧は、その行が一覧にあるかを渡す。行を消すと偽になる', async () => {
    await openList()
    const alpha = rowOf('alpha')
    alpha.props.onOutcome(alpha.props.entry, outcomeOf(DONE, { keptNothing: true }))
    rerender()
    expect(hintOf()[0].props.rowListed).toBe(true)
    // 「一覧から削除」で alpha の行が消えた（記録を読み直すと beta だけ）
    records = { ok: true, projects: [sharedProject('beta')] }
    await alpha.props.onFinished()
    await settle()
    rerender()
    expect(hintOf()[0].props.rowListed).toBe(false)
  })

  it('★★ 消すものが無かった回の文（nothingToDo）も、行が消えたら一言を付けない', async () => {
    await openList()
    const alpha = rowOf('alpha')
    alpha.props.onOutcome(alpha.props.entry, outcomeOf(NOTHING, { nothingToDo: true }))
    rerender()
    expect(textOf(nothingToDoNote()!.props)).toBe('破棄するものはありません')
    expect(textOf(nothingToDoNote()!.props)).not.toContain('一覧から削除')
    expect(hintOf()).toHaveLength(1)
    expect(hintOf()[0].props.rowListed).toBe(true)
    const hp1 = hintOf()[0].props
    hooks.rendered = []
    KeptNothingHint({ outcome: hp1.outcome, rowListed: hp1.rowListed } as any)
    expect(hooks.rendered.filter(el => el.props?.['data-kept-nothing-hint'] !== undefined).map(el => textOf(el.props))).toEqual([LIST_ROW_FORGET_HINT])
    rerender()
    records = { ok: true, projects: [sharedProject('beta')] }
    await alpha.props.onFinished()
    await settle()
    rerender()
    // 行が消えたあと: 見出しは残り、一言の部品は rowListed が偽で何も描かない
    expect(textOf(nothingToDoNote()!.props)).toBe('破棄するものはありません')
    expect(hintOf()[0].props.rowListed).toBe(false)
    const hp2 = hintOf()[0].props
    hooks.rendered = []
    KeptNothingHint({ outcome: hp2.outcome, rowListed: hp2.rowListed } as any)
    expect(hooks.rendered.some(el => el.props?.['data-kept-nothing-hint'] !== undefined)).toBe(false)
  })
})
