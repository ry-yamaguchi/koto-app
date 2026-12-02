// teardown/targets/dedicated.ts — 専有型（さくらのAppRun 専有型）の削除の仕様書（TargetSpec）。公開先ごとの違いは、全部ここに置く。
//
// 段階3B（3B-4）。設計書: docs/teardown-unify-plan.md の 10.11.8。流れ（確認 → 実行）・確認の文・結果の読み方は共通の部品
// （teardown/flow.ts・confirm.ts・shared/teardownResult.ts）が持つ。ここが持つのは専有型だけの事実:
//   ・記録（main の apprunDedicated:state ＝ .sakuraide.json の publish.apprunDedicated）から何を読むか
//   ・消すものの名前（アプリ → ロードバランサ → オートスケーリンググループ → クラスタの順。main の teardownFlow と同じ）
//   ・ロードバランサの削除に時間がかかる予告（waitNote）・DNS の A レコードの案内（D10。notes）
//   ・キーの読み方（token と secret の両方がある）・入口ごとの「キーが無いとき」の文
//   ・main の apprunDedicated:teardown を呼ぶ1行（invoke）・進み具合の購読（subscribeProgress）。
//     **src 全体で、この IPC を呼ぶのも、進み具合を購読するのも、このファイルの1行ずつだけ**にする（入口は流れ〔flow.ts〕を通す）
//
// 共通の部品（teardown/・components/teardown/）は、専有型のパネルの部品（apprunDedicatedActions.ts・AppRunDedicatedPanel.tsx）を import しない。
// 手本だった dedicatedTeardownFlow.ts の文は、1文字も変えずにここへ移した（言葉・消すものの並び・時間の予告・幽霊の行の案内。
// 手本は 0.6.22 段階3B-7 で消した。0.6.21 の手本が返していた文とここの文が同じであることは、手本の出力を書き出した
// tests/fixtures/dedicated-teardown-golden.json と突き合わせる tests/dedicatedTeardownGolden.test.ts が固定する）。
//
// 掟4（方式B）: キーは使う瞬間に読んで引数で渡す。ここでは保存しない。

import type { ApprunDedicatedRecord } from '../../../shared/publishMeta'
import { estimateLineFor } from '../../../shared/stageEstimate'
import { STAGE } from '../../../shared/stageTiming'
import { dedicatedTeardownHasWork, dedicatedStorageLeftoverNames, dedicatedLeftoverMarkNames, storageSettingsUnreadableText, storageSettingsCallFailedText, storageMarksUnreadableText, noNamedBuckets, markRemovableOf } from '../../../shared/teardownSupport'
import { toTeardownView } from '../../../shared/teardownResult'
import type { TargetSpec, TeardownFacts, TeardownPlacement, TeardownWords } from '../types'
import { namedPlacementsOf } from '../confirm'
import { isKeptPlacement } from '../../../shared/keptDataNote'
import { dedicatedRegistryNote, registryFactsOf, NO_REGISTRY_FACTS, type DedicatedRegistryFacts } from '../../../shared/dedicatedRegistryNote'

/**
 * `apprunDedicated:state` の返り値（記録の資源の ID・ホスト名・保存場所だけ残った印）に、コンテナレジストリの欄を足したもの。
 * `registry` は読みに行った回だけ付く（`readDedicatedRegistry`。専有型の削除はレジストリに触れず、残って月額が続くことを確認が言うための材料）。
 */
export type DedicatedTeardownRecord = ApprunDedicatedRecord & { registry?: DedicatedRegistryFacts }

/**
 * 記録のレジストリの事実（main の `apprunDedicated:registryFacts`。state.json を読むだけ・外へ要求を出さない。結果と同じ読み口）。
 * 失敗した回・形が違う回・名前が無い回は名前なし（確認そのものは止めない。文は何も言わない）。
 */
export async function readDedicatedRegistry(projectDir: string): Promise<DedicatedRegistryFacts> {
  try {
    return registryFactsOf(await window.electronAPI.apprunDedicated.registryFacts(projectDir))
  } catch {
    return { ...NO_REGISTRY_FACTS }
  }
}

export type DedicatedTeardownReply = Awaited<ReturnType<Window['electronAPI']['apprunDedicated']['teardown']>>

/**
 * 消すものが記録に無いときの案内（幽霊の行の 🗑）。さくらのクラウドには何も要求していない。行を消すのは「一覧から削除」。
 *
 * 「一覧から削除」は Koto の記録の行を消すだけで、さくら側の実物には触れない。記録が失われただけで実物が残っていることもあるので
 * （Koto の記録に無いものは、Koto からは消せない）、押す前に、さくら側に残っていないかを確かめてもらう。
 * 確かめる場所は「💰 費用と上限」の「調べる」（押したときだけ問い合わせる）か、コントロールパネル。
 * README・使い方ガイド（docs/usage-guide.html）はこの文を引かず、「一覧から削除」の項目で、残るものと確かめる場所だけを言う（掟9）。
 */
