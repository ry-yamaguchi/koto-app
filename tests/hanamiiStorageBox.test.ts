import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// G-5: HANAMII の「既存の保存場所を利用します」の枠。記録の保存場所が、さくらに無いと確かめられたときは出さない
// （上の「💾 データの保存」が「見つかりません」と言うのと食い違わない）。偽の react で関数を実際に動かし、描かれた木を見る。
// 無いと確かめられない（読めない・利用開始を確かめられない）ときは出す。判断は storageChoice.ts の placementMissing（新しく作らない）。

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  effects: [] as { fn: () => void | (() => void); deps: unknown[] | undefined }[],
  refs: [] as { current: unknown }[],
  index: 0,
  refIndex: 0,
}))

vi.mock('react', () => ({
  useState: (init: unknown) => {
    const i = hooks.index++
    if (hooks.states.length <= i) hooks.states.push(typeof init === 'function' ? (init as () => unknown)() : init)
    return [hooks.states[i], (v: unknown) => { hooks.states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(hooks.states[i]) : v }]
  },
  useEffect: (fn: () => void | (() => void), deps: unknown[] | undefined) => { hooks.effects.push({ fn, deps }) },
  useRef: (v: unknown) => { const i = hooks.refIndex++; if (hooks.refs.length <= i) hooks.refs.push({ current: v }); return hooks.refs[i] },
  default: {},
}))
const el = (type: unknown, props: any) => ({ type, props })
vi.mock('react/jsx-runtime', () => ({ jsx: el, jsxs: el, Fragment: 'Fragment' }))

let statusReply: unknown
let statusImpl: (() => unknown) | null = null
let statusCalls = 0
const win: any = new EventTarget()
win.electronAPI = { storage: { status: async () => { statusCalls++; return statusImpl ? statusImpl() : statusReply } } }
;(globalThis as any).window = win

import HanamiiStorageBox from '../src/renderer/components/HanamiiStorageBox'

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
const PLACEMENT = { bucket: 'koto-data-x', prefix: 'projects/myapp/' }
let cleanups: Array<() => void> = []
let refreshes = 0
let withStorageChanges: boolean[] = []

/** 1回描いて effect を動かし、読み直しが済むまで待ち、もう一度描いた木を返す。 */
async function mount(reply: unknown, over: Record<string, unknown> = {}) {
  statusReply = reply
  hooks.states = []; hooks.effects = []; hooks.refs = []
  const props = {
    projectDir: '/tmp/proj', placement: PLACEMENT, withStorage: true, onWithStorageChange: (v: boolean) => { withStorageChanges.push(v) },
    busy: false, usesData: true, sharedWithOtherTarget: false, refreshPlacement: async () => { refreshes++ }, ...over,
  }
  const run = () => { hooks.index = 0; hooks.refIndex = 0; hooks.effects = []; return (HanamiiStorageBox as any)(props) }
  run()
  for (const e of hooks.effects) { const c = e.fn(); if (typeof c === 'function') cleanups.push(c) }
  await flush()
  /** プロジェクトを変えて描き直す。前の effect を片づけてから、プロジェクトの effect（1つ目）だけ動かし直す（deps が変わった形）。 */
  const setProject = (dir: string | null) => {
    props.projectDir = dir as string
    cleanups[0]?.()
    run()
    const c = hooks.effects[0].fn()
    cleanups[0] = typeof c === 'function' ? c : () => {}
  }
  return { tree: run(), props, setProject, rerun: async () => { await flush(); return run() } }
}
const textOf = (n: any): string => (n == null || typeof n === 'boolean') ? '' : typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : textOf(n.props?.children)

beforeEach(() => { statusImpl = null; statusCalls = 0; refreshes = 0; withStorageChanges = [] })
afterEach(() => { for (const c of cleanups) c(); cleanups = [] })

