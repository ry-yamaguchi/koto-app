// teardown/projectDeletePlan.ts — プロジェクトの削除で、フォルダをゴミ箱へ移してよいかの「判断」と、画面の文の定数（純関数）。
//
// 段階3A（3A-4a）。設計書: docs/teardown-unify-plan.md の 10.9.3。window・React・IPC に触らない（テストは偽物なしで呼べる）。
// Sidebar.tsx にあった DedicatedResourceIds・PUBLISH_RECORD_UNREADABLE_NOTE・remainingPlacementsNote と、止めるかの判断（projectDeleteBlockOf）を
// ここへ移した（Sidebar からは再エクスポートしない）。残りは、止める理由（projectDeleteBlockOf）・先に破棄する公開先の並び・
// 移してよいかの判断（projectDeleteVerdict）。ダイアログ（ProjectDeleteDialog）と走らせる関数（projectDelete.ts）は、この判断を呼ぶ。

import { PUBLISH_TARGET_LABEL, type PublishTargetKind } from '../publishStatus'
import type { RunningOpEntry } from '../projectMeta'
import { opWordFor } from '../../shared/opWord'
import type { TeardownView } from '../../shared/teardownResult'
import type { PlacementKeep } from '../../shared/twinFactsTypes'
import { isKeptPlacement } from '../../shared/keptDataNote'
import { dedicatedTeardownHasWork, dedicatedStorageLeftoverNames, dedicatedLeftoverAllKept, dedicatedMarksNotInSettings, storageLeftoverBlockText, bucketNamesText, teardownDataNoteForAll, teardownSupport, markRemovableOf } from '../../shared/teardownSupport'
import { BUCKET_MONTHLY_YEN, REGISTRY_MONTHLY_YEN, registryIsOnlyThisProjects, type RegistryOrigin } from '../../shared/cloudCost'
import { splitByTwins, twinFoldersOf, type RecordTwinsFacts, type TwinnedTarget } from './projectDeleteTwins'
import { sharedLeftoverGateOf } from './sharedLeftoverGate'
import { dedicatedKeptOf, type DedicatedKeptPlacement } from './projectDeleteDedicatedKept'
import type { TeardownWords } from './types'

/** apprunDedicated.state の記録のうち、止める判断に使う項目（shared/publishMeta.ts の ApprunDedicatedRecord の一部）。 */
export type DedicatedResourceIds = {
  applicationID?: string | null; clusterID?: string | null; asgID?: string | null; loadBalancerID?: string | null
  storageLeftoverBucket?: string | null
  /** 残っている保存場所の全件（段階3B-2・B=2）。無い旧い記録は `storageLeftoverBucket` の1件を言う。 */
  storageLeftoverBuckets?: readonly string[] | null
} | null | undefined

/** いま main が走らせている操作と公開先（projectMeta.ts の定義。projectDelete.ts は projectMeta を import しないので、ここから渡す）。 */
export type { RunningOpEntry }

/** いま main が走らせている操作の名前（RunningOpEntry の op）。 */
export type RunningOpName = RunningOpEntry['op']

/** 止める理由。null は止めない。 */
export type ProjectDeleteBlock =
  | null
  | { reason: 'running'; op: RunningOpName; target: RunningOpEntry['target'] }   // このプロジェクトの公開・破棄・作成が進んでいる。op は記録の語（文にするときは opWordFor を通す）
  | { reason: 'record-unreadable' }                            // 公開の記録（.sakuraide.json・state.json）を読めない。main もフォルダを移さずに断る
  | { reason: 'dedicated' }                                    // 専有型の公開の記録か、リソースの ID がある
  | { reason: 'dedicated-storage-leftover'; buckets: readonly string[]; notInSettings?: readonly string[]; recordRemovable?: true }   // 専有型の削除で、保存場所だけが残った（残っている全件の名前。notInSettings はそのうち設定に名前が見つからず Koto から削除できないもの。P-156）

