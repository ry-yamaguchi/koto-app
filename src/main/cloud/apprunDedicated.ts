// apprunDedicated.ts — さくらのAppRun 専有型 API クライアント。
//
// 段階①（下調べ画面）は GET のみだったが、段階②（作る）でクラスタ・ASG・ロードバランサの
// 作成/削除が要るため、この段階から POST/DELETE を持つ（tests/apprunDedicated.test.ts の
// 「破壊系メソッドが無いこと」固定は段階①専用の一時的なもので、段階②実装に伴い外した）。
// **アプリケーション/バージョン（roadmap #23 の⑤独自ドメイン相当）は D-1（土台）から実装する**
// （docs/apprun-dedicated-plan.md 5-3/5-4/12-1〜12-3。ここで足すのはクライアント（薄いHTTP
// メソッド）のみ——「いつ・どんな順で呼ぶか」（publishAppFlow 相当）と UI・IPC・preload は
// D-1 の対象外で、後続の別スペックで足す）。
//
// 認証: 既存の さくらのクラウドAPIキー（アクセストークン＝ユーザ名／トークンシークレット＝パスワード）を
// そのまま BasicAuth で使う（docs/apprun-dedicated-plan.md 8. で実測済み。専有型専用のキーは無い）。
// 掟4（方式B）: このモジュールはキーを一切保存しない。呼び出しのたびに CloudCredentials を
// 引数で受け取るだけ（main 側の呼び出し元＝IPCハンドラも、renderer から渡された値をそのまま
// 使うだけで、保存しない）。src/main/cloud/client.ts の basicAuthHeader と同じ作り。
//
// ベースURLはゾーンを含まない（従来のクラウドAPI v1.1 の /cloud/zone/{zone}/api/… とは作法が違う。
// docs/apprun-dedicated-plan.md 4.）。
//
// **依存の順序・実在確認・記録・破棄の判断はここには置かない。** ここは薄いHTTPクライアントで、
// 「何を・いつ・どんな順で呼ぶか」は src/main/cloud/apprunDedicatedApply.ts に集約する
// （掟10・2026-08-14「作る順番は機能の一部」「成功と読んだ応答は結果を確かめるまで成功ではない」）。

import type { CloudCredentials } from './auth'
import { readApiErrorTitle } from '../../shared/apprunDedicatedShapes'
import { failureText } from '../../shared/failureText'

/** APIのベースURL（末尾スラッシュ付き）。ゾーンは URL に出ない。 */
export const APPRUN_DEDICATED_API_BASE = 'https://secure.sakura.ad.jp/cloud/api/apprun-dedicated/1.0/'

/**
 * 一覧系（GET /clusters）に必須の maxItems の既定値。
 *
 * 原本（OpenAPI v1.4.0）では一覧系エンドポイント8本すべてで maxItems が **必須**で、
 * 最小値はエンドポイントごとに 1/2/5 と違う（docs/apprun-dedicated-plan.md 5-1）。
 * `/clusters` の最小値は 5・最大30・既定20。20 ならどの一覧系エンドポイントの範囲にも
 * 収まるため、この段階（件数の把握が目的で cursor までは辿らない）ではこれを固定で使う。
 *
 * ⚠️ 付け忘れると 400 になる実測がある
 * （`operation ListClusters: … query parameter "maxItems" not set`。2026-09-07 実測）。
 * 一度「ドキュメントは任意」と誤読して さくらへ誤った指摘を書きかけた経緯があるため
 * （掟1）、ここに理由を残す。
 */
const CLUSTERS_MAX_ITEMS = 20

// ── さくら側の待ち時間の目安は、ここには置かない（2026-10-07 作者の決定）──────────────────────────
// 以前はここに「LB の削除はおよそ9分」「IP が付くまで数分」と、進み具合の文に焼き込む一文（lbDeleteEstimateNote・
// lbAddressEstimateNote）を持っていた。目安は**段の内部名から引く仕組み**に一本化した:
//   ・shared/stageTiming.ts … 段の内部名と画面に出す名前
//   ・shared/stageEstimate.ts … この Mac で測れたら最近5回の中央値・それまでは開発時の実測（DEV_MEASURES。出典の日付つき）
// 数字を2か所に持たない（掟10）。進み具合の文には目安を入れない。

