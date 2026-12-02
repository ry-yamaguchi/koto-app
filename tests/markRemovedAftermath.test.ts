import { describe, it, expect } from 'vitest'
import { toTeardownView, resumedTeardownView } from '../src/shared/teardownResult'
import { teardownHeadlineOf } from '../src/renderer/teardown/headline'
import { DEDICATED_TEARDOWN_WORDS, dedicatedMarkRemovalMarks } from '../src/renderer/teardown/targets/dedicated'
import { keepsListRow, LIST_ROW_FORGET_HINT } from '../src/renderer/components/teardown/KeptNothingHint'
import { storageLeftoverNoteFor } from '../src/renderer/apprunDedicatedActions'
import { planProjectDeleteTeardown, projectDeleteBlockNote } from '../src/renderer/teardown/projectDeletePlan'
import { summarizeResult } from '../src/main/projectOps'
import { markRemovableOf, STORAGE_MARK_REMOVAL_CHANGED_TEXT, STORAGE_SETTINGS_CHANGED_AFTER_CONFIRM_TEXT, storageMarkRemovalFailedText, storageLeftoverBlockText } from '../src/shared/teardownSupport'

// P-156 の出口の後始末（2巡目の検分）。D1: 行を外した回に「一覧から削除で消せます」と言わない。D3: 「記録を外せる回か」は1つの関数。
const D = 'sakura-apprun-dedicated' as const
const REMOVED = { ok: true, appDeleted: false, executed: ['保存場所『b1』の記録を外しました。'], keptOnly: true, markRemoved: true }
const KEPT_ONLY = { ok: true, appDeleted: false, executed: ['保存場所を残しました。'], keptOnly: true }
const FAILED = { ok: false, appDeleted: false, executed: [], message: STORAGE_MARK_REMOVAL_CHANGED_TEXT, remaining: {}, markRemoval: true }
const recordOf = (r: Record<string, unknown>) => { const s = summarizeResult(r); return { ok: s.ok, message: s.message, lines: s.lines, warnings: s.warnings, extra: s.extra } }

describe('D1: markRemoved の回は、結果欄が「一覧から削除で消せます」と言わない（その場も開き直しも）', () => {
  it('その場の返り値: markRemoved の ok は false、ただの keptOnly は true のまま', () => {
    expect(keepsListRow({ view: toTeardownView(D, REMOVED) })).toBe(false)
    expect(keepsListRow({ view: toTeardownView(D, KEPT_ONLY) })).toBe(true)
    expect(LIST_ROW_FORGET_HINT).toContain('一覧から削除')
  })
  it('記録の extra（開き直し）: 同じ', () => {
    expect(keepsListRow({ view: resumedTeardownView(D, recordOf(REMOVED)) })).toBe(false)
    expect(keepsListRow({ view: resumedTeardownView(D, recordOf(KEPT_ONLY)) })).toBe(true)
    expect(resumedTeardownView(D, recordOf(REMOVED)).markRemoved).toBe(true)
  })
  it('markRemoval の失敗は、その場も記録も「記録を消去できませんでした」', () => {
    for (const v of [toTeardownView(D, FAILED), resumedTeardownView(D, recordOf(FAILED))]) {
      expect(teardownHeadlineOf(v, DEDICATED_TEARDOWN_WORDS).text).toBe('記録を消去できませんでした')
    }
  })
  it('markRemoved は専有型の成功の回だけ（失敗・ほかの公開先では付かない）', () => {
    expect('markRemoved' in toTeardownView(D, { ...REMOVED, ok: false })).toBe(false)
    expect('markRemoved' in toTeardownView('hanamii', REMOVED)).toBe(false)
    expect('markRemoved' in toTeardownView(D, { ...REMOVED, markRemoved: 'true' })).toBe(false)
  })
})