/**
 * プロジェクトの削除を止める理由（規則は上から。最初に当たったものを返す）。
 *  0. 公開・破棄・作成が進んでいる → running（最優先。進んでいる間に「先に手順6で」と言わない）
 *  0.2. 公開の記録を読めない（recordUnreadable。`.sakuraide.json`・`state.json` の読み失敗・壊れ・形違い）→ record-unreadable。main の `fs:trashProject` も同じ順で断る
 *     （走っている操作 → 公開の記録 → 覆う複製の免除 → 専有型）。覆う複製の免除より前に置く＝免除があっても、記録が読めなければ止める
 *  0.5. 専有型の覆う複製がある（dedicatedTwinned。同じ親フォルダの別のフォルダが、自分の専有型の記録をすべて持つ。一部だけを持つ複製は数えない。R2-d）→ 止めない（1〜3 を見ない）。
 *     記録は覆う複製の側にも残り、そちらから削除できるので、このフォルダを移しても月額を止められなくなることはない（0.6.24 I-3。main の `fs:trashProject` も同じ「覆う」の判断。複製が見つからない行き止まりの H4 を解く）。
 *     覆う複製を調べられなかった回は、画面が false を渡す（外さない側）
 *  1. 専有型の ID（アプリ・クラスタ・ASG・LB）が残っている → dedicated（専有型の行があるかは問わない）
 *  2. 保存場所だけが残っている（storageLeftoverBuckets の全件。無ければ storageLeftoverBucket の1件）→ dedicated-storage-leftover
 *     （専有型の行があっても言い分ける。D1=1 で、保存場所だけ残った回は 📡 の行が残るため。段階3B-7・設計書 10.11.9 の D3）。
 *     ただし、その全部が「消さずに残す」保存場所（leftoverAllKept。shared/teardownSupport.ts の dedicatedLeftoverAllKept。複製と共有している・確かめられない）なら止めない。複製と共有している保存場所は、複製のフォルダのプロジェクトの削除から辿れる（実際の画面では確かめていない）。確かめられない保存場所は、辿れる複製があるとは限らない。main の `fs:trashProject` も同じ関数で通す
 *  3. publish.targets に専有型の行だけがあり、記録が空（幽霊の行）→ dedicated
 *  4. どれでもない → null
 * 専有型は、クラスタ・LB の記録がフォルダ（.sakura-cloud・.sakuraide.json）の中にしかなく、フォルダを移すと月額を Koto から止められなくなる。
 * 「公開を停止し削除する」のチェックの有無に関わらず止める（外すと破棄は呼ばれないため）。ID は publish.targets とは別の場所
 * （publish.apprunDedicated）にあるので、手順5でクラスタだけ作った回も見る。「何か残っているか」は dedicatedTeardownHasWork に任せ、
 * ここは理由の言い分けだけをする（判断を2つ持たない）。専有型の行だけがあり記録が空の回（幽霊の行）も止める。
 */
export function projectDeleteBlockOf(
  targets: readonly PublishTargetKind[], dedicated: DedicatedResourceIds, dedicatedTwinned: boolean, running?: RunningOpEntry | null, recordUnreadable?: boolean, leftoverAllKept?: boolean,
  notInSettings?: readonly string[], recordRemovable?: boolean, // 印のうち設定に名前が見つからないもの（`dedicatedMarksNotInSettings`。P-156）／設定に名前のある保存場所が無い回（手順6で「記録を外す」が出る。`=== true` だけ）
): ProjectDeleteBlock {
  if (running) return { reason: 'running', op: running.op, target: running.target }
  if (recordUnreadable === true) return { reason: 'record-unreadable' }
  if (dedicatedTwinned === true) return null // 覆う複製が記録を持つ（上の 0.5）。`=== true` なので、渡し忘れ・形違いは外さない
  const hasRow = targets.includes('sakura-apprun-dedicated')
  // 専有型の行も残りも無ければ止めない。行だけがあり記録が空の回（幽霊の行）は、下で dedicated になる。
  if (!hasRow && !dedicatedTeardownHasWork(dedicated)) return null
  const hasId = !!(dedicated?.applicationID || dedicated?.clusterID || dedicated?.asgID || dedicated?.loadBalancerID)
  const buckets = dedicatedStorageLeftoverNames(dedicated)
  // 保存場所だけが残った回だけ、言い分ける（行があっても）。形が読めない値（文字列でない）は、安全側（dedicated）に倒す。全部が残す保存場所の回は止めない（`=== true` だけ。渡し忘れ・形違いは外さない）。
  if (!hasId && buckets.length > 0) return leftoverAllKept === true ? null : { reason: 'dedicated-storage-leftover', buckets, ...(notInSettings && notInSettings.length > 0 ? { notInSettings } : {}), ...(recordRemovable === true ? { recordRemovable: true as const } : {}) }
  return { reason: 'dedicated' }
}

/** 止めたときの赤い文（先頭の「⚠️ 」は描く側が付ける）。 */
export function projectDeleteBlockNote(block: Exclude<ProjectDeleteBlock, null>): string {
  switch (block.reason) {
    case 'running':
      // 記録の op は共用型・HANAMII の破棄も専有型の削除も '削除'。画面の言葉は公開先で決める（破棄の流れの「破棄」と揃える。D3）
      return `${opWordFor(block.op, block.target)}が進んでいます。終わってから再度削除してください。`
    case 'record-unreadable':
      return `${PUBLISH_RECORD_UNREADABLE_NOTE}${PUBLISH_RECORD_UNREADABLE_FIX_NOTE}`
    case 'dedicated':
      return '専有型のリソースが残っているため、削除できません。'
        + '先に専有型タブの手順6「すべて削除する」で削除してください。'
        + 'ボタンが出ていないときは、📡 公開したもの一覧の「一覧から削除」で記録を消去してください。'
    case 'dedicated-storage-leftover': return storageLeftoverBlockText(block.buckets, block.notInSettings, block.recordRemovable === true)
  }
}

