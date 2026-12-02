// dedicatedRegistryNote.ts — 専有型の削除で、コンテナレジストリが残ることを言う文の作り手。**定義はこの1か所**（掟10）。
//
// 専有型の公開も state.json の meta.registryName にレジストリを記録するが、専有型の削除（apprunDedicated:teardown）はレジストリに触れない。
// 消せるのは【公開】の「共用型」タブの手順6「🗑 破棄する（削除）」だけ。確認（renderer の専有型の仕様書 targets/dedicated.ts）と
// 結果（main の ipc/apprunDedicatedTeardown.ts）の2か所が、同じこのファイルの文を使う（金額は REGISTRY_MONTHLY_YEN）。
//
// 共用型の双子（shared/cloudCost.ts の registryIsOnlyThisProjects・keptSharedRegistryNote）と同じ決まり:
//   ・月額と「不要なら削除」を言うのは、**このプロジェクトだけのレジストリ**（Koto が作り、ほかのプロジェクトが使っていない）だけ。
//   ・借りたもの・作ったか分からないもの・ほかが使っているものは、言われたとおり消すとほかのアプリが動かなくなるので、keptSharedRegistryNote の言い方にする。
//   ・名前を読めない回は、残っているとは確かめていないので、何も言わない。
//   ・共用型のアプリがこのプロジェクトの記録にある回は、手順6（アプリごと破棄する）へ誘導しない。
// electron にも React にも依存しない。
import { REGISTRY_MONTHLY_YEN, SHARED_TEARDOWN_BUTTON_LABEL, keptSharedRegistryNote, registryIsOnlyThisProjects, type RegistryOrigin } from './cloudCost'

const nonEmpty = (x: unknown): x is string => typeof x === 'string' && x !== ''

/**
 * 記録のレジストリの事実（main の dedicatedRegistryFacts.ts が state.json から読む）。
 *  ・name … レジストリの名前（無ければ null。文は何も言わない）
 *  ・origin … 作った（owned）か借りた（adopted）か分からない（unknown）か
 *  ・users … 同じレジストリを使っているほかのプロジェクト（null は、調べられなかった＝分からない）
 *  ・sharedApps … このプロジェクトの共用型のアプリが記録にあるか
 */
export type DedicatedRegistryFacts = { name: string | null; origin: RegistryOrigin; users: readonly string[] | null; sharedApps: boolean }

/** 何も読めなかった回（名前なし）。 */
export const NO_REGISTRY_FACTS: DedicatedRegistryFacts = { name: null, origin: 'unknown', users: null, sharedApps: false }

/** 画面が受け取った値を事実の形に直す（形が違えば何も読めなかった回）。 */
export function registryFactsOf(x: unknown): DedicatedRegistryFacts {
  const r = x as Partial<DedicatedRegistryFacts> | null | undefined
  if (!r || typeof r !== 'object' || !nonEmpty(r.name)) return { ...NO_REGISTRY_FACTS }
  const origin: RegistryOrigin = r.origin === 'owned' || r.origin === 'adopted' ? r.origin : 'unknown'
  const users = Array.isArray(r.users) && r.users.every(nonEmpty) ? [...r.users] : null
  return { name: r.name, origin, users, sharedApps: r.sharedApps === true }
}

/** このプロジェクトだけのレジストリか（判断は registryIsOnlyThisProjects の1つ。調べられなかった借り手は「分からない」なので偽）。 */
function onlyThisProjects(f: DedicatedRegistryFacts): boolean {
  return registryIsOnlyThisProjects({ registryName: f.name, origin: f.origin, otherUsers: f.users ? f.users.length : Number.NaN })
}

/**
 * 確認に足す1段落。
 *  ・計算資源の ID が1つも無い（アプリ・ロードバランサ・オートスケーリンググループ・クラスタ）→ null
 *  ・registry が無い（読んでいない）・名前が無い（残っているとは確かめていない）→ null
 *  ・このプロジェクトだけのレジストリ → 「残り、月額…が続きます」
 *  ・それ以外（借りた・作ったか分からない・ほかが使っている）→ 共用型の「残しました」と同じ作りの「残ります」
 * `record` は専有型の記録（資源の ID の欄だけ読む。形が違えば無いものとして扱う）。
 */
export function dedicatedRegistryNote(
  record: { applicationID?: unknown; loadBalancerID?: unknown; asgID?: unknown; clusterID?: unknown; registry?: DedicatedRegistryFacts } | null | undefined,
): string | null {
  if (!record) return null
  const hasCompute = nonEmpty(record.applicationID) || nonEmpty(record.loadBalancerID) || nonEmpty(record.asgID) || nonEmpty(record.clusterID)
  if (!hasCompute) return null
  const f = record.registry
  if (!f || !nonEmpty(f.name)) return null
  if (onlyThisProjects(f)) return `コンテナレジストリ『${f.name}』は残り、月額${REGISTRY_MONTHLY_YEN}円（税込）が続きます。`
  return keptSharedRegistryNote({ registryName: f.name, origin: f.origin, users: f.users }, { future: true })
}

/** 結果の警告の末尾（このプロジェクトだけのレジストリで、共用型のアプリが記録に無い回だけ付ける案内）。ボタン名は定数の1つ。 */
const RESULT_TAIL = `不要なら、【公開】の「共用型」タブの手順6の「${SHARED_TEARDOWN_BUTTON_LABEL}」で削除してください。`

/**
 * 結果の警告の1行（先頭の ⚠️ は警告へ回すためのデータの印）。無ければ null。
 *  ・computeRemoved … この回に計算資源を消し終えたか（破棄の前の記録に資源の ID があり、teardownFlow が成功した）。偽なら null（保存場所だけの押し直し・記録の消去は言わない）。
 *  ・registry … state.json から読んだ事実。名前が無ければ null（残っているとは確かめていない）。
 * 保存場所の段が失敗した回も、計算資源は消えているので言う（呼び手が ok を問わずに渡す）。
 */
export function dedicatedRegistryResultLine(f: { computeRemoved: boolean; registry: DedicatedRegistryFacts | null | undefined }): string | null {
  if (!f.computeRemoved) return null
  const r = f.registry
  if (!r || !nonEmpty(r.name)) return null
  if (!onlyThisProjects(r)) return keptSharedRegistryNote({ registryName: r.name, origin: r.origin, users: r.users })
  const line = `⚠️ コンテナレジストリ『${r.name}』が残っています（月額${REGISTRY_MONTHLY_YEN}円・税込）。`
  return r.sharedApps ? line : `${line}${RESULT_TAIL}`
}
