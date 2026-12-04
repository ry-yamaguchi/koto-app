// teardownSupport.ts — 公開先ごとに「Koto から破棄できるか」を判定する（純粋ロジック）。
//
// ── なぜ一元化するのか（2026-08-09 Ryosuke の指摘）──────────────────────
// 破棄の導線を「公開」の各パネル以外にも増やす（📡 公開したもの一覧・プロジェクト削除時）。
// 公開先は5つあるが**破棄の口があるのは3つだけ**（AppRun 共用型・専有型・HANAMII）なので、置き場所ごとに判定を書くと
// 「押しても何も起きないボタン」がどこかに生まれる。判定はここ1箇所に置く。
//
// 破棄できない2つは、サービス側で消してもらうしかない。**消す方法を必ず添える**こと。
// 「できません」だけでは、月額課金が続くものを放置させることになる。

import type { PublishTargetKind } from '../renderer/publishStatus'
import type { PlacementKeep } from './twinFactsTypes'
import { moveFailureToDetail } from './failureDetail'
import { bucketsNotKept, isKeptPlacement, keptDataGroups, keptDataLine } from './keptDataNote'

/** Koto から破棄できるか。'manual' はサービス側で消してもらう。 */
export type TeardownSupport = 'supported' | 'manual'

/**
 * その公開先を Koto から破棄できるか。
 * - `sakura-apprun` … `cloud:teardown`（アプリ＋コンテナレジストリ）
 * - `sakura-apprun-dedicated` … `apprunDedicated:teardown`（アプリ → ロードバランサ → オートスケーリンググループ →
 *   クラスタ ＋ 保存場所の片づけ）。専有型タブの手順6「すべて削除する」と 📡 の 🗑 は**同じこの1つ**
 *   （2026-10-08 作者の決定。以前の「アプリだけ」の口は廃止した）
 * - `hanamii`       … `hanamii:teardown`（プロジェクト削除＋保存場所の片づけ。2026-09-25〜）
 * - `vercel` / `sakura-rental` … 破棄の実装が無い
 */
export function teardownSupport(target: PublishTargetKind): TeardownSupport {
  return target === 'sakura-apprun' || target === 'sakura-apprun-dedicated' || target === 'hanamii'
    ? 'supported'
    : 'manual'
}

/**
 * 専有型の「すべて削除」で、**記録に消すものがあるか**（純関数・2026-10-08 検分）。
 *
 * 資源の ID（アプリ・ロードバランサ・オートスケーリンググループ・クラスタ）が1つでもある、または前回の削除で
 * 保存場所だけが残った印（`storageLeftoverBucket`）がある、なら true。
 *
 * ── なぜ要るか（「幽霊の行」）────────────────────────────────────────────
 * 資源の記録は空なのに、公開の記録（📡 の行）だけが残っている行がありうる（記録が失われた・旧い版の名残）。
 * その行の 🗑 を「すべて削除」として通すと、`teardownFlow` は「記録がありません」で ok:true を返し、そのあとの
 * 保存場所の片づけが**走ってしまう**——消すものを名指しできないまま、プロジェクトの保存場所のデータ
 * （ほかの公開先が使っているものを含む）が消える。だから、**消すものが記録に無いなら保存場所には触れない**。
 * 判断はここの1つだけ。main の `apprunDedicated:teardown`（保存場所に触れるか）と、画面の共通の流れ（teardown/flow.ts の runTeardownFlow。
 * 破壊の確認を出すか）が同じこれを使う。手順6のボタンの出し分け（shouldShowTeardownButton）と同じ答えになることは
 * tests/dedicatedTeardownEntries.test.ts が固定する。
 */
export function dedicatedTeardownHasWork(record: {
  applicationID?: string | null
  loadBalancerID?: string | null
  asgID?: string | null
  clusterID?: string | null
  storageLeftoverBucket?: string | null
} | null | undefined): boolean {
  return !!(record?.applicationID || record?.loadBalancerID || record?.asgID || record?.clusterID || record?.storageLeftoverBucket)
}

/**
 * 保存場所の名前を、画面の文に並べる（『A』『B』。区切りは付けない）。Markdown 記法は使わない（掟5）。
 * 3つの公開先の削除の「残っています」の行（main）・確認が挙げる保存場所の名前・手順6の 🗄️ の行・プロジェクトの削除を止める文・
 * 残した保存場所の月額の警告が、同じこれを通る。**名前を『』で囲んで並べる整形は src にこの1つだけ**（tests/teardownSupport.test.ts が見張る。
 * 3B の検分まで、HANAMII・共用型の main は自分用の整形を持っていて、区切りを変えても専有型の試験しか落ちなかった）。
 */
export function bucketNamesText(names: readonly string[]): string {
  return names.map(b => `『${b}』`).join('')
}

