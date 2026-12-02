import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { runTeardownFlow } from '../src/renderer/teardown/flow'
import { loadTeardownFacts, placementSettingsUnreadable } from '../src/renderer/teardown/facts'
import { dedicatedTeardownSpec, type DedicatedTeardownRecord } from '../src/renderer/teardown/targets/dedicated'
import { sharedTeardownSpec } from '../src/renderer/teardown/targets/shared'
import { hanamiiTeardownSpec } from '../src/renderer/teardown/targets/hanamii'
import { twinsRefusalMessage } from '../src/shared/twinsRefusal'
import type { TeardownFacts } from '../src/renderer/teardown/types'
import type { ConfirmOptions } from '../src/renderer/useConfirm'

// ── P-156: 専有型で、資源の ID が無く保存場所の印だけが残った記録は、保存場所を1件も消せない回（設定を読めない・問い合わせられない・名前のある保存場所が無い）に、
// 確認を出さず事実を言って断る。印は下ろさない（残った保存場所に辿る唯一の手がかり）。

const MARK: DedicatedTeardownRecord = { storageLeftoverBucket: 'koto-data-x' }
const NAMED = [{ bucket: 'koto-data-x', prefix: 'myapp/', shared: false }]
const facts = (record: DedicatedTeardownRecord, over: Partial<TeardownFacts<DedicatedTeardownRecord>> = {}): TeardownFacts<DedicatedTeardownRecord> => ({
  projectName: 'myapp', record, placements: NAMED, placementsUnreadable: false, placementsUnreadableCause: null,
  otherTargets: [], otherTargetsUnreadable: false, waitNote: null, ...over,
})
const SETTINGS = { placements: [], placementsUnreadable: true, placementsUnreadableCause: 'settings' as const, placementsUnreadableText: 'env.json を読めません\n詳細: Unexpected token' }
const CALL = { placements: [], placementsUnreadable: true, placementsUnreadableCause: 'call' as const, placementsUnreadableText: 'ipc 失敗\n詳細: reply shape' }
const EMPTY = { placements: [] }
// 期待の文は書き下す（作り手を通すと、お金・確かめる場所の断りを抜いても落ちない）。
const GUIDE = '残っていると月額が続くため、コントロールパネルで確認してください。'
const TEXT_A = '保存場所の設定を読めないため、保存場所『koto-data-x』は削除していません。' + GUIDE + '\n詳細: Unexpected token'
const TEXT_B = '保存場所の設定を確認できなかったため、保存場所『koto-data-x』は削除していません。' + GUIDE + '\n詳細: reply shape'
const TEXT_C = '前回の削除で残った保存場所『koto-data-x』は設定（.sakura-cloud/env.json）に無いため、Koto から削除できません。'
  + '残っていると月額が続きます。コントロールパネルで確認してください。'
  + '消しても、手順6の表示は残り、プロジェクトは削除できません。'

async function run(f: TeardownFacts<DedicatedTeardownRecord>) {
  const log = { confirm: [] as ConfirmOptions[], begin: 0, auth: 0, invoke: 0 }
  const out = await runTeardownFlow('/p', dedicatedTeardownSpec, {
    loadFacts: async () => f,
    confirm: async o => { log.confirm.push(o); return true },
    loadAuth: async () => { log.auth++; return { token: 't', secret: 's' } },
    invoke: async () => { log.invoke++; return { ok: true, executed: [], message: '', remaining: {} } as never },
    beginActivity: () => { log.begin++; return () => {} },
    keyMissingMessage: '',
  })
  return { out, log }
}
const quiet = (log: { confirm: unknown[]; begin: number; auth: number; invoke: number }) => {
  expect(log.confirm).toEqual([]); expect(log.begin).toBe(0); expect(log.auth).toBe(0); expect(log.invoke).toBe(0)
}

