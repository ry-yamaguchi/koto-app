// コンテナレジストリの接続テスト（保存済みの name・user・password でログインできるかを GET だけで確かめる）。
// electron に依存しない。fetch は引数で受ける（偽物で試すため）。何も作らない・消さない・Docker も crane も起動しない・一時ファイルに認証を書かない。
// 確かめ方（実測 2026-12-02・使い捨てのレジストリ: 認証なしの GET /v2/ は 401 で、www-authenticate は
// Bearer realm="https://auth.sakuracr.jp/token/",service="<名前>.sakuracr.jp"。/v2/ へ Basic を送っても通らない）:
//   1段目 認証なしで GET https://<name>.sakuracr.jp/v2/（宛先の存在と、認証の方式を知る）。
//   2段目 Basic の challenge なら同じ /v2/ へ Basic。Bearer の challenge なら realm（https の auth.sakuracr.jp だけ）へ
//         ?service=<service> を付けて Basic で GET（Docker の token 認証の仕様どおり）。200 ならログインできた。応答の本文（トークン）は読まない。
// 1段目が 200 のときは認証なしで通るので、2段目が 200 でも合っているとは言えない（warn）。
// 3xx は追わない（redirect: 'manual'）。認証の頭を別の宛先へ送らないため。
// 原本: https://manual.sakura.ad.jp/cloud/appliance/container-registry/（/v2/ のリクエストがログイン操作。token 方式の記載は無い）、
//       https://distribution.github.io/distribution/spec/auth/token/（token の口は Basic を受けられる・誤資格情報は 401）。
// 実測 2026-12-02: 使い捨てのレジストリの token の口へ scope なし・誤った資格情報（ダミー）で GET → 401、資格情報なしでも 401（匿名トークンは返さない）。
// 未確認: 正しいパスワードで 200 になること（実機待ち）。
import { classifyFailure, failureText, withFailureDetail, withHttpDetail } from '../../shared/failureText'
import { validateRegistryServer } from './docker'
import { probeOnline } from '../net/onlineProbe'
import { readFailureBody } from '../webSearchFailure'
import { scrubSecrets } from '../scrubSecrets'

export type RegistryInfo = { name: string; user: string; password: string }
export type RegistryCheckReply = { ok: boolean; warn?: boolean; message: string }
export interface RegistryCheckDeps {
  fetchFn?: typeof fetch
  probeOnline?: () => Promise<boolean>
}

export const REGISTRY_CHECK_TIMEOUT_MS = 15000
const NOT_FOUND = 'この名前のコンテナレジストリが見つかりませんでした。'
const BAD_LOGIN = 'コンテナレジストリのユーザー名かパスワードが正しくありません。'
const UNVERIFIED = '接続はできましたが、ユーザー名とパスワードは確認できませんでした。'
const REDIRECTED = '接続先が別の場所へ案内したため、確認できませんでした。'

type Hop = { status: number; body: unknown; challenge: string }

const TOKEN_HOST = 'auth.sakuracr.jp'

/** Bearer の challenge から realm と service を取り出す（key="value" の並び）。realm は https の auth.sakuracr.jp だけ。壊れていれば null。 */
function bearerTarget(challenge: string): { realm: URL; service: string } | null {
  const t = challenge.trim()
  if (!/^bearer\s/i.test(t)) return null
  const params = new Map<string, string>()
  const re = /([A-Za-z_][A-Za-z0-9_-]*)="([^"]*)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(t.slice(6)))) if (!params.has(m[1].toLowerCase())) params.set(m[1].toLowerCase(), m[2])
  const realmStr = params.get('realm')
  const service = params.get('service')
  if (!realmStr || !service) return null
  let realm: URL
  try { realm = new URL(realmStr) } catch { return null }
  if (realm.protocol !== 'https:' || realm.hostname !== TOKEN_HOST || realm.port !== '' || realm.username || realm.password) return null
  return { realm, service }
}

