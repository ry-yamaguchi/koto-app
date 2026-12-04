// monitoringCleanup.ts — アプリを消すときに、ログとメトリクスを残す設定（ルーティング）も消す（G-4）。
// monitoring.ts が大きくなったので、追加分をここへ分けた。

import type { CloudCredentials } from './auth'
import { failureDetailOf } from '../../shared/failureText'
import { appRoutingUids, isAppRouting, APPRUN_PUBLISHER, APPRUN_VARIANT, type TelemetryKind } from '../../shared/appLog'
import { MonitoringClient, type ApiResult } from './monitoring'

// ── アプリを消すときに、ログとメトリクスを残す設定（ルーティング）も消す（G-4）──────────────────
// 作るとき（ensureTelemetryRouting）は黙って作るので、消すときも黙って消す。
// 消せなかったときだけ、呼び出し側（apply の削除の枝）が ⚠️ の行を結果に足す（破棄・公開の結果の警告に出る）。

export type RemoveRoutingsResult = { ok: true; deleted: number } | { ok: false; detail: string }

const ROUTING_PAGE = 100
const ROUTING_MAX_PAGES = 20
const KIND_LABEL: Record<TelemetryKind, string> = { logs: 'ログ', metrics: 'メトリクス' }

/** 応答の番号と本文の頭（原文）。秘密の形とホームのパスは最後に failureDetailOf が伏せる。 */
function httpRaw(r: ApiResult): string {
  const body = (r.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
  return body ? `HTTP ${r.status} ${body}` : `HTTP ${r.status}`
}

type Found = { ok: true; uids: string[]; noUid: number } | { ok: false; detail: string }

/** 全ページを読んで、このアプリの uid と、uid の無い一致行の数を返す。読めない・形が違う・読み切れないときは理由。 */
async function readAppRoutings(mon: MonitoringClient, kind: TelemetryKind, resourceId: string): Promise<Found> {
  const uids: string[] = []
  let noUid = 0
  let from = 0
  for (let page = 0; page < ROUTING_MAX_PAGES; page++) {
    const r = await mon.listTelemetryRoutingsPage(kind, {
      publisherCode: APPRUN_PUBLISHER, variant: APPRUN_VARIANT[kind], from, count: ROUTING_PAGE,
    })
    if (!r.ok) return { ok: false, detail: `一覧の取得に失敗（${httpRaw(r)}）` }
    const d = r.data as any
    if (!d || typeof d !== 'object' || !Array.isArray(d.results) || typeof d.total !== 'number') {
      return { ok: false, detail: '一覧の形が読めませんでした' }
    }
    const pageUids = appRoutingUids(d, resourceId, kind)
    noUid += d.results.filter((x: unknown) => isAppRouting(x, resourceId, kind)).length - pageUids.length
    for (const u of pageUids) if (!uids.includes(u)) uids.push(u)
    from += d.results.length
    if (d.results.length === 0 || from >= d.total) return { ok: true, uids, noUid }
  }
  return { ok: false, detail: `一覧が ${ROUTING_MAX_PAGES} ページを超え、読み切れませんでした` }
}

async function removeOneKind(mon: MonitoringClient, kind: TelemetryKind, resourceId: string): Promise<RemoveRoutingsResult> {
  const found = await readAppRoutings(mon, kind, resourceId)
  if (!found.ok) return found
  // uid の無い一致行は消す手段が無い（数値の id では消せない）。黙って「消えた」と言わない
  if (found.noUid > 0) return { ok: false, detail: `uid の無い設定が ${found.noUid} 件あり、削除できませんでした` }
  if (found.uids.length === 0) return { ok: true, deleted: 0 }
  let deleted = 0
  const failures: string[] = []
  for (const uid of found.uids) {
    const r = await mon.deleteTelemetryRouting(kind, uid)
    if (r.ok) deleted++
    else failures.push(httpRaw(r))
  }
  // 消したあと、もう一度読んで、一覧から消えたと確かめる（DELETE の応答は「消えた」の証拠にしない）。
  // 一覧に残っていなければ、DELETE が 404 などを返していても片づいている
  const after = await readAppRoutings(mon, kind, resourceId)
  if (!after.ok) return { ok: false, detail: `削除したあとの確認ができませんでした（${after.detail}）` }
  const left = after.uids.length + after.noUid
  if (left > 0) {
    return { ok: false, detail: `削除後も一覧に ${left} 件残っています${failures.length ? `（${failures.join('、')}）` : ''}` }
  }
  return { ok: true, deleted }
}

/**
 * アプリのログ・メトリクスのルーティングを消す。**このアプリのものだけ**（resource_id・publisher・variant の一致）。
 * ログで失敗してもメトリクスは試す。`baseUrl` はテストの偽サーバ用（ensureTelemetryRouting と同じ約束）。
 * 失敗の detail は「ログ: … / メトリクス: …」の原文（秘密の形とホームのパスは伏せる）。
 */
export async function removeAppRoutings(creds: CloudCredentials, resourceId: string, baseUrl?: string): Promise<RemoveRoutingsResult> {
  const mon = new MonitoringClient({ credentials: creds, dryRun: false, baseUrl })
  let deleted = 0
  const problems: string[] = []
  for (const kind of ['logs', 'metrics'] as TelemetryKind[]) {
    try {
      const r = await removeOneKind(mon, kind, resourceId)
      if (r.ok) deleted += r.deleted
      else problems.push(`${KIND_LABEL[kind]}: ${r.detail}`)
    } catch (e) {
      problems.push(`${KIND_LABEL[kind]}: ${failureDetailOf(e)}`)
    }
  }
  return problems.length > 0 ? { ok: false, detail: failureDetailOf(new Error(problems.join(' / '))) } : { ok: true, deleted }
}
