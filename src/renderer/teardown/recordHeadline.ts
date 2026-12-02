// teardown/recordHeadline.ts — 【公開】の上のカード（PublishModal の OpFinishedCard）が、破棄（削除）の記録の見出しを決める入口。
//
// 結果欄（📡・共用型の画面・プロジェクトの削除）と上のカードは同じ記録を読むので、同じ結果には**同じ見出し**を出す。
// 見出しの選びは `headline.ts` の `teardownHeadlineOf` の1つ。ここは、記録を TeardownView に読み直し（`resumedTeardownView`）、
// 公開先の言葉（`TeardownWords`）と一緒にそこへ渡すだけ。上のカードは、公開先の名前を頭に付ける（どの公開先の結果かを言うため）。
// 警告（月額が続くなど）があることは見出しではなく、警告の行が言う。
import type { TeardownWords } from './types'
import { resumedTeardownView, resultCallOf } from '../../shared/teardownResult'
import { PUBLISH_TARGET_LABEL, isKnownPublishTarget } from '../publishStatus'
import { teardownHeadlineOf, type TeardownHeadlineTone } from './headline'
import { SHARED_TEARDOWN_WORDS } from './targets/shared'
import { DEDICATED_TEARDOWN_WORDS } from './targets/dedicated'
import { HANAMII_TEARDOWN_WORDS } from './targets/hanamii'

// 見出しの言葉だけを借りる（仕様書そのもの〔spec〕は、流れの入口でないここでは使わない。入口の一覧は tests の「入口は…だけ」が見張る）。
const WORDS_OF: Readonly<Record<string, TeardownWords>> = {
  'sakura-apprun': SHARED_TEARDOWN_WORDS,
  'sakura-apprun-dedicated': DEDICATED_TEARDOWN_WORDS,
  hanamii: HANAMII_TEARDOWN_WORDS,
}

/** 記録が、3つの破棄の流れ（共用型・専有型・HANAMII）の破棄の結果か（記録の op は、この3つの公開先の '削除' が破棄）。公開・作成は対象外。 */
export function teardownWordsOfRecord(rec: Pick<ProjectOpRecordShape, 'target' | 'op'>): TeardownWords | null {
  return rec.op === '削除' && Object.prototype.hasOwnProperty.call(WORDS_OF, rec.target) ? WORDS_OF[rec.target] : null
}

/**
 * 上のカードの見出し（`公開先の名前：結果欄と同じ見出し`）。破棄の記録でない・結果が無い・Koto の終了で止まった知らせは null（カードが今までの言い方を使う）。
 */
export function teardownCardHeadline(rec: ProjectOpRecordShape): { text: string; tone: TeardownHeadlineTone } | null {
  const words = teardownWordsOfRecord(rec)
  const r = rec.result
  if (!words || !r || resultCallOf(rec.target, r) === 'stoppedByQuit' || !isKnownPublishTarget(rec.target)) return null
  const view = resumedTeardownView(rec.target, r)
  const h = teardownHeadlineOf(view, words)
  return { text: `${PUBLISH_TARGET_LABEL[rec.target]}：${h.text}`, tone: h.tone }
}
