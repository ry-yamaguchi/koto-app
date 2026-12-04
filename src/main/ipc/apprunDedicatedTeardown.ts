// apprunDedicatedTeardown.ts — 専有型の削除（apprunDedicated:teardown）。ipc/apprunDedicated.ts（接続・作成・公開・状態）から切り出した
// （設計書 docs/teardown-unify-plan.md 10.11.4。0.6.22 段階3B-1）。
//
// ── 呼び形 ───────────────────────────────────────────────────────────────────
//   apprunDedicated:teardown (projectDir, { token, secret }, { confirmed, shownPlacements })
// 順序は共通の骨（cloud/teardownShell.ts の runTeardownShell）が持つ: projectDir → 確認の印 → 認証の形 → 鍵（同時に1つだけ）→ run → 記録の片づけ。
// 断った回（確認の印が無い・projectDir が無い・キーが空・別の操作が走っている）は、さくらへも保存場所へも1本も要求を出さず、処理の記録も作らない
// （以前は鍵を取ってから teardownFlow の中で確認の印を断っていたので、印の無い呼び出しでも「削除」の記録が1件できた）。
//
// ── ここが持つもの（run の中身）────────────────────────────────────────────────
//   ・破棄の前の記録を先に読む（消すものが記録にあったか。保存場所に触れてよいかの材料）
//   ・teardownFlow（アプリ → LB → ASG → クラスタ。本体は cloud/apprunDedicatedApply.ts のまま変えない）
//   ・計算資源が消し切れたら、保存場所も片づける（teardownProjectStorage。手順と守りは cloud/storageTeardown.ts の1つ）。消すのは、**確認で見せた保存場所（名前と prefix の組）だけ**
//     （`shownPlacements`。絞るのは storageForTarget.ts の teardownStorageForProject の1か所で、ここでは選ばない・残りも数え直さない。0.6.24 F。値が無い・形が違えば1件も消さない）
// 公開の記録（📡 の行）を消すかは規則 shouldForgetPublishRecord の1つ（保存場所まで片づいた回のうち、何かを消した回だけ。何も消さなかった keptOnly の回は残す。D1=1）で、消すのは骨の1か所。画面は消さない。
//
// 認証情報は renderer から引数で受け取るだけで、main には保存しない（掟4・方式B）。
// electron に依存するのは ipcMain だけ。
import { ipcMain } from 'electron'
import { teardownFlow, shouldForgetPublishRecord, type TeardownFlowResult } from '../cloud/apprunDedicatedApply'
import type { CloudCredentials } from '../cloud/auth'
import { storagePlacementsOf, storageProjectNameOf, teardownStorageForProject, forgetDeletedBuckets, keptBucketReasonFields } from '../cloud/storageForTarget'
import { keyWarningLines } from '../cloud/storageTeardown'
import { recordTwinsFs } from '../cloud/recordTwins'
import { runTeardownShell, type TeardownShellSpec } from '../cloud/teardownShell'
import { readApprunDedicatedFs, writeApprunDedicatedRecordFs, forgetPublishTargetFs } from '../publishMetaFs'
import { STAGE, UNMEASURED, type StageMark } from '../../shared/stageTiming'
// 失敗の原文は日本語の文＋詳細にする（詳細は文の最後の1行。あとに続く文があるときは wrapFailureText で詳細を最後へ移す）
import { failureText } from '../../shared/failureText'
import { wrapFailureText } from '../../shared/failureDetail'
// 消すものが記録に無い（幽霊の行）なら、保存場所には触れない。判断は shared の1つ（画面の確認もこれを使う）。
import {
  dedicatedTeardownHasWork, dedicatedStorageLeftoverNames, storageSettingsUnreadableText, storageMarkNotInSettingsText, dedicatedMarksNotInSettings, dedicatedLeftoverMarkNames,
  storageMarkRemovedLine, storageMarkRemovalFailedText, storageMarkKeyLeftLine, markRemovableOf, STORAGE_MARK_REMOVAL_CHANGED_TEXT, STORAGE_SETTINGS_CHANGED_AFTER_CONFIRM_TEXT, STORAGE_TEARDOWN_PROGRESS, storageTeardownDoneLine,
} from '../../shared/teardownSupport'
import { keyRevokeGuide } from '../../shared/storageKeys'
import { keptOnlyField, readKeptOnly } from '../../shared/keptOnly'
import { isCreds, recordedZone } from './apprunDedicatedCommon'
import { dedicatedRegistryResultLine, type DedicatedRegistryFacts } from '../../shared/dedicatedRegistryNote'
import { readDedicatedRegistryFactsFs } from '../cloud/dedicatedRegistryFacts'

