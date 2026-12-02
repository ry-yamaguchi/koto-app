// teardown/projectDeleteWords.ts — プロジェクトの削除のダイアログが出す文のうち、plan・材料から決まるもの（純関数）。
//
// 0.6.24 A（U10）。projectDeletePlan.ts が 400 行を超えないよう、文だけをここへ出した（判断は projectDeletePlan.ts、ここは言い方）。
// window・React・IPC に触らない。ダイアログ（ProjectDeleteDialog）が呼ぶ。ここが決めるのは次の3つ:
//   ・チェック「公開を停止し削除する」「{noun}を削除する」の文（projectDeleteCheckWords）。**公開していない回**は、公開と言わず残りの呼び名（保存場所・コンテナレジストリ）で言う
//   ・チェックがオンのときの 💾 の行のうち、公開先の行のもの（rowStorageNotesOf。残りの段は除く）と、残りの段のもの（leftoverStorageNoteLine）
//   ・チェックがオフのときの 💾 の行（keptStorageNoteOf。state にだけある保存場所とレジストリも落とさない）
//   ・段を足さなかった残りの赤い箱の注意（unsteppedLeftoverNote。保存場所が全部「消さずに残す」回など）
//   ・破棄が済まなかった回の結果の尻（projectDeleteStoppedTail。0.6.24 A-7・U11。結果の欄は plan を持たないので、steps から決める）
//   ・Vercel の案内の最後の文（保存場所は残ります）を言わない回か（vercelStorageTornDown。0.6.24 A-9・U12）

import type { PublishTargetKind } from '../publishStatus'
import { teardownDataNoteForAll, teardownRemovesStorage } from '../../shared/teardownSupport'
import { isKeptPlacement } from '../../shared/keptDataNote'
import { sharedRegistryCounted, sharedRegistryDeleteDefault } from './targets/shared'
import {
  remainingPlacementsNote, sharedLeftoverNote, PROJECT_DELETE_STOPPED_TAIL, projectDeleteStoppedTailLeftover,
  type ProjectDeleteFacts, type ProjectDeletePlan, type ProjectDeleteStep,
} from './projectDeletePlan'

/** チェックの横の文と、オン・オフの説明と、実行中のボタンの文。 */
export type ProjectDeleteCheckWords = { label: string; on: string; off: string; running: string }

/** チェックがオンのときの説明（公開あり・なしで同じ。作者 2026-12-02）。 */
const FAILED_KEEPS_PROJECT = '失敗したときは、プロジェクトを削除しません。'

/** 保存場所を、名前と prefix の組で見分ける鍵（同じバケットの別の prefix は別の保存場所）。 */
const placementPairKey = (p: { bucket: string; prefix: string }): string => `${p.bucket}|${p.prefix}`

/**
 * **公開していない回**か。plan.teardown が共用型の段1つだけで、その段が記録の残りのための段（plan.leftover の noun が文字列）のとき。
 * Vercel・レンタルサーバの行は teardown に入らないので、「Vercel と保存場所」の回もここに入る（facts.targets が空かどうかでは決めない）。
 * アプリが残っている回（noun が null）・HANAMII の行がある回（teardown が2つ）は、公開のある回。
 */
export function isUnpublishedLeftoverPlan(plan: Pick<ProjectDeletePlan, 'teardown' | 'leftover'>): boolean {
  return plan.teardown.length === 1 && plan.teardown[0] === 'sakura-apprun' && typeof plan.leftover?.noun === 'string'
}

/**
 * チェックの文（0.6.24 A-3。0.6.41 で作者の言い方へ）。
 *  ・公開あり → 「公開を停止し削除する」。実行中のボタンは「公開を停止しています…」
 *  ・公開なし（isUnpublishedLeftoverPlan）→ 「{noun}を削除する」。オフの説明は、公開が無いので「{noun}は削除されません」と言う。実行中のボタンは「削除しています…」
 * 公開なしの回で、レジストリを数えていて（K2）、確認での既定がオフ（借りたもの・由来の分からないもの）のときは、オンの説明に、次の確認で選べることを足す
 * （チェックは「…削除する」と言うが、レジストリは確認で選ばない限り消さない。何も言わないと、消えると読める）。facts を渡さない回は足さない。
 */
