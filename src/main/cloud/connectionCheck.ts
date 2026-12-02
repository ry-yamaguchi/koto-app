// connectionCheck.ts — 接続テストの「コンテナレジストリ一覧」「請求（コスト）参照」「保存場所参照」チェックを一元化する（roadmap #35）。
//
// 共用型（cloud:testConnection の本体・src/main/cloud/cloudConnectionTest.ts）と専有型
// （apprunDedicated:testConnection・src/main/ipc/apprunDedicated.ts）の両方が、
// この同じ関数を呼ぶ。判断・表示を複製しない（掟10）。
//
// **専有型は常時課金**なので、共用型よりむしろ請求（コスト）参照が要る
// （2026-09-09 Ryosuke さん指摘）。auth-status → accountId → bill の順に GET する
// だけの読み取り専用チェックで、どちらの型でも意味は同じ。

import { extractAccountId, apiErrorMessage } from './client'
import type { RequestResult } from './client'
import { failureText } from '../../shared/failureText'
import { cloudAuthFailure } from './authFailure'
import { joinFailureDetail } from '../../shared/failureDetail'

/** 各接続チェック結果の形（成否・HTTPステータス・失敗時メッセージ）。共用型・専有型で共通。 */
export type ConnCheck = { ok: boolean; status?: number; message?: string }

/** この処理が必要とするクライアントの最小の形（実体は SakuraCloudClient。テストでは偽物を渡せる）。 */
export type BillingClient = {
  getAuthStatus(zone: string): Promise<RequestResult>
  getBillByContract(zone: string, accountId: string): Promise<RequestResult>
}

/** レジストリ一覧チェックが必要とするクライアントの最小の形（実体は SakuraCloudClient。テストでは偽物を渡せる）。 */
export type RegistryListClient = { listContainerRegistries(zone: string): Promise<RequestResult> }

/**
 * コンテナレジストリ 一覧チェック（IaaS CommonServiceItem の GET・何も作らない）。
 * 共用型・専有型の両方が、この同じ関数を呼ぶ（401・403 の文・HTTP の文・ドライラン扱いの判断を1か所に）。
 */
export async function checkRegistry(client: RegistryListClient, zone: string): Promise<ConnCheck> {
  try {
    const r = await client.listContainerRegistries(zone)
    if (r.dryRun === false && r.ok) return { ok: true, status: r.status }
    if (r.dryRun === false) {
      const detail = apiErrorMessage(r.data)
      return {
        ok: false,
        status: r.status,
        message:
          r.status === 401 || r.status === 403
            ? cloudAuthFailure('権限不足または認証失敗', r)
            : `取得失敗 HTTP ${r.status}${detail ? ' — ' + detail : ''}`,
      }
    }
    return { ok: false, message: 'GETがドライラン扱いになりました（想定外）' }
  } catch (e: any) {
    return { ok: false, message: failureText(e, { readOnly: true }) }
  }
}

/**
 * 請求（コスト）参照チェック。GET のみ（読み取り専用・何も作らない・掟4の方式Bを踏襲）。
 *
 * 失敗時は応答本文（`apiErrorMessage`）を message に併記する（P・2026-09-10 レビューの修理・
 * バッチ3。直す前は HTTPステータスだけで応答本文を捨てており、共用型のレジストリ項目
 * （src/main/ipc/cloud.ts の apiErrorMessage 併記パターン）と扱いが揃っていなかった）。
 */
export async function checkBilling(client: BillingClient, zone: string): Promise<ConnCheck> {
  try {
    const st = await client.getAuthStatus(zone)
    if (st.dryRun === false && !st.ok) {
      const detail = apiErrorMessage(st.data)
      return { ok: false, status: st.status, message: `アカウント情報の取得に失敗（HTTP ${st.status}）${detail ? ' — ' + detail : ''}` }
    }
    const accountId = st.dryRun === false ? extractAccountId(st.data) : null
    if (!accountId) {
      return { ok: false, message: 'アカウントIDを取得できませんでした' }
    }
    const b = await client.getBillByContract(zone, accountId)
    if (b.dryRun === false && b.ok) {
      return { ok: true, status: b.status }
    }
    const detail = b.dryRun === false ? apiErrorMessage(b.data) : ''
    return {
      ok: false,
      status: b.dryRun === false ? b.status : undefined,
      message: joinFailureDetail('請求の取得に失敗しました。', `HTTP ${b.dryRun === false ? b.status : '?'}${detail ? ' — ' + detail : ''}`),
    }
  } catch (e: any) {
    // 回線断・時間切れ・安全な接続は共通の層（shared/failureText.ts）の読み取りの文。見分けられない失敗は原文のまま。
    return { ok: false, message: failureText(e, { readOnly: true }) }
  }
}

/** この処理が必要とするクライアントの最小の形（実体は ObjectStorageClient。テストでは偽物を渡せる）。 */
export type StorageSiteClient = { listSites(): Promise<unknown[]> }

/**
 * オブジェクトストレージ（保存場所）参照チェック。サイト一覧の GET だけ（何も作らない・サイトの利用開始は呼ばない）。
 * 共用型・専有型の両方が、この同じ関数を呼ぶ（判断・表示を複製しない・掟10）。
 * 保存場所の用意・設定の「データの保存」は、このサイト一覧が引けないと始まらない。
 */
export async function checkStorage(client: StorageSiteClient): Promise<ConnCheck> {
  try {
    await client.listSites()
    return { ok: true }
  } catch (e: any) {
    const status = typeof e?.status === 'number' ? e.status : undefined
    if (status === 401 || status === 403) {
      // 本文が無いときは番号だけ（e.message は Koto 自身の日本語の文で、相手の言い分ではない）
      return { ok: false, status, message: cloudAuthFailure('権限不足または認証失敗。データの保存を使うときに必要です。', { status, data: e?.data }) }
    }
    return { ok: false, ...(status !== undefined ? { status } : {}), message: failureText(e, { readOnly: true }) }
  }
}