/**
 * 公開の記録（.sakuraide.json・.sakura-cloud/）を読めなかったときに、プロジェクト削除の確認へ出す注意。
 * 読めないまま移すと、公開が残っていても記録ごとフォルダが移り、あとから Koto では破棄できなくなる。main の `fs:trashProject` は、読めない記録
 * （`.sakuraide.json`〔R2-h〕・`.sakura-cloud/state.json`〔R3-d〕）のあるフォルダを移さずに断る。この文はそれに合わせて「削除できません」と言う（0.6.24 R3-g。
 * 以前は「移すと…破棄できなくなります」で、断らない前提の文だった）。読めた回（記録が無いだけの回を含む）には出さない。
 */
export const PUBLISH_RECORD_UNREADABLE_NOTE =
  '公開の記録（.sakuraide.json・.sakura-cloud/）を読めないため、削除できません。'

/** 止める文（PUBLISH_RECORD_UNREADABLE_NOTE）のすぐ後ろに続ける、直し方。ダイアログと結果欄の赤い文は、どちらも projectDeleteBlockNote でこの2つを続ける。記録は名前が「.」で始まるので、Finder では見えない（Koto のファイル一覧の 👁 で出せる）。 */
export const PUBLISH_RECORD_UNREADABLE_FIX_NOTE = 'プロジェクトを開き、ファイル一覧の 👁 で隠しファイルを表示して修正し、再度削除してください。'

/**
 * 共用型の記録（.sakura-cloud/）の問い合わせだけが失敗した回（facts.unconfirmed。行が無い回）の、弱い注意。止めない（利用者が直せない原因で止めると行き止まりになる）。
 * 「削除できません」とは言わない（main はこの回を断らない）。お金（月額が続きうる）と戻し方（ゴミ箱から戻せる）は削らない（掟5）。
 */
export const PUBLISH_RECORD_UNCONFIRMED_NOTE =
  '共用型の記録（.sakura-cloud/）を確認できませんでした。残っているものがあると、削除後は Koto から破棄できず、月額が続くことがあります。'

/**
 * プロジェクト削除で「公開を停止し削除する」を外したとき、保存場所が残ることを伝える文（W-22）。
 * 同じ保存場所を別のプレフィックスで2件持つと同じバケット名が2回並ぶので、名前は重複を除いて出す。
 * 金額は保存場所が2つ以上あるときだけ「1つにつき」と明記する（月額は**バケット単位**。合算すると同じ保存場所を2重に数えかねない）。
 * 保存場所の `keep`（消さずに残す理由）は見ない（チェックを外した回は、全部の保存場所が残る。理由の文は remainingPlacementsNoteWithKeep）。
 */
export function remainingPlacementsNote(placements: Array<{ bucket: string }>): string {
  const names = Array.from(new Set(placements.map(p => p.bucket)))
  const amount = names.length > 1 ? `1つにつき月額${BUCKET_MONTHLY_YEN}円・税込` : `月額${BUCKET_MONTHLY_YEN}円・税込`
  return `保存場所${bucketNamesText(names)}とデータは残ります。消すまで${amount}が続きます。`
}

/**
 * 段を足さない回（保存場所が全部「消さずに残す」など）に、保存場所が残ることを言う文。`keep` のある保存場所（同じデータを使うフォルダがいる・確かめられない）は、
 * 理由つきの文（確認・赤い箱の 💾・手順6の行と同じ作り手 teardownDataNoteForAll）で言い、`keep` の無い保存場所は remainingPlacementsNote と同じ文。
 * `keep` の無い入力の文は remainingPlacementsNote と1文字も変わらない。消す保存場所と残す保存場所が混ざるときは、消す側の文のあとに残す側の文を続ける。
 */
export function remainingPlacementsNoteWithKeep(placements: ReadonlyArray<{ bucket: string; keep?: PlacementKeep | null }>): string {
  const kept = placements.filter(p => isKeptPlacement(p))
  if (kept.length === 0) return remainingPlacementsNote([...placements])
  const rest = placements.filter(p => !isKeptPlacement(p))
  return (rest.length > 0 ? remainingPlacementsNote(rest) : '') + teardownDataNoteForAll({ target: 'sakura-apprun', placements: [...kept] })
}

/** プロジェクト削除で先に破棄する公開先の並び（共用型の破棄は HANAMII のデータも消すので、HANAMII が先）。専有型は入らない（止める側）。 */
export const PROJECT_DELETE_TEARDOWN_ORDER: readonly PublishTargetKind[] = ['hanamii', 'sakura-apprun']

