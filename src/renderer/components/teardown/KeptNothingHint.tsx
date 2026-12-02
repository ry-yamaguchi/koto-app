// KeptNothingHint.tsx — 📡 公開したもの一覧で、何も消さなかった回の結果に添える、行の消し方の一言。
//
// 何も消さなかった回は、公開の記録（この一覧の行）が消えずに残る。残る行を、利用者が自分で片づけられることを言う。
// 出すのは、確認も main も出さずに画面が結果を組んだ回（`keptNothing`）と、main まで届いて何も消さずに返した回（結果の `keptOnly`）。
// 何かを消した回には出さない（その行は消える）。3つの公開先の結果欄が同じこの部品を使う。📡 でしか使わないので、文字は text-sm・字下げは本文にそろえる（0.6.41）。
import type { TeardownFlowOutcome } from '../../teardown/useTeardownFlow'

/** 消すものが記録に無かった回（共用型の「破棄するものはありません」）と、何も消さなかった回が、同じ一言で行の消し方を言う。 */
export const LIST_ROW_FORGET_HINT = '「一覧から削除」で、記録を消去できます。'

/** 一言を出す回か。`keptNothing`・`nothingToDo`（共用型の消すものが無かった回）・`view.keptOnly` は、どちらも真偽値の `true` だけを真と読む（文字列・その他は読まない）。 */
export function keepsListRow(outcome: { keptNothing?: unknown; nothingToDo?: unknown; view?: { keptOnly?: unknown; markRemoved?: unknown } | null }): boolean {
  // 「記録を外す」で印を外した回は 📡 の行も外れているので言わない（markRemoved）。
  if (outcome.view?.markRemoved === true) return false
  return outcome.keptNothing === true || outcome.nothingToDo === true || outcome.view?.keptOnly === true
}

/**
 * `rowListed` は、その行がまだ一覧にあるか。行を「一覧から削除」で消したあとは、消し方を言わない（P-162）。
 * 渡さなければ「ある」として出す。
 */
export default function KeptNothingHint({ outcome, rowListed = true }: { outcome: Pick<TeardownFlowOutcome, 'keptNothing' | 'nothingToDo'> & { view?: { keptOnly?: unknown; markRemoved?: unknown } | null }; rowListed?: boolean }) {
  if (!rowListed || !keepsListRow(outcome)) return null
  return <p className="text-sm text-ink-secondary leading-relaxed pl-[1.3em] select-text" data-kept-nothing-hint>{LIST_ROW_FORGET_HINT}</p>
}