/**
 * 専有型の記録が言う「保存場所だけが残った」名前の**全件**（0.6.22 段階3B-2・B=2）。
 *
 * `storageLeftoverBuckets`（全件）があればそれ。無ければ `storageLeftoverBucket`（先頭の1件。全件を書く前の旧い記録も、
 * 同じ回に両方を書く今の記録も、ここを通る）。同じ名前は1つ。文字列でない値・空の文字列は数えない（読めない値は「無い」に倒す）。
 *
 * 「消すものがあるか」（`dedicatedTeardownHasWork`）は `storageLeftoverBucket` の1件を見続ける——main は2つを必ず同時に書く
 * （先頭1件が `storageLeftoverBucket`）ので、判断は変わらない。名前を**言う**側（手順6の 🗄️ の行・プロジェクトの削除を止める文）だけが、
 * この関数で全件を言う。
 */
export function dedicatedStorageLeftoverNames(record: {
  storageLeftoverBucket?: string | null
  storageLeftoverBuckets?: readonly string[] | null
} | null | undefined): string[] {
  const listed: unknown = record?.storageLeftoverBuckets
  const many = Array.isArray(listed) ? listed.filter((b): b is string => typeof b === 'string' && b !== '') : []
  if (many.length > 0) return Array.from(new Set(many))
  const one: unknown = record?.storageLeftoverBucket
  return typeof one === 'string' && one !== '' ? [one] : []
}

/**
 * 専有型の記録が言う「残っている保存場所」が、**全部「消さずに残す」側か**（純関数）。プロジェクトの削除が止めるかを決める**唯一の判断**——
 * 画面（renderer/teardown/projectDeletePlan.ts の `projectDeleteBlockOf`）と main（ipc/fsTrash.ts の `trashProjectFs` の手順7）が、同じこれを通る。
 *
 * 真になるのは、次の**すべて**を満たすときだけ。
 *  ・記録に資源の ID（アプリ・クラスタ・オートスケーリンググループ・ロードバランサ）が1つも無い（1つでもあれば偽。月額が止まらない資源が残る）
 *  ・`dedicatedStorageLeftoverNames(record)` が1件以上（残っている保存場所の印がある）
 *  ・`bucketsNotKept(names, placements)` が空（印の名前それぞれについて、同じ名前の保存場所が `placements` に1件以上あり、その全部が `keep` を持つ）
 * 材料に無い名前・`keep` の無い保存場所が1件でもあれば偽。`placements` が配列でない・null・undefined は空として扱う（偽に倒れる）。
 * 形の読めない記録・読めない印も偽（止める側に倒す。名前は `dedicatedLeftoverMarkNames` の読み方で、複数形と単数の両方を数える）。
 * 残す保存場所のうち、複製のフォルダが同じ保存場所を使っているもの（`keep.risk` が `twin`）は、複製のフォルダの削除の画面から辿れる（実際の画面では確かめていない）。
 * 複製のフォルダの記録を読めないもの（`unread`）は、辿れる複製のフォルダがあるとは限らない。
 */
export function dedicatedLeftoverAllKept(
  record: {
    applicationID?: string | null
    loadBalancerID?: string | null
    asgID?: string | null
    clusterID?: string | null
    storageLeftoverBucket?: string | null
    storageLeftoverBuckets?: readonly string[] | null
  } | null | undefined,
  placements: ReadonlyArray<{ bucket?: unknown; keep?: unknown } | null | undefined> | null | undefined,
): boolean {
  if (record?.applicationID || record?.loadBalancerID || record?.asgID || record?.clusterID) return false
  const names = dedicatedLeftoverMarkNames(record)
  if (names === null || names.length === 0) return false
  return bucketsNotKept(names, Array.isArray(placements) ? placements : []).length === 0
}

/**
 * 専有型の記録の「残っている保存場所」の印を、複数形（`storageLeftoverBuckets`）と単数（`storageLeftoverBucket`）の**両方**から読んだ名前の全件（同じ名前は1つ）。
 * `dedicatedLeftoverAllKept` と、画面が「どの保存場所が残るか」を言う側（projectDeleteDedicatedKept.ts）が同じこれを通る。
 * ほかの2つは読み方が違う（`dedicatedTeardownHasWork` は単数だけ・`dedicatedStorageLeftoverNames` は複数形があれば複数形だけ）ので、
 * 2つが食い違う記録（手で直した・壊れた）では、片方にしか無い名前を見落とす。ここは両方を数える。
 * 形の読めない値（配列でない複数形・文字列でない要素・空の文字列の要素・文字列でない単数）が1つでもあれば null（呼び手は偽＝止める側に倒す）。
 * 値が無い（undefined・null）・空の文字列の単数は「無い」。
 */