/**
 * 計算資源を消し終えた回に、レジストリが残り月額が続くことを、結果の最後の警告の行（⚠️）で言う。専有型の削除はレジストリに触れない。
 * 保存場所の段が失敗した回も言う（計算資源は消えている）。計算資源を消していない回（保存場所だけの押し直し・記録の消去）は、何も足さない。
 * 文は shared/dedicatedRegistryNote.ts の1つ。結果の見出しが「すべて削除しました」と言わないよう、`keptRegistry` を立てる（文を足した回だけ）。
 */
function withKeptRegistry(result: TeardownFlowResult, computeRemoved: boolean, registry: DedicatedRegistryFacts): TeardownFlowResult {
  const line = dedicatedRegistryResultLine({ computeRemoved, registry })
  return line === null ? result : { ...result, executed: [...result.executed, line], keptRegistry: true }
}

/**
 * 印を書けなかった回に、結果へ足す知らせ（双子の HANAMII の withLeftoverMark と同じ役目）。印が無いと、行は残っても押し直しの 🗑 が
 * 「記録にありません」で止まり、月額が続く保存場所に辿れない。**押し直せるとは言わない**（押し直しの成否が、書けなかった印に懸かっているため）。
 */
const MARK_FAILED_WARNING = '⚠️ 残っている保存場所を記録できませんでした。'
  + 'コントロールパネル（オブジェクトストレージ）で確認し、削除してください。'
/** 印を下ろせなかった回の知らせ。保存場所はもう残っていないのに、プロジェクトの削除が「保存場所だけが残っています」で止まり続ける。もう一度実行すれば下りる。 */
const CLEAR_FAILED_WARNING = '⚠️ 保存場所は残っていませんが、「保存場所が残っている」という記録を消せませんでした。'
  + 'フォルダの書き込み権限を確認し、再度削除してください。'

/**
 * 残っている保存場所の名前（全件）を、記録に印として書く（押し直したとき・名前を言う画面が読む）。
 * `storageLeftoverBucket` は先頭の1件（「消すものがあるか」の判断と旧い記録の読みが見続ける）、`storageLeftoverBuckets` は全件。
 * **必ず同じ回に両方を書く**（片方だけだと、🗄️ の行とプロジェクトの削除を止める文が、残っていない保存場所の名前を言い続ける）。
 * 返り値は、書けなかったときに結果へ足す知らせの行（書けたら空）。
 */
function markStorageLeftover(projectDir: string, remaining: readonly string[]): string[] {
  return writeApprunDedicatedRecordFs(projectDir, { storageLeftoverBucket: remaining[0] ?? null, storageLeftoverBuckets: [...remaining] })
    ? [] : [MARK_FAILED_WARNING]
}

/** 印を下ろす（もう残っていない）。2つを必ず一緒に。返り値は、下ろせなかったときの知らせの行（下ろせたら空）。 */
function clearStorageLeftover(projectDir: string): string[] {
  return writeApprunDedicatedRecordFs(projectDir, { storageLeftoverBucket: null, storageLeftoverBuckets: null })
    ? [] : [CLEAR_FAILED_WARNING]
}

