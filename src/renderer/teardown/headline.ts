// teardown/headline.ts — 破棄（削除）の結果の見出しの選び。純関数（React に依存しない）。
//
// 結果を描く入口（【公開】の3つの節・📡 の行・プロジェクトの削除）は、すべて TeardownResultView（components/teardown）を通り、
// 見出しはそこがこの関数を呼んで決める。入口ごとに見出しを選ばない（1つの入口だけ古い見出しに戻る、を作らない）。
// 見出しが指すのは「その破棄で何が消えたか」。何も消さなかった回（`keptOnly`）に「破棄しました」とは言わない。
import type { TeardownView } from '../../shared/teardownResult'
import type { TeardownWords } from './types'
import type { ProjectDeleteStep } from './projectDeletePlan'

/** 見出しの色。緑＝済んだ・黄＝途中、または何も消していないが月額などが続く・赤＝できなかった。 */
export type TeardownHeadlineTone = 'green' | 'yellow' | 'red'

/**
 * 結果の見出し。
 *  ・失敗・途中 … その公開先の言葉のまま（`failedHeadline`・`inProgressHeadline`）。`keptOnly`・`keptStorage` は読まない（成否が先）。
 *  ・済んだ（state が done）
 *      - `keptOnly` が真 … `keptHeadline`（黄。月額が続くので緑にしない）。
 *      - 保存場所を残した（`keptStorage` が真）か、専有型でレジストリが残る（`keptRegistry` が真）で、その公開先が専用の見出し（`doneKeptStorageHeadline`）を持つ … それ。
 *      - それ以外 … `doneHeadline`。
 */
export function teardownHeadlineOf(
  view: Pick<TeardownView, 'state' | 'keptOnly' | 'keptStorage' | 'keptRegistry' | 'markRemovalFailed'>,
  words: TeardownWords,
): { text: string; tone: TeardownHeadlineTone } {
  if (view.state === 'inProgress') return { text: words.inProgressHeadline, tone: 'yellow' }
  if (view.state !== 'done') return { text: view.markRemovalFailed === true && words.markRemovalFailedHeadline ? words.markRemovalFailedHeadline : words.failedHeadline, tone: 'red' }
  if (view.keptOnly === true) return { text: words.keptHeadline, tone: 'yellow' }
  if ((view.keptStorage === true || view.keptRegistry === true) && words.doneKeptStorageHeadline) return { text: words.doneKeptStorageHeadline, tone: 'green' }
  return { text: words.doneHeadline, tone: 'green' }
}

type DoneStep = Extract<ProjectDeleteStep, { kind: 'done' }>

/**
 * プロジェクトの削除で、済んだ段がすべて「何も消さなかった」か（`keptOnly`）。済んだ段が1つも無い回は偽。
 * 真のとき、結果欄は総括「破棄しましたが、残っているものがあります。」を出さない（段の見出しが言う）。
 * 1つでも何かを消した段（HANAMII の破棄など）が混じる回は偽で、総括を出す。済んでいない段（消すものが無い・やめた・失敗）は数えない。
 */
export function everyDoneStepKeptOnly(steps: ReadonlyArray<ProjectDeleteStep>): boolean {
  const done = steps.filter((s): s is DoneStep => s.kind === 'done')
  return done.length > 0 && done.every(s => s.view.keptOnly === true)
}

/** おしらせの帯の線の色。緑＝済んだ・黄＝注意（月額が続く・途中・何も消していない）・赤＝できなかった・灰＝何もしていない（知らせだけ）。 */
export type TeardownBandTone = 'green' | 'yellow' | 'red' | 'muted'

/**
 * 📡 公開したもの一覧の、おしらせの帯の線の色（1回の操作＝1本の帯の、いちばん重い状態）。純関数。
 *  ・消すものが記録に無かった回（`nothingToDo`）・結果が無く知らせだけの回 … 灰（警告のある知らせだけは黄）
 *  ・途中（`inProgress`） … 黄
 *  ・失敗 … 赤（成否が先。`keptOnly` や警告は読まない）
 *  ・済んだ … 何も消さなかった（`keptOnly`）か、警告がある（月額が続くなど。結果の警告でも、開き直した知らせの警告でも）なら黄、なければ緑
 */
export function teardownBandToneOf(input: {
  view: Pick<TeardownView, 'state' | 'keptOnly' | 'warnings'> | null
  nothingToDo?: boolean
  notes?: ReadonlyArray<{ warnings: readonly string[] }>
}): TeardownBandTone {
  if (input.nothingToDo === true) return 'muted'
  const { view } = input
  if (view === null) return (input.notes ?? []).some(n => n.warnings.length > 0) ? 'yellow' : 'muted'
  if (view.state === 'inProgress') return 'yellow'
  if (view.state !== 'done') return 'red'
  // 開き直したときの知らせ（notes）の警告も、帯の中に太字で出る。どちらかに警告があれば黄（同じ文が両方にあっても同じ）
  const noteWarned = (input.notes ?? []).some(n => n.warnings.length > 0)
  if (view.keptOnly === true || view.warnings.length > 0 || noteWarned) return 'yellow'
  return 'green'
}
