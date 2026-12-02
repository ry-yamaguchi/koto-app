import { describe, it, expect } from 'vitest'
import { testTavilyKey, testBraveKey } from '../src/main/webConnectionTest'
import { braveFailureText } from '../src/main/webSearchFailure'
import { webSearch } from '../src/main/ipc/web'

// 認証情報の窓の接続テスト（Tavily・Brave Search）。偽の fetch に流し、呼んだ要求の一覧（宛先・メソッド・頭・redirect）を検査する。
// 偽の応答は原本（tavily-usage.md の example・Brave の認証・レート制限の説明）から写した。

type Req = { url: string; method: string; headers: Record<string, string>; redirect: unknown; hasSignal: boolean; body: unknown }
const KEY = 'tvly-FAKEKEY-1234567890'
const BKEY = 'BSA-fakebravekey-abcdef123456'

function fake(respond: (n: number) => Response | Error) {
  const reqs: Req[] = []
  const fn = (async (input: any, init: any = {}) => {
    reqs.push({ url: String(input), method: init.method ?? 'GET', headers: { ...(init.headers ?? {}) }, redirect: init.redirect, hasSignal: !!init.signal, body: init.body })
    const r = respond(reqs.length)
    if (r instanceof Error) throw r
    return r
  }) as unknown as typeof fetch
  return { fn, reqs }
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const braveErr = (status: number, code: string) => json(status, { type: 'ErrorResponse', error: { code, status, detail: `d-${code}` } })

describe('Tavily の接続テスト', () => {
  it('★★ /usage の GET 1本だけ。/search は呼ばない・redirect は manual・頭は Bearer・時間切れの印つき', async () => {
    const { fn, reqs } = fake(() => json(200, { account: { plan_usage: 150, plan_limit: 1000 } }))
    await testTavilyKey(` ${KEY} `, fn)
    expect(reqs).toHaveLength(1)
    expect(reqs[0].url).toBe('https://api.tavily.com/usage')
    expect(reqs[0].method).toBe('GET')
    expect(reqs[0].headers.Authorization).toBe(`Bearer ${KEY}`)
    expect(reqs[0].redirect).toBe('manual')
    expect(reqs[0].hasSignal).toBe(true)
    expect(reqs[0].body).toBeUndefined()
    expect(reqs.some(r => r.url.includes('/search'))).toBe(false)
  })
  it('★★ 空のキーは1本も呼ばない', async () => {
    const { fn, reqs } = fake(() => json(200, {}))
    expect((await testTavilyKey('  ', fn)).ok).toBe(false)
    expect(reqs).toHaveLength(0)
  })
  it('★★ 200: 今月の利用を3桁区切りで出す', async () => {
    const { fn } = fake(() => json(200, { account: { plan_usage: 1500, plan_limit: 15000 } }))
    expect(await testTavilyKey(KEY, fn)).toEqual({ ok: true, message: '接続OK（今月の利用: 1,500 / 15,000）' })
  })
  const BAD_SHAPES: Array<[string, unknown]> = [
    ['account が無い', { key: { usage: 1 } }],
    ['plan_limit が null', { account: { plan_usage: 5, plan_limit: null } }],
    ['plan_usage が文字列', { account: { plan_usage: '5', plan_limit: 10 } }],
    ['負の数', { account: { plan_usage: -1, plan_limit: 10 } }],
    ['無限大を JSON にした形（null）', { account: { plan_usage: 1e999, plan_limit: 10 } }],
    ['片方だけ', { account: { plan_usage: 5 } }],
    ['配列', [1, 2]],
    ['null', null],
  ]
  for (const [name, body] of BAD_SHAPES) {
    it(`★★ 形が違う（${name}）: 数字を出さず「接続OK」だけ`, async () => {
      const { fn } = fake(() => new Response(JSON.stringify(body), { status: 200 }))
      expect(await testTavilyKey(KEY, fn)).toEqual({ ok: true, message: '接続OK' })
    })
  }
  it('★★ 200 で本文が HTML・空: 「接続OK」だけ', async () => {
    expect(await testTavilyKey(KEY, fake(() => new Response('<html>x</html>', { status: 200 })).fn)).toEqual({ ok: true, message: '接続OK' })
    expect(await testTavilyKey(KEY, fake(() => new Response('', { status: 200 })).fn)).toEqual({ ok: true, message: '接続OK' })
  })
  it('★★ 0 / 0 も数として出す', async () => {
    const { fn } = fake(() => json(200, { account: { plan_usage: 0, plan_limit: 0 } }))
    expect((await testTavilyKey(KEY, fn)).message).toBe('接続OK（今月の利用: 0 / 0）')
  })
  it('★★ 401: 検索と同じ文＋詳細（番号と本文の理由）', async () => {
    const { fn } = fake(() => json(401, { detail: { error: 'Unauthorized: missing or invalid API key.' } }))
    const r = await testTavilyKey(KEY, fn)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('TavilyのAPIキーが無効です。認証情報で確認してください。')
    expect(r.message).toContain('HTTP 401')
  })
  it('★★ 429: 回数の上限の文＋詳細', async () => {
    const { fn } = fake(() => json(429, { detail: { error: 'Your request has been blocked due to excessive requests.' } }, { 'retry-after': '60' }))
    const r = await testTavilyKey(KEY, fn)
    expect(r.message).toContain('接続テストの回数の上限に達しました。しばらくしてからお試しください。')
    expect(r.message).toContain('HTTP 429')
  })
  it('★★ ほかの失敗は番号つき＋詳細（HTML の本文でも）', async () => {
    const r = await testTavilyKey(KEY, fake(() => new Response('<html>Bad Gateway</html>', { status: 502 })).fn)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('HTTP 502')
    expect(r.message).toContain('Bad Gateway')
  })
  it('★★ 3xx は追わず「確認できませんでした」。要求は1本だけ', async () => {
    const { fn, reqs } = fake(() => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }))
    const r = await testTavilyKey(KEY, fn)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('確認できませんでした')
    expect(reqs).toHaveLength(1)
  })
  it('★★ 時間切れ・回線断は文になる（例外を外へ出さない）', async () => {
    const t = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    expect((await testTavilyKey(KEY, fake(() => t).fn)).ok).toBe(false)
    const off = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND api.tavily.com'), { code: 'ENOTFOUND' }) })
    const r = await testTavilyKey(KEY, fake(() => off).fn)
    expect(r.ok).toBe(false)
    expect(r.message).toBeTruthy()
  })
  it('★★ 結果の文にキーの値が出ない（相手の本文が値を返してきても）', async () => {
    const { fn } = fake(() => json(401, { detail: { error: `bad key ${KEY}` } }))
    expect((await testTavilyKey(KEY, fn)).message).not.toContain(KEY)
  })
})

