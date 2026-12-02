import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// ── P-156 の出口（作者の決定 2026-11-28 案1）: 資源の ID が無く、設定（.sakura-cloud/env.json）に名前のある保存場所が1件も無い回（C）は、
// 断る代わりに「保存場所の記録を消去します」の確認を出す。保存場所は削除しない。
//   画面: 確認の見出し・ボタン・danger・initialFocus・本文（書き下し）。答えが false なら IPC 0回。true なら IPC 1回で opts.shownLeftoverMarks に名前を運ぶ。
//   main（掟10）: 運ばれた名前が記録の印と全部一致するときだけ外す（要求0本）。無い・形が違う・食い違う回は外さず ok:false。
//   結果: 何も消さなかった回の見出し（「すべて削除しました」にしない）。
// 期待の文は書き下す（作り手を通すと、お金・確かめる場所の断りを抜いても落ちない）。

vi.mock('electron', async () => (await import('./dedicatedTeardownShellMocks')).electronMock())
vi.mock('../src/main/cloud/storageAdapter', async (orig) => (await import('./dedicatedTeardownShellMocks')).storageAdapterMock(await orig()))
vi.mock('../src/main/cloud/apprunDedicatedApply', async (orig) => (await import('./dedicatedTeardownShellMocks')).applyMock(await orig()))
vi.mock('../src/main/publishMetaFs', async (orig) => (await import('./dedicatedTeardownShellMocks')).publishMetaMock(await orig()))
vi.mock('../src/main/cloud/storageForTarget', async (orig) => (await import('./dedicatedTeardownShellMocks')).storageForTargetMock(await orig()))

import { registerApprunDedicatedHandlers } from '../src/main/ipc/apprunDedicated'
import { readApprunDedicatedFs } from '../src/main/publishMetaFs'
import { toTeardownView } from '../src/shared/teardownResult'
import { teardownHeadlineOf } from '../src/renderer/teardown/headline'
import { runTeardownFlow } from '../src/renderer/teardown/flow'
import { planProjectDeleteTeardown } from '../src/renderer/teardown/projectDeletePlan'
import { dedicatedTeardownSpec, DEDICATED_TEARDOWN_WORDS, type DedicatedTeardownRecord } from '../src/renderer/teardown/targets/dedicated'
import type { TeardownFacts, TeardownInvokeOpts } from '../src/renderer/teardown/types'
import type { ConfirmOptions } from '../src/renderer/useConfirm'
import { shownTeardown } from './shownFromEnv'
import { h } from './dedicatedTeardownShellMocks'
import { AUTH, EVENT, setupEach, teardownEach, startServer, CLUSTER_GONE, project, targetsOf } from './dedicatedTeardownShellHarness'

registerApprunDedicatedHandlers({} as any)
const teardown = shownTeardown(h.handlers.get('apprunDedicated:teardown')!)

const X = 'koto-data-x'
const Y = 'koto-data-y'
const D = 'sakura-apprun-dedicated' as const

// ── 画面 ───────────────────────────────────────────────────────────────────────

const NOTE_X = '前回の削除で残った保存場所『koto-data-x』は設定（.sakura-cloud/env.json）に無いため、Koto から削除できません。'
  + '残っていると月額が続きます。'
  + '「💰 費用と上限」の「↻ 調べる」かコントロールパネルで確認してください。'
const QUESTION = '記録を消去すると、Koto に保存場所の名前が出なくなります。'
const BODY_X = `${NOTE_X}\n\n${QUESTION}`

const facts = (record: DedicatedTeardownRecord, over: Partial<TeardownFacts<DedicatedTeardownRecord>> = {}): TeardownFacts<DedicatedTeardownRecord> => ({
  projectName: 'myapp', record, placements: [], placementsUnreadable: false, placementsUnreadableCause: null,
  otherTargets: [], otherTargetsUnreadable: false, waitNote: null, ...over,
})

