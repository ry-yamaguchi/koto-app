import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'


// ── P-164: フォルダをゴミ箱へ移し終えたら、短い知らせを1回出す（窓が黙って閉じると、押せたか分からない）。移せなかった回・止まった回は出さない。振る舞いで固定する。
const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  effects: [] as { fn: () => void | (() => void); deps: unknown[] | undefined }[],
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
  const jsx = (type: unknown, props: any, key?: unknown) => { hooks.rendered.push({ type, props, key }); return type === 'strong' ? props.children : null }
  return { jsx, jsxs: jsx, Fragment: () => null }
})
vi.mock('react/jsx-dev-runtime', () => {
  const jsxDEV = (type: unknown, props: any, key?: unknown) => { hooks.rendered.push({ type, props, key }); return type === 'strong' ? props.children : null }
  return { jsxDEV, Fragment: () => null }
})
const fake = vi.hoisted(() => ({
  facts: { targets: [], unreadable: false, dedicated: null, placements: [], running: null, sharedLeftover: null, sharedRegistry: null, twins: null } as any,
  readCalls: [] as string[],
  gate: null as Promise<void> | null,
  teardownCalls: [] as Array<{ dir: string; targets: string[]; ctx: any; opts?: any }>,
  teardownResult: (() => Promise.resolve([])) as () => Promise<any[]>,
}))
vi.mock('../src/renderer/teardown/projectDeleteFacts', () => ({
  readProjectDeleteFacts: async (dir: string) => { fake.readCalls.push(dir); if (fake.gate) await fake.gate; return { ...fake.facts } },
}))
vi.mock('../src/renderer/teardown/projectDelete', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/renderer/teardown/projectDelete')>()),
  teardownPublished: async (dir: string, targets: string[], ctx: any, opts?: any) => { fake.teardownCalls.push({ dir, targets, ctx, opts }); return fake.teardownResult() },
}))
const onUnhandled = () => {}
process.on('unhandledRejection', onUnhandled)
afterAll(() => { process.off('unhandledRejection', onUnhandled) })

import { createDialogHarness, DIR } from './projectDeleteDialogHarness'
import FailureLines from '../src/renderer/components/FailureLines'

const { t, api, hooksState, props, reset, clearCalls, settle, rerender, mount, open, els, textOf, paragraphs, mainButton, cancelButton, checkbox, modal, requestClose, results, press, done, failed, cancelled, nothingToDo, withFacts, withTargets } = createDialogHarness(hooks, fake)
beforeEach(reset)
afterEach(() => {
  expect(api.alerts, 'プロジェクト削除の window.alert・window.confirm は 0 件').toEqual([])
  expect(t.calls.includes('alert') || t.calls.includes('confirm')).toBe(false)
})

const NOTICE = '「proj-a」をゴミ箱へ移しました。Finder のゴミ箱から戻せます。'

describe('P-164 移し終えたら知らせを1回出す', () => {
  it('★★★ 破棄の段が無い回: 移し終えたら知らせが1回（題と本文）。window.alert は使わない', async () => {
    withTargets([]); await open(); await press()
    expect(t.trashed).toEqual([DIR])
    expect(t.notices).toEqual([{ title: 'プロジェクトを削除しました', body: NOTICE }])
  })

  it('★★★ 破棄の段がある回も同じ一言（1回）', async () => {
    withTargets(['hanamii']); fake.teardownResult = async () => [done('hanamii')]
    await open(); await press()
    expect(t.trashed).toEqual([DIR])
    expect(t.notices).toEqual([{ title: 'プロジェクトを削除しました', body: NOTICE }])
  })

  it('★★★ 破棄の結果を見せて止まった回のあとで移した回も、移したときに1回だけ（見せた回では出さない）', async () => {
    withTargets(['hanamii']); fake.teardownResult = async () => [done('hanamii', ['保存場所は残しました'])]
    await open(); await press()
    expect(results()!.run.phase).toBe('review')
    expect(t.notices, '見せて止まった回は、まだ移していない').toEqual([])
    await press()
    expect(t.trashed).toEqual([DIR])
    expect(t.notices).toHaveLength(1)
    expect(t.notices[0].body).toBe(NOTICE)
  })

  it('★★★ 移せなかった回は出さない（窓の中に失敗を出す）。やり直して移せたら出す', async () => {
    withTargets([]); api.trash = new Error('権限がありません'); await open(); await press()
    expect(results()!.run.phase).toBe('trashFailed')
    expect(t.notices).toEqual([])
    api.trash = null
    await press()
    expect(t.trashed).toEqual([DIR, DIR])
    expect(t.notices).toHaveLength(1)
  })

  it('★★ 破棄が済まず止まった回・走っている操作で断った回・移す口が投げた回は出さない', async () => {
    withTargets(['hanamii']); fake.teardownResult = async () => [failed('hanamii', '失敗')]
    await open(); await press()
    expect(t.notices).toEqual([])
    reset(); withTargets([]); api.running = { op: '公開', target: 'vercel' }; await open(); await press()
    expect(t.notices).toEqual([])
    reset(); withTargets([]); api.trashThrows = new Error('IPC 失敗'); await open(); await press()
    expect(t.notices).toEqual([])
  })

  it('★★ もうフォルダが無かった回（一覧が古い）は「削除しました」「ゴミ箱へ移しました」と言わず（見出しも）、移していないことを言う', async () => {
    withTargets([]); api.exists = false; await open(); await press()
    expect(t.trashed, '何も移していない').toEqual([])
    expect(t.notices).toEqual([{ title: 'フォルダが見つかりませんでした', body: '「proj-a」は、ゴミ箱へ移していません。' }])
  })

  it('★★ 後始末（onDeleted）が投げても、知らせは1回出る（移した事実は変わらない）', async () => {
    withTargets([]); hooksState.deletedThrows = new Error('読み直しに失敗')
    await open(); await press().catch(() => {})
    expect(t.trashed).toEqual([DIR])
    expect(t.notices).toHaveLength(1)
    expect(t.notices[0].body).toBe(NOTICE)
  })
})