/**
 * 「記録を外す」（P-156 の出口）。資源の ID が無く、設定に名前のある保存場所が1件も無い回に、印（記録）だけを外す。保存場所は削除しない・要求は1本も出さない。
 * 外してよいのは、画面が確認で名前を挙げた印（`shown`）が、記録の印（`dedicatedLeftoverMarkNames`。複数形と単数の両方）と**全部一致する**ときだけ（掟10。
 * 名前が無い・配列でない・文字列でない要素・空・食い違いは外さない）。結果は、何も消さなかった回（keptOnly）の形。
 */
function removeMarksOnly(projectDir: string, done: TeardownFlowResult, shown: unknown, shownKeyPresent: boolean): TeardownFlowResult {
  // 「記録を外す」の確認を出していない回（ふつうの「保存場所を削除します」の確認のあとで、設定から保存場所が消えた）は、記録の印を見せていないので外さない。
  // markRemoval は立てない（記録を外す操作の失敗ではない）。印・行・記録はそのまま、要求は0本。
  if (!shownKeyPresent) return { ...done, ok: false, appDeleted: false, message: STORAGE_SETTINGS_CHANGED_AFTER_CONFIRM_TEXT }
  const recorded = dedicatedLeftoverMarkNames(readApprunDedicatedFs(projectDir))
  const shownNames = Array.isArray(shown) && shown.length > 0 && shown.every(n => typeof n === 'string' && n !== '') ? Array.from(new Set(shown as string[])) : null
  const same = !!recorded && !!shownNames && recorded.length > 0 && recorded.length === shownNames.length && shownNames.every(n => recorded.includes(n))
  if (!same || !recorded) return { ...done, ok: false, appDeleted: false, markRemoval: true, message: STORAGE_MARK_REMOVAL_CHANGED_TEXT }
  // 2つを必ず一緒に（`clearStorageLeftover` と同じ書き方。片方だけだと、🗄️ の行とプロジェクトの削除の止めが、外した名前を言い続ける）
  if (!writeApprunDedicatedRecordFs(projectDir, { storageLeftoverBucket: null, storageLeftoverBuckets: null })) {
    return { ...done, ok: false, appDeleted: false, markRemoval: true, message: storageMarkRemovalFailedText(recorded) }
  }
  // 何も削除していない（keptOnly の形）。見出しは「⚠️ 削除していません」。「✅ すべて削除しました」にしない。
  // 印を外したあとは、押し直すものも辿る手がかりも無いので、📡 の行は外す（`markRemoved`。shouldForgetPublishRecord が keptOnly より先に読む）。
  // 保存場所の鍵の ID は外さない（無効にもしない）ので、記録にあれば結果で名指しする。
  const keyLeft = readApprunDedicatedFs(projectDir).storagePermissionId ? [storageMarkKeyLeftLine()] : []
  return { ...done, ok: true, appDeleted: false, executed: [storageMarkRemovedLine(recorded), ...keyLeft], keptOnly: true, markRemoved: true }
}

/**
 * いま設定（env.json）に名前のある保存場所が1件も無いか（＝次に手順6を押すと「記録を外す」確認が出るか）。読めなければ偽（言い切らない）。
 * 結果の文が「このまま残ります」と「手順6をもう一度押すと記録を外せます」を言い分けるのに使う。
 */
function recordRemovableNow(projectDir: string): boolean {
  // 判断は shared の markRemovableOf の1つ（画面の 🗄️ の行・止め・確認と同じ）。設定を読めなければ偽。
  try { return markRemovableOf(readApprunDedicatedFs(projectDir), storagePlacementsOf(projectDir), true) } catch { return false }
}

