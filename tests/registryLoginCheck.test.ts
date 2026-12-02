import { describe, it, expect } from 'vitest'
import { checkRegistryLogin } from '../src/main/cloud/registryLoginCheck'

// コンテナレジストリの接続テスト。偽の fetch に流して、呼んだ要求の一覧（宛先・頭・redirect）を検査する。
// 401 の challenge（Bearer・auth.sakuracr.jp）は実測（2026-12-02・使い捨てのレジストリ）。token の口の応答は仕様と偽物のみ。404 は実測（2026-12-01・実在しない名前・認証なし GET /v2/・JSON）。

type Req = { url: string; headers: Record<string, string>; redirect: unknown; method: string; signal?: unknown }
const INFO = { name: 'koto-test-reg', user: 'koto-user', password: 'S3cretPassw0rd!' }
const B64 = Buffer.from(`${INFO.user}:${INFO.password}`).toString('base64')
const BASIC = `Basic ${B64}`
const ERR401 = { errors: [{ code: 'UNAUTHORIZED', message: 'authentication required' }] }

function fake(steps: Array<Response | Error>) {
  const reqs: Req[] = []
  const fn = (async (input: any, init: any = {}) => {
    reqs.push({ url: String(input), headers: { ...(init.headers ?? {}) }, redirect: init.redirect, method: init.method, signal: init.signal })
    const r = steps[reqs.length - 1]
    if (!r) throw new Error('想定外の要求')
    if (r instanceof Error) throw r
    return r
  }) as unknown as typeof fetch
  return { fn, reqs }
}
const res = (status: number, body: unknown = ERR401, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const BASIC_CH = { 'www-authenticate': 'Basic realm="registry"' }
const BEARER_CH = { 'www-authenticate': 'Bearer realm="https://auth.example/token",service="registry"' }
const REAL_CH = { 'www-authenticate': 'Bearer realm="https://auth.sakuracr.jp/token/",service="koto-test-reg.sakuracr.jp"' }
const TOKEN_URL = 'https://auth.sakuracr.jp/token/?service=koto-test-reg.sakuracr.jp'
const TOKEN = 'eyJhbGciOiJSUzI1NiJ9.TOKENBODY.sigsigsig'
const WARN = '接続はできましたが、ユーザー名とパスワードは確認できませんでした。'
const BAD = 'コンテナレジストリのユーザー名かパスワードが正しくありません。'
const NOTFOUND = 'この名前のコンテナレジストリが見つかりませんでした。'

describe('コンテナレジストリの接続テスト（2段）', () => {
  it('★★ 401 → Basic で 200: ok。1段目に Authorization が無く、2段目だけにある。宛先は /v2/ だけ・redirect は manual', async () => {
    const { fn, reqs } = fake([res(401, ERR401, BASIC_CH), res(200, {})])
    expect(await checkRegistryLogin(INFO, { fetchFn: fn })).toEqual({ ok: true, message: '接続OK（ログインできました）' })
    expect(reqs).toHaveLength(2)
    for (const r of reqs) {
      expect(r.url).toBe('https://koto-test-reg.sakuracr.jp/v2/')
      expect(r.method).toBe('GET')
      expect(r.redirect).toBe('manual')
    }
    expect(Object.keys(reqs[0].headers).map(k => k.toLowerCase())).not.toContain('authorization')
    expect(reqs[1].headers.Authorization).toBe(BASIC)
  })
  it('★★ 404 なら2段目を呼ばず、見つからない文＋詳細', async () => {
    const { fn, reqs } = fake([res(404, { errors: [{ code: 'NOT_FOUND', message: 'no such registry' }] })])
    const r = await checkRegistryLogin(INFO, { fetchFn: fn })
    expect(r.ok).toBe(false)
    expect(r.message).toContain(NOTFOUND)
    expect(r.message).toContain('HTTP 404')
    expect(reqs).toHaveLength(1)
  })
  it('★★ 1段目 401 → 2段目 401（Basic）: ng', async () => {
    const r = await checkRegistryLogin(INFO, { fetchFn: fake([res(401, ERR401, BASIC_CH), res(401)]).fn })
    expect(r.ok).toBe(false)
    expect(r.warn).toBeUndefined()
    expect(r.message).toContain(BAD)
    expect(r.message).toContain('HTTP 401')
  })
  it('★★ 1段目 401 → 2段目 403: ng', async () => {
    const r = await checkRegistryLogin(INFO, { fetchFn: fake([res(401, ERR401, BASIC_CH), res(403, { errors: [{ code: 'DENIED' }] })]).fn })
    expect(r.ok).toBe(false)
    expect(r.message).toContain(BAD)
  })
  it('★★ 1段目 401 → 2段目 500: 番号つきの ng', async () => {
    const r = await checkRegistryLogin(INFO, { fetchFn: fake([res(401, ERR401, BASIC_CH), res(500, 'oops')]).fn })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('HTTP 500')
  })
  it('★★ 1段目 200（認証なしで通る）→ 2段目 200: ok ではなく warn', async () => {
    const r = await checkRegistryLogin(INFO, { fetchFn: fake([res(200, {}), res(200, {})]).fn })
    expect(r).toEqual({ ok: true, warn: true, message: WARN })
  })
  it('★★ 1段目 200 → 2段目 401/403: ng（同じ文）', async () => {
    for (const s of [401, 403]) {
      const r = await checkRegistryLogin(INFO, { fetchFn: fake([res(200, {}), res(s)]).fn })
      expect(r.ok).toBe(false)
      expect(r.message).toContain(BAD)
    }
  })
  it('★★ Bearer の challenge で realm が対象外（例 auth.example）: 何も送らず warn。要求は /v2/ への1本だけ', async () => {
    const { fn, reqs } = fake([res(401, ERR401, BEARER_CH)])
    expect(await checkRegistryLogin(INFO, { fetchFn: fn })).toEqual({ ok: true, warn: true, message: WARN })
    expect(reqs).toHaveLength(1)
    expect(reqs[0].url).toBe('https://koto-test-reg.sakuracr.jp/v2/')
  })
  it('★★ 1段目 3xx: 追わず ng。要求は1本だけで、別の宛先へ行かない', async () => {
    const { fn, reqs } = fake([new Response(null, { status: 301, headers: { location: 'https://evil.example/v2/' } })])
    const r = await checkRegistryLogin(INFO, { fetchFn: fn })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('確認できませんでした')
    expect(reqs).toHaveLength(1)
  })
  it('★★ 2段目 3xx: Authorization を付けた要求は同じ宛先への1本だけで、別の宛先へ送らない', async () => {
    const { fn, reqs } = fake([res(401, ERR401, BASIC_CH), new Response(null, { status: 302, headers: { location: 'https://evil.example/' } })])
    const r = await checkRegistryLogin(INFO, { fetchFn: fn })
    expect(r.ok).toBe(false)
    expect(reqs).toHaveLength(2)
    expect(reqs.every(q => q.url.startsWith('https://koto-test-reg.sakuracr.jp/'))).toBe(true)
  })
  it('★★ 1段目がほかの番号: 番号つき ng で2段目を呼ばない', async () => {
    const { fn, reqs } = fake([res(503, 'down')])
    const r = await checkRegistryLogin(INFO, { fetchFn: fn })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('HTTP 503')
    expect(reqs).toHaveLength(1)
  })
  it('★★ 要求に時間切れの signal が付く（応答の無いレジストリで止まらない）', async () => {
    const { fn, reqs } = fake([res(401, ERR401, BASIC_CH), res(200, {})])
    await checkRegistryLogin(INFO, { fetchFn: fn })
    expect(reqs).toHaveLength(2)
    for (const q of reqs) expect(q.signal).toBeInstanceOf(AbortSignal)
  })
  it('★★ 本文が HTML でも詳細に残る', async () => {
    const r = await checkRegistryLogin(INFO, { fetchFn: fake([res(404, '<html>Not Found</html>')]).fn })
    expect(r.message).toContain('Not Found')
  })
  const BAD_NAMES = ['', 'a/b', 'a b', 'a.com/x', 'a#b', 'a@evil.com', 'a:443', 'a\\b', '名前', 'a?x=1', 'a.b', '..']
  for (const name of BAD_NAMES) {
    it(`★★ 名前が不正（${JSON.stringify(name)}）なら通信しない`, async () => {
      const { fn, reqs } = fake([res(200, {})])
      const r = await checkRegistryLogin({ ...INFO, name }, { fetchFn: fn })
      expect(r.ok).toBe(false)
      expect(reqs).toHaveLength(0)
    })
  }
  it('★★ ユーザー名かパスワードが空なら通信しない', async () => {
    const { fn, reqs } = fake([res(200, {})])
    expect((await checkRegistryLogin({ ...INFO, password: '' }, { fetchFn: fn })).ok).toBe(false)
    expect((await checkRegistryLogin({ ...INFO, user: '' }, { fetchFn: fn })).ok).toBe(false)
    expect(reqs).toHaveLength(0)
  })
  it('★★ 結果の文にパスワードも Basic の値も出ない（相手の本文が返してきても）', async () => {
    const echo = { errors: [{ message: `bad ${INFO.password} / ${B64}` }] }
    for (const steps of [[res(401, ERR401, BASIC_CH), res(401, echo)], [res(404, echo)], [res(200, {}), res(403, echo)], [res(401, ERR401, BASIC_CH), res(500, echo)]]) {
      const r = await checkRegistryLogin(INFO, { fetchFn: fake(steps).fn })
      expect(r.message).not.toContain(INFO.password)
      expect(r.message).not.toContain(B64)
    }
  })
  it('★★ 回線断: 名前が引けず回線も無い → 回線の文。回線はあるのに名前が引けない → レジストリの文', async () => {
    const dns = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND koto-test-reg.sakuracr.jp'), { code: 'ENOTFOUND' }) })
    const off = await checkRegistryLogin(INFO, { fetchFn: fake([dns()]).fn, probeOnline: async () => false })
    expect(off.ok).toBe(false)
    expect(off.message).not.toContain('削除されたか、一時的に使えない')
    const online = await checkRegistryLogin(INFO, { fetchFn: fake([dns()]).fn, probeOnline: async () => true })
    expect(online.ok).toBe(false)
    expect(online.message).toContain('削除されたか、一時的に使えない')
    expect(online.message).toContain('ENOTFOUND')
  })
  it('★★ 時間切れは文になり、例外を外へ出さない', async () => {
    const t = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    const r = await checkRegistryLogin(INFO, { fetchFn: fake([t]).fn })
    expect(r.ok).toBe(false)
    expect(r.message).toBeTruthy()
  })
  it('★★ 2段目の通信が切れても文になる', async () => {
    const r = await checkRegistryLogin(INFO, { fetchFn: fake([res(401, ERR401, BASIC_CH), new TypeError('fetch failed')]).fn, probeOnline: async () => false })
    expect(r.ok).toBe(false)
  })
  describe('token 認証（Bearer の challenge・realm は auth.sakuracr.jp だけ）', () => {
    it('★★ realm へ Basic つき GET（service だけ・scope なし）→ 200 で ok・warn なし。本文のトークンは message に出ない', async () => {
      const { fn, reqs } = fake([res(401, ERR401, REAL_CH), res(200, { token: TOKEN, access_token: TOKEN, expires_in: 300 })])
      const r = await checkRegistryLogin(INFO, { fetchFn: fn })
      expect(r).toEqual({ ok: true, message: '接続OK（ログインできました）' })
      expect(reqs).toHaveLength(2)
      expect(reqs[1].url).toBe(TOKEN_URL)
      expect(reqs[1].method).toBe('GET')
      expect(reqs[1].redirect).toBe('manual')
      expect(reqs[1].signal).toBeInstanceOf(AbortSignal)
      expect(reqs[1].headers.Authorization).toBe(BASIC)
      expect(Object.keys(reqs[0].headers).map(k => k.toLowerCase())).not.toContain('authorization')
      expect(JSON.stringify(r)).not.toContain('TOKENBODY')
    })
    it('★★ realm が 401・403: BAD_LOGIN（HTTP 番号つき）', async () => {
      for (const s of [401, 403]) {
        const r = await checkRegistryLogin(INFO, { fetchFn: fake([res(401, ERR401, REAL_CH), res(s)]).fn })
        expect(r.ok).toBe(false)
        expect(r.warn).toBeUndefined()
        expect(r.message).toContain(BAD)
        expect(r.message).toContain(`HTTP ${s}`)
      }
    })
    const BAD_REALMS = ['https://evil.example/token', 'http://auth.sakuracr.jp/token', 'https://auth.sakuracr.jp.evil.example/', 'https://auth.sakuracr.jp@evil.example/', 'https://auth.sakuracr.jp:8443/token', 'https://user:pw@auth.sakuracr.jp/token', 'https://other.sakuracr.jp/token', 'https://koto-test-reg.sakuracr.jp/token', 'not a url']
    for (const realm of BAD_REALMS) {
      it(`★★ realm が対象外（${realm}）: realm へ何も送らない・warn`, async () => {
        const { fn, reqs } = fake([res(401, ERR401, { 'www-authenticate': `Bearer realm="${realm}",service="koto-test-reg.sakuracr.jp"` }), res(200, {})])
        expect(await checkRegistryLogin(INFO, { fetchFn: fn })).toEqual({ ok: true, warn: true, message: WARN })
        expect(reqs).toHaveLength(1)
        expect(reqs.every(q => !q.headers.Authorization)).toBe(true)
      })
    }
    it('★★ realm に scope や service が付いていても、送る URL は ?service=<challenge の service> だけ', async () => {
      const ch = { 'www-authenticate': 'Bearer realm="https://auth.sakuracr.jp/token/?scope=x&service=evil#frag",service="koto-test-reg.sakuracr.jp"' }
      const { fn, reqs } = fake([res(401, ERR401, ch), res(200, {})])
      await checkRegistryLogin(INFO, { fetchFn: fn })
      expect(reqs[1].url).toBe(TOKEN_URL)
    })
    it('★★ challenge が壊れている・service が無い・realm が無い: 送らない・warn', async () => {
      for (const ch of ['Bearer', 'Bearer realm="https://auth.sakuracr.jp/token/"', 'Bearer service="x.sakuracr.jp"', 'Bearer realm=https://auth.sakuracr.jp/token/,service=x', 'Bearer realm="https://auth.sakuracr.jp/token/",service=""', '']) {
        const { fn, reqs } = fake([res(401, ERR401, ch ? { 'www-authenticate': ch } : {}), res(200, {})])
        expect(await checkRegistryLogin(INFO, { fetchFn: fn })).toEqual({ ok: true, warn: true, message: WARN })
        expect(reqs).toHaveLength(1)
      }
    })
    it('★★ realm が 302: REDIRECTED・追わない。500: 接続できませんでした＋詳細', async () => {
      const a = fake([res(401, ERR401, REAL_CH), new Response(null, { status: 302, headers: { location: 'https://evil.example/' } })])
      const r1 = await checkRegistryLogin(INFO, { fetchFn: a.fn })
      expect(r1.ok).toBe(false)
      expect(r1.message).toContain('別の場所へ案内')
      expect(a.reqs).toHaveLength(2)
      const r2 = await checkRegistryLogin(INFO, { fetchFn: fake([res(401, ERR401, REAL_CH), res(500, 'oops')]).fn })
      expect(r2.ok).toBe(false)
      expect(r2.message).toContain('コンテナレジストリに接続できませんでした。')
      expect(r2.message).toContain('HTTP 500')
    })
    it('★★ realm への通信が切れても文になる', async () => {
      const r = await checkRegistryLogin(INFO, { fetchFn: fake([res(401, ERR401, REAL_CH), new TypeError('fetch failed')]).fn, probeOnline: async () => false })
      expect(r.ok).toBe(false)
    })
    it('★★ どの結果の message にも password と base64 が出ない（realm の本文が返してきても）', async () => {
      const echo = { errors: [{ message: `bad ${INFO.password} / ${B64}` }] }
      for (const s of [401, 403, 500]) {
        const r = await checkRegistryLogin(INFO, { fetchFn: fake([res(401, ERR401, REAL_CH), res(s, echo)]).fn })
        expect(r.message).not.toContain(INFO.password)
        expect(r.message).not.toContain(B64)
      }
      const ok = await checkRegistryLogin(INFO, { fetchFn: fake([res(401, ERR401, REAL_CH), res(200, { token: INFO.password })]).fn })
      expect(ok.message).not.toContain(INFO.password)
    })
  })
})