describe('P-156 確認の前の断り（専有型・印だけの記録）', () => {
  it.each([
    ['A 設定を読めない', SETTINGS, TEXT_A],
    ['B 問い合わせられなかった', CALL, TEXT_B],
  ])('★★★ %s: 確認・活動レジストリ・キー・IPC を1回も出さず、文を返す', async (_n, over, text) => {
    const { out, log } = await run(facts(MARK, over))
    quiet(log)
    expect(out).toEqual({ cancelled: false, result: { ok: false, executed: [], message: text, remaining: {} } })
  })

  it('★★ 原文の詳細が文の最後の1行に残る（A・B）。C は印を下ろさないこと・確かめていないこと・お金を言い、記録の仕組みの名前（印）を言わない', () => {
    expect(TEXT_A.split('\n').at(-1)).toBe('詳細: Unexpected token')
    expect(TEXT_B.split('\n').at(-1)).toBe('詳細: reply shape')
    // B は「もう一度お試しください」を言わない（口が無い・答えの形が違う原因には効かない）。A と同じく確かめる場所を案内する
    expect(TEXT_B).not.toContain('もう一度お試しください')
    // A・B は、保存場所が今も残っているとは言い切らない（確かめていない）
    for (const t of [TEXT_A, TEXT_B]) { expect(t).toContain('残っていると月額が続く'); expect(t).not.toContain('（消すまで月額が続きます）') }
    expect(TEXT_C).not.toContain('印は、このまま残しています')
    expect(TEXT_C).not.toContain('元に戻せません')
  })

  it('★★ 読めない理由の原文は、facts に詳細つきで残る（settings は main の文のまま・call は failureText を通す）', async () => {
    const api = (e: unknown) => ({ placements: async () => { throw e }, otherTargets: async () => [], estimates: async () => ({}) })
    const spec = { ...dedicatedTeardownSpec, readRecord: async () => MARK }
    const s = await loadTeardownFacts('/p', spec, api(placementSettingsUnreadable('env.json を読めません\n詳細: boom')))
    expect(s.placementsUnreadableText).toBe('env.json を読めません\n詳細: boom')
    const c = await loadTeardownFacts('/p', spec, api(new Error('socket hang up')))
    expect(c.placementsUnreadableCause).toBe('call')
    expect(c.placementsUnreadableText).toContain('socket hang up')
    const ok = await loadTeardownFacts('/p', spec, { placements: async () => [], otherTargets: async () => [], estimates: async () => ({}) })
    expect(ok.placementsUnreadableText).toBeUndefined()
  })

  it('★★★ 通す側: 資源の ID がある回は、設定を読めなくても確認へ進む。印だけでも名前のある保存場所があれば確認へ進む', async () => {
    const a = await run(facts({ clusterID: 'c1', storageLeftoverBucket: 'koto-data-x' }, SETTINGS))
    expect(a.log.confirm.map(c => c.title)).toEqual(['専有型クラスタを削除します'])
    expect(a.log.invoke).toBe(1)
    const b = await run(facts({ clusterID: 'c1', storageLeftoverBucket: 'koto-data-x' }, EMPTY))
    expect(b.log.confirm).toHaveLength(1)
    const c = await run(facts(MARK))
    expect(c.log.confirm.map(x => x.title)).toEqual(['保存場所を削除します'])
    expect(c.log.invoke).toBe(1)
    // C（読めたが名前のある保存場所が0件）は、断らず「記録を外す」確認へ進む（tests/dedicatedMarkRemoval.test.ts が文と main の歯止めを固定する）
    const d = await run(facts(MARK, EMPTY))
    expect(d.log.confirm.map(x => x.title)).toEqual(['保存場所の記録を消去します'])
    expect(d.log.invoke).toBe(1)
  })

  it('★★ 順: 複製の断りが先。幽霊の行（資源も印も無い）はその文のまま', async () => {
    const twin = await run(facts(MARK, { ...SETTINGS, refusal: { kind: 'twin', folders: ['b'] } }))
    quiet(twin.log)
    expect((twin.out as any).result.message).toBe(twinsRefusalMessage({ kind: 'twin', folders: ['b'] }))
    const ghost = await run(facts({}, EMPTY))
    expect((ghost.out as any).result.message).toBe(dedicatedTeardownSpec.words.nothingToDo)
  })

  it('★★ 共用型・HANAMII は口を持たない（読めない facts でも、今までどおり確認へ進む）', () => {
    expect(sharedTeardownSpec.refusalBeforeConfirm).toBeUndefined()
    expect(hanamiiTeardownSpec.refusalBeforeConfirm).toBeUndefined()
  })

  it('★★★ 配線（ソース）: 流れは複製の断りの次・確認とキーの読み出しの前に門を1回だけ呼ぶ。main は印を下ろさず、画面と同じ作り手の文を使う', () => {
    const flow = fs.readFileSync(path.join(__dirname, '../src/renderer/teardown/flow.ts'), 'utf8')
    const body = flow.slice(flow.indexOf('export async function runTeardownFlow'), flow.indexOf('export function electronFlowDeps'))
    const code = body.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
    const gate = code.indexOf('spec.refusalBeforeConfirm?.(facts)')
    expect(code.split('spec.refusalBeforeConfirm').length - 1).toBe(1)
    expect(gate).toBeGreaterThan(code.indexOf('if (facts.refusal)'))
    expect(gate).toBeLessThan(code.indexOf('keptNothingPlacements(spec, facts)'))
    expect(gate).toBeLessThan(code.indexOf('deps.confirm('))
    expect(gate).toBeLessThan(code.indexOf('deps.loadAuth('))
    const main = fs.readFileSync(path.join(__dirname, '../src/main/ipc/apprunDedicatedTeardown.ts'), 'utf8')
    expect(main).toContain('storageSettingsUnreadableText(failureText(e, { readOnly: true }), dedicatedStorageLeftoverNames(readApprunDedicatedFs(projectDir)))')
    expect(main).not.toContain('storageSettingsUnreadableText(failureText(e, { readOnly: true })),')
    expect(main).toContain('storageMarkNotInSettingsText(')
    expect(main).not.toContain('保存場所の設定を読めないため')
  })
})