/**
 * 共用型の公開先の行が無いのに、共用型の記録（cloud:teardownRecord）に消すものがあるときの、その中身。
 * registryOrigin・registryUsers は、レジストリが「このプロジェクトだけのもの」か（月額をこのプロジェクトの話として言ってよいか）の材料（sharedLeftoverNote が見る）。
 */
export type SharedLeftover = {
  /** 共用型の記録にある AppRun アプリの名前（行が無いのに記録にアプリが残る回。📡 の「一覧から削除」で行だけ外した回。0.6.24 A-1）。 */
  appNames: string[]
  registryName: string | null
  /** そのレジストリを、このプロジェクトのために Koto が作ったか（owned）・借りたか（adopted）・分からないか（unknown）。 */
  registryOrigin: RegistryOrigin
  /** 同じレジストリを使っている、ほかのプロジェクトの名前。 */
  registryUsers: readonly string[]
  /** `keep` があるものは、破棄がデータにも保存場所にも手を付けずに残す（`cloud:twinFacts` が読めた回だけ付く。読めなかった回は付けない）。 */
  placements: Array<{ bucket: string; prefix: string; shared: boolean; keep?: PlacementKeep }>
}

/**
 * 共用型の公開先の行があるとき、共用型の記録（cloud:teardownRecord）が言うコンテナレジストリ。記録にレジストリの名前が無ければ、このオブジェクトを作らない（null）。
 * origin は、このプロジェクトのために Koto が作ったか（owned）・借りたか（adopted）・分からないか（unknown）。users は同じレジストリを使っているほかのプロジェクト。
 */
export type SharedRegistry = { registryName: string; origin: RegistryOrigin; users: readonly string[] }

export type ProjectDeleteFacts = {
  targets: PublishTargetKind[]    // 旧い記録の公開先も含む。読めなければ、読めた分
  unreadable: boolean             // main が削除を断る原因で、公開の記録が読めなかった（.sakuraide.json・state.json の読み失敗・壊れ・形違い）。plan が record-unreadable で止める
  unconfirmed: boolean            // 公開の記録は読めたが、行が無い回に共用型の記録の問い合わせが失敗した（main は断らない）。止めず、PUBLISH_RECORD_UNCONFIRMED_NOTE だけを出す。unreadable とは同時に立たない
  dedicated: DedicatedResourceIds // apprunDedicated.state。読めなければ null
  /** 保存場所の全件。`keep` は SharedLeftover.placements と同じ（読めた回だけ付く）。 */
  placements: Array<{ bucket: string; prefix: string; shared: boolean; keep?: PlacementKeep }>
  placementsRead?: boolean        // 保存場所の設定を読めたか。読めない回は placements が [] でも「名前のある保存場所が無い」と言えない（止めの文が「記録を外せます」と案内しない。`=== true` だけ）
  running: RunningOpEntry | null  // いま main が走らせている操作と公開先（聞けなければ null）
  sharedLeftover: SharedLeftover | null // targets に 'sakura-apprun' が無いのに、共用型の記録に消すものがある
  /** targets に 'sakura-apprun' があるときの、共用型の記録のコンテナレジストリ。記録にレジストリが無い・記録を読めなかった・行が無い回は null。 */
  sharedRegistry: SharedRegistry | null
  /**
   * **覆う複製**（同じ親フォルダの別のフォルダで、自分の公開の記録をすべて持つもの。一部だけを持つ複製は入らない。R2-d）の名前を公開先ごとに（main の cloud:recordTwins。0.6.24 I-3）。**読めなかった回は null**。
   * null のときは、plan は何も外さない（破棄の対象に残し、専有型の止めも外さない）。main の破棄の骨が複製を見つけて断り、step が failed になってフォルダは移らない（安全側）。
   */
  twins: RecordTwinsFacts | null
}
export type ProjectDeletePlan = {
  block: ProjectDeleteBlock
  /** 先に破棄する公開先（並びは PROJECT_DELETE_TEARDOWN_ORDER）。覆う複製のある公開先は入らない（twinned）。 */
  teardown: PublishTargetKind[]
  /** 覆う複製があるので破棄しない公開先（破棄せずにフォルダだけ移す。0.6.24 K1）。専有型は、覆う複製があって止めを外した回だけ入る。 */
  twinned: TwinnedTarget[]
  /**
   * 共用型の行が無いのに、記録の残り（アプリ・保存場所・数えるレジストリ）があるので、'sakura-apprun' の段を足した回だけ付く（足さない回はキーごと無い。0.6.24 A-2）。
   * noun は残りの呼び名（sharedLeftoverNoun）。null は、アプリが残っている回（公開の回。チェックの文は公開の言い方のまま）。
   */
  leftover?: { noun: string | null }
  /** 専有型の保存場所が全部「消さずに残す」ため止めなかった回だけ付く（外さなかった回はキーごと無い）。残す保存場所（印の名前に当たる facts.placements の要素。`keep` 付き）。 */
  dedicatedKept?: DedicatedKeptPlacement[]
}