describe('Brave Search の接続テスト', () => {
  it('★★ 検索1本だけ（q=test・count=1・同じ宛先と頭）。redirect は manual', async () => {
    const { fn, reqs } = fake(() => json(200, { web: { results: [] } }))
    expect(await testBraveKey(` ${BKEY} `, fn)).toEqual({ ok: true, message: '接続OK' })
    expect(reqs).toHaveLength(1)
    const u = new URL(reqs[0].url)
    expect(u.origin + u.pathname).toBe('https://api.search.brave.com/res/v1/web/search')
    expect(u.searchParams.get('q')).toBe('test')
    expect(u.searchParams.get('count')).toBe('1')
    expect(reqs[0].method).toBe('GET')
    expect(reqs[0].headers['X-Subscription-Token']).toBe(BKEY)
    expect(reqs[0].redirect).toBe('manual')
    expect(reqs[0].hasSignal).toBe(true)
  })
  it('★★ 空のキーは0本', async () => {
    const { fn, reqs } = fake(() => json(200, {}))
    expect((await testBraveKey('', fn)).ok).toBe(false)
    expect(reqs).toHaveLength(0)
  })
  it('★★ 3xx は追わず、要求は1本だけ', async () => {
    const { fn, reqs } = fake(() => new Response(null, { status: 307, headers: { location: 'https://evil.example/' } }))
    const r = await testBraveKey(BKEY, fn)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('確認できませんでした')
    expect(reqs).toHaveLength(1)
  })
  it('★★ 時間切れ・回線断・結果の文にキーが出ない', async () => {
    const t = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    expect((await testBraveKey(BKEY, fake(() => t).fn)).ok).toBe(false)
    const off = new TypeError('fetch failed')
    expect((await testBraveKey(BKEY, fake(() => off).fn)).ok).toBe(false)
    const r = await testBraveKey(BKEY, fake(() => json(403, { error: { code: 'SUBSCRIPTION_TOKEN_INACTIVE', detail: `key ${BKEY}` } })).fn)
    expect(r.message).not.toContain(BKEY)
  })
})

