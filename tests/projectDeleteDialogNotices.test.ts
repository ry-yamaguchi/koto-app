import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'

// ── プロジェクトの削除の確認ダイアログ（ProjectDeleteDialog）: 段階3A の検分の指摘 ──────────────────────────────────
//   1. 破棄が済んだあとの赤い箱は、開いたときの材料のままで済んだ破棄を「これから消す」と言い続けない
//      （済んだ公開先を一覧・チェック・💾 から外す。stopped の直後は、pressProjectDelete が読み直した材料で更新する）
//   2. 押し直しで読み直した材料に、見ていない注意（記録が読めなくなった・共用型の記録を確かめられなくなった・共用型の残りが出てきた）が増えたら、移さずに箱を描き直す。見てからもう一度押す
//      （公開の記録が読めなくなった回だけは、描き直した箱が止める文を出し、ボタンを押せなくする。記録を直して開き直す）
// 押したあとの流れは本物。代役は、材料を読む関数と公開先の破棄だけ（tests/projectDeleteDialogPress.test.ts と同じ）。道具は tests/projectDeleteDialogHarness.ts。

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
  facts: { targets: [], unreadable: false, unconfirmed: false, dedicated: null, placements: [], running: null, sharedLeftover: null, sharedRegistry: null, twins: null } as any,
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

import { BUCKET_MONTHLY_YEN, REGISTRY_MONTHLY_YEN } from '../src/shared/cloudCost'
import { createDialogHarness, DIR } from './projectDeleteDialogHarness'

const { t, api, reset, clearCalls, rerender, open, els, paragraphs, checkbox, mainButton, results, press, done, failed, withFacts, withTargets } = createDialogHarness(hooks, fake)
beforeEach(reset)
afterEach(() => {
  expect(api.alerts, 'プロジェクト削除の window.alert・window.confirm は 0 件').toEqual([])
  expect(t.calls.includes('alert') || t.calls.includes('confirm')).toBe(false)
})

const MOVE = ['runningOp', 'exists', 'trash', 'deleted', 'close'] // フォルダを移す流れ

describe('押す: 破棄が済んだあとの赤い箱は、済んだ破棄を「これから消す」と言わない（検分）', () => {
  const PL = { bucket: 'bkt', prefix: 'projects/a/', shared: false }

  it('★★★ review: 公開先の一覧・チェック・「失敗したときは、プロジェクトを削除しません」の文・💾 が消える。確かめられなかった注意と結果の欄は残る', async () => {
    withFacts({ targets: ['hanamii', 'sakura-apprun'], placements: [PL], unconfirmed: true })
    fake.teardownResult = async () => [done('hanamii', ['保存場所『bkt』は残しました']), done('sakura-apprun')]
    await open()
    expect(els('li')).toHaveLength(2)
    expect(els('input')).toHaveLength(1)
    expect(paragraphs().some(p => p.includes('失敗したときは、プロジェクトを削除しません。'))).toBe(true)
    await press()
    expect(results()!.run.phase).toBe('review')
    expect(els('li'), '済んだ破棄を、公開されているものとして並べない').toEqual([])
    expect(els('input'), '押しても何も変わらないチェックを出さない').toEqual([])
    expect(paragraphs().some(p => p.includes('公開されています'))).toBe(false)
    expect(paragraphs().some(p => p.includes('失敗したときは、プロジェクトを削除しません。') || p.includes('公開は残ります') || p.startsWith('💾'))).toBe(false)
    expect(paragraphs().some(p => p.includes('共用型の記録（.sakura-cloud/）を確認できませんでした')), '確かめられなかったという注意は材料の事実なので残す').toBe(true)
  })

  it('★★★ review でチェックを外し直しても、事実でない文（公開は残ります・月額）は出ない（箱にチェックが無い）', async () => {
    withFacts({ targets: ['sakura-apprun'], placements: [PL] })
    fake.teardownResult = async () => [done('sakura-apprun', ['保存場所『bkt』は残しました'])]
    await open(); await press()
    expect(results()!.run.phase).toBe('review')
    expect(els('input')).toEqual([])
    expect(paragraphs().some(p => p.includes('月額') && !p.includes('残しました'))).toBe(false)
  })

  it('★★ 移せなかった（trashFailed）: 破棄が済んでいれば箱の一覧は出ない。破棄していない回（チェックを外した）は箱が残る', async () => {
    withTargets(['hanamii'])
    fake.teardownResult = async () => [done('hanamii')]
    api.trash = new Error('権限がありません')
    await open(); await press()
    expect(results()!.run.phase).toBe('trashFailed')
    expect(els('li')).toEqual([])
    expect(els('input')).toEqual([])
    reset()
    withTargets(['hanamii'])
    api.trash = new Error('権限がありません')
    await open()
    checkbox().props.onChange({ target: { checked: false } }); rerender()
    await press()
    expect(results()!.run.phase).toBe('trashFailed')
    expect(fake.teardownCalls).toEqual([])
    expect(els('li').map(el => el.key), '破棄していないので、公開は残っている').toEqual(['hanamii'])
  })

  it('★★ 失敗した公開先は、箱に残る（済んだものだけが外れる）', async () => {
    withTargets(['hanamii', 'sakura-apprun'])
    fake.teardownResult = async () => [done('hanamii'), failed('sakura-apprun', 'さくらのAppRun: 削除できませんでした')]
    await open(); await press()
    expect(results()!.run.phase).toBe('stopped')
    expect(els('li').map(el => el.key)).toEqual(['sakura-apprun'])
    expect(els('input')).toHaveLength(1)
  })
})