/**
 * 止める理由と、先に破棄する公開先を決める。teardown は targets のうち、Koto から破棄できる（'supported'）専有型でないもの。
 * **並びは targets の並びに依らない**（PROJECT_DELETE_TEARDOWN_ORDER の位置）。表に無い 'supported' の種類（将来の公開先）は末尾に残す
 * （落とさない。teardownPublished が「この画面からは破棄できません」を失敗に積むので、フォルダは移らない＝安全側）。
 * 手動の案内（Vercel・レンタルサーバ）は持たない（ManualTeardownNote が自分で決める）。
 * 覆う複製（同じ親フォルダの別のフォルダで、自分の公開の記録〔破棄で消すものの事実〕をすべて持つもの。一部だけを持つ複製は入らない。R2-d）がある公開先は teardown から外して
 * twinned に入れる（0.6.24 I-3・作者の決定 K1。プロジェクトの削除では、破棄せずフォルダだけ移す）。覆う複製を読めなかった回（facts.twins が null）は外さない。
 * **共用型の行が無いのに、記録の残りがある回は、'sakura-apprun' の段を足す**（0.6.24 A・作者の決定 A1・A2。sharedLeftoverStepOf の門）。足した回だけ plan.leftover が付く。
 */
export function planProjectDeleteTeardown(facts: ProjectDeleteFacts): ProjectDeletePlan {
  const eligible = facts.targets.filter(t => teardownSupport(t) === 'supported' && t !== 'sakura-apprun-dedicated')
  // 専有型は、覆う複製があれば止めを外す。破棄はしない（この画面は元々専有型を破棄しない）ので、止めを外した回だけ「破棄しません」を言う。
  const dedicatedFolders = twinFoldersOf(facts.twins, 'sakura-apprun-dedicated')
  const dedicatedTwinned = dedicatedFolders.length > 0
  const block = projectDeleteBlockOf(facts.targets, facts.dedicated, dedicatedTwinned, facts.running, facts.unreadable === true, dedicatedLeftoverAllKept(facts.dedicated, facts.placements), dedicatedMarksNotInSettings(facts.dedicated, facts.placements), markRemovableOf(facts.dedicated, facts.placements, facts.placementsRead === true))
  // 公開の記録を読めない回は、破棄する公開先も、複製の免除も持たない（main が断る回に、読めた分の公開先を先に破棄すると、公開先だけ消えてフォルダが残る）
  if (block !== null && block.reason === 'record-unreadable') return { block, teardown: [], twinned: [] }
  // 門: 残りの段を足すか（止める理由が無いときだけ。足す回の並びは、HANAMII の後ろ＝PROJECT_DELETE_TEARDOWN_ORDER の位置）
  const leftover = block === null ? sharedLeftoverStepOf(facts) : null
  const candidates: PublishTargetKind[] = leftover ? [...eligible, 'sakura-apprun'] : eligible
  const ordered = PROJECT_DELETE_TEARDOWN_ORDER.filter(t => candidates.includes(t))
  const rest = Array.from(new Set(candidates.filter(t => !PROJECT_DELETE_TEARDOWN_ORDER.includes(t))))
  // 覆う複製のある公開先は破棄しない（覆う複製のフォルダは同じ公開の記録をすべて持つ。main の破棄の骨は、より広い「重なる」で断る）。**複製を読めなかった回（twins が null）は外さない**（0.6.24 I-3）。
  const { teardown, twinned } = splitByTwins([...ordered, ...rest], facts.twins)
  if (dedicatedTwinned && (facts.targets.includes('sakura-apprun-dedicated') || dedicatedTeardownHasWork(facts.dedicated))) {
    twinned.push({ target: 'sakura-apprun-dedicated', folders: dedicatedFolders })
  }
  const dedicatedKept = dedicatedKeptOf(facts, dedicatedTwinned, block)
  return { block, teardown, twinned, ...(leftover ? { leftover } : {}), ...(dedicatedKept ? { dedicatedKept } : {}) }
}

// 門のうち、記録と同じ押しで済んだ段で決まる部分（sharedLeftoverGateOf）は sharedLeftoverGate.ts の1つ。開いたときの plan（下の sharedLeftoverStepOf）と、走らせる直前の
// かけ直し（projectDelete.ts の teardownPublished）が同じ関数を通る（掟10）。
export { sharedLeftoverGateOf, type SharedLeftoverGateOptions } from './sharedLeftoverGate'

