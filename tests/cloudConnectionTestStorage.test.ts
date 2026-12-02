import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { splitFailureDetail } from '../src/shared/failureDetail'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// ── さくらのクラウドの接続テスト（cloud:testConnection）: 保存場所の参照を4点目に足し、入力中の値でも試せるようにした（2026-11-28）──
// 2026-11-28 の実機で、使い捨ての窓に入れたキーが、オブジェクトストレージのサイト一覧（GET fed/v1/clusters）で 403 になった。
// 偽の fetch に実際に流して、(1) 出た要求は GET だけ (2) 入力中の値が使われ、保存済みのキーは読まれない
// (3) 引数なし（AppRun の画面）は今までどおり保存済みのキー (4) 4点の結果の形 (5) 403 の文、を固定する。
// 本物のネットワークへは出ない・実キーは使わない。

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  savedCalls: 0,
  saved: { token: 'saved-token', secret: 'saved-secret' },
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: any[]) => any) => { h.handlers.set(channel, fn) } },
  app: { getPath: () => '/tmp', getAppPath: () => process.cwd(), getVersion: () => '0.0.0-test' },
  BrowserWindow: class {},
  safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.from(''), decryptString: () => '' },
  shell: { openExternal: async () => {} },
  dialog: {},
}))

vi.mock('../src/main/cloud/auth', async (importOriginal) => {
  const real = await importOriginal<any>()
  return { ...real, loadCredentials: () => { h.savedCalls++; return h.saved } }
})

import { registerCloudHandlers } from '../src/main/ipc/cloud'

registerCloudHandlers({} as any)
const testConnection = h.handlers.get('cloud:testConnection')!

type Sent = { method: string; url: string; auth: string }
const sent: Sent[] = []
/** URL の部分ごとの応答の状態。 */
let status: { apprun: number; registry: number; authStatus: number; bill: number; clusters: number }

const basic = (t: string, s: string) => 'Basic ' + Buffer.from(`${t}:${s}`).toString('base64')