export async function checkRegistryLogin(info: RegistryInfo, deps: RegistryCheckDeps = {}): Promise<RegistryCheckReply> {
  const fetchFn = deps.fetchFn ?? fetch
  const { user, password } = info
  const secrets = [password, Buffer.from(`${user}:${password}`).toString('base64')]
  const done = (r: RegistryCheckReply): RegistryCheckReply => ({ ...r, message: scrubSecrets(r.message, ...secrets) })

  // 宛先は https://<name>.sakuracr.jp だけ。名前が検証を通らなければ、通信しない
  let host: string
  try {
    // ドットを含む名前は入れ子の別ホストになるので弾く（宛先は <名前>.sakuracr.jp の1段だけ）
    if (info.name.includes('.')) throw new Error('dot')
    host = `${validateRegistryServer(info.name)}.sakuracr.jp`
    if (new URL(`https://${host}/v2/`).hostname !== host.toLowerCase()) throw new Error('host')
  } catch {
    return done({ ok: false, message: 'コンテナレジストリの名前が正しくありません。' })
  }
  if (!user || !password) return done({ ok: false, message: 'コンテナレジストリのユーザー名かパスワードが保存されていません。' })
  const url = `https://${host}/v2/`

  const hop = async (authorization: string | null, target: string = url): Promise<Hop> => {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (authorization) headers.Authorization = authorization
    const res = await fetchFn(target, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(REGISTRY_CHECK_TIMEOUT_MS) })
    const status = res.status
    const challenge = res.headers?.get?.('www-authenticate') ?? ''
    const body = status === 200 || (status >= 300 && status < 400) ? '' : await readFailureBody(res)
    return { status, body, challenge }
  }
  const detail = (sentence: string, h: Hop): RegistryCheckReply => ({ ok: false, message: withHttpDetail(sentence, { status: h.status, body: h.body }) })

  try {
    let first: Hop
    try {
      first = await hop(null)
    } catch (e) {
      return done(await networkFailure(e, deps))
    }
    if (first.status === 404) return done(detail(NOT_FOUND, first))
    if (first.status >= 300 && first.status < 400) return done(detail(REDIRECTED, first))
    if (first.status !== 200 && first.status !== 401) return done(detail('コンテナレジストリに接続できませんでした。', first))
    const basic = first.challenge.trim().split(/\s+/)[0].toLowerCase() === 'basic'

    const basicAuth = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
    // Bearer（token 認証）: realm へ Basic で GET。本文（トークン）は読まない
    if (!basic && first.status === 401) {
      const target = bearerTarget(first.challenge)
      if (!target) return done({ ok: true, warn: true, message: UNVERIFIED })
      const u = new URL(target.realm.toString())
      u.search = new URLSearchParams({ service: target.service }).toString()
      u.hash = ''
      let tok: Hop
      try {
        tok = await hop(basicAuth, u.toString())
      } catch (e) {
        return done(await networkFailure(e, deps))
      }
      if (tok.status === 200) return done({ ok: true, message: '接続OK（ログインできました）' })
      if (tok.status >= 300 && tok.status < 400) return done(detail(REDIRECTED, tok))
      if (tok.status === 401 || tok.status === 403) return done(detail(BAD_LOGIN, tok))
      return done(detail('コンテナレジストリに接続できませんでした。', tok))
    }

    let second: Hop
    try {
      second = await hop(basicAuth)
    } catch (e) {
      return done(await networkFailure(e, deps))
    }
    if (second.status >= 300 && second.status < 400) return done(detail(REDIRECTED, second))
    if (second.status === 200) {
      return first.status === 401
        ? done({ ok: true, message: '接続OK（ログインできました）' })
        : done({ ok: true, warn: true, message: UNVERIFIED })
    }
    if (second.status === 401 || second.status === 403) return done(detail(BAD_LOGIN, second))
    return done(detail('コンテナレジストリに接続できませんでした。', second))
  } catch (e) {
    return done({ ok: false, message: failureText(e, { readOnly: true }) })
  }
}

/** 通信の失敗の文。名前が引けない失敗は、レジストリの不調も回線断も同じになるので、回線があるかを別に確かめてから見立てる（imageFailure と同じ作り）。 */
async function networkFailure(e: unknown, deps: RegistryCheckDeps): Promise<RegistryCheckReply> {
  const info = classifyFailure(e)
  if (info.kind === 'offline' && info.code === 'ENOTFOUND' && await (deps.probeOnline ?? probeOnline)()) {
    return { ok: false, message: withFailureDetail('レジストリに接続できませんでした。削除されたか、一時的に使えない可能性があります。', e) }
  }
  return { ok: false, message: failureText(e, { readOnly: true }) }
}