/**
 * 門（0.6.24 A-2）: 共用型の公開先の行が無いのに、共用型の記録の残りを破棄する段（'sakura-apprun'）を足すか。足すなら残りの呼び名を返す。足さない回は null。
 * 足すのは、次の**すべて**を満たすとき（呼び手は block === null のときだけ呼ぶ）。
 *  ・公開の記録を読めている（facts.unreadable が true でない。0.6.24 R4-a）。読めない回は、main の fs:trashProject が（R2-h・R3-d）フォルダを移さずに断るので、
 *    段を足すと、断られる削除の途中で、元に戻せないデータとバケットだけを消す。足さなければ、ダイアログは「読めないため、削除できません」だけを言う（K3・R2-h と同じ向き）
 *  ・共用型の行が無い（targets に 'sakura-apprun' が無い）で、記録に残り（sharedLeftover）がある
 *  ・共用型が複製の対象ではない（覆う複製があれば、破棄せずにフォルダだけ移す。I-3 の twinned）
 *  ・記録の残りが sharedLeftoverGateOf の門を通る（アプリ・保存場所・数えるレジストリのどれかがある。配列でない形は足さない）
 * **不明な形は足す側に倒さない**（足さなければ、チェックを外した回と同じ「破棄せずに移す」になる。残りの文は赤い箱が出す）。
 */
function sharedLeftoverStepOf(facts: ProjectDeleteFacts): { noun: string | null } | null {
  if (facts.unreadable === true) return null
  const left = facts.sharedLeftover
  if (!left || facts.targets.includes('sakura-apprun')) return null
  if (twinFoldersOf(facts.twins, 'sakura-apprun').length > 0) return null
  return sharedLeftoverGateOf(left)
}

/**
 * 共用型の残りだけがあるときに、赤い箱へ出す文（止めない）。保存場所があれば remainingPlacementsNote、
 * レジストリがあればその名前を、この順に続ける。どちらも無い回は空（呼ばない）。
 *
 * レジストリの月額まで言うのは、そのレジストリが「このプロジェクトのために Koto が作った（owned）もので、ほかのプロジェクトが使っていない」ときだけ
 * （ownRegistryBillingNote と同じ判断。registryIsOnlyThisProjects）。借りたもの・作ったか分からないもの・ほかが使っているものは、
 * 残ることだけを言う（その月額は、このプロジェクトの話ではない、または分からない）。
 * `withKeep` が真のとき、保存場所の `keep`（消さずに残す理由）を言う（remainingPlacementsNoteWithKeep。段を足さない回の赤い箱の注意）。既定は keep を見ない
 * （チェックを外した回の1行〔keptStorageNoteOf〕は、全部の保存場所が残るので、今の文のまま）。
 */
export function sharedLeftoverNote(leftover: SharedLeftover, opts?: { withKeep?: boolean }): string {
  const registry = leftover.registryName
    ? `コンテナレジストリ『${leftover.registryName}』も残ります`
      + (registryIsOnlyThisProjects({ registryName: leftover.registryName, origin: leftover.registryOrigin, otherUsers: leftover.registryUsers.length })
        ? `。消すまで月額${REGISTRY_MONTHLY_YEN}円・税込が続きます。`
        : '。')
    : ''
  const storage = leftover.placements.length === 0 ? '' : opts?.withKeep === true ? remainingPlacementsNoteWithKeep(leftover.placements) : remainingPlacementsNote(leftover.placements)
  return storage + registry
}

/**
 * 「公開を停止し削除する」を外したとき、コンテナレジストリの月額が続くと言う文。言わないときは空。
 *
 * **言うのは、先に破棄する公開先に共用型があり、その記録のレジストリが「このプロジェクトのために Koto が作ったもの（owned）で、
 * ほかのプロジェクトが使っていない」ときだけ。** 次のときは、その月額はこのプロジェクトの話ではない、または分からないので言わない:
 *   ・記録にレジストリが無い（共用型の行だけがあり、.sakura-cloud が無いプロジェクトなど）／記録を読めなかった
 *   ・借りたもの（adopted）・作ったか分からないもの（unknown）
 *   ・Koto が作ったが、ほかのプロジェクトが使っているもの（このプロジェクトを破棄しなくても、使っているほうが続ける）
 * 行があるだけで言うと、レジストリの記録が無いプロジェクトにも「月額220円が続きます」と言ってしまう（0.6.22-rc.1 の実機）。
 * 判断は、確認の「コンテナレジストリも削除する」の既定オンと同じ関数（registryIsOnlyThisProjects。shared/cloudCost.ts）に通す（「このプロジェクトだけのレジストリ」を2つ書かない）。
 */
export function ownRegistryBillingNote(facts: Pick<ProjectDeleteFacts, 'sharedRegistry'>, teardown: readonly PublishTargetKind[]): string {
  const r = facts.sharedRegistry
  if (!r || !teardown.includes('sakura-apprun')) return ''
  if (!registryIsOnlyThisProjects({ registryName: r.registryName, origin: r.origin, otherUsers: r.users.length })) return ''
  return `コンテナレジストリの月額${REGISTRY_MONTHLY_YEN}円（税込）が、消すまで続きます。`
}

