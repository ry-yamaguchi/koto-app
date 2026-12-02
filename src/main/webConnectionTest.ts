// 認証情報の窓の接続テスト（Tavily・Brave Search）。キーは引数で受け、保存しない（掟4）。
// Tavily は利用状況（GET /usage）だけを読み、検索（/search）は呼ばない。
// Brave は、キーだけを確かめる口が原本に無いので、検索を1回行う（毎月のクレジットから引かれる）。
// 3xx は追わない（redirect: 'manual'）。認証の頭を別の宛先へ送らないため。fetch は引数で受ける（偽物で試すため）。
import { failureText, withHttpDetail } from '../shared/failureText'
import { scrubSecrets } from './scrubSecrets'
import { readFailureBody, braveFailureText, braveRequest, tavilyKeyInvalidText } from './webSearchFailure'

export type KeyTestReply = { ok: boolean; message?: string }
type FetchFn = typeof fetch

export const TEST_TIMEOUT_MS = 15000
const TAVILY_USAGE_URL = 'https://api.tavily.com/usage'
const TAVILY_TEST_RATE = '接続テストの回数の上限に達しました。しばらくしてからお試しください。'
const REDIRECT_NOTE = '接続先が別の場所へ案内したため、確認できませんでした。'

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
const fmt = (n: number): string => n.toLocaleString('en-US')

/** 200 の本文から「今月の利用」を取る。account.plan_usage と plan_limit が両方とも 0 以上の有限の数のときだけ。 */
function usageNote(body: unknown): string {
  const account = body && typeof body === 'object' ? (body as { account?: unknown }).account : null
  if (!account || typeof account !== 'object') return ''
  const { plan_usage: used, plan_limit: limit } = account as { plan_usage?: unknown; plan_limit?: unknown }
  return isCount(used) && isCount(limit) ? `（今月の利用: ${fmt(used)} / ${fmt(limit)}）` : ''
}

/** 結果の文に、いま使ったキーの値を出さない。 */
const scrubReply = (r: KeyTestReply, key: string): KeyTestReply => ({ ...r, message: r.message === undefined ? undefined : scrubSecrets(r.message, key) })

export async function testTavilyKey(key: string, fetchFn: FetchFn = fetch): Promise<KeyTestReply> {
  const k = (key ?? '').trim()
  if (!k) return { ok: false, message: 'キーが空です' }
  return scrubReply(await runTavily(k, fetchFn), k)
}

async function runTavily(k: string, fetchFn: FetchFn): Promise<KeyTestReply> {
  try {
    const res = await fetchFn(TAVILY_USAGE_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${k}`, Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    })
    if (res.status === 200) {
      let body: unknown = null
      try { body = await res.json() } catch { /* 読めなければ数字を出さない */ }
      return { ok: true, message: `接続OK${usageNote(body)}` }
    }
    if (res.status >= 300 && res.status < 400) return { ok: false, message: withHttpDetail(REDIRECT_NOTE, { status: res.status }) }
    const d = { status: res.status, body: await readFailureBody(res) }
    if (res.status === 401) return { ok: false, message: tavilyKeyInvalidText(d) }
    if (res.status === 429) return { ok: false, message: withHttpDetail(TAVILY_TEST_RATE, d) }
    return { ok: false, message: withHttpDetail(`接続に失敗しました（HTTP ${res.status}）`, d) }
  } catch (e) {
    return { ok: false, message: failureText(e, { readOnly: true }) }
  }
}

export async function testBraveKey(key: string, fetchFn: FetchFn = fetch): Promise<KeyTestReply> {
  const k = (key ?? '').trim()
  if (!k) return { ok: false, message: 'キーが空です' }
  return scrubReply(await runBrave(k, fetchFn), k)
}

async function runBrave(k: string, fetchFn: FetchFn): Promise<KeyTestReply> {
  try {
    const { url, headers } = braveRequest(k, 'test', 1)
    const res = await fetchFn(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(TEST_TIMEOUT_MS) })
    if (res.status === 200) return { ok: true, message: '接続OK' }
    if (res.status >= 300 && res.status < 400) return { ok: false, message: withHttpDetail(REDIRECT_NOTE, { status: res.status }) }
    return { ok: false, message: braveFailureText(res.status, await readFailureBody(res)) }
  } catch (e) {
    return { ok: false, message: failureText(e, { readOnly: true }) }
  }
}