async function run(f: TeardownFacts<DedicatedTeardownRecord>, answer = true) {
  const log = { confirm: [] as ConfirmOptions[], labels: [] as string[], invoke: [] as TeardownInvokeOpts[] }
  const out = await runTeardownFlow('/p', dedicatedTeardownSpec, {
    loadFacts: async () => f,
    confirm: async o => { log.confirm.push(o); return answer },
    loadAuth: async () => ({ token: 't', secret: 's' }),
    invoke: async (_d, _a, opts) => { log.invoke.push(opts); return { ok: true, executed: [], message: '', remaining: {} } as never },
    beginActivity: label => { log.labels.push(label); return () => {} },
    keyMissingMessage: '',
  })
  return { out, log }
}

describe('P-156 の出口: 「記録を外す」確認（画面）', () => {
  it('★★★ C の回: 見出し・ボタン・danger・initialFocus・本文が書き下しと一致する（断らず確認を出す）', async () => {
    const { out, log } = await run(facts({ storageLeftoverBucket: X }))
    expect(log.confirm).toEqual([{
      title: '保存場所の記録を消去します', body: BODY_X, target: { label: 'プロジェクト', name: 'myapp' }, confirmLabel: '記録を消去', danger: false, initialFocus: 'cancel',
    }])
    expect((out as any).cancelled).toBe(false)
  })

  it('★★★ 本文は削除と言わない: 「次を削除します」「元に戻せません」「専有型クラスタ」「データも削除します」が無い。お金・次の操作は残る', async () => {
    const { log } = await run(facts({ storageLeftoverBucket: X }))
    const all = `${log.confirm[0].title}\n${log.confirm[0].body}\n${log.confirm[0].confirmLabel}`
    for (const bad of ['次を削除します', '元に戻せません', '専有型クラスタ', 'データも削除します', '削除する']) expect(all, bad).not.toContain(bad)
    expect(log.confirm[0].body).toContain('月額が続きます')
    expect(log.confirm[0].body).toContain('残っていると月額が続きます')
    expect(log.confirm[0].body).toContain('「↻ 調べる」かコントロールパネルで確認してください')
  })

  it('★★ 印が複数なら、名前を全部挙げる。複数形と単数が重なっても同じ名前は1つ', async () => {
    const { log } = await run(facts({ storageLeftoverBucket: X, storageLeftoverBuckets: [X, Y] }))
    expect(log.confirm[0].body).toContain('前回の削除で残った保存場所『koto-data-x』『koto-data-y』は')
    expect(log.invoke).toHaveLength(1)
    expect(log.invoke[0].shownLeftoverMarks).toEqual([X, Y])
  })

  it('★★★ 答えが false: IPC・活動レジストリを1回も呼ばない（cancelled）。不明な値も外さない', async () => {
    const no = await run(facts({ storageLeftoverBucket: X }), false)
    expect(no.out).toEqual({ cancelled: true })
    expect(no.log.invoke).toEqual([]); expect(no.log.labels).toEqual([])
    const odd = await run(facts({ storageLeftoverBucket: X }), 'yes' as never)
    expect(odd.out).toEqual({ cancelled: true }); expect(odd.log.invoke).toEqual([])
  })

  it('★★★ 答えが true: IPC を1回。opts.shownLeftoverMarks に確認で名前を挙げた印が載る。窓を閉じる警告の名前は「保存場所の処理」', async () => {
    const { log } = await run(facts({ storageLeftoverBucket: X }))
    expect(log.invoke).toEqual([{ confirmed: true, shownPlacements: [], shownLeftoverMarks: [X] }])
    expect(log.labels).toEqual(['保存場所の処理'])
  })

  it('★★★ 対照: C でない回は今までどおり（確認の見出しが違い、shownLeftoverMarks のキーも作らない）。A・B は断る', async () => {
    const withId = await run(facts({ clusterID: 'c1', storageLeftoverBucket: X }))
    expect(withId.log.confirm.map(c => c.title)).toEqual(['専有型クラスタを削除します'])
    expect(withId.log.confirm[0].danger).toBe(true)
    expect('initialFocus' in withId.log.confirm[0]).toBe(false)
    expect('shownLeftoverMarks' in withId.log.invoke[0]).toBe(false)
    const named = await run(facts({ storageLeftoverBucket: X }, { placements: [{ bucket: X, prefix: 'p/' }] }))
    expect(named.log.confirm.map(c => c.title)).toEqual(['保存場所を削除します'])
    expect('shownLeftoverMarks' in named.log.invoke[0]).toBe(false)
    const unreadable = await run(facts({ storageLeftoverBucket: X }, { placementsUnreadable: true, placementsUnreadableCause: 'settings', placementsUnreadableText: 'x' }))
    expect(unreadable.log.confirm).toEqual([]); expect(unreadable.log.invoke).toEqual([])
  })

  it('★★ 配線（ソース）: 本文を作る関数は buildTeardownConfirmBody の1つのまま。印を運ぶのは仕様書の invoke の1行だけ', () => {
    const confirm = fs.readFileSync(path.join(__dirname, '../src/renderer/teardown/confirm.ts'), 'utf8')
    const code = confirm.split('\n').filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n')
    expect(code.split('buildTeardownConfirmBody({').length - 1).toBe(1) // 呼ぶのは buildTeardownConfirm の1か所（定義は opts の型つき）
    expect(code).toContain('...(markRemoval && markRemoval.length > 0 ? { markRemoval } : {})')
    const spec = fs.readFileSync(path.join(__dirname, '../src/renderer/teardown/targets/dedicated.ts'), 'utf8')
    expect(spec).toContain('...(opts.shownLeftoverMarks ? { shownLeftoverMarks: opts.shownLeftoverMarks } : {})')
  })
})