export function dedicatedLeftoverMarkNames(record: {
  storageLeftoverBucket?: string | null
  storageLeftoverBuckets?: readonly string[] | null
} | null | undefined): string[] | null {
  const listed: unknown = record?.storageLeftoverBuckets
  const one: unknown = record?.storageLeftoverBucket
  if (listed !== undefined && listed !== null) {
    if (!Array.isArray(listed) || listed.some(b => typeof b !== 'string' || b === '')) return null
  }
  if (one !== undefined && one !== null && typeof one !== 'string') return null
  const all: string[] = [...(Array.isArray(listed) ? (listed as string[]) : []), ...(typeof one === 'string' && one !== '' ? [one] : [])]
  return Array.from(new Set(all))
}

/**
 * 破棄できない公開先について、どこで消せばよいかを伝える文。
 * 画面には素のテキストとして出るので、Markdown 記法は使わない（v0.2.98 の教訓）。
 *
 * `opts.storageTornDown`（0.6.24 A-9）: **真のときだけ**（`=== true`。渡し忘れ・形違いは偽＝今の文）、Vercel の最後の文
 * 「保存場所自体は…残ります。」を言わない。プロジェクトの削除で、保存場所を削除する回
 * （チェックがオンで、残りの段が保存場所を破棄する回）は、その文が事実と食い違うため。真かどうかの判断は画面側（projectDeleteWords.ts の
 * vercelStorageTornDown）が持ち、ここは文を出し分けるだけ。📡（PublishedListModal）は渡さない＝今のまま。
 */
export function manualTeardownGuide(target: PublishTargetKind, opts?: { storageTornDown?: boolean }): string {
  switch (target) {
    case 'vercel':
      // **鍵のことを落とさない**（2026-09-24 検分の指摘13）。2026-09-24 から、Vercel への公開は
      // さくらのオブジェクトストレージへ読み書きできる鍵（`koto-<名前>_vercel`）を1本発行する。
      // Vercel のプロジェクトを消しても鍵は残り、Koto 側には Vercel 向けの片づけの口が無いので、
      // **案内どおり片づけたのに、消したはずのアプリの鍵が生き続ける。**
      // Koto に鍵を無効にする画面はまだ無いので、**どこで消せるかを正直に書く**（無い導線を案内しない）。
      return 'Koto からは削除できません。'
        + '(1) Vercel のダッシュボードで、プロジェクトを削除。'
        + '(2) さくらのクラウドのコントロールパネルで、オブジェクトストレージのパーミッション「koto-<プロジェクト名>_vercel」を削除'
        + '（アクセスキーも無効になります）。'
        + (opts?.storageTornDown === true ? '' : '保存場所は残ります。')
    case 'sakura-rental':
      return 'Koto からは削除できません。ファイルマネージャか FTP で、'
        + 'アップロードしたファイルを削除してください。'
    default:
      return ''
  }
}

/**
 * 破棄したときに、保存場所のデータがどうなるかを伝える文（確認画面用）。
 *
 * ── なぜ別の文が要るのか（2026-08-14）────────────────────────────────
 * 破棄の確認画面は「アプリとレジストリを消します」としか言っていなかった。
 * だが永続データを使うプロジェクトでは、**利用者が入れたデータも消える**。
 * それを言わずに押させてはいけない。
 *
 * 実際に何が消えるかの判断は `src/shared/objectStorage.ts` の `teardownPlanFor`
 * が中身を一覧してから決める（ほかのプロジェクトや、利用者が自分で置いた
 * ファイルがあれば保存場所そのものは残す）。**ここはその約束を先に伝える**。
 *
 * 画面には素のテキストとして出るので、Markdown 記法は使わない（v0.2.98 の教訓）。
 */
export function teardownDataNote(placement: { bucket: string; prefix?: string; shared?: boolean } | null | undefined): string {
  if (!placement || typeof placement.bucket !== 'string' || placement.bucket.length === 0) return ''
  const head = `保存場所『${placement.bucket}』のデータも削除します。`
  const keep = 'ほかのプロジェクトのデータと自分で置いたファイルは残します。'
  return placement.shared === false
    ? `${head}${keep}残るものが無ければ、保存場所も削除します。`
    : `${head}${keep}ほかに使うプロジェクトが無ければ、保存場所も削除します。`
}