export const DEDICATED_NOTHING_TO_DELETE_MESSAGE = '削除するものが記録にありません。'
  + '「💰 費用と上限」の「↻ 調べる」かコントロールパネルで確認してから、「一覧から削除」で記録を消去してください。'

/** 専有型は「削除」と言う（確認 → 進み具合 → 結果まで、1回の流れの中で名前を変えない。共用型・HANAMII は「破棄」）。 */
export const DEDICATED_TEARDOWN_WORDS: TeardownWords = {
  verb: '削除',
  confirmTitle: '専有型クラスタを削除します',
  confirmLabel: '削除する',
  activityLabel: '専有型クラスタの削除',
  rowButton: '🗑 削除',
  running: '削除しています…',
  doneHeadline: 'すべて削除しました',
  keptHeadline: '削除していません',
  doneKeptStorageHeadline: '削除しました',
  inProgressHeadline: '削除中です',
  failedHeadline: '削除できませんでした',
  markRemovalFailedHeadline: '記録を消去できませんでした',
  factsUnreadable: '削除するものの記録を読めませんでした',
  nothingToDo: DEDICATED_NOTHING_TO_DELETE_MESSAGE,
  askAiTarget: 'さくらのAppRun（専有型）',
}

/**
 * 確認の見出しの言い換え（共用型の `confirmTitleOf` と同じ作法）。実際に消すのが保存場所だけの回（資源の ID が1つも無く、保存場所の印だけが残った回）は
 * 「専有型クラスタを削除します」と言わない。消すものの判断は新しく作らず、`dedicatedTeardownHasWork`（資源の ID の有無）を、印を外した記録と、そのままの記録で2回呼ぶ。
 * 資源の ID が1つでもある回・何も消すものが無い回・消す保存場所（名前があり keep の無いもの）が1件も無い回〔設定を読めない・空・全部残す〕は null（`words.confirmTitle` のまま）。
 */
export const DEDICATED_STORAGE_ONLY_CONFIRM_TITLE = '保存場所を削除します'
/** 窓を閉じる警告の名前（`words.activityLabel`「専有型クラスタの削除」）の、保存場所だけを消す回の言い方。 */
export const DEDICATED_STORAGE_ONLY_ACTIVITY_LABEL = '保存場所の削除'
/** 保存場所だけを消す回か。見出し（`dedicatedConfirmTitleOf`）と窓を閉じる警告の名前（`dedicatedActivityLabelOf`）が同じこの1つを通る（判断を二重に書かない）。 */
function isStorageOnlyRun(
  record: DedicatedTeardownRecord | null | undefined,
  placements?: ReadonlyArray<TeardownPlacement | null | undefined> | null,
): boolean {
  if (dedicatedTeardownHasWork({ ...record, storageLeftoverBucket: null })) return false
  if (!dedicatedTeardownHasWork(record)) return false
  // 実際に消すもの（keep の無い、名前のある保存場所）が1件以上あるときだけ言う。設定を読めない回・名前のある保存場所が無い回・全部「残す」の回は、
  // main は何も消さないので「保存場所を削除します」と言わない（確認の本文と食い違う）。
  return namedPlacementsOf(placements).some(p => !isKeptPlacement(p))
}
export function dedicatedConfirmTitleOf(
  record: DedicatedTeardownRecord | null | undefined,
  placements?: ReadonlyArray<TeardownPlacement | null | undefined> | null,
): string | null {
  return isStorageOnlyRun(record, placements) ? DEDICATED_STORAGE_ONLY_CONFIRM_TITLE : null
}
export function dedicatedActivityLabelOf(
  record: DedicatedTeardownRecord | null | undefined,
  placements?: ReadonlyArray<TeardownPlacement | null | undefined> | null,
): string | null {
  return isStorageOnlyRun(record, placements) ? DEDICATED_STORAGE_ONLY_ACTIVITY_LABEL : null
}

/**
 * 資源の ID が無く、保存場所の印だけが残った記録の、印の名前（全件）。そうでない回（資源の ID が1つでもある・印が無い）は null、
 * 印の形が読めない回は { unreadable: true }。名前の読み方は main（印を外す所）と同じ `dedicatedLeftoverMarkNames`（複数形と単数の和集合）の1つ。
 * 「資源の ID が無く印がある」は `isStorageOnlyRun` の前半と同じ2つの呼び出し（判断を二重に作らない）。確認の前の断りと「記録を外す」確認が、同じこれを通る。
 */