export function projectDeleteCheckWords(plan: Pick<ProjectDeletePlan, 'teardown' | 'leftover'>, facts?: Pick<ProjectDeleteFacts, 'sharedLeftover'> | null): ProjectDeleteCheckWords {
  if (!isUnpublishedLeftoverPlan(plan)) {
    return {
      label: '公開を停止し削除する',
      on: FAILED_KEEPS_PROJECT,
      off: '公開されたものは削除されません。今後 Koto からは破棄できません。',
      running: '公開を停止しています…',
    }
  }
  const left = facts?.sharedLeftover ?? null
  const choosesRegistry = left !== null && sharedRegistryCounted(left) && !sharedRegistryDeleteDefault(left)
  return {
    label: `${plan.leftover!.noun}を削除する`,
    on: FAILED_KEEPS_PROJECT
      + (choosesRegistry ? `コンテナレジストリ『${left!.registryName}』を消すかは、次の確認で選べます。` : ''),
    off: `${plan.leftover!.noun}は削除されません。今後 Koto からは破棄できません。`,
    running: '削除しています…',
  }
}

/**
 * チェックがオンのときの 💾 の行のうち、**公開先の行のもの**（0.6.24 A-4。ダイアログが公開先ごとに1行出す）。
 * 保存場所を消す公開先（teardownRemovesStorage）の段ごとに、`{ target, note }` を、段の並びで返す。note が空の公開先は返さない。
 *  ・文は facts.placements（env.json の同意済み。全件）で作る（HANAMII と、行のある共用型。今のまま）。`keep` の付いた保存場所（消さずに残す）は、
 *    teardownDataNoteForAll が「残ります（消すまで月額が続きます）」と言う（確認と同じ作り手。消す保存場所のある回の文は変わらない）
 *  ・**残りの段（plan.leftover の 'sakura-apprun'）は返さない**。残りの段の行は leftoverStorageNoteLine が、記録の残り（facts.sharedLeftover.placements）で作る
 *    （両方で出すと「📦 さくらのAppRun:」を前に付けた行が env の保存場所で出てしまう）
 * `shownTeardown` は、いま画面が箱に出している段（既定は plan.teardown。破棄が済んだ段は外れている）。
 */
export function rowStorageNotesOf(
  plan: Pick<ProjectDeletePlan, 'teardown' | 'leftover'>, facts: Pick<ProjectDeleteFacts, 'placements'>,
  shownTeardown: readonly PublishTargetKind[] = plan.teardown,
): Array<{ target: PublishTargetKind; note: string }> {
  return shownTeardown
    .filter(t => teardownRemovesStorage(t) && !(t === 'sakura-apprun' && plan.leftover))
    .map(t => ({ target: t, note: teardownDataNoteForAll({ target: t, placements: facts.placements }) }))
    .filter(x => !!x.note)
}

/**
 * Vercel の案内の最後の文（「保存場所自体は…残ります。」）を**言わない**回か（0.6.24 A-9。真なら ManualTeardownNote の storageTornDown に渡す）。
 * 真になるのは次の**すべて**を満たすとき。それ以外（📡・チェックが外れている回・残りの段が無い回）は偽＝今の文のまま。
 *  ・チェックがオン（`=== true`。渡し忘れ・形違いは偽）
 *  ・残りの段（plan.leftover）があり、いま箱に出ている（shownTeardown に 'sakura-apprun' がある）
 *  ・その残りの段が**保存場所を破棄する**（記録の残りに、消す保存場所が1件以上ある）。仕様の文面は「チェックがオンかつ残りの段がある回」だが、残りがコンテナレジストリだけ・
 *    アプリだけの回は保存場所に触れず、保存場所は実際に残る。そこで「残ります」を消すと、月額が続くのに「残る」と言わなくなるので、安全側（言う側）に倒した。
 *    `keep` のある保存場所（同じデータを使うフォルダがいる・確かめられない）は消さずに残すので、消す保存場所に数えない（全部 `keep` なら「残ります」を言う）。
 */
export function vercelStorageTornDown(
  plan: Pick<ProjectDeletePlan, 'teardown' | 'leftover'>, facts: Pick<ProjectDeleteFacts, 'sharedLeftover'>, teardownOnDelete: boolean,
  shownTeardown: readonly PublishTargetKind[] = plan.teardown,
): boolean {
  if (teardownOnDelete !== true || !plan.leftover || !shownTeardown.includes('sakura-apprun') || !teardownRemovesStorage('sakura-apprun')) return false
  const placements: unknown = facts.sharedLeftover?.placements
  return Array.isArray(placements) && placements.some(p => !isKeptPlacement(p))
}