beforeEach(() => {
  sent.length = 0
  h.savedCalls = 0
  status = { apprun: 200, registry: 200, authStatus: 200, bill: 200, clusters: 200 }
  vi.stubGlobal('fetch', async (input: unknown, init?: { method?: string; headers?: Record<string, string> }) => {
    const url = typeof input === 'string' ? input : String((input as { url?: string }).url ?? input)
    sent.push({ method: String(init?.method ?? 'GET').toUpperCase(), url, auth: String((init?.headers as any)?.Authorization ?? '') })
    let st = 200
    let body: unknown = {}
    if (url.includes('/objectstorage/1.0/fed/v1/clusters')) { st = status.clusters; body = { data: [{ id: 'isk01', plan_family: 'standard' }] } }
    else if (url.includes('commonserviceitem')) st = status.registry
    else if (url.includes('auth-status')) { st = status.authStatus; body = { Account: { ID: 'acc-1' } } }
    else if (url.includes('bill')) { st = status.bill; body = { Bills: [{ Amount: 1, Date: '2026-11-01' }] } }
    else st = status.apprun
    return new Response(JSON.stringify(body), { status: st, headers: { 'content-type': 'application/json' } })
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const call = (...args: unknown[]) => testConnection({}, ...args)

describe('cloud:testConnection: 4点目（オブジェクトストレージ参照）', () => {
  it('★★ 引数なし（AppRun の画面の既存の呼び出し）は、保存済みのキーで4点を確かめる。要求は GET だけ', async () => {
    const r = await call()
    expect(h.savedCalls).toBe(1)
    expect(Object.keys(r.checks).sort()).toEqual(['apprun', 'billing', 'registry', 'storage'])
    expect(r.ok).toBe(true)
    expect(sent.length).toBeGreaterThanOrEqual(4)
    expect(sent.filter(s => s.method !== 'GET')).toEqual([])
    expect(sent.some(s => s.url.includes('/objectstorage/1.0/fed/v1/clusters'))).toBe(true)
    expect(new Set(sent.map(s => s.auth))).toEqual(new Set([basic('saved-token', 'saved-secret')]))
  })

  it('★★ 入力中の値を渡すと、その値で試し、保存済みのキーは読まない（POST・PUT・DELETE は0件）', async () => {
    const r = await call({ token: ' typed-token ', secret: 'typed-secret' })
    expect(h.savedCalls).toBe(0)
    expect(r.ok).toBe(true)
    expect(sent.filter(s => s.method !== 'GET')).toEqual([])
    expect(new Set(sent.map(s => s.auth))).toEqual(new Set([basic('typed-token', 'typed-secret')]))
  })

  it('★★ 形の違う引数は未登録の扱いで、保存済みへ落とさず、1本も要求を出さない', async () => {
    for (const bad of [{ token: 'only' }, { token: '', secret: '' }, 'x', 3]) {
      const r = await call(bad)
      expect(r.ok).toBe(false)
      expect(r.checks.storage.ok).toBe(false)
    }
    expect(h.savedCalls).toBe(0)
    expect(sent).toEqual([])
  })

  it('★★ サイト一覧が 403 なら、storage だけが「権限不足または認証失敗。データの保存を使うときに必要です。」で落ち、全体も ng。ほかの3点は ok', async () => {
    status.clusters = 403
    const r = await call({ token: 't', secret: 's' })
    // 文は変えず、その下に番号を詳細として残す（P-160）
    expect(r.checks.storage).toMatchObject({ ok: false, status: 403 })
    expect(splitFailureDetail(r.checks.storage.message!).text).toBe('権限不足または認証失敗。データの保存を使うときに必要です。')
    expect(splitFailureDetail(r.checks.storage.message!).detail).toContain('HTTP 403')
    expect(r.checks.apprun.ok && r.checks.registry.ok && r.checks.billing.ok).toBe(true)
    expect(r.ok).toBe(false)
  })

  it('★ 401 も同じ文。それ以外の失敗（500）は failureText の文でステータスが見える', async () => {
    status.clusters = 401
    const m401 = splitFailureDetail((await call({ token: 't', secret: 's' })).checks.storage.message!)
    expect(m401.text).toBe('権限不足または認証失敗。データの保存を使うときに必要です。')
    expect(m401.detail).toContain('HTTP 401')
    status.clusters = 500
    const r = await call({ token: 't', secret: 's' })
    expect(r.checks.storage.ok).toBe(false)
    expect(r.checks.storage.message).toContain('HTTP 500')
  })

  it('★ 保存場所の参照は、サイトの利用開始（POST）も何も作らない：成功の回でも POST は出ない', async () => {
    await call({ token: 't', secret: 's' })
    expect(sent.some(s => s.method === 'POST' && s.url.includes('/v2/account'))).toBe(false)
  })
})

describe('保存場所の権限と全体の成否（案2: 全体には入れる。行の文でいつ要るかを言う）', () => {
  it('★★ 失敗の行の文は、データの保存を使うときに要ることを言う', async () => {
    status.clusters = 403
    const r = await call({ token: 't', secret: 's' })
    expect(r.checks.storage.message).toContain('データの保存を使うときに必要です')
  })
})

describe('IPC 3点セット（掟6）: cloud:testConnection の任意の引数', () => {
  const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf-8')
  it('main は引数を本体へ渡し、preload・global.d.ts は同じ形で公開している', () => {
    expect(read('src/main/ipc/cloud.ts')).toContain("ipcMain.handle('cloud:testConnection', (_, creds?: unknown) => runCloudConnectionTest(creds))")
    expect(read('src/main/preload.ts')).toContain("testConnection: (creds?: { token: string; secret: string }) => ipcRenderer.invoke('cloud:testConnection', creds),")
    expect(read('src/renderer/global.d.ts')).toContain('testConnection(creds?: { token: string; secret: string }): Promise<')
    // 直す前の形（引数なし）を戻さない
    expect(read('src/main/preload.ts')).not.toContain("testConnection: () => ipcRenderer.invoke('cloud:testConnection')")
    expect(read('src/renderer/global.d.ts')).not.toContain('testConnection(): Promise<{ ok: boolean; checks: any')
    expect(read('src/main/ipc/cloud.ts')).not.toContain("ipcMain.handle('cloud:testConnection', async () =>")
  })
  it('認証情報の窓の「さくらのクラウド」の欄に、接続テストの部品を置いている（ほかの欄と同じ作法）', () => {
    expect(read('src/renderer/components/CredentialsModal.tsx')).toContain("{def.id === 'cloud' && <CloudTestButton token={e.values.token ?? ''} secret={e.values.secret ?? ''} saved={savedKeyOf(e.id, 'token', 'secret')} />}")
  })
})