describe('D3: 読めない形の印は、4か所とも「記録を消去できます」と言わない', () => {
  const bad = [
    ['複数形に文字列でない要素', { storageLeftoverBucket: 'b1', storageLeftoverBuckets: ['b1', 3] }],
    ['複数形が配列でない', { storageLeftoverBuckets: 'A' }],
  ] as const
  it.each(bad)('%s: 判断は偽・🗄️ の行・止めの文・確認の印', (_n, rec) => {
    expect(markRemovableOf(rec as never, [], true)).toBe(false)
    expect(storageLeftoverNoteFor(rec as never, [], true)).not.toContain('記録を消去できます')
    const plan = planProjectDeleteTeardown({
      targets: [D], unreadable: false, unconfirmed: false, dedicated: rec as never, placements: [], placementsRead: true,
      running: null, sharedLeftover: null, sharedRegistry: null, twins: null,
    })
    expect(plan.block).not.toBeNull()
    expect(projectDeleteBlockNote(plan.block!)).not.toContain('記録を消去できます')
    expect(projectDeleteBlockNote(plan.block!)).not.toContain('記録を外すと')
    expect(dedicatedMarkRemovalMarks({ projectName: 'p', record: rec as never, placements: [], placementsUnreadable: false, placementsUnreadableCause: null, otherTargets: [], otherTargetsUnreadable: false, waitNote: null })).toBeNull()
  })
  it('対照: 読める印は、4か所とも外せると言う（設定を読めた回だけ。資源の ID があれば偽）', () => {
    const rec = { storageLeftoverBucket: 'b1', storageLeftoverBuckets: ['b1'] }
    expect(markRemovableOf(rec, [], true)).toBe(true)
    expect(markRemovableOf(rec, [], false)).toBe(false)
    expect(markRemovableOf({ ...rec, clusterID: 'c1' }, [], true)).toBe(false)
    expect(markRemovableOf(rec, [{ bucket: 'b1' }], true)).toBe(false)
    expect(storageLeftoverNoteFor(rec, [], true)).toContain('記録を消去できます')
    const plan = planProjectDeleteTeardown({
      targets: [D], unreadable: false, unconfirmed: false, dedicated: rec, placements: [], placementsRead: true,
      running: null, sharedLeftover: null, sharedRegistry: null, twins: null,
    })
    expect(projectDeleteBlockNote(plan.block!)).toContain('記録を消去すると、プロジェクトを削除できます。')
  })
})

describe('D4: 書き換えた文（書き下し）。見出しの言い直しをせず、原因を断定しない', () => {
  it('結果の文', () => {
    expect(STORAGE_MARK_REMOVAL_CHANGED_TEXT).toBe('確認後に記録が変わりました。やり直してください。')
    expect(STORAGE_SETTINGS_CHANGED_AFTER_CONFIRM_TEXT).toBe('確認後に設定が変わったため、削除していません。やり直してください。')
    expect(storageMarkRemovalFailedText(['b1'])).toBe('記録を書き換えられませんでした。フォルダの書き込み権限を確認し、やり直してください。')
    expect(storageMarkRemovalFailedText(['b1']), '権限は確かめてもらうだけで、原因だと言い切らない').not.toMatch(/権限がない|権限がありません|権限が無い|権限のため/)
    expect(storageMarkRemovalFailedText(['b1']), 'この操作はもともと保存場所を削除しない（書き換えられなかったせいで削除しなかった、と読ませない）').not.toContain('保存場所は削除していません')
  })
  it('止めの文: 事実を言い、止まっていることと外し方を1度ずつ言う', () => {
    expect(storageLeftoverBlockText(['b1'], ['b1'], true)).toBe(
      '前回の削除で残った保存場所『b1』は設定（.sakura-cloud/env.json）に無いため、Koto から削除できません。'
      + '残っていると月額が続きます。'
      + 'コントロールパネルで確認してから、専有型タブの手順6「すべて削除する」で記録を消去すると、プロジェクトを削除できます。')
    expect(storageLeftoverBlockText(['b1'], ['b1'], true)).not.toContain('止まったままになります')
  })
})