/**
 * 残りの段（plan.leftover の段＝共用型の行が無いのに、記録の残りを破棄する段。0.6.24 A-5）の step に付く印。残りの段でない step には付かない（キーごと無い）。
 * 結果の見出し・⚠️ の行・尻の出し分けが、これを見る（stepLabelOf・projectDeleteStoppedTail）。
 */
export type LeftoverStepMark = {
  /** 残りの段の step。 */
  leftover?: true
  /** 結果に出す呼び名（残りの名詞。「保存場所」など）。アプリが残る回（名詞が null）・残りの段でない step は付かず、公開先の名前（PUBLISH_TARGET_LABEL）で言う。 */
  label?: string
}

/** 公開先1つぶんの破棄の結果（teardownPublished が返す）。 */
export type ProjectDeleteStep = (
  | { target: PublishTargetKind; kind: 'done'; view: TeardownView; words: TeardownWords; shown?: ReadonlyArray<{ bucket: string; prefix: string }> } // shown＝この段が確認で見せた保存場所の組（結果の重なりを同じ prefix に限って除く材料。projectDeleteDedupe。無ければ「分からない」）
  | { target: PublishTargetKind; kind: 'nothingToDo'; message: string }
  | {
      target: PublishTargetKind; kind: 'failed'; line: string; view: TeardownView | null; words: TeardownWords | null
      /** この段が済んでいないので、あとの段を始めていない、という一文（「保存場所の破棄も始めていません」。HANAMII が済まなかった回。line の末尾と同じ文）。結果の部品（view）で出す回は line を描かないので、別に持つ。 */
      notStarted?: string
    }
  | { target: PublishTargetKind; kind: 'cancelled'; line: string }
) & LeftoverStepMark

/** step の呼び名。残りの段は名詞（label。保存場所など）、それ以外は公開先の名前。結果の見出しと、移す前の ⚠️ の行が使う。 */
export const stepLabelOf = (s: Pick<ProjectDeleteStep, 'target' | 'label'>): string =>
  typeof s.label === 'string' && s.label !== '' ? s.label : PUBLISH_TARGET_LABEL[s.target]

export type ProjectDeleteVerdict = { moveToTrash: boolean; hold: boolean }

const warningsOf = (s: ProjectDeleteStep): string[] =>
  s.kind === 'done' && Array.isArray(s.view?.warnings) ? s.view.warnings : []

/**
 * フォルダをゴミ箱へ移してよいか。**不明な形を、移す側に倒さない**。
 *  1. 止める理由がある → 移さない。
 *  2. チェックを外した、または破棄する公開先が無い → 移す（破棄せずに移す）。
 *  3. それ以外は、plan.teardown の各公開先に**ちょうど1つ**の step があり、その kind が done か nothingToDo のときだけ移す。
 *     step が無い（やめたあと・飛ばされた）・2つある・failed・cancelled・知らない kind・plan に無い公開先の step がある → 移さない。
 *  4. hold: 移すが、done の警告（残った保存場所・鍵の ⚠️）が1件以上ある → 見せてから、もう一度押してもらう。
 */
export function projectDeleteVerdict(plan: ProjectDeletePlan, teardownOnDelete: boolean, steps: readonly ProjectDeleteStep[]): ProjectDeleteVerdict {
  if (plan.block !== null) return { moveToTrash: false, hold: false }
  if (teardownOnDelete === false || plan.teardown.length === 0) return { moveToTrash: true, hold: false }
  const ok = (s: ProjectDeleteStep) => s.kind === 'done' || s.kind === 'nothingToDo'
  const allOk = steps.every(s => plan.teardown.includes(s.target) && ok(s))
    && plan.teardown.every(t => steps.filter(s => s.target === t).length === 1)
  return { moveToTrash: allOk, hold: allOk && steps.some(s => warningsOf(s).length > 0) }
}

/** 'failed'・'cancelled' の line（もとの failed[] と同じ文）。 */
export function failureLinesOf(steps: readonly ProjectDeleteStep[]): string[] {
  return steps.flatMap(s => (s.kind === 'failed' || s.kind === 'cancelled' ? [s.line] : []))
}

/** 'done' の warnings を `${呼び名}: ${警告}` にしたもの（もとの kept[] と同じ文。呼び名は stepLabelOf＝公開先の名前、残りの段は名詞）。 */
export function keptLinesOf(steps: readonly ProjectDeleteStep[]): string[] {
  return steps.flatMap(s => warningsOf(s).map(w => `${stepLabelOf(s)}: ${w}`))
}

/**
 * 破棄が済んだ公開先（done）を除いた並び。破棄のあとの画面が、開いたときの材料のままで「これから消す」と言い続けないために使う
 * （済んだ公開先は、箱の一覧にもチェックの説明にも出さない。結果の欄が済んだと言う）。
 */
