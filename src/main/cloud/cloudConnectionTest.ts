// cloudConnectionTest.ts — さくらのクラウド（共用型）の接続テスト `cloud:testConnection` の本体。
// src/main/ipc/cloud.ts（1,000 行超）から切り出した。
//
// APIキーの権限を 4 点で非破壊チェックする（すべて GET・何も作らない・課金を始めない）。
//  (1) AppRun 参照 / (2) コンテナレジストリ 一覧 / (3) 請求（コスト）参照 / (4) オブジェクトストレージ（保存場所）参照。
// 「作成」権限は実際に作成するまで確認できないため、参照・一覧の可否のみを確認する。
// 保存場所（4）の権限が無いキーは全体が ng になる（データの保存を使うときに要る権限。行の文に書く）。
//
// キーは **使う瞬間に引数で受け取る**（掟4 方式B。認証情報の窓の入力中の値）。引数が無いとき（AppRun の画面）だけ、
// 保存済みのキー（loadCredentials・さくらのクラウドはファイルで持つ例外）を読む。受け取った値は保存しない。
import { loadCredentials, type CloudCredentials } from './auth'
import { SakuraCloudClient } from './client'
import { ObjectStorageClient } from './objectStorage'
import { checkRegistry, checkBilling, checkStorage, type ConnCheck } from './connectionCheck'

const ZONE = 'is1a' // 請求はアカウント単位（どのゾーン経由でも可）。cost ハンドラと同じ。

function usable(v: unknown): v is CloudCredentials {
  const c = v as any
  return !!c && typeof c.token === 'string' && typeof c.secret === 'string' && !!c.token.trim() && !!c.secret.trim()
}

export async function runCloudConnectionTest(arg?: unknown) {
  // 引数なし＝保存済みのキー。引数あり＝その値（形が違えば未登録扱い。保存済みへは落とさない）。
  const given = arg !== undefined && arg !== null
  const creds: CloudCredentials | null = given
    ? (usable(arg) ? { token: (arg as any).token.trim(), secret: (arg as any).secret.trim() } : null)
    : loadCredentials()
  if (!creds) {
    const ng: ConnCheck = { ok: false, message: 'クラウドのAPIキーが未登録です' }
    return {
      ok: false,
      checks: { apprun: ng, registry: ng, billing: ng, storage: ng },
      message: given ? ng.message : '認証情報が保存されていません',
    }
  }
  // ドライランは mutating のみに効く。各チェックは GET なので実行される（POST・PUT・DELETE は動かない）。
  const client = new SakuraCloudClient({ credentials: creds, dryRun: true })

  // (1) AppRun 参照。testConnection() が既に必要な形を返すのでそのまま使う。
  const apprun: ConnCheck = await client.testConnection()

  // (2) コンテナレジストリ 一覧（IaaS CommonServiceItem の GET）。専有型と同じ1つの判断（checkRegistry）。
  const registry: ConnCheck = await checkRegistry(client, ZONE)

  // (3) 請求（コスト）参照。専有型と判断・表示を複製しない（掟10・roadmap #35）。
  const billing: ConnCheck = await checkBilling(client, ZONE)

  // (4) オブジェクトストレージ（保存場所）参照。サイト一覧の GET だけ。専有型と同じ1つの判断（checkStorage）。
  const storage: ConnCheck = await checkStorage(new ObjectStorageClient({ credentials: creds, dryRun: true }))

  return { ok: apprun.ok && registry.ok && billing.ok && storage.ok, checks: { apprun, registry, billing, storage } }
}
