// さくらのクラウドの API が 401・403 を返したときの、固定の文と詳細（純関数のみ）。
// 状態の番号で決めた固定の文を返す口は、番号と相手の本文（原文）を捨てずに「詳細: HTTP <番号> <理由>」を添える。
// 文の作りはここの1つに寄せる（shared/failureText.ts の withHttpDetail）。文の言い回しは変えない。
import { withHttpDetail } from '../../shared/failureText'

/** 鍵（APIキー）が断られたときの文（認証情報の画面で確かめてもらう）。 */
export const CLOUD_KEY_AUTH_SENTENCE = '認証に失敗しました。APIキーを確認してください。'

export type HttpFailure = { status: number; data?: unknown }

/** 401・403 の固定の文に、番号と相手の本文の理由を詳細として添える。 */
export function cloudAuthFailure(sentence: string, r: HttpFailure): string {
  return withHttpDetail(sentence, { status: r.status, body: r.data })
}

/** APIキーが断られた文（詳細つき）。 */
export function cloudKeyAuthFailure(r: HttpFailure): string {
  return cloudAuthFailure(CLOUD_KEY_AUTH_SENTENCE, r)
}

/**
 * 応答が 401・403（APIキーが断られた）なら、画面へ返す失敗（詳細つき）を返す。違えば null。
 * 読み取り・設定の口（cloud:cost・appUrl・appHealth・listVersions・getTraffics・getAccessLimit・setAccessLimit）が
 * 同じ判定と文を1つの形で使う（口ごとに文を書き写さない）。
 */
export function cloudKeyRefused(r: { dryRun?: boolean; status?: number; data?: unknown }): { ok: false; message: string } | null {
  if (r.dryRun === false && (r.status === 401 || r.status === 403)) {
    return { ok: false, message: cloudKeyAuthFailure({ status: r.status, data: r.data }) }
  }
  return null
}