/**
 * 成功時はレスポンスのJSON（型は呼び出し側で解釈する）、失敗時は生の応答本文を message に載せる。
 * **status はHTTPステータス（バッチ1・E: 404かどうかの判定に使う）。** ネットワーク例外（fetch自体が
 * 失敗した場合）は応答が無いので status を持たない（undefined＝「HTTPの応答すら受け取れなかった」）。
 */
export type ApprunDedicatedResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; message: string; detail?: string; status?: number }

/** BasicAuth ヘッダを組み立てる（token:secret を base64）。client.ts の basicAuthHeader と同じ作り。 */
function basicAuthHeader(auth: CloudCredentials): string {
  return 'Basic ' + Buffer.from(`${auth.token}:${auth.secret}`, 'utf-8').toString('base64')
}

/** baseUrl とパスを結合する（baseUrl 省略時は APPRUN_DEDICATED_API_BASE。テスト差し替え用に公開）。 */
function buildUrl(pathname: string, baseUrl: string = APPRUN_DEDICATED_API_BASE): string {
  return baseUrl.replace(/\/$/, '') + (pathname.startsWith('/') ? pathname : '/' + pathname)
}

/**
 * 失敗応答から人間可読なメッセージを組み立てる。
 *
 * **要約せず、生の応答本文をそのまま載せる。** 2026-09-07、疎通確認の道具（probe-apprun-dedicated.mjs）
 * の初版はエラー時に本文を出しておらず、`GET /clusters` が 400 になった原因（maxItems未指定）に
 * 気づくのに2度手間がかかった（docs/apprun-dedicated-plan.md 8.・掟10）。同じ轍を踏まない。
 *
 * 401/403 だけは「キーか権限の問題」と分かる一言を前に添える（他は原因の見当がつかないため
 * 本文をそのまま出すしかない）。
 *
 * 失敗応答は原本どおり `{ "status": …, "title": … }` の形（5-8）。あれば title を前に添える
 * （src/shared/apprunDedicatedShapes.ts の readApiErrorTitle・形が違えば null で素通り）。
 * **本文の表示はそのまま残す**（掟10「確かめられないときは生の応答を載せる」。title は
 * 添えるだけで、生本文の代わりにはしない）。
 */
function formatError(status: number, bodyText: string): string {
  const body = bodyText.trim()
  if (status === 401 || status === 403) {
    return `キーまたは権限に問題があります（HTTP ${status}）` + (body ? `: ${body.slice(0, 1000)}` : '')
  }
  let title: string | null = null
  if (body) {
    try { title = readApiErrorTitle(JSON.parse(body)) } catch { title = null }
  }
  if (title) return `${title}（HTTP ${status}）: ${body.slice(0, 1000)}`
  return body || `さくらのクラウドがエラーを返しました（HTTP ${status}）`
}

/**
 * 低レベル実装。**fetch を呼ぶのはこの関数だけ**にする（新しいメソッドを足す余地をここ1箇所に閉じ込める）。
 * body を渡すと JSON化して送る（POST用）。渡さなければ本文無し（GET/DELETE用）。
 * readOnly が真のときだけ、通信の失敗を「もう一度お試しください」の読み取りの文にする（接続テスト・一覧）。
 */