describe('HanamiiStorageBox', () => {
  it('★★ 一覧が読めて、記録の名前が無い → 枠を出さない', async () => {
    const { tree } = await mount({ ok: true, siteReady: true, buckets: [{ name: '別の名前' }] })
    expect(tree).toBeNull()
  })
  it('★ 名前がある → 枠を出す', async () => {
    const { tree } = await mount({ ok: true, siteReady: true, buckets: [{ name: 'koto-data-x' }] })
    expect(tree).not.toBeNull()
    expect(textOf(tree)).toContain('既存の保存場所を利用します')
    expect(textOf(tree)).toContain('koto-data-x')
  })
  it('★ 読めない（listFailed）→ 無いと言わず、枠を出す', async () => {
    const { tree } = await mount({ ok: false, message: '一覧を読めません' })
    expect(tree).not.toBeNull()
  })
  it('利用開始を確かめられない（siteReady:false・0件）→ 枠を出す', async () => {
    const { tree } = await mount({ ok: true, siteReady: false, buckets: [] })
    expect(tree).not.toBeNull()
  })
  it('まだ読めていない間は出す（無いと確かめていない）', async () => {
    statusReply = new Promise(() => {})
    hooks.states = []; hooks.effects = []; hooks.refs = []; hooks.index = 0; hooks.refIndex = 0
    const props = { projectDir: '/tmp/p', placement: PLACEMENT, withStorage: true, onWithStorageChange() {}, busy: false, usesData: true, sharedWithOtherTarget: false, refreshPlacement: async () => {} }
    ;(HanamiiStorageBox as any)(props)
    expect((HanamiiStorageBox as any)(props)).not.toBeNull()
  })
  it('記録が無い → 出さない', async () => {
    const { tree } = await mount({ ok: true, siteReady: true, buckets: [] }, { placement: null })
    expect(tree).toBeNull()
  })
  it('文言と共用・koto-data の注記は今までどおり', async () => {
    const { tree } = await mount({ ok: true, siteReady: true, buckets: [{ name: 'koto-data-x' }] }, { sharedWithOtherTarget: true, usesData: false })
    const t = textOf(tree)
    expect(t).toContain('他の公開先と共用です。消すと両方から消えます。')
    expect(t).toContain('※ データの保存（koto-data）を使っていないようです。')
  })

  it('★ 開いたとき・storage-prepared・storage-buckets-changed で一覧を読み直す。meta-changed は記録が先', async () => {
    await mount({ ok: true, siteReady: true, buckets: [{ name: 'koto-data-x' }] })
    expect(statusCalls).toBe(1)
    window.dispatchEvent(new Event('sakura:storage-prepared')); await flush()
    expect(statusCalls).toBe(2)
    window.dispatchEvent(new Event('sakura:storage-buckets-changed')); await flush()
    expect(statusCalls).toBe(3)
    expect(refreshes).toBe(0)
    window.dispatchEvent(new Event('sakura-meta-changed')); await flush()
    expect(refreshes).toBe(1)
    expect(statusCalls).toBe(4)
  })
  it('★ 片づけで購読を外し、以後は読み直さない', async () => {
    await mount({ ok: true, siteReady: true, buckets: [{ name: 'koto-data-x' }] })
    for (const c of cleanups) c(); cleanups = []
    window.dispatchEvent(new Event('sakura:storage-prepared')); await flush()
    expect(statusCalls).toBe(1)
  })
  it('チェックの切り替えは親へ渡す（withStorage は箱の外で持つ）', async () => {
    const { tree } = await mount({ ok: true, siteReady: true, buckets: [{ name: 'koto-data-x' }] })
    const label = tree.props.children[0]
    const input = label.props.children[0]
    input.props.onChange({ target: { checked: false } })
    expect(withStorageChanges).toEqual([false])
  })
})

describe('HanamiiStorageBox: プロジェクトの切り替えと知らせの順序（掟11）', () => {
  const LIST_OK = { ok: true, siteReady: true, buckets: [{ name: 'koto-data-x' }] }
  const LIST_OTHER = { ok: true, siteReady: true, buckets: [{ name: '別の名前' }] }

  it('★ projectDir が変わると前の読み直しは dispose され、遅れて解決した前のプロジェクトの一覧は新しい枠に当たらない', async () => {
    let resolveOld: (v: unknown) => void = () => {}
    const queue: unknown[] = [new Promise(r => { resolveOld = r }), LIST_OK]
    const m = await mount(LIST_OK, { projectDir: '/tmp/a' })
    statusImpl = () => queue.shift()
    // 最初の読み（LIST_OK）は済んでいる。ここから先の読みを制御する: 前のプロジェクトの再読み込みを保留にする
    window.dispatchEvent(new Event('sakura:storage-prepared'))
    await flush()
    m.setProject('/tmp/b')
    await flush()
    resolveOld(LIST_OTHER) // 前のプロジェクトの結果が遅れて届く（「無い」と読める形）
    await flush()
    expect(await m.rerun()).not.toBeNull()
  })

  it('★ sakura-meta-changed: 記録の読み直しが済むまで一覧は読まない（記録 → 一覧）', async () => {
    let resolveRefresh: () => void = () => {}
    const m = await mount(LIST_OK, { refreshPlacement: () => new Promise<void>(r => { resolveRefresh = r }) })
    expect(statusCalls).toBe(1)
    window.dispatchEvent(new Event('sakura-meta-changed')); await flush()
    expect(statusCalls).toBe(1)
    resolveRefresh(); await flush()
    expect(statusCalls).toBe(2)
    void m
  })

  it('★ sakura-meta-changed: refreshPlacement へ isStale を渡し、読んでいる間に projectDir が変わると真になる', async () => {
    let seen: (() => boolean) | undefined
    let resolveRefresh: () => void = () => {}
    const m = await mount(LIST_OK, { refreshPlacement: (isStale?: () => boolean) => { seen = isStale; return new Promise<void>(r => { resolveRefresh = r }) } })
    window.dispatchEvent(new Event('sakura-meta-changed')); await flush()
    expect(typeof seen).toBe('function')
    expect(seen!()).toBe(false)
    m.setProject('/tmp/other')
    expect(seen!()).toBe(true)
    const before = statusCalls
    resolveRefresh(); await flush()
    expect(statusCalls).toBe(before) // 古い読みのあとで、前のプロジェクトの一覧読みを続けない（新しいプロジェクトの開いたときの読みだけ）
  })
})

describe('HanamiiPanel は withStorage を変えずに渡すだけ', () => {
  it('公開の引数は withStorage && !!placement のまま・枠は部品へ渡す', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../src/renderer/components/HanamiiPanel.tsx', import.meta.url), 'utf-8')
    expect(src).toContain('withStorage: withStorage && !!placement')
    expect(src).toContain('<HanamiiStorageBox')
    expect(src).not.toContain('既存の保存場所を利用します')
  })
})