/**
 * 手順6「すべて削除する」の最後に、**保存場所も片づける**（2026-09-24 Ryosuke 決定「(1)は案2・
 * 一貫性が重要」＝共用型と同じにする）。
 *
 * ── なぜ手順6の最後なのか ────────────────────────────────────────────────
 * アプリ→LB→ASG→クラスタが消えてからにする。先に鍵とデータを消すと、**まだ動いている
 * アプリが 403 で落ちる**（2026-08-14 に共用型で実際に起きた形）。逆に、保存場所が
 * 片づかないことを理由に計算資源の削除を止めると、**月額の課金だけが残る**——だから
 * 計算資源を先に消し切り、保存場所はそのあとで片づける。
 *
 * ── ここに判断を書かないこと（掟10）──────────────────────────────────
 * 「一覧できなければ中止する」「バケットごと消してよいか（teardownPlanFor）」「鍵は
 * バケットのあと」は、すべて cloud/storageTeardown.ts の1つに集めてある。ここは
 * 「記録から鍵のIDを読んで渡し、結果を画面の言葉に直す」だけ。
 *
 * **📡 公開したもの一覧の「🗑 削除」も、手順6と同じこの道（apprunDedicated:teardown）を通る**
 * （2026-10-08 作者の決定: アプリだけを消す専用の口は廃止した）。だから、どちらの入口から押しても同じ。
 */