/**
 * その破棄が、**保存場所（バケット・プレフィックス・データ）まで片づけるか**
 * （2026-09-24 検分の指摘7 ／ 2026-09-25 検分で HANAMII を実物に合わせた）。
 *
 * ── なぜ要るか ────────────────────────────────────────────────────
 * 2026-10-08 より前、📡 公開したもの一覧の「🗑 破棄」は、専有型では**アプリだけ**を消す操作で、
 * 保存場所へは1件も要求を出さなかった。にもかかわらず確認画面が「保存場所のデータも削除します…
 * 保存場所そのものも削除して月額を止めます」と出していた時期がある（9/24 検分）。
 * **消えたと思って確認もしない＝いちばん気づけない形で、月額495円が残り続ける。**
 * 確認が言うことと実物がすることは、この関数の答えで揃える。
 *
 * ここに判断を1つだけ置き、📡 の確認も専有型手順6の確認も**同じ関数を通す**（掟10）。
 *
 * 公開先だけで決まる（入口の引数は無い）。0.6.22 段階3B-3 で、入口の範囲を言う `scope`（'list'＝📡 一覧の 🗑・'full'＝専有型の手順6）を
 * やめた。専有型は 2026-10-08 から、手順6も 📡 の 🗑 も同じ流れ（保存場所まで片づける）で、`'full'` を渡す入口は消えたため。
 *
 * ── ⚠️ ここが true でも、実物がそうしている保証にはならない（2026-09-25 検分）──────
 * 2026-09-25 まで HANAMII は**ここだけ true で、実物は保存場所へ1件も要求を出していなかった**
 * （`hanamii:teardown` は HANAMII のプロジェクトを消すだけだった）。確認画面が
 * 「保存場所そのものも削除して月額を止めます」と言い切るので利用者はコントロールパネルを
 * 見に行かず、**月額495円が止まらないまま、消したはずのアプリの鍵がバケットへ
 * 読み書きできるまま生き残っていた**——専有型で直したのとまったく同じ形。
 * いまは `hanamii:teardown` が共用型・専有型と同じ `teardownStorageForProject` を通る。
 *
 * **ここで true にする公開先は、実際に削除の要求を出すことを振る舞いのテストで固定してある**
 * （掟10「お金・破壊の歯止めは、振る舞いで固定する」）:
 *
 * - `sakura-apprun` … `cloud:teardown` → `teardownStorageForProject` ／ tests/sharedTeardownMeasure.test.ts
 * - `hanamii` … `hanamii:teardown` → `teardownStorageForProject` ／ tests/hanamiiStorageTeardown.test.ts
 * - `sakura-apprun-dedicated` … 手順6 と 📡 の 🗑 は同じ `apprunDedicated:teardown`
 *   ／ tests/apprunDedicatedStorageTeardown.test.ts・tests/dedicatedTeardownEntries.test.ts
 *
 * **新しい公開先をここで true にするときは、先に振る舞いのテストを書くこと。**
 */
export function teardownRemovesStorage(target: PublishTargetKind): boolean {
  // 保存場所まで片づけるのは、共用型 AppRun（cloud:teardown が teardownStorageForProject を通る）・
  // HANAMII（hanamii:teardown が teardownStorageForProject を通る）・専有型（2026-10-08 から、手順6と 📡 の 🗑 が同じ
  // apprunDedicated:teardown ＝ teardownProjectStorage を通る）。
  // **片づける側を書き下す。** `!== 'sakura-apprun-dedicated'` のような除外で書くと、
  // 破棄の口すら無い Vercel・レンタルサーバまで「片づけます」側に入り、
  // 公開先を足したときも黙って true に落ちる（掟10「名前の一覧は書き下す」）。
  return target === 'sakura-apprun' || target === 'hanamii' || target === 'sakura-apprun-dedicated'
}

/**
 * 破棄の進み具合（保存場所のデータを削除している間）。
 *
 * 専有型（ipc/apprunDedicatedTeardown.ts）と HANAMII（ipc/hanamiiTeardown.ts）の2か所が**同じ文**を出す。
 * 前は両方に同じ文字列を別々に書いていたので、片方だけ直すと双子が食い違った（0.6.21 の検分）。
 * 「保存場所を削除」と言うと、note が「保存場所は残します」と続く回（利用者のファイルが
 * あってバケットごと消さなかったとき）と矛盾するので、**消すのは「データ」**と言う。
 */
export const STORAGE_TEARDOWN_PROGRESS = '保存場所のデータを削除しています…'

/**
 * 保存場所が残ったとき、コントロールパネルで削除する前の確かめ（**保存場所ごと削除するよう、無条件に勧めない**）。
 *
 * 保存場所は、ほかのプロジェクトも使っていることがある（既定は共有の保存場所）。残ったのは、中身を一覧できなかった・途中で止まったなど、
 * Koto が中身を確かめていない回が多い。そこで「削除してください」とだけ言うと、利用者は保存場所ごと消し、ほかのプロジェクトのデータを
 * 失う（元に戻せない・2026-10-19 検分）。**保存場所が残ったとき、コントロールパネルでの削除を案内する文は、すべてこの1つを通る**
 * （共用型・HANAMII の失敗の message、結果の「直接削除することもできます」の文と赤い欄、片づけない公開先の確認）。
 */
export const STORAGE_CHECK_BEFORE_DELETE = 'ほかのプロジェクトも使っていないか確認してから削除してください。使っていると、そのデータも消えます。'

/** コントロールパネルでの削除を案内する文（行き先から言う版）。 */
export const STORAGE_PANEL_DELETE_GUIDE = `コントロールパネル（オブジェクトストレージ）で、${STORAGE_CHECK_BEFORE_DELETE}`