/**
 * チェックがオンのときの 💾 の行のうち、**残りの段（plan.leftover）のもの**（0.6.24 A-4）。残りの段が無い回・出す保存場所が無い回は空。
 *  ・公開先の名前は前に付けない（共用型の行は無い。呼び手が付けない）
 *  ・前の行（HANAMII。teardown に HANAMII の段があり、facts.placements が名指しした保存場所）と同じ保存場所は除く（同じ保存場所を2回言わない）。
 *    同じかは、keep の無い保存場所はバケット名で、keep のある保存場所は名前と prefix の組で比べる
 *  ・文は teardownDataNoteForAll({ target: 'sakura-apprun', placements: 残り }) で作る（確認の文と同じ作り手）
 * `shownTeardown` は、いま画面が箱に出している段（既定は plan.teardown）。HANAMII の破棄が済んで箱から外れた後は、HANAMII の行が無いので除かない。
 * 行のある共用型と HANAMII が並ぶ回（plan.leftover が無い）の2行は、今のまま（呼び手が facts.placements で作る）。
 */
export function leftoverStorageNoteLine(
  plan: Pick<ProjectDeletePlan, 'teardown' | 'leftover'>, facts: Pick<ProjectDeleteFacts, 'sharedLeftover' | 'placements'>,
  shownTeardown: readonly PublishTargetKind[] = plan.teardown,
): string {
  if (!plan.leftover || !shownTeardown.includes('sakura-apprun') || !teardownRemovesStorage('sakura-apprun')) return ''
  const left = facts.sharedLeftover
  if (!left) return ''
  const hanamiiLineShown = shownTeardown.includes('hanamii') && teardownRemovesStorage('hanamii')
  const namedBuckets = new Set(hanamiiLineShown ? facts.placements.map(p => p.bucket) : [])
  const namedPairs = new Set(hanamiiLineShown ? facts.placements.map(placementPairKey) : [])
  // 文は保存場所の名前（バケット）で言うので、同じバケットを別の prefix で持つ分は1つにまとめる（『A』『A』と並べない）。
  // 「消す」と「残す」（keep）は別の文になるので、同じバケットでも、消す側と残す側は別々に数える。
  // 名指しされたかは、消す側はバケット名で比べる（今のまま）。keep のある保存場所は名前と prefix の組で比べる
  // （同じバケットの別の prefix が keep のとき、HANAMII の行が言ったのは別の保存場所なので、「残ります」を落とさない）
  const unnamed = left.placements.filter(p => !(isKeptPlacement(p) ? namedPairs.has(placementPairKey(p)) : namedBuckets.has(p.bucket)))
  const rest = unnamed.filter((p, i, all) => all.findIndex(q => q.bucket === p.bucket && isKeptPlacement(q) === isKeptPlacement(p)) === i)
  return teardownDataNoteForAll({ target: 'sakura-apprun', placements: rest })
}

/**
 * チェックがオフのとき（破棄しないとき）の 💾 の行（0.6.24 A-4）。**state にだけある保存場所とレジストリを落とさない**。
 * 共用型の記録の残り（facts.sharedLeftover）があれば sharedLeftoverNote を言う。保存場所は、記録の全件（env.json の同意済み + state にだけあるもの）に、
 * 材料の facts.placements（env.json）を足して数える（どちらかにしか無い保存場所も言う）。同じ保存場所は名前の重複を除いて1回だけ言う。
 * 記録の残りが無い回は、今のまま facts.placements の文（remainingPlacementsNote）。何も残らない回は空。
 */
export function keptStorageNoteOf(facts: Pick<ProjectDeleteFacts, 'sharedLeftover' | 'placements'>): string {
  const left = facts.sharedLeftover
  if (left) {
    const have = new Set(left.placements.map(placementPairKey))
    const extra = facts.placements.filter(p => !have.has(placementPairKey(p)))
    return sharedLeftoverNote({ ...left, placements: [...left.placements, ...extra] })
  }
  return facts.placements.length > 0 ? remainingPlacementsNote(facts.placements) : ''
}

/**
 * 段を足さなかった残り（共用型の記録に残りがあるのに plan.leftover が無い回。保存場所が全部「消さずに残す」〔`keep`〕回・借り手のいるレジストリだけの回・
 * 覆う複製がある回）の、赤い箱の注意（leftoverNote）。文は sharedLeftoverNote の1つ（保存場所の `keep` は、理由つきで言う）。
 * `rowNoteShown` は、公開先の行の 💾（rowStorageNotesOf）が、いま箱に出ているか（チェックがオンで、1行以上ある）。出ているとき、その行が名指しした保存場所
 * （facts.placements）のうち `keep` のあるものは、ここで言い直さない（同じ保存場所を2回言わない。HANAMII の行がある回）。`keep` の無い保存場所・レジストリ・アプリの文は今のまま。
 * 名指しされたかは**名前と prefix の組**で比べる（同じバケットの別の prefix の保存場所が `keep` のとき、行が言ったのは別の prefix の保存場所なので、「残ります」を消さない）。
 */