describe('P-156 の出口: 画面と main が同じ名前の読み方をする（複数形と単数の和集合）', () => {
  let dir = ''
  beforeEach(() => { dir = setupEach() })
  afterEach(() => { teardownEach() })

  it('★★★ 単数が複数形に無い記録（storageLeftoverBucket が複数形に無い）: 画面が挙げる名前と main が突き合わせる名前が同じで、確認のあと実際に外れる（「記録が変わった」と言わない）', async () => {
    const rec = { storageLeftoverBucket: 'koto-data-c', storageLeftoverBuckets: [X] }
    project({ storage: [], record: rec })
    await startServer({})
    const seen: TeardownInvokeOpts[] = []
    const out = await runTeardownFlow('/p', dedicatedTeardownSpec, {
      loadFacts: async () => facts(rec),
      confirm: async () => true,
      loadAuth: async () => ({ token: 't', secret: 's' }),
      invoke: async (_d, _a, opts) => { seen.push(opts); return (await teardown(EVENT, dir, AUTH, opts)) as never },
      beginActivity: () => () => {},
      keyMissingMessage: '',
    })
    expect(seen).toHaveLength(1)
    expect(seen[0].shownLeftoverMarks).toEqual([X, 'koto-data-c'])
    expect(JSON.stringify(out)).not.toContain('記録が変わった')
    expect(readApprunDedicatedFs(dir).storageLeftoverBucket ?? null).toBeNull()
  })

  it.each([
    ['複数形が配列でない', { storageLeftoverBucket: 'koto-data-c', storageLeftoverBuckets: 'koto-data-x' as never }, 'koto-data-c'],
    ['複数形に文字列でない要素', { storageLeftoverBucket: 'koto-data-c', storageLeftoverBuckets: [X, 5] as never }, 'koto-data-x'],
  ])('★★★ 印の形が読めない（%s）: 確認を出さず、IPC も呼ばず、名前を挙げてコントロールパネルを案内する（押し直しても抜けられない「記録が変わった」を出さない）', async (_n, rec, name) => {
    const { out, log } = await run(facts(rec))
    expect(log.confirm).toEqual([]); expect(log.invoke).toEqual([]); expect(log.labels).toEqual([])
    expect((out as any).result.message).toBe(`前回の削除で残った保存場所『${name}』の記録を読めないため、保存場所は削除していません。`
      + '残っていると月額が続くため、コントロールパネルで確認してください。')
  })
})

// ── main ───────────────────────────────────────────────────────────────────────

const CHANGED = '確認後に記録が変わりました。やり直してください。'