/** 「コントロールパネルから直接削除することもできます」の隣に添える版（保存場所が残ったものの一覧があるとき）。 */
export const STORAGE_LISTED_CHECK = `保存場所は、${STORAGE_CHECK_BEFORE_DELETE}`

/**
 * 保存場所1件の削除（またはデータだけの削除）が済んだことの1行。`note` は「保存場所は残します」などの続き。
 * `keptData` が true のときは、**データにも手を付けなかった**（同じ prefix を記録に持つ複製がいる）ので、「削除しました」とは言わない。
 * 共用型・HANAMII・専有型の破棄と、公開の apply の保存場所の削除が、同じこれを通る。
 */
export function storageTeardownDoneLine(bucket: string, note: string, keptData?: boolean, alreadyGone?: boolean): string {
  // すでに無かった回（G-7）は、データを削除していないので「削除しました」と言わない。note が「保存場所『X』は、すでにありませんでした」
  if (alreadyGone === true) return note
  return keptData === true
    ? `保存場所『${bucket}』のデータは残しました — ${note}`
    : `保存場所『${bucket}』のデータを削除しました — ${note}`
}

/** 💾 の文の材料になる保存場所1件。`keep` があれば、消さずに残す保存場所（確認・削除の画面・手順6の行が、同じ「残ります」の文で言う）。 */
export type DataNotePlacement = { bucket: string; prefix?: string; shared?: boolean; keep?: PlacementKeep | null }

/**
 * 消さずに残す保存場所（`keep` のあるもの）の「残ります」の文。**確認・削除の画面の赤い箱・手順6の行が同じこれを通る**（文は keptDataNote.ts の1つ）。
 * `monthly` が真なら括弧で月額が続くことを言う。確認は費用の行が1回だけ言うので偽にする。
 * 後ろに「コントロールパネルで削除する案内」は続けない（その案内は「消すと、そのプロジェクトのデータも消えます」と言い、
 * 別のフォルダが同じデータを使っているという理由の文と並ぶと食い違う）。
 */
function keptPlacementsNote(kept: readonly DataNotePlacement[], monthly: boolean): string {
  return keptDataGroups(kept).map(g => keptDataLine(bucketNamesText(g.buckets), g.reason, monthly)).join('')
}

/**
 * 破棄の確認画面に出す「保存場所はどうなるか」の一言（`teardownDataNote` の出し分け）。
 *
 * 片づけない破棄では、**残ることと、どこから消せるかを言う**。「言わない」では足りない——
 * 利用者は手順6の確認で見た文面を覚えていて、📡 からでも同じことが起きたと受け取る。
 *
 * `placement.keep` がある保存場所は、公開先によらず**「残ります」と言う**（消さない。理由は keptDataNote.ts の文）。
 * `keptMonthlyNote` は、その文に括弧の月額を付けるか（既定は付ける。確認は費用の行が言うので偽を渡す）。`keep` の無い保存場所の文は変わらない。
 */
export function teardownDataNoteFor(opts: {
  target: PublishTargetKind
  placement: DataNotePlacement | null | undefined
  keptMonthlyNote?: boolean
}): string {
  const p = opts.placement
  if (!p || typeof p.bucket !== 'string' || p.bucket.length === 0) return ''
  if (isKeptPlacement(p)) return keptPlacementsNote([p], opts.keptMonthlyNote !== false)
  if (teardownRemovesStorage(opts.target)) return teardownDataNote(p)
  return keptDataLine(bucketNamesText([p.bucket]), '', true)
    + STORAGE_LEFTOVER_GUIDE
}

/** 消す側（`keep` の無い保存場所だけ）の文。1件なら `teardownDataNoteFor` と同じ文、2件以上なら全件を名指しする1つの文。`list` は1件以上。 */
function removalNoteForAll(target: PublishTargetKind, list: readonly DataNotePlacement[]): string {
  if (list.length === 1) return teardownDataNoteFor({ target, placement: list[0] })
  const names = bucketNamesText(list.map(p => p.bucket))
  if (teardownRemovesStorage(target)) {
    return `保存場所${names}のデータも削除します。`
      + 'ほかのプロジェクトのデータと自分で置いたファイルは残します。'
      + 'ほかに使うプロジェクトが無ければ、保存場所も削除します。'
  }
  return keptDataLine(names, '', true)
    + STORAGE_LEFTOVER_GUIDE
}

