// Web検索（Brave・Tavily）の失敗の読み取り。search_web（ipc/web.ts）と接続テスト（webConnectionTest.ts）が、この1か所を通る。
// 番号と error.code の対応は Brave の原本（認証・レート制限の説明）による。本文を読めないときは番号だけで決める。
import { withHttpDetail } from '../shared/failureText'

/** 失敗の応答の本文（JSON なら解析した値・読めなければ文字列・読めなければ空）。 */
export async function readFailureBody(res: Response): Promise<unknown> {
  try {
    const text = (await res.text()).slice(0, 2000)
    try { return JSON.parse(text) } catch { return text }
  } catch {
    return '' // 本文が読めなくても番号は残す
  }
}

/** Brave の { type, error: { code, status, detail } } から error.code を取る。読めなければ ''。 */
function braveCodeOf(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const err = (body as { error?: unknown }).error
  if (!err || typeof err !== 'object') return ''
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' ? code : ''
}

/** Brave の失敗の文（番号と相手の本文を詳細に添える）。search_web と接続テストで同じ。 */
export function braveFailureText(status: number, body: unknown): string {
  const code = braveCodeOf(body)
  const d = { status, body }
  if (status === 401 || status === 403) return withHttpDetail('Brave検索のAPIキーが無効です。認証情報で確認してください。', d)
  if (status === 422 && code.startsWith('SUBSCRIPTION_TOKEN_')) return withHttpDetail('Brave検索のAPIキーが無効です。認証情報で確認してください。', d)
  if (status === 429 && code === 'RATE_LIMITED') return withHttpDetail('Brave検索が混み合っています。少し待って、再度お試しください。', d)
  if (status === 429) return withHttpDetail('Brave検索の利用制限に達しました（無料クレジットは毎月$5で、約1,000回です）', d)
  if (status === 402) return withHttpDetail('Brave検索のクレジットの残高か、設定した上限が足りません。', d)
  return withHttpDetail(`Brave検索に失敗しました（HTTP ${status}）`, d)
}

/** Tavily のキーが無効なときの文（検索と接続テストで同じ）。 */
export function tavilyKeyInvalidText(d: { status: number; body: unknown }): string {
  return withHttpDetail('TavilyのAPIキーが無効です。認証情報で確認してください。', d)
}

/** Tavily の検索（/search）の失敗の文。 */
export function tavilyFailureText(status: number, body: unknown): string {
  const d = { status, body }
  if (status === 401 || status === 403) return tavilyKeyInvalidText(d)
  if (status === 429 || status === 432) return withHttpDetail('Tavilyの利用制限に達しました（無料枠は月1,000回）', d)
  return withHttpDetail(`Tavily検索に失敗しました（HTTP ${status}）`, d)
}

/** Brave の検索の宛先と頭（search_web と接続テストで同じ）。 */
export function braveRequest(key: string, query: string, count: number): { url: URL; headers: Record<string, string> } {
  const url = new URL('https://api.search.brave.com/res/v1/web/search')
  url.searchParams.set('q', query)
  url.searchParams.set('count', String(count))
  url.searchParams.set('country', 'JP')
  url.searchParams.set('search_lang', 'jp')
  return { url, headers: { 'X-Subscription-Token': key, Accept: 'application/json' } }
}