describe('P-156 の出口: 「記録を外す」（main の歯止め）', () => {
  let dir = ''
  beforeEach(() => { dir = setupEach() })
  afterEach(() => { teardownEach() })
  const marks = () => { const r = readApprunDedicatedFs(dir); return [r.storageLeftoverBucket ?? null, r.storageLeftoverBuckets ?? null] }

  it('★★★ 名前が全部一致: 印（2つとも）を外す。保存場所にもクラウドにも要求を出さない（要求0本）。ok:true・何も消していない形・executed は1行', async () => {
    project({ storage: [], record: { storageLeftoverBucket: X, storageLeftoverBuckets: [X, Y] } })
    const calls = await startServer({})
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [Y, X] })
    expect(r.ok).toBe(true)
    expect(r.executed).toEqual(['保存場所『koto-data-x』『koto-data-y』の記録を消去しました。残っていると月額が続くため、コントロールパネルで確認してください。'])
    expect(r.message).toBe('')
    expect(r.appDeleted).toBe(false)
    expect(r.keptOnly).toBe(true)
    expect(calls).toEqual([])
    expect(h.storageCalls).toEqual([])
    expect(h.deletedBuckets).toEqual([])
    expect(marks()).toEqual([null, null])
  })

  it('★★★ 結果の見出しは何も消さなかった回のもの。「すべて削除しました」にしない', async () => {
    project({ storage: [], record: { storageLeftoverBucket: X } })
    await startServer({})
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [X] })
    const headline = teardownHeadlineOf(toTeardownView(D, r), DEDICATED_TEARDOWN_WORDS)
    expect(headline.text).toBe('削除していません')
    expect(headline.text).not.toContain('すべて削除しました')
  })

  it('★★★ 印だけを外した回は、📡 の行も外す。プロジェクトの削除の止めが外れる（幽霊の行 dedicated で止まったままにならない）', async () => {
    project({ storage: [], record: { storageLeftoverBucket: X, storageLeftoverBuckets: [X] } })
    await startServer({})
    expect(targetsOf()).toContain(D)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [X] })
    expect(r.ok).toBe(true)
    expect(targetsOf(), '押し直すものも辿る手がかりも無いので、行は外す').not.toContain(D)
    const plan = planProjectDeleteTeardown({
      targets: targetsOf(), unreadable: false, unconfirmed: false, dedicated: readApprunDedicatedFs(dir), placements: [], placementsRead: true,
      running: null, sharedLeftover: null, sharedRegistry: null, twins: null,
    })
    expect(plan.block, '外した回の記録は空・行も無いので、止めは外れる').toBeNull()
  })

  it('★★★ 外せなかった回（記録が変わった・書けない）は、📡 の行を残す。押し直せる', async () => {
    project({ storage: [], record: { storageLeftoverBucket: X, storageLeftoverBuckets: [X] } })
    await startServer({})
    const changed = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: ['koto-data-z'] })
    expect(changed.ok).toBe(false)
    expect(targetsOf()).toContain(D)
    h.failRecordWrite = patch => 'storageLeftoverBuckets' in patch
    const failed = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [X] })
    expect(failed.ok).toBe(false)
    expect(targetsOf()).toContain(D)
  })

  it('★★ 記録を外した回の1行は、月額が続きうることと、コントロールパネルで確かめて消すことを言う。見出しと重ねて「保存場所は削除していません」と言い直さない', async () => {
    project({ storage: [], record: { storageLeftoverBucket: X } })
    await startServer({})
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [X] })
    expect(r.executed).toEqual(['保存場所『koto-data-x』の記録を消去しました。残っていると月額が続くため、コントロールパネルで確認してください。'])
    expect(r.executed[0]).not.toContain('削除していません')
  })

  it('★★ 記録に保存場所のアクセスキーの ID が残る回は、結果で名指しする（外した記録からはもう辿れない）。無い回は言わない', async () => {
    project({ storage: [], record: { storageLeftoverBucket: X, storagePermissionId: 'perm-1' } })
    await startServer({})
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [X] })
    expect(r.executed.at(-1)).toBe('⚠️ アクセスキーは無効にしていません。コントロールパネルのオブジェクトストレージの権限で確認してください。')
    expect(toTeardownView(D, r).warnings).toContain(r.executed.at(-1))
    teardownEach(); dir = setupEach()
    project({ storage: [], record: { storageLeftoverBucket: X } })
    const none = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [X] })
    expect(none.executed.some((l: string) => l.includes('アクセスキー'))).toBe(false)
  })

  it.each([
    ['名前が無い（値が undefined）', undefined],
    ['件数だけ合う重複（[X,X]・記録は [X,Y]）', [X, X]],
    ['空の配列', []],
    ['配列でない', 'koto-data-x'],
    ['文字列でない要素', [X, 5]],
    ['空の名前', ['']],
    ['記録に無い名前', ['koto-data-z']],
    ['一部だけ（記録は2件）', [X]],
    ['余分な名前', [X, Y, 'koto-data-z']],
  ])('★★★ 食い違い・欠け・形違い（%s）: 外さず ok:false で「記録が変わった」。要求0本・印はそのまま', async (_n, shown) => {
    project({ storage: [], record: { storageLeftoverBucket: X, storageLeftoverBuckets: [X, Y] } })
    const calls = await startServer({})
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: shown })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(CHANGED)
    expect(r.executed).toEqual([])
    expect(calls).toEqual([]); expect(h.deletedBuckets).toEqual([])
    expect(marks()).toEqual([X, [X, Y]])
  })

  it('★★★ 記録を書けない回: 外さず ok:false。「保存場所は残っていませんが」（確かめていないこと）を言わず、保存場所は削除していないと言う', async () => {
    project({ storage: [], record: { storageLeftoverBucket: X } })
    await startServer({})
    h.failRecordWrite = patch => 'storageLeftoverBuckets' in patch
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [X] })
    expect(r.ok).toBe(false)
    expect(r.message).toBe('記録を書き換えられませんでした。フォルダの書き込み権限を確認し、やり直してください。')
    expect(r.message).not.toContain('残っていませんが')
    expect(marks()[0]).toBe(X)
    // 利用者が押したのは「記録を外す」。削除を試みて失敗したように読ませない
    const headline = teardownHeadlineOf(toTeardownView(D, r), DEDICATED_TEARDOWN_WORDS).text
    expect(headline).toBe('記録を消去できませんでした')
    expect(headline).not.toContain('削除')
    // 記録が変わった回も同じ。ふつうの失敗（印の運びが無い）は今までの見出し
    const changed = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: ['koto-data-z'] })
    expect(teardownHeadlineOf(toTeardownView(D, changed), DEDICATED_TEARDOWN_WORDS).text).toBe('記録を消去できませんでした')
  })

  it('★★★ 対照: 設定に名前がある回は今のまま（その保存場所を削除し、設定に無い印は残す）。印の運びが無い回の資源の ID がある記録も今のまま（クラスタなどを消す）', async () => {
    project({ storage: [], record: { clusterID: 'c1', storageLeftoverBucket: X, storageLeftoverBuckets: [X] } })
    const calls = await startServer(CLUSTER_GONE)
    const withId = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(withId.ok).toBe(false)
    expect(withId.message).toContain('Koto から削除できません')
    expect(withId.message).toContain('再度削除すると、記録を消去できます。')
    expect(calls.length, 'クラスタなどの削除は今までどおり進む').toBeGreaterThan(0)
    expect(marks()).toEqual([X, [X]])
    teardownEach(); dir = setupEach()
    project({ storage: [Y], record: { storageLeftoverBucket: X, storageLeftoverBuckets: [X] } })
    const listed = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [X] })
    expect(listed.ok).toBe(false)
    expect(h.deletedBuckets).toEqual([Y])
    expect(marks()).toEqual([X, [X]])
  })

  it('★★★ 歯止め（掟10）: 「記録を外す」の確認の印が付いた回に、記録が資源の ID を持っていたら、要求を1本も出さず断る（確認のあとで別の窓の手順が進んで記録が変わった回に、Koto は何も削除しないと言った確認のままクラスタなどを消さない）', async () => {
    project({ storage: [], record: { clusterID: 'c1', storageLeftoverBucket: X, storageLeftoverBuckets: [X] } })
    const calls = await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [X] })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(CHANGED)
    expect(r.executed).toEqual([])
    expect(calls, '要求を1本も出さない').toEqual([])
    expect(h.storageCalls).toEqual([]); expect(h.deletedBuckets).toEqual([])
    expect(readApprunDedicatedFs(dir).clusterID, '記録はそのまま').toBe('c1')
    expect(marks()).toEqual([X, [X]])
    expect(targetsOf(), '行も残る（押し直せる）').toContain(D)
    // 印の運びの値の形は問わない（印のキーがあれば、確認は「何も削除しない」と言った確認）
    for (const odd of [[], 'x', null, [5]]) {
      const again = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: odd })
      expect(again.message).toBe(CHANGED)
    }
    expect(calls).toEqual([])
  })

  it('★★★ D2: 印の運びのキーが無い呼び出し（ふつうの確認のあとで設定から保存場所が消えた回）は、記録を外さず、markRemoval を立てない。印・行・記録はそのまま・要求0本', async () => {
    project({ storage: [], record: { storageLeftoverBucket: X, storageLeftoverBuckets: [X] } })
    const calls = await startServer({})
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(false)
    expect(r.message).toBe('確認後に設定が変わったため、削除していません。やり直してください。')
    expect('markRemoval' in r).toBe(false)
    expect(teardownHeadlineOf(toTeardownView(D, r), DEDICATED_TEARDOWN_WORDS).text).toBe('削除できませんでした')
    expect(calls).toEqual([]); expect(h.storageCalls).toEqual([]); expect(h.deletedBuckets).toEqual([])
    expect(marks()).toEqual([X, [X]])
    expect(targetsOf()).toContain(D)
  })

  it.each(['applicationID', 'clusterID', 'asgID', 'loadBalancerID'])('★★★ D5: 資源の ID（%s）があるのに印の運びが付いた回は、早く断る。要求0本・記録そのまま・見出しは「記録を外せませんでした」', async (key) => {
    const record = { [key]: 'r1', storageLeftoverBucket: X, storageLeftoverBuckets: [X] }
    project({ storage: [], record })
    const calls = await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true, shownLeftoverMarks: [X] })
    expect(r.ok).toBe(false)
    expect(calls).toEqual([]); expect(h.storageCalls).toEqual([]); expect(h.deletedBuckets).toEqual([])
    const after: Record<string, unknown> = readApprunDedicatedFs(dir)
    expect(after[key]).toBe('r1')
    expect(marks()).toEqual([X, [X]])
    expect(teardownHeadlineOf(toTeardownView(D, r), DEDICATED_TEARDOWN_WORDS).text).toBe('記録を消去できませんでした')
  })

  it('★★★ D5: recordRemovableNow が偽の側。設定に名前のある保存場所が残る回（keep＝バケットごとは消さない）と、env.json を壊した回は、「記録を外せます」と言わない', async () => {
    // 設定に Y が残る（確認で見せていないので main は消さない）。印 X は設定に無い。
    project({ storage: [Y], record: { storageLeftoverBucket: X, storageLeftoverBuckets: [X] } })
    await startServer({})
    h.keysFor.set(Y, [`projects/myapp/.koto-keep`, 'projects/other/data.json']) // 他のプロジェクトのデータがある＝バケットごとは消さず、設定にも残る
    const kept = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(kept.ok).toBe(false)
    expect(kept.message).toContain('消しても、手順6の表示は残り、プロジェクトは削除できません。')
    expect(kept.message).not.toContain('記録を消去できます')
    teardownEach(); dir = setupEach()
    project({ storage: [Y], record: { storageLeftoverBucket: X, storageLeftoverBuckets: [X] } })
    fs.writeFileSync(path.join(dir, '.sakura-cloud', 'env.json'), '{ これは JSON ではない', 'utf-8')
    await startServer({})
    const broken = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(broken.ok).toBe(false)
    expect(broken.message).not.toContain('記録を外せます')
    expect(marks()).toEqual([X, [X]])
  })

  it('★★ 配線（ソース）: 外す前に記録の印と名前を突き合わせ、書くのは印の2つを一緒に。要求を出す関数を呼ばない', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/main/ipc/apprunDedicatedTeardown.ts'), 'utf8')
    const body = src.slice(src.indexOf('function removeMarksOnly'), src.indexOf('手順6「すべて削除する」の最後に'))
    expect(body).toContain('dedicatedLeftoverMarkNames(readApprunDedicatedFs(projectDir))')
    expect(body).toContain('{ storageLeftoverBucket: null, storageLeftoverBuckets: null }')
    expect(body).not.toContain('teardownStorageForProject')
    expect(body).not.toContain('teardownFlow')
  })
})