/**
 * 破棄の確認画面に出す「保存場所はどうなるか」の一言を、**同意済みの保存場所の全件**で組み立てる
 * （2026-09-25 検分の指摘5）。
 *
 * ── なぜ全件なのか ────────────────────────────────────────────────
 * 破棄が消すのは、**確認で見せた（名前を挙げた）保存場所だけ**。見せていないものは消さず、残して `ok:false` で返す
 * （0.6.24 F。`teardownStorageForProject` の `shown`）。見せる側が名指しするのは、消してよい同意済みの保存場所の全件。
 * F の前は、`teardownStorageForProject` が `for (const placement of placements)` で同意済みの**全件**を
 * 片づけていた。ところが確認画面は `storage:placement` の `placement`（**先頭1件**）だけで
 * 文を組み立てていたので、env.json に保存場所が2件ある状態では
 * 「保存場所『A』…のデータも削除します」としか出ないまま、**名前が一度も出なかった『B』と
 * その中のデータまで消えた**。元に戻せない削除を、名指ししないまま実行させてはいけない
 * （掟10「お金・破壊の歯止め」）。**確認で見せるものと、実際に消すものを一致させる**（いまは main も、見せたものだけを消す）。
 *
 * 1件のときは `teardownDataNoteFor` とまったく同じ文を返す（文言を二重管理しない）。
 * `keep` のある保存場所は消す側の文に入れず、「残ります」の文を続ける（消すものと残すものが混ざる回は、消す側の文のあとに残す側の文）。
 * `keep` の無い保存場所だけの回の文は、1文字も変わらない。`keptMonthlyNote` は `teardownDataNoteFor` と同じ。
 * 画面には素のテキストとして出るので、Markdown 記法は使わない（v0.2.98 の教訓）。
 */
export function teardownDataNoteForAll(opts: {
  target: PublishTargetKind
  placements: DataNotePlacement[] | null | undefined
  keptMonthlyNote?: boolean
}): string {
  const list = (opts.placements ?? []).filter(p => p && typeof p.bucket === 'string' && p.bucket.length > 0)
  if (list.length === 0) return ''
  const kept = list.filter(p => isKeptPlacement(p))
  if (kept.length === 0) return removalNoteForAll(opts.target, list)
  const rest = list.filter(p => !isKeptPlacement(p))
  return (rest.length > 0 ? removalNoteForAll(opts.target, rest) : '') + keptPlacementsNote(kept, opts.keptMonthlyNote !== false)
}

/**
 * 片づけない破棄で「どこから消せるか」を添える。
 *
 * 前は公開先を見て、専有型にだけ「専有型タブの手順6から」と案内していた。専有型の破棄は
 * 2026-10-08 から（どの入口でも）保存場所まで片づけるので、この枝へ来る公開先は専有型ではなくなった。
 * 来るのは破棄の口が別にある公開先だけ＝**無い導線（専有型の手順6）を案内しない**。
 */
const STORAGE_LEFTOVER_GUIDE = STORAGE_PANEL_DELETE_GUIDE


// ── 専有型で、保存場所だけが残った記録の削除を、確認の前に断る文（P-156）─────────────────────────
// 画面（確認の前の断り）と main（押したあとの断り）が同じ文を言う。作り手は下の4つ。

/** 同意済みの名前のある保存場所の名前（同じ名前は1つ）。形の読めない要素・空の名前は数えない。 */
export function namedBucketsOf(placements: ReadonlyArray<{ bucket?: unknown } | null | undefined> | null | undefined): Set<string> {
  const out = new Set<string>()
  for (const p of Array.isArray(placements) ? placements : []) {
    const b = p?.bucket
    if (typeof b === 'string' && b !== '') out.add(b)
  }
  return out
}

/** 設定に名前のある保存場所が1件も無いか（「記録を外す」確認が出る回の判断。画面の3か所〔確認・手順6の 🗄️ の行・プロジェクトの削除の止め〕が同じこれを通る）。 */
export function noNamedBuckets(placements: ReadonlyArray<{ bucket?: unknown } | null | undefined> | null | undefined): boolean {
  return namedBucketsOf(placements).size === 0
}

/**
 * 専有型の記録の保存場所の印のうち、プロジェクトの設定（.sakura-cloud/env.json）の保存場所に名前が無いもの（名前の突き合わせは `bucketsNotKept` と同じ形）。
 * Koto が消せるのは設定にある保存場所だけで、印は、前回残した保存場所に辿る唯一の手がかり。設定に無い印は、下ろさず残し、消せないと伝える（P-156）。
 * 画面（確認の前の断り・手順6の 🗄️ の行・プロジェクトの削除の止め）と main（印を下ろす所）が同じこれを通る。
 */
export function dedicatedMarksNotInSettings(
  record: { storageLeftoverBucket?: string | null; storageLeftoverBuckets?: readonly string[] | null } | null | undefined,
  placements: ReadonlyArray<{ bucket?: unknown } | null | undefined> | null | undefined,
): string[] {
  const named = namedBucketsOf(placements)
  return dedicatedStorageLeftoverNames(record).filter(n => !named.has(n))
}