describe('押す: 押し直しで増えた注意は、見せてから移す（検分）', () => {
  it('★★★ stopped のあと、押し直したら公開の記録が読めなくなっていた: 移さず、赤い箱に止める文を出す。ボタンは押せなくなり、押しても何も起きない（記録を直して開き直す）', async () => {
    withTargets(['sakura-apprun'])
    fake.teardownResult = async () => [failed('sakura-apprun', 'さくらのAppRun: 削除できませんでした')]
    await open(); await press()
    expect(results()!.run.phase).toBe('stopped')
    expect(mainButton().props.disabled).toBe(false)
    clearCalls(); fake.teardownCalls = []
    withFacts({ targets: [], unreadable: true }) // 読み直しで、公開の記録が読めなかった（公開先が空に見える）
    await press()
    expect(t.calls, '走っている操作の確認も、フォルダを移す操作も、閉じることもしない').toEqual([])
    expect(fake.teardownCalls).toEqual([])
    expect(t.trashed).toEqual([])
    expect(results()!.run.phase, '結果の欄は stopped のまま').toBe('stopped')
    expect(paragraphs().filter(p => p.startsWith('⚠️ 公開の記録（.sakuraide.json')), '新しい赤い箱に、止める文が1つ出る').toHaveLength(1)
    expect(mainButton().props.disabled).toBe(true)
    await press() // 見せたあとに押しても、何も起きない
    expect(t.calls).toEqual([])
    expect(fake.teardownCalls).toEqual([])
    expect(t.trashed).toEqual([])
  })

  it('★★★ stopped のあと、押し直したら共用型の記録を確かめられなくなっていた（止めない弱い注意）: 移さず、赤い箱に注意を出す。見たあとにもう一度押すと進む（行き止まりにならない）', async () => {
    withTargets(['sakura-apprun'])
    fake.teardownResult = async () => [failed('sakura-apprun', 'さくらのAppRun: 削除できませんでした')]
    await open(); await press()
    expect(results()!.run.phase).toBe('stopped')
    clearCalls(); fake.teardownCalls = []
    withFacts({ targets: [], unconfirmed: true }) // 読み直しで、共用型の記録の問い合わせが失敗した
    await press()
    expect(t.calls, '走っている操作の確認も、フォルダを移す操作も、閉じることもしない').toEqual([])
    expect(fake.teardownCalls).toEqual([])
    expect(t.trashed).toEqual([])
    expect(results()!.run.phase, '結果の欄は stopped のまま').toBe('stopped')
    expect(paragraphs().filter(p => p.startsWith('⚠️ 共用型の記録（.sakura-cloud/）を確認できませんでした')), '新しい赤い箱に、弱い注意が出る').toHaveLength(1)
    expect(mainButton().props.disabled).toBe(false)
    await press() // 注意を見せたあと
    expect(t.calls).toEqual(MOVE)
    expect(t.trashed).toEqual([DIR])
  })

  const LEFT = { appNames: [], registryName: 'myreg', registryOrigin: 'owned', registryUsers: [], placements: [{ bucket: 'bkt', prefix: 'projects/a/', shared: false }] }

  it('★★★ チェックを外している回: 共用型の残り（レジストリ・保存場所）だけが新しく出てきたら、移さずに止める。新しい 💾 の文（keptStorageNoteOf）で見せ、見たあとにもう一度押すと進む（0.6.24 A-6・A-4）', async () => {
    withTargets(['sakura-apprun'])
    fake.teardownResult = async () => [failed('sakura-apprun', 'さくらのAppRun: 削除できませんでした')]
    await open(); await press()
    checkbox().props.onChange({ target: { checked: false } }); rerender()
    clearCalls(); fake.teardownCalls = []
    expect(paragraphs().filter(p => p.startsWith('💾 ')), '押し直す前は、新しい残りを知らない').toEqual([])
    withFacts({ targets: [], sharedLeftover: LEFT })
    await press()
    expect(t.calls).toEqual([])
    expect(t.trashed).toEqual([])
    expect(fake.teardownCalls).toEqual([])
    // 見せる: チェックを外したままの箱が、増えた保存場所とレジストリを言う（state にだけある残りを落とさない）
    expect(paragraphs().filter(p => p.startsWith('💾 '))).toEqual([
      `💾 保存場所『bkt』とデータは残ります。消すまで月額${BUCKET_MONTHLY_YEN}円・税込が続きます。`
      + `コンテナレジストリ『myreg』も残ります。消すまで月額${REGISTRY_MONTHLY_YEN}円・税込が続きます。`,
    ])
    await press()
    expect(t.calls).toEqual(MOVE)
  })

  it('★★★ チェックがオンの回は、共用型の残りが新しく出てきても止めない。残りの段を破棄する（確認が名指しする。0.6.24 A-6）', async () => {
    withTargets(['sakura-apprun'])
    fake.teardownResult = async () => [failed('sakura-apprun', 'さくらのAppRun: 削除できませんでした')]
    await open(); await press()
    clearCalls(); fake.teardownCalls = []
    withFacts({ targets: [], sharedLeftover: LEFT })
    await press()
    expect(fake.teardownCalls.map(c => c.targets)).toEqual([['sakura-apprun']])
    expect(t.trashed, '破棄が失敗したので移さない').toEqual([])
  })

  it('★★ 注意が増えていなければ、いつもどおり進む（共用型の記録を確かめられなかったことを、すでに見せていた）', async () => {
    withFacts({ targets: ['sakura-apprun'], unconfirmed: true })
    fake.teardownResult = async () => [failed('sakura-apprun', 'さくらのAppRun: 削除できませんでした')]
    await open(); await press()
    fake.teardownResult = async () => [done('sakura-apprun')]
    await press()
    expect(t.calls).toEqual(MOVE)
  })
})
