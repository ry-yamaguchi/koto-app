import { describe, it, expect } from 'vitest'
import { createElement, isValidElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import TeardownResultView from '../src/renderer/components/teardown/TeardownResultView'
import { RETRY_TEARDOWN, messageWithoutRetryLine } from '../src/shared/teardownRetryLine'
import { storageFailureFields, SAVE_FAILED_NOTE } from '../src/main/ipc/cloudTeardownStorage'
import { joinFailureDetail } from '../src/shared/failureDetail'
import type { TeardownView } from '../src/shared/teardownResult'
import type { TeardownWords } from '../src/renderer/teardown/types'

// 0.6.41 同じことを2回言わない: 📡 公開したもの一覧の「おしらせ」は、共用型の保存場所が残った失敗の回に、本文の「再度破棄してください。」と
// 一覧の下の案内（storageRetryHint。作者の文）の両方を出して、押し直しの案内が2回になっていた。storageRetryHint を出す回だけ、本文のこの**行**を描かない。
// 詳細の行・ほかの行は残す。コピーの文は今までどおり全部入れる。storageRetryHint を出さない入口（【公開】・プロジェクトの削除・上のカード）は、今までどおり描く。

const HINT = '保存場所が消えませんでした。再度「🗑 破棄」を押してください。' // 📡 の共用型の行の案内（作者の文。PublishedListModal.tsx の LIST_SHARED_STORAGE_RETRY_HINT）
const WHY = '保存場所『A』を削除できませんでした。'
const DETAIL = 'EIO raw-1'
const WORDS = {
  verb: '破棄', confirmTitle: 't', confirmLabel: 'l', activityLabel: 'a', rowButton: '🗑 破棄', running: 'r', doneHeadline: '破棄しました',
  inProgressHeadline: 'p', failedHeadline: '破棄できませんでした', factsUnreadable: 'f', nothingToDo: 'n', askAiTarget: 'x',
} as TeardownWords
const STORAGE_LEFT = { label: "保存場所『A』（月額が続きます）", billing: true, kind: 'storage' as const }
const LB_LEFT = { label: "ロードバランサ『l1』", billing: true, kind: 'service' as const }
// main が作る本物の文（保存場所の段が止まった回）
const MESSAGE = storageFailureFields({ remaining: ['A'], first: 'A', message: joinFailureDetail(WHY, DETAIL) }, { registryRemains: false, saveFailed: false }).message

function view(over: Partial<TeardownView> = {}): TeardownView {
  return { ok: false, state: 'failed', appDeleted: true, executed: [], message: MESSAGE, remaining: [STORAGE_LEFT], inProgress: [], warnings: [], stageTimings: null, ...over }
}
const text = (h: string) => h.replace(/<[^>]*>/g, '')
const render = (v: TeardownView, over: Partial<Parameters<typeof TeardownResultView>[0]> = {}) => text(renderToStaticMarkup(createElement(TeardownResultView, {
  view: v, notes: [], words: WORDS, retryHint: 'この一覧の 🗑 破棄', serviceConsoleUrl: 'https://hanamii.jp/', storageConsoleUrl: 'https://secure.sakura.ad.jp/cloud/', ...over,
})))
const count = (s: string, part: string) => s.split(part).length - 1
/** 描く前の木から、props.msg（コピーに渡す文）を拾う。 */
function copiedMessages(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) { node.forEach(n => copiedMessages(n, out)); return out }
  if (!isValidElement(node)) return out
  const el = node as ReactElement<{ msg?: unknown; children?: unknown }>
  if (typeof el.props.msg === 'string') out.push(el.props.msg)
  copiedMessages(el.props.children, out)
  return out
}

describe('messageWithoutRetryLine（純関数）', () => {
  it('main が作る文は、事実の行・再度の案内の行・詳細の行の順', () => {
    expect(MESSAGE).toBe(`${WHY}\n${RETRY_TEARDOWN}\n詳細: ${DETAIL}`)
  })
  it('★★ 出す回（真）は、その行だけを外す。詳細の行・ほかの行は残す', () => {
    expect(messageWithoutRetryLine(MESSAGE, true)).toBe(`${WHY}\n詳細: ${DETAIL}`)
    expect(messageWithoutRetryLine(`${WHY}\n${RETRY_TEARDOWN}\n記録を保存できませんでした。\n詳細: ${DETAIL}`, true)).toBe(`${WHY}\n記録を保存できませんでした。\n詳細: ${DETAIL}`)
  })
  it('★★ 出さない回（偽）は、文を1文字も変えない', () => {
    expect(messageWithoutRetryLine(MESSAGE, false)).toBe(MESSAGE)
  })
  it('行ではない同じ語句（文の途中・別の文と続く行）は外さない', () => {
    expect(messageWithoutRetryLine(SAVE_FAILED_NOTE, true)).toBe(SAVE_FAILED_NOTE)
    expect(messageWithoutRetryLine('管理画面で確認し、再度破棄してください。', true)).toBe('管理画面で確認し、再度破棄してください。')
  })
})

describe('📡 のおしらせ: 押し直しの案内は1回', () => {
  it('★★★ storageRetryHint を出す回（保存場所が残った失敗）: 本文の「再度破棄してください。」は描かず、一覧の下の案内（作者の文）が言う。事実の行と詳細の行は残る', () => {
    const t = render(view(), { storageRetryHint: HINT })
    expect(count(t, RETRY_TEARDOWN)).toBe(0)
    expect(count(t, HINT)).toBe(1)
    expect(t).toContain(WHY)
    expect(t).toContain(`詳細: ${DETAIL}`)
  })

  it('★★★ storageRetryHint を出さない入口（【公開】・プロジェクトの削除・上のカード）: 今までどおり「再度破棄してください。」が出る', () => {
    const t = render(view())
    expect(count(t, RETRY_TEARDOWN)).toBe(1)
    expect(t).toContain(WHY)
    expect(t).toContain(`詳細: ${DETAIL}`)
  })

  it('★★ 案内を出さない別の回（保存場所が残っていない・案内を渡さない）は、本文の行を残す', () => {
    // 保存場所が残っていない失敗: storageRetryHint は出ない
    expect(count(render(view({ remaining: [LB_LEFT] }), { storageRetryHint: HINT }), RETRY_TEARDOWN)).toBe(1)
    expect(render(view({ remaining: [LB_LEFT] }), { storageRetryHint: HINT })).not.toContain(HINT)
    // 一覧が出ない失敗（何も残っていない）
    expect(count(render(view({ remaining: [] }), { storageRetryHint: HINT }), RETRY_TEARDOWN)).toBe(1)
  })

  it('★★ コピーする文は、今までどおり全部入れる（「再度破棄してください。」の行も）', () => {
    const el = TeardownResultView({ view: view(), notes: [], words: WORDS, retryHint: 'x', serviceConsoleUrl: 'https://hanamii.jp/', storageConsoleUrl: 'https://secure.sakura.ad.jp/cloud/', storageRetryHint: HINT })
    expect(copiedMessages(el)).toEqual([MESSAGE])
  })
})