export function withoutDoneTargets<T extends PublishTargetKind>(targets: readonly T[], steps: readonly ProjectDeleteStep[]): T[] {
  return targets.filter(t => !steps.some(s => s.target === t && s.kind === 'done'))
}

/**
 * 読み直した材料に、利用者がまだ見ていない注意（seen に無かったもの）が増えたか。増えたら、移す前に見せる（押し直しの経路が使う）。
 * 見るのは3つ。公開の記録が読めなくなったこと（unreadable）・共用型の記録を確かめられなくなったこと（unconfirmed）と、共用型の残り（sharedLeftover）の新しいアプリ・保存場所・レジストリ。
 * 同じ注意を見せたあとの押しでは、増えていない（seen が読み直した材料になる）ので、行き止まりにならない。
 * 公開先が増えた回は数えない（破棄の確認が、消すものを名指しで見せる）。
 * **共用型の残りの増えは、チェックが外れているときだけ数える**（0.6.24 A-6）。オンの回は、残りも破棄の段に入り、続く確認が名指しで見せる。
 * 外れている回は確認が出ないので、ここで見せないと、増えた保存場所・アプリを見せないまま移す。`teardownOnDelete === true` のときだけ数えない
 * （渡し忘れ・形違いは「外れている」側＝見せて止める側に倒す）。
 */
export function noticesAddedSince(seen: ProjectDeleteFacts, fresh: ProjectDeleteFacts, teardownOnDelete: boolean): boolean {
  if (fresh.unreadable && !seen.unreadable) return true
  if (fresh.unconfirmed === true && seen.unconfirmed !== true) return true
  if (teardownOnDelete === true) return false
  const now = fresh.sharedLeftover
  if (now === null) return false
  const before = seen.sharedLeftover
  if (before === null) return true
  const key = (p: { bucket: string; prefix: string }) => `${p.bucket}|${p.prefix}`
  const known = new Set(before.placements.map(key))
  const knownApps = new Set(before.appNames ?? [])
  return (now.registryName !== null && now.registryName !== before.registryName)
    || now.placements.some(p => !known.has(key(p)))
    || (now.appNames ?? []).some(n => !knownApps.has(n))
}

// ── 画面の文（もとの window.alert の文を、意味を変えずに移した。「OK を押すと」だけ「🗑 ゴミ箱に移動」を押すと、に言い換えた）──
export const PROJECT_DELETE_STOPPED_HEAD = '破棄を完了できなかったため、削除を中止しました。'
export const PROJECT_DELETE_STOPPED_TAIL =
  '削除すると、公開の記録も消え、Koto から破棄できなくなります。'
  + '【公開】から破棄するか、各サービスの管理画面で削除してください。'
// 公開していない回（plan.leftover の noun が文字列＝保存場所・コンテナレジストリの残りを破棄する段だけの回。projectDeleteCheckWords が同じ判断）の尻（0.6.24 A-7）。
// 結果の欄がどちらの尻を出すかの出し分けは ProjectDeleteResults.tsx（走らせる側の単位）。
// 後半は、残りの呼び名（step の label。「保存場所」「コンテナレジストリ」「保存場所・コンテナレジストリ」）で言う（0.6.24 R4-c。名詞が「保存場所」なら、これまでの文と1文字も同じ）。
// 前半「保存場所などの記録も消えて」は、名詞によらず今のまま。
export const projectDeleteStoppedTailLeftover = (noun: string): string =>
  '削除すると、保存場所などの記録も消え、Koto から破棄できなくなります。'
  + `再度「🗑 ゴミ箱に移動」を押してください。${noun}が無いことをコントロールパネルで確認したときだけ、チェックを外して削除できます。`
/** 名詞が「保存場所」の回の尻（projectDeleteStoppedTailLeftover('保存場所')。文書が引く文）。 */
export const PROJECT_DELETE_STOPPED_TAIL_LEFTOVER = projectDeleteStoppedTailLeftover('保存場所')
export const PROJECT_DELETE_REVIEW_HEAD = '破棄しましたが、残っているものがあります。'
// 残ったものの中心は、ほかのプロジェクトも使うので残した保存場所と、借りた・ほかも使うコンテナレジストリ。そのまま削除を勧めると、ほかのプロジェクトのデータが消える・アプリが止まる（消さないと決めた理由そのもの。
// 結果の警告〔shared/cloudCost.ts の remainingCostWarning・keptSharedRegistryNote〕も、これらには「後で消す場合は」と言わない）。
export const PROJECT_DELETE_REVIEW_TAIL =
  '「🗑 ゴミ箱に移動」を押すと、フォルダをゴミ箱へ移します。残ったものは各サービスの管理画面で削除できます。'
  + 'ほかのプロジェクトも使う保存場所・コンテナレジストリを削除すると、そのデータが消え、アプリが止まります。'