/**
 * 「記録を外せる回か」の**唯一の判断**（P-156 の出口）。手順6の 🗄️ の行・プロジェクトの削除の止め・main の結果の文・「記録を外す」確認を出す側の4か所が、同じこれを通る。
 * 真になるのは、次の**すべて**のとき: 記録に資源の ID（アプリ・LB・ASG・クラスタ）が1つも無い／印が読める形で1件以上ある（`dedicatedLeftoverMarkNames` が null でない。
 * 複数形が配列でない・文字列でない要素などの読めない形は偽）／設定の保存場所を読めた（`placementsRead`）／設定に名前のある保存場所が0件（`noNamedBuckets`）。
 * 言い切れない回（読めない・形が違う）は偽に倒す。
 */
export function markRemovableOf(
  record: {
    applicationID?: string | null
    loadBalancerID?: string | null
    asgID?: string | null
    clusterID?: string | null
    storageLeftoverBucket?: string | null
    storageLeftoverBuckets?: readonly string[] | null
  } | null | undefined,
  placements: ReadonlyArray<{ bucket?: unknown } | null | undefined> | null | undefined,
  placementsRead: boolean,
): boolean {
  if (placementsRead !== true) return false
  if (record?.applicationID || record?.loadBalancerID || record?.asgID || record?.clusterID) return false
  const names = dedicatedLeftoverMarkNames(record)
  return names !== null && names.length > 0 && noNamedBuckets(placements)
}

/** 「削除していません」の前に置く対象。名前が分からない回も「保存場所は」と言う（省くと、消えている公開先のものまで削除していないと読める）。 */
const deletedObjectText = (names: readonly string[] | undefined): string => (names && names.length > 0 ? `保存場所${bucketNamesText(names)}は` : '保存場所は')

/** 保存場所の設定を読めなかったため、保存場所を削除していない。`shown` は詳細つきの失敗の文（詳細は最後の1行へ移る）。`names` は印の名前（分かるとき）。 */
export function storageSettingsUnreadableText(shown: string, names?: readonly string[]): string {
  return moveFailureToDetail(shown, `保存場所の設定を読めないため、${deletedObjectText(names)}削除していません。残っていると月額が続くため、コントロールパネルで確認してください。`)
}

/** 保存場所の設定を問い合わせられなかったため、保存場所を削除していない。「もう一度」では直らない原因（口が無い・答えの形が違う）があるので、確かめる場所を案内する。 */
export function storageSettingsCallFailedText(shown: string, names?: readonly string[]): string {
  return moveFailureToDetail(shown, `保存場所の設定を確認できなかったため、${deletedObjectText(names)}削除していません。残っていると月額が続くため、コントロールパネルで確認してください。`)
}

/** 公開の記録の、前回の削除で残った保存場所の記録が、読めない形（確認で名前を挙げて、記録の印と突き合わせられない）のとき。保存場所を削除していない。`names` は読める名前（あれば）。
 * `verb` は、その流れの言葉（専有型は「削除」、HANAMII は「破棄」。1回の流れの中で名前を変えない）。 */
export function storageMarksUnreadableText(names?: readonly string[], verb: '削除' | '破棄' = '削除'): string {
  const what = names && names.length > 0 ? `保存場所${bucketNamesText(names)}` : '保存場所'
  return `前回の${verb}で残った${what}の記録を読めないため、保存場所は削除していません。`
    + '残っていると月額が続くため、コントロールパネルで確認してください。'
}

/** 設定に無い印の保存場所を、Koto から削除できないと伝える文の本体（結果・手順6の 🗄️ の行・プロジェクトの削除の止めが、同じ言い方にそろえる）。 */
function markNotInSettingsBody(names: readonly string[]): string {
  return `保存場所${bucketNamesText(names)}は設定（.sakura-cloud/env.json）に無いため、Koto から削除できません。`
    + '残っていると月額が続きます。コントロールパネルで確認してください。'
}

/**
 * 前回の削除で残った保存場所の印があるが、このプロジェクトの設定に名前のある保存場所が無い（または、その名前が無い）。
 * Koto は消せず、印を下ろしもしない（印が、その保存場所に辿る唯一の手がかりのため）。さくら側に残っているかは確かめていない。
 */
export function storageMarkNotInSettingsText(names: readonly string[], recordRemovable = false): string {
  // 設定に名前のある保存場所がもう無い回（`recordRemovable`）は、次に手順6か 📡 の 🗑 を押すと「記録を外す」確認が出る（結果は両方に出るので、ボタンの名前は言わない）。そうでない回だけ、表示と止めが「このまま残る」。
  const tail = recordRemovable === true
    ? '再度削除すると、記録を消去できます。'
    : '消しても、手順6の表示は残り、プロジェクトは削除できません。'
  return `前回の削除で残った${markNotInSettingsBody(names)}${tail}`
}

// ── 記録を外す（P-156 の出口。作者の決定 2026-11-28 案1）──────────────────────────────────────────────
// 資源の ID が無く、設定（.sakura-cloud/env.json）に名前のある保存場所が1件も無い回（C）は、断る代わりに「記録を外す」確認を出す。
// 記録を外しても保存場所は削除しない（さくら側に残っているかは確かめていない）。確認・結果・手順6の 🗄️ の行・プロジェクトの削除の止めが、同じこの事実の文を通る。

