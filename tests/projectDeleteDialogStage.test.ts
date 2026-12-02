import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

// ── プロジェクトの削除の確認ダイアログ: 押したあとのボタンの文字（P-155）──────
// 確認の答えを待つ間は「確認しています…」、確認で「破棄する」が選ばれたあとだけ「公開を停止しています…」「削除しています…」、フォルダを移す間は「ゴミ箱へ移しています…」。
// 流れ（pressProjectDelete など）は本物。代役は材料を読む関数と、公開先の破棄（teardownPublished）だけ。道具は tests/projectDeleteDialogHarness.ts。
// 押したあとの流れ（pressProjectDelete → runProjectDelete → moveProjectToTrash）は**本物**を走らせ、画面がそれをどう呼び、結果をどう出すかを見る。
// 代役にするのは、材料を読む関数（readProjectDeleteFacts）と、公開先の破棄（teardownPublished）だけ。流れそのものの場合分けは tests/projectDeleteRun.test.ts が固定する。
// 道具は tests/projectDeleteDialogHarness.ts（vi.mock と入れ物 hooks・fake はこのファイルの先頭に置く）。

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

import { createDialogHarness } from './projectDeleteDialogHarness'

const { api, reset, settle, rerender, open, textOf, mainButton, withTargets, press, results, done, failed } = createDialogHarness(hooks, fake)
beforeEach(reset)

// P-155: 確認の答えを待つ間（まだ何も破棄しておらず、同意も取っていない）は「公開を停止しています…」「削除しています…」と言わない。
describe('押したあとのボタンの文字（段）', () => {
  const cancelled = (target: string, line: string) => ({ target, kind: 'cancelled', line })
  it('★★★ P-155 確認を待つ間は「確認しています…」で「停止しています」「削除しています」を含まない。キャンセルなら元の文字へ戻る', async () => {
    withTargets(['hanamii'])
    let release: (v: any[]) => void = () => {}
    fake.teardownResult = () => new Promise(r => { release = r })
    await open()
    const pressing = mainButton().props.onClick()
    await settle(); rerender()
    expect(textOf(mainButton().props)).toBe('確認しています…')
    expect(textOf(mainButton().props)).not.toMatch(/停止しています|削除しています/)
    expect(mainButton().props.disabled, '押せないのはいまどおり（二重押しの守り）').toBe(true)
    release([cancelled('hanamii', 'HANAMII: 破棄をキャンセルしました')]) // ConfirmModal で「キャンセル」（onStart は呼ばれない）
    await pressing; await settle(); rerender()
    expect(textOf(mainButton().props)).toBe('🗑 ゴミ箱に移動')
  })

  it('★★ P-155 破棄がない回（チェックを外した）は、移している間「ゴミ箱へ移しています…」。破棄の文は出ない', async () => {
    withTargets([])
    await open()
    let release: (v: unknown) => void = () => {}
    api.trashAnswer = new Promise(r => { release = r })
    const pressing = mainButton().props.onClick()
    await settle(); rerender()
    expect(textOf(mainButton().props)).toBe('ゴミ箱へ移しています…')
    release({ ok: true })
    await pressing; await settle()
  })

  it('★★ P-155 公開先が2つある回: 1つ目で「破棄する」を選んだあと、2つ目の確認の答えを待つ間は「確認しています…」へ戻る', async () => {
    withTargets(['hanamii'])
    let release: (v: any[]) => void = () => {}
    fake.teardownResult = () => new Promise(r => { release = r })
    await open()
    const pressing = mainButton().props.onClick()
    await settle(); rerender()
    const ctx = fake.teardownCalls[0].ctx
    ctx.onStart(); rerender() // 1つ目の確認で「破棄する」
    expect(textOf(mainButton().props)).toBe('公開を停止しています…')
    void ctx.confirm({ title: '2つ目', message: '確認' }) // 2つ目の公開先の確認が出る（答えは返さない）
    rerender()
    expect(textOf(mainButton().props)).toBe('確認しています…')
    void ctx.confirmWithChoices({ title: '2つ目', message: '確認', choices: [] })
    ctx.onStart(); rerender() // 「破棄する」
    expect(textOf(mainButton().props)).toBe('公開を停止しています…')
    void ctx.confirmWithChoices({ title: '3つ目', message: '確認', choices: [] }); rerender()
    expect(textOf(mainButton().props)).toBe('確認しています…')
    release([]); await pressing; await settle()
  })
})

describe('止まった回の知らせ（P-150）', () => {
  it('★★ P-150 破棄が1件でも走って止まった回は、開いている画面へ「記録が変わった」知らせを1回送る。何も走らなかった回は送らない', async () => {
    withTargets(['hanamii', 'sakura-apprun'])
    fake.teardownResult = async () => [done('hanamii'), failed('sakura-apprun', 'さくらのAppRun: 削除できませんでした')]
    await open(); await press()
    expect(results()!.run.phase).toBe('stopped')
    expect(api.events.filter(e => e === 'sakura-meta-changed')).toHaveLength(1)
    api.events.length = 0
    withTargets([]) // 公開先が無い（チェックを外した回と同じ）: 破棄は走らず、止まらずに移す
    fake.teardownResult = async () => []
    await open(); await press()
    expect(api.events.filter(e => e === 'sakura-meta-changed')).toHaveLength(0)
    // 止める理由があって何も走らなかった回（blocked・steps が空）も送らない
    withTargets([]); await open()
    api.running = { op: '公開', target: 'hanamii' }
    await press()
    expect(results()!.run.phase).toBe('blocked')
    expect(api.events.filter(e => e === 'sakura-meta-changed')).toHaveLength(0)
  })
})