async function teardownProjectStorage(
  auth: CloudCredentials, projectDir: string, res: TeardownFlowResult,
  progress: (msg: string, extra?: { stage?: string }) => void,
  onStage: (stage: string, mark?: StageMark) => void,
  shown: unknown,
  /** 画面が「記録を外す」確認で名前を挙げた印（`opts.shownLeftoverMarks`）。形は信用しない（読むのは `removeMarksOnly` の中）。 */
  shownLeftoverMarks: unknown,
  /** 運ばれた opts に `shownLeftoverMarks` のキーがあったか（値の形は問わない）。無い回は、記録を外す確認を出していない。 */
  shownKeyPresent: boolean,
  /** 破棄の前の記録に、計算資源（アプリ・LB・ASG・クラスタ）の ID があったか。あれば、この回は計算資源を消している（`keptOnly` を付けない）。 */
  hadCompute: boolean,
): Promise<TeardownFlowResult> {
  // ここへ来た時点で計算資源は消し切れている（呼び出し側が res.ok のときだけ呼ぶ）。
  // 以降どう転んでも、**アプリは消えた**という事実は落とさない（検分の指摘4・9・13）。
  // 計算資源に何もしなかった回（保存場所だけが残った記録の押し直し）の message は、teardownFlow の「記録がありません（このプロジェクトでは
  // 何も作られていません）。」。保存場所を削除した事実の隣でそう言わない（結果欄は message が空でなければ枠を出す）。
  const done: TeardownFlowResult = { ...res, appDeleted: true, ...(res.executed.length === 0 ? { message: '' } : {}) }
  // ── env.json が壊れていても、計算資源の削除結果を例外で捨てない（検分の指摘12・14・15）───
  // storagePlacementsOf → loadCloudSpec は、JSON として読めない env.json でも、読めてもスペックの検証に通らない env.json でも throw する
  // （確認画面の storage:placement と同じ読み方・2026-10-08。検証に通らないものを「保存場所を使っていない」と読まない）。
  // IPC ハンドラにも withProjectLock にも catch が無いため、そのまま renderer まで飛び、画面は
  // 「⚠️ 削除できませんでした」＋空の executed に落とす——**全部消せているのに**。
  let placements: ReturnType<typeof storagePlacementsOf>
  try {
    placements = storagePlacementsOf(projectDir)
  } catch (e: any) {
    return {
      ...done, ok: false,
      // 双子の HANAMII（ipc/hanamii.ts）と同じ形にそろえる: 月額が続くことと、どこで確かめて消すか（2026-10-08 検分2巡目）
      message: storageSettingsUnreadableText(failureText(e, { readOnly: true }), dedicatedStorageLeftoverNames(readApprunDedicatedFs(projectDir))),
    }
  }
  const record = readApprunDedicatedFs(projectDir)
  // 前回の破棄でバケットが残っていた印（1件・全件のどちらか）。立っていれば、片づいたときに下ろす。
  const hadMark = dedicatedStorageLeftoverNames(record).length > 0
  // 保存場所を使っていないプロジェクトでは、何も言わない・何も呼ばない。
  // 印のうち、設定（env.json）に名前が無いもの（P-156）。印は、前回残した保存場所に辿る唯一の手がかり。下ろすと Koto が見失い、さくら側に残っていれば月額が続く。
  // 残っているかは確かめていない＝下ろさず、消せないと伝える（ok:false にして、📡 の行も残す）。設定にある分だけを片づけ、印はその分だけ下ろす。
  const unlisted = dedicatedMarksNotInSettings(record, placements)
  if (placements.length === 0) {
    // 計算資源を消していない回（保存場所の印だけが残った記録。設定に名前のある保存場所が1件も無い）は、保存場所を削除しない。画面が「記録を外す」確認で名前を挙げた印と、
    // 記録の印が全部一致するときだけ、印（記録）を外す。名前が無い・形が違う・食い違う回は、何も外さない（確認のあとで記録が変わった）。保存場所にもクラウドにも要求を出さない。
    if (hadMark && !hadCompute) return removeMarksOnly(projectDir, done, shownLeftoverMarks, shownKeyPresent)
    // 計算資源を消した回でも、印は下ろさない（同じ理由）。計算資源は消えたので、結果の executed と appDeleted はそのまま、保存場所のことだけを断る。
    return hadMark ? { ...done, ok: false, message: storageMarkNotInSettingsText(unlisted, recordRemovableNow(projectDir)) } : done
  }
  // 鍵を無効にできなかった行に添える案内の名前は、**何も消す前に**読んでおく。バケットごと消すと forgetDeletedBuckets が
  // env.json を書き換えるので、あとで読み直すと名前を失いうる（HANAMII の hanamiiTeardown.ts と同じ）。読めなければ null（投げない）。
  const keyGuide = keyRevokeGuide(storageProjectNameOf(projectDir), 'apprun-dedicated')
  // 同意済みの保存場所の全件（同じ名前は1つ）。途中で止まったとき、残りを全件名指しするのに使う。
  const allBuckets = Array.from(new Set(placements.map(p => p.bucket)))
  // 記録が無い（2026-09-23 より前に公開した）ときは null＝**鍵の無効化だけ飛ばして片づけは続ける**。
  const permissionId = record.storagePermissionId ?? null
  // 残る印（設定に無いもの）を、残りの印の書き込みへ足す（書き換えで失わない）。同じ名前は1つ。
  const withUnlisted = (names: readonly string[]): string[] => Array.from(new Set([...names, ...unlisted]))
  // 保存場所の段（2026-10-07）: 文はこれまでどおり。段の内部名だけを添えて渡す。
  progress(STORAGE_TEARDOWN_PROGRESS, { stage: STAGE.teardownStorage })
  let st: Awaited<ReturnType<typeof teardownStorageForProject>>
  try {
    // 鍵は記録の1件だけでなく、**この公開先の名前の鍵を全部**無効にする（検分の指摘6）。
    // 手順6の時点でこのプロジェクトの専有型は全部消えている＝現役の鍵は存在しないので、
    // storageKeys.ts の「現役が分からないときは消さない」規則とは矛盾しない。
    // 消すのは、確認で見せた保存場所（名前と prefix の組）だけ。見せていないものは main が消さず、残りに数える（0.6.24 F）。
    // キーごと渡す（画面が運ばなかった・形が違う値なら「見せていない」扱いで、1件も消さない）。
    st = await teardownStorageForProject({ creds: auth, projectDir, permissionId, sweepKeysFor: 'apprun-dedicated', shown })
  } catch (e: any) {
    // 片づいたものが分からない（投げたので done を持たない）ので、全件が残っている側に倒す。名前の印も全件で書く
    // （書かないと、行を残しても押し直しの 🗑 が資源の ID も印も無い記録を読んで「記録にありません」で止まる）。
    const markWarning = markStorageLeftover(projectDir, withUnlisted(allBuckets))
    return {
      ...done, ok: false, executed: [...done.executed, ...markWarning],
      message: wrapFailureText(failureText(e), t => `保存場所を削除できませんでした。${t}`),
      remaining: { ...res.remaining, storageBucket: allBuckets[0] },
      remainingBuckets: allBuckets,
    }
  }
  if (st.reason === 'none') return unlisted.length > 0 ? { ...done, ok: false, message: storageMarkNotInSettingsText(unlisted, recordRemovableNow(projectDir)) } : done
  // 鍵の片づけなどで警告が出た（⚠️ の行になる）ときは、ふつうに片づいた回の測定ではない＝時間は結果に載せるが保存しない（2026-10-07 検分）。
  if (st.warnings.length > 0) onStage(STAGE.teardownStorage, UNMEASURED)
  // バケットごとは消さなかった保存場所（残れば月額も続く）。executed の1行だけでは警告にならないので、事実として返す。
  const keptBuckets = st.done.filter(b => !b.deletedBucket).map(b => b.bucket)
  // 残した理由（ほかのプロジェクトも使っている／利用者のファイルがある）も、事実として返す。警告が「後で消す場合は削除して」と言ってよいかを決める（共用型・HANAMII と同じ keptBucketReasonFields）。
  const kept: Pick<TeardownFlowResult, 'keptBucketName' | 'keptBucketNames' | 'keptBucketsUsedByOthers' | 'keptBucketsWithOwnFiles'> =
    keptBuckets.length > 0 ? { keptBucketName: keptBuckets[0], keptBucketNames: keptBuckets, ...keptBucketReasonFields(st.done) } : {}
  const executed = [
    ...res.executed,
    ...st.done.map(b => storageTeardownDoneLine(b.bucket, b.note, b.keptData, b.alreadyGone)),
    // 鍵を無効にできなかった警告には、どこで何を削除すればよいかを添える（共用型・HANAMII と同じ。警告の文そのものは変えない）。
    ...keyWarningLines(st.warnings, keyGuide),
  ]
  // **バケットごと消したものは、env.json の記録からも外す**（検分の指摘3・8）。
  // 残すと画面は「用意済み」のまま、次の手順8の公開が**消えたバケット宛ての鍵**を渡して成功扱いになる。
  const deletedBuckets = st.done.filter(b => b.deletedBucket).map(b => b.bucket)
  if (deletedBuckets.length > 0 && !forgetDeletedBuckets(projectDir, deletedBuckets)) {
    // 外せなかったら**黙らない**。記録が残ったままだと、画面は保存場所を「用意済み」として
    // 出し続け、次の手順8の公開が消えたバケット宛ての鍵を渡して「成功」してしまう。
    executed.push('⚠️ 設定に保存場所の記録が残っています。公開前に「保存場所を用意する」をやり直してください。')
  }
  if (!st.ok) {
    // 計算資源は消えている（＝そのぶんの課金は止まった）が、保存場所は残った。**黙らない。**
    // (1)残っているバケット名を一覧に出す（指摘5） (2)記録に印を残して手順6・📡 の 🗑 を押し直せるようにする（指摘1）。
    // **残りは全件名指しする**（0.6.22 段階3B-2）。止まった1件だけだと、後ろにある保存場所（丸ごと残っている）の月額が黙って続く。
    // 数え直さない（以前は placements.slice(st.done.length)。見せたものだけを回すので、片づいた件数では位置が合わない）:
    // 止まった1件・後ろの未着手・確認で見せていなくて飛ばした分は、`teardownStorageForProject` が重ならない並びで返す（先頭は止まった1件＝st.remainingBucket）。
    const remainingBuckets = st.remainingBuckets
    executed.push(...markStorageLeftover(projectDir, withUnlisted(remainingBuckets)))
    // 止まるまでに記録の鍵を無効にできていれば、記録から外す（共用型と同じ。押し直しで同じ鍵へもう一度要求を出さない）。
    // 外せなくても害は無い（押し直しの deletePermission は 404 を成功と読む）ので、ここでは言わない。
    if (permissionId && st.permissionRevoked) writeApprunDedicatedRecordFs(projectDir, { storagePermissionId: null })
    return {
      ...done, ok: false, executed, ...kept,
      message: st.message,
      remaining: { ...res.remaining, storageBucket: st.remainingBucket },
      remainingBuckets,
      ...(st.skippedBuckets ? { skippedBuckets: st.skippedBuckets } : {}), // 確認で見せていなくて飛ばした分（共用型と同じ形。0.6.24 R1-d）
    }
  }
  // 計算資源を消していない回で、保存場所を全部データごと残したなら、何も消していない（共用型と同じ shared の1つで判断する）
  const keptOnly = keptOnlyField({ ok: true, removedApp: hadCompute, removedRegistry: false, storage: st.done })
  // 鍵を実際に無効にできた（`permissionRevoked`）ときだけ、記録から外す。消せていないのに記録を消すと、
  // **どこにも辿れない鍵**が保存場所へ届き続ける。複製（かもしれない）回は無効にしていないので、記録に残る（0.6.24 R1-c）。
  // 何も消さなかった回（keptOnly）は「保存場所が残っている」印を下ろさない。保存場所は残っているので、下ろすと次の押しが「破棄するものはありません」になる。
  const patch = {
    ...(permissionId && st.permissionRevoked ? { storagePermissionId: null } : {}),
    ...(readKeptOnly(keptOnly) ? {} : { storageLeftoverBucket: unlisted[0] ?? null, storageLeftoverBuckets: unlisted.length > 0 ? unlisted : null }),
  }
  const cleared = Object.keys(patch).length === 0 || writeApprunDedicatedRecordFs(projectDir, patch)
  // 下ろせず、印が残ったまま「すべて削除しました」と出ると、プロジェクトの削除が「保存場所だけが残っています」で止まり続ける。
  // 印が元から無い回・印を下ろさない回（keptOnly。保存場所は残っている）は、言わない（残っていない印・下ろしていない印を言い違えない）。
  if (!cleared && hadMark && !readKeptOnly(keptOnly)) executed.push(CLEAR_FAILED_WARNING)
  // 設定に無い印が残る回は、片づけた分は伝えたうえで、残りは消せないと断る（確かめていないので、消えたとは言わない）。
  if (unlisted.length > 0) return { ...done, ok: false, executed, ...kept, ...keptOnly, message: storageMarkNotInSettingsText(unlisted, recordRemovableNow(projectDir)) }
  return { ...done, executed, ...kept, ...keptOnly }
}