/** 設定に名前が無い印の事実（確認・手順6の 🗄️ の行・プロジェクトの削除の止めが言う前半）。`lead` は文頭に付ける言葉（無ければ空）。 */
export function markAbsentFact(names: readonly string[], lead = ''): string {
  return `${lead}保存場所${bucketNamesText(names)}は設定（.sakura-cloud/env.json）に無いため、Koto から削除できません。`
    + '残っていると月額が続きます。'
}

/** 「記録を外します」の確認の、先頭の段落。 */
export function storageMarkRemovalNote(names: readonly string[]): string {
  return markAbsentFact(names, '前回の削除で残った')
    + '「💰 費用と上限」の「↻ 調べる」かコントロールパネルで確認してください。'
}

/** 「記録を外します」の確認の、最後の問い。名前が複数なら「これらの保存場所」。 */
export function storageMarkRemovalQuestion(names: readonly string[]): string {
  return '記録を消去すると、Koto に保存場所の名前が出なくなります。'
}

/** 記録を外した回の、起きたことの1行。残っていれば月額が続くことと、確かめて消す場所を言う（記録を外したあと、Koto が名前を出す最後の文）。 */
export function storageMarkRemovedLine(names: readonly string[]): string {
  return `保存場所${bucketNamesText(names)}の記録を消去しました。残っていると月額が続くため、コントロールパネルで確認してください。`
}

/** 記録を外した回で、記録に保存場所の鍵の ID が残っているときの1行。鍵は無効にしていない・記録からも外していない。 */
export function storageMarkKeyLeftLine(): string {
  return '⚠️ アクセスキーは無効にしていません。コントロールパネルのオブジェクトストレージの権限で確認してください。'
}

/** 確認で名前を挙げた印と、記録がいまの印が食い違う回（名前が無い・形が違う・食い違う）。何も外さない。見出し（記録を外せませんでした）の言い直しはしない。 */
export const STORAGE_MARK_REMOVAL_CHANGED_TEXT = '確認後に記録が変わりました。やり直してください。'

/** 「保存場所を削除します」の確認のあとで、設定から保存場所が消えて「記録を外す」の道へ入った回（確認で記録の印を見せていない）。何も外さない・何も消さない。 */
export const STORAGE_SETTINGS_CHANGED_AFTER_CONFIRM_TEXT = '確認後に設定が変わったため、削除していません。やり直してください。'

/** 記録を外せなかった回。保存場所の削除についても、書けなかった原因についても言い切らない。見出し（記録を外せませんでした）の言い直しはしない。 */
export function storageMarkRemovalFailedText(_names: readonly string[]): string {
  return '記録を書き換えられませんでした。フォルダの書き込み権限を確認し、やり直してください。'
}

/** 手順6の 🗄️ の行（設定に名前のある保存場所が1件も無い回）。押すと「記録を外す」確認が出る。 */
export function storageMarkRemovableNote(names: readonly string[]): string {
  return markAbsentFact(names) + 'コントロールパネルで確認してから「すべて削除する」を押すと、記録を消去できます。'
}

/** 手順6の 🗄️ の行（設定に無い印の保存場所）。「もう一度押すと削除します」とは言わない（押しても断られる）。 */
export function storageMarkUndeletableNote(names: readonly string[]): string {
  return `${markNotInSettingsBody(names)}消しても、この表示は残ります。`
}

/**
 * プロジェクトの削除の止めの文（保存場所だけが残った回）。設定に名前が見つからない分（`notInSettings`）は、手順6の削除を押しても断られるので、手順6へ案内せず、
 * コントロールパネルで確かめる案内にする。残りの分（設定にある）は、手順6で削除する案内（今までの文）。
 */
export function storageLeftoverBlockText(buckets: readonly string[], notInSettings?: readonly string[], recordRemovable?: boolean): string {
  const unlisted = notInSettings ?? []
  const rest = buckets.filter(b => !unlisted.includes(b))
  // 設定に名前のある保存場所が1件も無い回（`recordRemovable`）は、手順6の「記録を外す」で止めを外せる。
  if (unlisted.length > 0 && rest.length === 0 && recordRemovable === true) {
    return markAbsentFact(unlisted, '前回の削除で残った')
      + 'コントロールパネルで確認してから、専有型タブの手順6「すべて削除する」で記録を消去すると、プロジェクトを削除できます。'
  }
  const head = unlisted.length > 0
    ? `${markNotInSettingsBody(unlisted)}消しても、プロジェクトは削除できません。`
    : ''
  if (unlisted.length > 0 && rest.length === 0) return head
  return head + `保存場所${bucketNamesText(rest)}が残っています。月額が続くため、専有型タブの手順6で削除し、再度プロジェクトを削除してください。`
}