async function requestJson<T>(
  auth: CloudCredentials, method: string, pathname: string, body: unknown | undefined, baseUrl?: string,
  contentType: string = 'application/json', readOnly: boolean = false,
): Promise<ApprunDedicatedResult<T>> {
  let res: Response
  let text: string
  try {
    res = await fetch(buildUrl(pathname, baseUrl), {
      method,
      headers: {
        Authorization: basicAuthHeader(auth),
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': contentType } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20000),
    })
    text = await res.text()
  } catch (e: any) {
    // 通信の失敗（回線断・時間切れ・安全な接続）は、共通の層（shared/failureText.ts）の日本語の文＋詳細にする。
    // 読み取り（接続テスト・一覧）だけ「もう一度お試しください」と言う。作る・消す流れの中の呼び出しは慎重な文
    // （「操作が済んだかは確かめられていません」）で、作り済みのものを二重に作らせない。見分けられない失敗は原文のまま。
    return { ok: false, message: failureText(e, { readOnly }) }
  }
  if (!res.ok) {
    return { ok: false, message: formatError(res.status, text), detail: text.slice(0, 2000), status: res.status }
  }
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { ok: true, data: data as T }
}

/** 読み取りの呼び出しが、通信の失敗の文を読み取り用にするための印。connectionTest は接続テストの古い呼び名（同じ意味）。 */
type ReadOnlyOpts = { readOnly?: boolean; connectionTest?: boolean }

/** GETのみの低レベル実装（既存呼び出し元互換のための薄いラッパー）。 */
async function getJson<T>(auth: CloudCredentials, pathname: string, baseUrl?: string, readOnly: boolean = false): Promise<ApprunDedicatedResult<T>> {
  return requestJson<T>(auth, 'GET', pathname, undefined, baseUrl, undefined, readOnly)
}

/** GET /limits — このプランの上限（clusterCount・workerNodeCount など）。
 *  readOnly（接続テスト・画面の「調べる」）の呼び出しは、通信の失敗が「もう一度お試しください」の文で返る。 */
export async function getLimits(auth: CloudCredentials, baseUrl?: string, opts: ReadOnlyOpts = {}): Promise<ApprunDedicatedResult> {
  return getJson(auth, '/limits', baseUrl, opts.readOnly === true || opts.connectionTest === true)
}

/** GET /service_classes/worker — ワーカのプラン一覧。 */
export async function getWorkerClasses(auth: CloudCredentials, baseUrl?: string, opts: ReadOnlyOpts = {}): Promise<ApprunDedicatedResult> {
  return getJson(auth, '/service_classes/worker', baseUrl, opts.readOnly === true)
}

/** GET /service_classes/lb — ロードバランサのプラン一覧。 */
export async function getLbClasses(auth: CloudCredentials, baseUrl?: string, opts: ReadOnlyOpts = {}): Promise<ApprunDedicatedResult> {
  return getJson(auth, '/service_classes/lb', baseUrl, opts.readOnly === true)
}

/**
 * GET /clusters — 既存クラスタの一覧。
 * **maxItems は必須。付け忘れると 400 になる**（上の CLUSTERS_MAX_ITEMS のコメント参照）。
 * この段階では件数の把握が目的で、続き（cursor）までは辿らない。
 */
export async function listClusters(auth: CloudCredentials, baseUrl?: string, opts: ReadOnlyOpts = {}): Promise<ApprunDedicatedResult> {
  return getJson(auth, `/clusters?maxItems=${CLUSTERS_MAX_ITEMS}`, baseUrl, opts.readOnly === true)
}

// ── ここから段階②（作る）で追加。クラスタ・ASG・ロードバランサの3資源のみを扱う ──────────

/**
 * 一覧系（ASG・ロードバランサ）に必須の maxItems の既定値。
 * `/clusters/{id}/asg` は min1・`…/load_balancers` は min2（5-1）だが、20 ならどちらの
 * 範囲にも収まるため CLUSTERS_MAX_ITEMS と同じ値を使う。
 */
const LIST_MAX_ITEMS = 20

/** POST /clusters — クラスタを作成する（5-2）。 */
export async function createCluster(auth: CloudCredentials, body: unknown, baseUrl?: string): Promise<ApprunDedicatedResult> {
  return requestJson(auth, 'POST', '/clusters', body, baseUrl)
}

/** GET /clusters/{clusterID} — クラスタが実在するかを確かめる（作成直後の実在確認に使う）。 */
export async function getCluster(auth: CloudCredentials, clusterID: string, baseUrl?: string, opts: ReadOnlyOpts = {}): Promise<ApprunDedicatedResult> {
  return getJson(auth, `/clusters/${encodeURIComponent(clusterID)}`, baseUrl, opts.readOnly === true)
}

/** DELETE /clusters/{clusterID} — クラスタを削除する。**ASG・LBを先に消してから呼ぶこと**（5-7）。 */
export async function deleteCluster(auth: CloudCredentials, clusterID: string, baseUrl?: string): Promise<ApprunDedicatedResult> {
  return requestJson(auth, 'DELETE', `/clusters/${encodeURIComponent(clusterID)}`, undefined, baseUrl)
}

/** POST /clusters/{clusterID}/asg — オートスケーリンググループを作成する（5-5）。 */
export async function createAsg(auth: CloudCredentials, clusterID: string, body: unknown, baseUrl?: string): Promise<ApprunDedicatedResult> {
  return requestJson(auth, 'POST', `/clusters/${encodeURIComponent(clusterID)}/asg`, body, baseUrl)
}

/** GET /clusters/{clusterID}/asg/{asgID} — ASGが実在するかを確かめる。 */
export async function getAsg(auth: CloudCredentials, clusterID: string, asgID: string, baseUrl?: string): Promise<ApprunDedicatedResult> {
  return getJson(auth, `/clusters/${encodeURIComponent(clusterID)}/asg/${encodeURIComponent(asgID)}`, baseUrl)
}

/** DELETE /clusters/{clusterID}/asg/{asgID} — ASGを削除する。**LBを先に消してから呼ぶこと**（5-7）。 */
export async function deleteAsg(auth: CloudCredentials, clusterID: string, asgID: string, baseUrl?: string): Promise<ApprunDedicatedResult> {
  return requestJson(auth, 'DELETE', `/clusters/${encodeURIComponent(clusterID)}/asg/${encodeURIComponent(asgID)}`, undefined, baseUrl)
}

/**
 * GET /clusters/{clusterID}/asg?maxItems= — 既存ASGの一覧（上限チェック等で使う）。
 * maxItems は必須（5-1）。既定は LIST_MAX_ITEMS。
 */
export async function listAsg(auth: CloudCredentials, clusterID: string, maxItems: number = LIST_MAX_ITEMS, baseUrl?: string): Promise<ApprunDedicatedResult> {
  return getJson(auth, `/clusters/${encodeURIComponent(clusterID)}/asg?maxItems=${maxItems}`, baseUrl)
}

/**
 * POST /clusters/{clusterID}/asg/{asgID}/load_balancers — ロードバランサを作成する（5-6）。
 * **クラスタ作成には含まれない別資源。** ASGの下に別途POSTで作る。
 */
export async function createLoadBalancer(
  auth: CloudCredentials, clusterID: string, asgID: string, body: unknown, baseUrl?: string,
): Promise<ApprunDedicatedResult> {
  return requestJson(
    auth, 'POST', `/clusters/${encodeURIComponent(clusterID)}/asg/${encodeURIComponent(asgID)}/load_balancers`, body, baseUrl,
  )
}

/**
 * DELETE /clusters/{clusterID}/asg/{asgID}/load_balancers/{lbID} — ロードバランサを削除する。
 * **消し忘れると、それ単体で課金が続く**（5-6・5-7）。
 */
export async function deleteLoadBalancer(
  auth: CloudCredentials, clusterID: string, asgID: string, lbID: string, baseUrl?: string,
): Promise<ApprunDedicatedResult> {
  return requestJson(
    auth, 'DELETE',
    `/clusters/${encodeURIComponent(clusterID)}/asg/${encodeURIComponent(asgID)}/load_balancers/${encodeURIComponent(lbID)}`,
    undefined, baseUrl,
  )
}

/**
 * GET /clusters/{clusterID}/asg/{asgID}/load_balancers?maxItems= — 既存ロードバランサの一覧。
 * maxItems は必須（5-1）。既定は LIST_MAX_ITEMS。
 */
export async function listLoadBalancers(
  auth: CloudCredentials, clusterID: string, asgID: string, maxItems: number = LIST_MAX_ITEMS, baseUrl?: string,
): Promise<ApprunDedicatedResult> {
  return getJson(
    auth, `/clusters/${encodeURIComponent(clusterID)}/asg/${encodeURIComponent(asgID)}/load_balancers?maxItems=${maxItems}`, baseUrl,
  )
}

// ── ここから D-1（土台）で追加。アプリケーション・バージョン・ノードのアドレス取得（12-1〜12-3） ──
// 応答の形の解釈は src/shared/apprunDedicatedShapes.ts に集約する（掟10・5-8の事故を受けた方針。
// このファイルでは fetch を呼ぶだけで、data の中身は一切見ない）。
// 「いつ・どんな順で呼ぶか」（publishAppFlow 相当）はここには置かない——薄いHTTPクライアントに
// 徹する方針は段階②（クラスタ・ASG・LB）と同じ（ファイル冒頭コメント参照）。

/**
 * GET /applications?clusterID=…&maxItems= — 指定クラスタのアプリケーション一覧（12-1）。
 * 原本（OpenAPI v1.4.0）: maxItems は必須・min1・max30・既定20（この段の他の一覧系と同じく
 * LIST_MAX_ITEMS=20 を使う。範囲内であることは D-1 の実装時に原本で確認済み）。
 * clusterID は原本では任意パラメータだが、Koto はプロジェクト＝1クラスタの範囲でしか使わないため
 * ここでは必須引数にする（呼び出し側に「どのクラスタか」を必ず持たせる）。
 */
export async function listApplications(
  auth: CloudCredentials, clusterID: string, maxItems: number = LIST_MAX_ITEMS, baseUrl?: string,
): Promise<ApprunDedicatedResult> {
  return getJson(auth, `/applications?clusterID=${encodeURIComponent(clusterID)}&maxItems=${maxItems}`, baseUrl)
}

/**
 * POST /applications — アプリケーションを作成する（12-1・原本 CreateApplicationRequest）。
 * 必須は name・clusterID のみ。成功応答は200・`{ application: { applicationID } }`
 * （src/shared/apprunDedicatedShapes.ts の readApplicationId で読む）。
 */
export async function createApplication(auth: CloudCredentials, body: unknown, baseUrl?: string): Promise<ApprunDedicatedResult> {
  return requestJson(auth, 'POST', '/applications', body, baseUrl)
}

/**
 * GET /applications/{applicationID} — アプリケーションの詳細を取得する。
 * 成功応答は `{ application: { applicationID, name, clusterID, activeVersion, desiredCount,
 * enoughResources: { cpu, memory }, … } }`（readApplication で読む）。
 */
export async function getApplication(auth: CloudCredentials, applicationID: string, baseUrl?: string): Promise<ApprunDedicatedResult> {
  return getJson(auth, `/applications/${encodeURIComponent(applicationID)}`, baseUrl)
}

/**
 * GET /applications/{applicationID}/containers — いま動いているコンテナの様子（D-8・2026-09-16）。
 *
 * 成功応答は `{ nodes: [ { nodeID, containersStats: null | { collectedAtSec, containers: [ { id, image, state, status, cpuUsagePercent,
 * applicationID, applicationVersion } ] }, desired: null | { containers: [...] } } ] }`
 * （原本 ListApplicationContainersResponse・WorkerNodeContainerPlacement・ApplicationCurrentContainers。
 * 2026-10-08 に原本そのものを取得して確かめた。読むのは src/shared/apprunDedicatedShapes.ts の readContainerStates）。
 * ⚠️ 最初の版は containersStats を配列と決めて読んでいて、本物の応答は常に「読めない」になっていた。実際の応答はまだ誰も見ていない
 * （読み方の注意は apprunDedicatedShapes.ts を参照）。
 *
 * **maxItems は付けない。** 原本のこのエンドポイント（operationId: listApplicationContainers）のパラメータは path の
 * applicationID だけで、maxItems は無い（2026-10-08 に原本で確認。5-1 の「maxItems が必須の一覧系8本」にも含まれない）。
 *
 * **GET のみ。** ここでは何も作らない・消さない。
 */
export async function listApplicationContainers(
  auth: CloudCredentials, applicationID: string, baseUrl?: string, opts: ReadOnlyOpts = {},
): Promise<ApprunDedicatedResult> {
  return getJson(auth, `/applications/${encodeURIComponent(applicationID)}/containers`, baseUrl, opts.readOnly === true)
}

/**
 * PUT /applications/{applicationID} — `activeVersion` を切り替える（原本 UpdateApplicationRequest。
 * activeVersion は必須だが null 可＝有効なバージョン無しにできる）。204・本文なし。
 */
export async function updateApplication(
  auth: CloudCredentials, applicationID: string, body: unknown, baseUrl?: string,
): Promise<ApprunDedicatedResult> {
  return requestJson(auth, 'PUT', `/applications/${encodeURIComponent(applicationID)}`, body, baseUrl)
}

/**
 * DELETE /applications/{applicationID} — アプリケーションを削除する。204。
 * 原本の前提条件（アクティブなバージョンが無いこと・どのワーカノードでもコンテナが動いていないこと）
 * を満たしているかはここでは確認しない（呼び出し側＝段取りの責務。5-7）。
 */
export async function deleteApplication(auth: CloudCredentials, applicationID: string, baseUrl?: string): Promise<ApprunDedicatedResult> {
  return requestJson(auth, 'DELETE', `/applications/${encodeURIComponent(applicationID)}`, undefined, baseUrl)
}

/**
 * GET /applications/{applicationID}/versions?maxItems= — バージョン一覧。
 * 原本: maxItems は必須・min1・max30・既定30（既定はエンドポイントごとに違うが、この段の
 * 他の一覧系と同じく LIST_MAX_ITEMS=20 を渡す。20 は min1〜max30 の範囲内）。
 */
export async function listApplicationVersions(
  auth: CloudCredentials, applicationID: string, maxItems: number = LIST_MAX_ITEMS, baseUrl?: string, opts: ReadOnlyOpts = {},
): Promise<ApprunDedicatedResult> {
  return getJson(auth, `/applications/${encodeURIComponent(applicationID)}/versions?maxItems=${maxItems}`, baseUrl, opts.readOnly === true)
}

/**
 * POST /applications/{applicationID}/versions — バージョンを作成する（実質の本体・5-4）。
 * 本文の組み立ては src/shared/apprunDedicatedApp.ts の buildVersionCreateBody（原本の必須9キー）。
 * 成功応答は200・`{ applicationVersion: { version } }`（readVersionNumber で読む）。
 */
export async function createApplicationVersion(
  auth: CloudCredentials, applicationID: string, body: unknown, baseUrl?: string,
): Promise<ApprunDedicatedResult> {
  return requestJson(auth, 'POST', `/applications/${encodeURIComponent(applicationID)}/versions`, body, baseUrl)
}

/**
 * DELETE /applications/{applicationID}/versions/{version} — 古いバージョンを消す（世代管理・12-3）。
 * 204。どのバージョンを消すかは src/shared/apprunDedicatedApp.ts の versionsToDelete が決める。
 */
export async function deleteApplicationVersion(
  auth: CloudCredentials, applicationID: string, version: number, baseUrl?: string,
): Promise<ApprunDedicatedResult> {
  return requestJson(
    auth, 'DELETE', `/applications/${encodeURIComponent(applicationID)}/versions/${encodeURIComponent(String(version))}`, undefined, baseUrl,
  )
}

/**
 * GET /clusters/{clusterID}/asg/{asgID}/worker_nodes?maxItems= — ワーカノードのアドレスを見るための一覧。
 * 原本: maxItems は必須・**min2**・max100・既定20（LIST_MAX_ITEMS=20 は範囲内）。
 */
export async function listWorkerNodes(
  auth: CloudCredentials, clusterID: string, asgID: string, maxItems: number = LIST_MAX_ITEMS, baseUrl?: string,
): Promise<ApprunDedicatedResult> {
  return getJson(
    auth, `/clusters/${encodeURIComponent(clusterID)}/asg/${encodeURIComponent(asgID)}/worker_nodes?maxItems=${maxItems}`, baseUrl,
  )
}

/**
 * GET …/load_balancers/{loadBalancerID}/load_balancer_nodes?maxItems= — LBノードのアドレス
 * （DNSのAレコードに書く値。12-1）。原本: maxItems は必須・**min2**・max30・既定20（範囲内）。
 */
export async function listLoadBalancerNodes(
  auth: CloudCredentials, clusterID: string, asgID: string, lbID: string, maxItems: number = LIST_MAX_ITEMS, baseUrl?: string, opts: ReadOnlyOpts = {},
): Promise<ApprunDedicatedResult> {
  return getJson(
    auth,
    `/clusters/${encodeURIComponent(clusterID)}/asg/${encodeURIComponent(asgID)}/load_balancers/${encodeURIComponent(lbID)}/load_balancer_nodes?maxItems=${maxItems}`,
    baseUrl,
    opts.readOnly === true,
  )
}

/**
 * PATCH /clusters/{clusterID}/load_balancer — Let's Encrypt のメールアドレスを設定する（12-1）。
 * 本文の組み立ては buildLetsEncryptPatchBody（`{ letsEncryptEmail }` のみ・`ports` は送らない）。204。
 *
 * ⚠️ 原本はこのエンドポイントだけ `Content-Type: application/merge-patch+json`
 * （RFC7396 merge patch）を要求する。fetch は requestJson 1本に閉じ込める方針（ファイル冒頭）の
 * ため、ここも他のメソッドと同じ `application/json` で送る——**この食い違いは未確認**
 * （サーバがどちらの Content-Type でも同じに扱うか、実 API で確かめていない。報告に明記）。
 */
export async function patchClusterLoadBalancer(
  auth: CloudCredentials, clusterID: string, body: unknown, baseUrl?: string,
): Promise<ApprunDedicatedResult> {
  // 原本（v1.4.0）でこのエンドポイントだけ requestBody が application/merge-patch+json（RFC 7396）。
  // ports を省けば無変更（merge patch の意味）——実 API では未確認。
  return requestJson(auth, 'PATCH', `/clusters/${encodeURIComponent(clusterID)}/load_balancer`, body, baseUrl, 'application/merge-patch+json')
}