// ── 骨に載せる ──────────────────────────────────────────────────────────────────

/**
 * 専有型の破棄を骨に載せる定義。
 *
 * 公開の記録を消す規則は shouldForgetPublishRecord の1つ（「破棄の前に行があった」かつ「保存場所まで片づいた（ok）」かつ「何も消さなかった回（keptOnly）ではない」）。
 * 保存場所だけ残った回と、何も消さなかった回は行を残す＝📡 の行の「🗑 削除」を押し直せる（D1=1）。
 */
export const DEDICATED_TEARDOWN_SHELL: TeardownShellSpec<CloudCredentials, TeardownFlowResult> = {
  target: 'sakura-apprun-dedicated',
  handler: 'apprunDedicated:teardown',
  parseAuth: a => (isCreds(a) ? a : null),
  authMissingMessage: 'さくらのクラウドのAPIキーが未登録です。「認証情報」で登録してください。',
  secretsOf: a => [a.token, a.secret],
  // **`zoneOf: recordedZone` と関数を値で渡さない**。main は CommonJS へ変換されるので、循環した require で undefined のまま
  // 受け取ると、ゾーンが黙って記録されなくなる（apprunDedicatedCommon.ts 冒頭。tests/dedicatedTeardownShell.test.ts の C-7 が振る舞いで固定する）。
  zoneOf: dir => recordedZone(dir),
  twinsOf: dir => recordTwinsFs(dir, 'sakura-apprun-dedicated'), // 同じクラスタ・ASG・LB・アプリケーションの ID を持つ複製があれば断る（0.6.24 I-2。関数を値で渡さない理由は上の zoneOf と同じ）
  async run(ctx) {
    const { projectDir, auth, progress, onStage } = ctx
    // 破棄の前の記録を**先に**読む。アプリを消すと記録の applicationID も外れるため、あとからは「何があったか」が分からない。
    // 消すものが記録にあったか（dedicatedTeardownHasWork）が、保存場所に触れてよいかの材料。
    // 公開記録（📡 の行）があったかは骨が先に読む（hadPublishRecord）。
    const before = readApprunDedicatedFs(projectDir)
    // 計算資源の ID があったか（保存場所だけが残った印は数えない）。無ければ、この回は計算資源を消していない
    const hadCompute = dedicatedTeardownHasWork({ ...before, storageLeftoverBucket: null })
    // レジストリの事実も、消す前に読む（読むだけ。確認と同じ読み口 readDedicatedRegistryFactsFs）。
    const registry = readDedicatedRegistryFactsFs(projectDir)
    // 歯止め（掟10）: 「記録を外す」の確認（Koto からは何も削除しないと言った確認）の印 `shownLeftoverMarks` が付いた回に、記録が計算資源の ID を持っていたら、
    // 要求を1本も出さずに断る。確認のあとで別の窓の手順が進んで記録が変わった回に、その確認のままクラスタなどを消さない。
    const rawOpts = ctx.opts && typeof ctx.opts === 'object' ? ctx.opts as Record<string, unknown> : {}
    if (hadCompute && 'shownLeftoverMarks' in rawOpts) return { ok: false, executed: [], message: STORAGE_MARK_REMOVAL_CHANGED_TEXT, remaining: {}, markRemoval: true }
    // 確認の印は骨が見た（true だけが通る）。teardownFlow の中の印の検査は最後の砦として残してある。
    const res = await teardownFlow(auth, projectDir, { confirmed: true, progress, onStage })
    // 途中で止まったなら保存場所には触らない（アプリがまだ動いている可能性がある）。
    // **消すものが記録に無い（資源の記録が空・前回の保存場所の残りも無い＝幽霊の行）ときも触らない**（2026-10-08 検分）:
    // teardownFlow は「記録がありません」で ok:true を返すので、ここで止めないと、何を消すか名指しできないまま
    // プロジェクトの保存場所のデータ（ほかの公開先が使っているものを含む）が消える。行だけは骨が外す（旧 📡 と同じ救済）。
    // 確認で見せた保存場所の組は、画面が運んだものをそのまま渡す（形は信用しない。読むのは teardownStorageForProject の中）
    const out = res.ok && dedicatedTeardownHasWork(before) ? await teardownProjectStorage(auth, projectDir, res, progress, onStage, ctx.opts.shownPlacements, ctx.opts.shownLeftoverMarks, 'shownLeftoverMarks' in rawOpts, hadCompute) : res
    // この回に計算資源を消し終えたなら（保存場所の段が失敗した回も）、残るレジストリの月額を言う。
    return withKeptRegistry(out, hadCompute && res.ok, registry)
  },
  shouldForgetRecord: s => shouldForgetPublishRecord(s),
  // 消し損ねたら骨が ⚠️ の1行にする（破棄の結果は変えない）。
  forgetRecord: ctx => forgetPublishTargetFs(ctx.projectDir, 'sakura-apprun-dedicated'),
  refused: message => ({ ok: false, executed: [], message, remaining: {} }),
}

/**
 * apprunDedicated:teardown を登録する（registerApprunDedicatedHandlers から呼ぶ）。
 * #39: 各段は一覧から消えるまで待つため、進捗を 'apprunDedicated:teardown-progress' で逐次通知する（cloud:apply-progress と同じ形）。
 * 送り口は骨の progressReporter の1つ（処理の記録も更新するので、手順6のダイアログを閉じて開き直した画面も、いまの進み具合を続きから読める）。
 */
export function registerApprunDedicatedTeardownHandler(): void {
  ipcMain.handle('apprunDedicated:teardown', (event, projectDir: unknown, auth: unknown, opts: unknown) =>
    runTeardownShell(DEDICATED_TEARDOWN_SHELL, {
      projectDir, auth, opts,
      sendProgress: msg => event.sender.send('apprunDedicated:teardown-progress', msg),
    }))
}