function markOnlyOf(record: DedicatedTeardownRecord | null | undefined): { names: string[] } | { unreadable: true } | null {
  if (dedicatedTeardownHasWork({ ...record, storageLeftoverBucket: null })) return null
  if (!dedicatedTeardownHasWork(record)) return null
  const names = dedicatedLeftoverMarkNames(record)
  return names && names.length > 0 ? { names } : { unreadable: true }
}

/**
 * 確認の前の断り（P-156）。資源の ID が無く、保存場所の印だけが残った記録で、確認を出しても何も消せない回は、確認を出さずに断る。
 *   ・保存場所の設定を読めない（'settings'）・問い合わせられなかった（'call'）: 見せる保存場所が空で、main は何も消さない。
 *   ・印の形が読めず（複数形が配列でない・文字列でない要素など）、名前のある保存場所も無い: main が印と突き合わせられない。名前を挙げて、コントロールパネルを案内する。
 * 読めたが名前のある保存場所が0件の回（C）は、断らず「記録を外す」確認へ進む（`dedicatedMarkRemovalMarks`。作者の決定 2026-11-28 案1）。
 * 資源の ID が1つでもある回・印が無い回・名前のある保存場所がある回（全部残す回を含む）は null（確認へ進む）。
 */
export function dedicatedRefusalBeforeConfirm(facts: TeardownFacts<DedicatedTeardownRecord>): string | null {
  const m = markOnlyOf(facts.record)
  if (m === null) return null
  const known = dedicatedStorageLeftoverNames(facts.record)
  if (facts.placementsUnreadable) {
    const text = facts.placementsUnreadableText ?? ''
    return facts.placementsUnreadableCause === 'settings' ? storageSettingsUnreadableText(text, known) : storageSettingsCallFailedText(text, known)
  }
  return 'unreadable' in m && noNamedBuckets(facts.placements) ? storageMarksUnreadableText(known) : null
}

/**
 * 「記録を外す」確認を出す回（C）の、確認で名前を挙げる印。資源の ID が無く、保存場所の印だけが残り、設定を読めて、名前のある保存場所が0件の回。
 * それ以外は null（確認は今までどおり）。保存場所の削除は行わず、印（記録）だけを外す。main は、運ばれた名前が記録の印と全部一致するときだけ外す。
 */
export function dedicatedMarkRemovalMarks(facts: TeardownFacts<DedicatedTeardownRecord>): string[] | null {
  // 判断は markRemovableOf の1つ（手順6の 🗄️ の行・プロジェクトの削除の止め・main の結果の文と同じ）。読めない形の印は偽。
  if (!markRemovableOf(facts.record, facts.placements, facts.placementsUnreadable !== true)) return null
  return dedicatedLeftoverMarkNames(facts.record)
}

/** 📡 の行で、さくらのクラウドのキーが無いとき（入口ごとに、キーを登録する場所の案内が違う）。 */
export const DEDICATED_LIST_KEY_MISSING_MESSAGE = 'さくらのクラウドのAPIキーが未登録です。「認証情報」で登録してください。'

/** 手順6の節で、さくらのクラウドのキーが無いとき。 */
export const DEDICATED_PANEL_KEY_MISSING_MESSAGE = 'APIキーが未登録です。手順1で登録してください。'

/**
 * 削除するものの名前（アプリ → ロードバランサ → オートスケーリンググループ → クラスタの順。main の teardownFlow と同じ順）。
 * 記録にあるものだけを並べる。
 */
export function dedicatedTeardownTargets(record: DedicatedTeardownRecord | null | undefined): string[] {
  return [
    record?.applicationID ? `アプリ『${record.applicationName ?? record.applicationID}』` : null,
    record?.loadBalancerID ? `ロードバランサ『${record.loadBalancerID}』` : null,
    record?.asgID ? `オートスケーリンググループ『${record.asgID}』` : null,
    record?.clusterID ? `クラスタ『${record.clusterID}』` : null,
  ].filter((x): x is string => !!x)
}

/**
 * 「ロードバランサの削除は時間がかかる」の予告の一文。**目安の数字はここで持たない**（shared/stageEstimate.ts の出力を使う）。
 * ロードバランサを消さないとき（記録に無い）・目安が無いときは null——無い段の話をしない・測っていない段に目安を作らない。
 */
export function lbWaitNote(record: DedicatedTeardownRecord | null | undefined, lbEstimateLine: string | null): string | null {
  if (!record?.loadBalancerID || !lbEstimateLine) return null
  return `ロードバランサの削除には時間がかかります。${lbEstimateLine}。`
}