// 失敗の番号と error.code の表（Brave の原本）。search_web と接続テストが同じ読み取りを通る
const INVALID = 'Brave検索のAPIキーが無効です。認証情報で確認してください。'
const BUSY = 'Brave検索が混み合っています。少し待って、再度お試しください。'
const LIMIT = 'Brave検索の利用制限に達しました'
const CREDIT = 'Brave検索のクレジットの残高か、設定した上限が足りません。'
const TABLE: Array<[number, string, string]> = [
  [422, 'SUBSCRIPTION_TOKEN_INVALID', INVALID],
  [403, 'SUBSCRIPTION_TOKEN_INACTIVE', INVALID],
  [403, 'SUBSCRIPTION_TOKEN_DEACTIVATED', INVALID],
  [401, 'ANY', INVALID],
  [429, 'RATE_LIMITED', BUSY],
  [429, 'QUOTA_LIMITED', LIMIT],
  [402, 'CREDIT_EXHAUSTED', CREDIT],
  [402, 'USAGE_LIMIT_EXCEEDED', CREDIT],
  [422, 'VALIDATION', 'Brave検索に失敗しました（HTTP 422）'],
  [500, 'INTERNAL', 'Brave検索に失敗しました（HTTP 500）'],
]
describe('Brave の失敗の読み取り（表）', () => {
  for (const [status, code, sentence] of TABLE) {
    it(`★★ ${status} ${code}`, async () => {
      const r = await testBraveKey(BKEY, fake(() => braveErr(status, code)).fn)
      expect(r.ok).toBe(false)
      expect(r.message).toContain(sentence)
      expect(r.message).toContain(`HTTP ${status}`)
      // search_web も同じ文（同じ関数を通る）
      expect(braveFailureText(status, { error: { code } })).toContain(sentence)
    })
  }
  it('★★ 422 で code が SUBSCRIPTION_TOKEN_* でなければ「キーが無効」と言わない', async () => {
    const r = await testBraveKey(BKEY, fake(() => braveErr(422, 'VALIDATION')).fn)
    expect(r.message).not.toContain('APIキーが無効です')
  })
  it('★★ 本文が読めない（HTML・空）ときは番号だけで決める', async () => {
    expect(braveFailureText(429, '<html>x</html>')).toContain(LIMIT)
    expect(braveFailureText(402, '')).toContain(CREDIT)
    expect(braveFailureText(401, undefined)).toContain(INVALID)
    expect(braveFailureText(422, '<html>x</html>')).not.toContain('APIキーが無効です')
  })
  it('★★ search_web（webSearch）も 422 SUBSCRIPTION_TOKEN_INVALID を「キーが無効」と言う', async () => {
    const orig = globalThis.fetch
    ;(globalThis as any).fetch = async () => braveErr(422, 'SUBSCRIPTION_TOKEN_INVALID')
    try {
      await expect(webSearch('brave', 'k', 'q')).rejects.toThrow(INVALID)
    } finally { globalThis.fetch = orig }
  })
  it('★★ search_web の Tavily の文は今のまま（401/403・429/432・その他）', async () => {
    const orig = globalThis.fetch
    try {
      for (const [status, text] of [[401, 'TavilyのAPIキーが無効です。認証情報で確認してください。'], [403, 'TavilyのAPIキーが無効です'], [429, 'Tavilyの利用制限に達しました（無料枠は月1,000回）'], [432, 'Tavilyの利用制限に達しました'], [500, 'Tavily検索に失敗しました（HTTP 500）']] as const) {
        ;(globalThis as any).fetch = async () => json(status, { detail: { error: 'x' } })
        await expect(webSearch('tavily', 'k', 'q')).rejects.toThrow(text)
      }
    } finally { globalThis.fetch = orig }
  })
})