export function unsteppedLeftoverNote(facts: Pick<ProjectDeleteFacts, 'sharedLeftover' | 'placements'>, rowNoteShown: boolean): string {
  const left = facts.sharedLeftover
  if (!left) return ''
  const named = new Set(rowNoteShown ? facts.placements.map(placementPairKey) : [])
  return sharedLeftoverNote({ ...left, placements: left.placements.filter(p => !(isKeptPlacement(p) && named.has(placementPairKey(p)))) }, { withKeep: true })
}

/**
 * 破棄が済まなかった回（stopped）の結果の尻（0.6.24 A-7）。**公開なしの回**は projectDeleteStoppedTailLeftover（後半を残りの呼び名で言う。R4-c）、それ以外は今のまま PROJECT_DELETE_STOPPED_TAIL。
 * 結果の欄（ProjectDeleteResults）は plan を持たず steps だけを受けるので、ここで steps から決める。
 * **公開なし**＝済んでいない step（failed・cancelled）が1つ以上あり、**そのすべてが残りの段**（teardownPublished が付ける leftover の印と名詞 label がある）のとき。
 *  ・HANAMII が済まなかった回（その step が failed・cancelled）は、公開が残っているので、公開の尻のまま。
 *  ・HANAMII が済んだあとに残りの段だけが済まなかった回（carried の HANAMII は done）は、公開が残っていないので、残りの尻。画面のチェックの文もこの回は
 *    「公開していない回」に読み替わる（読み直した材料から作り直すため）ので、尻とチェックの言い方が食い違わない。
 *  ・残りの段でも、アプリが残る回（名詞が null＝label が無い。公開の回）は、公開の尻のまま。
 *  ・済んでいない step が無い（チェックの値が真偽でないなど）は、公開の尻のまま（今の文を変えない）。
 * 尻の名詞は、済んでいない残りの段の呼び名（label）。残りの段は1つだけだが、複数あっても重ならないように「・」でつなぐ。
 */
export function projectDeleteStoppedTail(steps: readonly ProjectDeleteStep[]): string {
  const unfinished = steps.filter(s => s.kind === 'failed' || s.kind === 'cancelled')
  const unpublished = unfinished.length > 0 && unfinished.every(s => s.leftover === true && typeof s.label === 'string' && s.label !== '')
  if (!unpublished) return PROJECT_DELETE_STOPPED_TAIL
  return projectDeleteStoppedTailLeftover(Array.from(new Set(unfinished.map(s => s.label as string))).join('・'))
}

/** 「🗑 ゴミ箱に移動」を押したあとの段。check＝記録を読む・確認の答えを待つ（まだ何も破棄していない）／teardown＝破棄している／move＝フォルダを移している。 */
export type ProjectDeleteStage = 'check' | 'teardown' | 'move'

/**
 * 押したあと（busy）のボタンの文字。「公開を停止しています…」「削除しています…」は、確認で「破棄する」が選ばれたあと（teardown）にだけ言う。
 * 確認の前（check）は「確かめています…」。まだ何も破棄しておらず、利用者の同意も取っていない。
 */
export function projectDeleteBusyLabel(stage: ProjectDeleteStage, running: string): string {
  if (stage === 'teardown') return running
  return stage === 'move' ? 'ゴミ箱へ移しています…' : '確認しています…'
}

/**
 * フォルダをゴミ箱へ移し終えたときに出す知らせ（P-164）。窓は黙って閉じるので、済んだことを一言で言う。
 * 窓の本文（「Finderのゴミ箱から復元できます」）と同じ事実を言う。破棄の段があった回も無かった回も同じ文。
 */
export const PROJECT_TRASHED_NOTICE_TITLE = 'プロジェクトを削除しました'
export function projectTrashedNoticeBody(projectDir: string): string {
  return `「${projectDir.split('/').pop()}」をゴミ箱へ移しました。Finder のゴミ箱から戻せます。`
}
/** もうフォルダが無かった回の知らせの見出し。「プロジェクトを削除しました」とは言わない（何も移していない）。 */
export const PROJECT_ALREADY_GONE_NOTICE_TITLE = 'フォルダが見つかりませんでした'
/** もうフォルダが無かった回（一覧が古い。何も移していない）の知らせの本文。「ゴミ箱へ移しました」とは言わない（無いものをゴミ箱で探させない）。 */
export function projectAlreadyGoneNoticeBody(projectDir: string): string {
  return `「${projectDir.split('/').pop()}」は、ゴミ箱へ移していません。`
}