/**
 * D10（設計書 10.6.2 の0b・10.11.8）: ロードバランサを削除するとき、DNS の A レコードを消すよう案内する一文。
 *
 * 出すのは記録に `loadBalancerID` があるとき（この削除でロードバランサの IP がさくらに返る回）だけ。保存場所だけが残った押し直しでは出さない。
 * `hosts`（記録の独自ドメイン）が1件以上あればそのホスト名を、無ければ名前なしの文にする。
 * 「割り当てられることがあります」は一般論の言い方で、返した IP が別の利用者に割り当てられるかは確かめていない
 * （docs/dns-assist-plan.md 2-4・【未確認】19）。だから断定せず、いつ割り当てられるかも言わない。
 * Koto は DNS を読まず、書かない（記録の `hosts` を文に入れるだけ）。
 */
export function dnsRecordNote(record: DedicatedTeardownRecord | null | undefined): string | null {
  if (!record?.loadBalancerID) return null
  const hosts = Array.isArray(record.hosts) ? record.hosts.filter((h): h is string => typeof h === 'string' && h !== '') : []
  const where = hosts.length > 0 ? `DNS に ${hosts.join('・')} の A レコードがあれば` : 'DNS に、このロードバランサを指す A レコードがあれば'
  return `${where}、DNS の管理画面で削除してください。ロードバランサの IP は、別の利用者に割り当てられることがあります。`
}

const nonEmpty = (x: unknown): x is string => typeof x === 'string' && x !== ''

export const dedicatedTeardownSpec: TargetSpec<DedicatedTeardownRecord, { token: string; secret: string }, DedicatedTeardownReply> = {
  target: 'sakura-apprun-dedicated',
  handler: 'apprunDedicated:teardown',
  words: DEDICATED_TEARDOWN_WORDS,
  // 保存場所だけを消す回は、見出しも「保存場所を削除します」（2026-11-27 作者決定）。
  confirmTitleOf: dedicatedConfirmTitleOf,
  activityLabelOf: dedicatedActivityLabelOf,
  refusalBeforeConfirm: dedicatedRefusalBeforeConfirm,
  markRemovalMarks: dedicatedMarkRemovalMarks,
  claimsComputeBillingStops: true,
  irreversibleNote: 'always',
  // 投げたら投げる（流れが、確認も実行も出さずに「記録を読めませんでした」と言う）。
  readRecord: async projectDir => {
    const record = await window.electronAPI.apprunDedicated.state(projectDir)
    return { ...record, registry: await readDedicatedRegistry(projectDir) }
  },
  // main の `apprunDedicated:teardown` と同じ1つの判断（保存場所に触れるか）。
  hasWork: dedicatedTeardownHasWork,
  targets: dedicatedTeardownTargets,
  // レジストリの段落は DNS の段落の前（どちらも、消えずに残るものや後でしてもらうことを言う）。
  notes: record => [dedicatedRegistryNote(record), dnsRecordNote(record)].filter((x): x is string => !!x),
  waitNote: (record, estimates) => lbWaitNote(record, estimateLineFor(STAGE.teardownLb, estimates)),
  // token と secret のどちらかが空なら、キーが無いのと同じ（空の secret のまま IPC へ進むと、入口ごとのキーの案内が出なくなる）。
  loadAuth: async () => {
    const key = await window.electronAPI.cloud.loadKey()
    return key && nonEmpty(key.token) && nonEmpty(key.secret) ? { token: key.token, secret: key.secret } : null
  },
  // 確認の印は流れが付ける（`opts.confirmed` は true だけ）。選択の欄は無いので choices は渡さない。
  // shownPlacements は確認で見せた保存場所の組（0.6.24 F）。流れが作った値をそのまま渡す。
  // 「記録を外す」確認を出した回だけ、確認で名前を挙げた印（shownLeftoverMarks）も運ぶ。main は記録の印と全部一致するときだけ外す（掟10）。
  invoke: (projectDir, auth, opts) =>
    window.electronAPI.apprunDedicated.teardown(projectDir, auth, { confirmed: opts.confirmed, shownPlacements: opts.shownPlacements, ...(opts.shownLeftoverMarks ? { shownLeftoverMarks: opts.shownLeftoverMarks } : {}) }),
  failure: message => ({ ok: false, executed: [], message, remaining: {} }),
  // 記録の鍵（`storagePermissionId`）が残るか。無い（未設定・null・空の文字列）と言い切れるときだけ false。ほかの値（読めない形を含む）は残る側に倒す。
  keyRecorded: record => !(record?.storagePermissionId === undefined || record.storagePermissionId === null || record.storagePermissionId === ''),
  // 何も消さない回（teardown/keptNothing.ts の門）の結果。資源は何も消していないので message は空・remaining は無し（main が資源の記録の無い回に返す形）。
  keptNothingResult: reply => ({ ...reply, message: '', remaining: {} }),
  toView: raw => toTeardownView('sakura-apprun-dedicated', raw),
  subscribeProgress: cb => window.electronAPI.apprunDedicated.onTeardownProgress(cb),
}
