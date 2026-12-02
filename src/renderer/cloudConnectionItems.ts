// 接続テスト（さくらのクラウド共用型）の結果を、チェックリストの行にする。
// 認証情報の窓（CredentialsTestButtons.tsx の CloudTestButton）と AppRun の手順1（AppRunPanel.tsx）が同じものを通る（掟10）。
import type { ConnectionCheckItem } from './components/ConnectionChecklist'

export type CloudConnCheck = { ok: boolean; status?: number; message?: string }
export type CloudConnChecks = { apprun: CloudConnCheck; registry: CloudConnCheck; billing: CloudConnCheck; storage: CloudConnCheck }

/** オブジェクトストレージの行の名前。専有型の手順1も同じ名前を使う。 */
export const STORAGE_CHECK_LABEL = 'オブジェクトストレージ 参照'

/** 手順1・認証情報の窓の両方が、結果の下に添える断り（確かめていないことを言い過ぎない）。 */
export const CLOUD_CHECK_NOTE = '※ 「作成」権限は実際に作成するまで確認できません。'

/** 認証情報の窓で、トークンかシークレットが空のまま接続テストを押したときの文（ほかの欄の「トークンが空です」と同じ形）。 */
export const CLOUD_EMPTY_KEY_TEXT = 'トークンかシークレットが空です'

const REGISTRY_ROW = { key: 'registry', label: 'コンテナレジストリ 一覧' }
const BILLING_ROW = { key: 'billing', label: '請求（コスト）参照' }
const STORAGE_ROW = { key: 'storage', label: STORAGE_CHECK_LABEL }

export type DedicatedConnChecks = { api: CloudConnCheck; registry: CloudConnCheck; billing: CloudConnCheck; storage: CloudConnCheck }

/** 専有型の手順1の内訳。違うのは最初の行（専有型API）だけで、あとの3行は共用型と同じ定義から引く。 */
export function dedicatedCheckItems(c: DedicatedConnChecks): ConnectionCheckItem[] {
  return [
    { key: 'api', label: '専有型API 参照（制限・プラン）', ok: c.api.ok, message: c.api.message },
    { ...REGISTRY_ROW, ok: c.registry.ok, message: c.registry.message },
    { ...BILLING_ROW, ok: c.billing.ok, message: c.billing.message },
    { ...STORAGE_ROW, ok: c.storage.ok, message: c.storage.message },
  ]
}

export function cloudCheckItems(c: CloudConnChecks): ConnectionCheckItem[] {
  return [
    { key: 'apprun', label: 'AppRun 参照', ok: c.apprun.ok, message: c.apprun.message },
    { ...REGISTRY_ROW, ok: c.registry.ok, message: c.registry.message },
    { ...BILLING_ROW, ok: c.billing.ok, message: c.billing.message },
    { ...STORAGE_ROW, ok: c.storage.ok, message: c.storage.message },
  ]
}
