import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// D-3（2026-12-03）: cloud:plan（公開の確認の元）が、記録（state.json の meta）と接続情報の名前から
// 「使うレジストリ」を公開の本番と同じ resolvePushRegistry で決めて、確認の1行目に出すこと。
// 実際にハンドラを呼んで、返る plan の registry の行で固定する。

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  regCreds: null as null | { name: string; user: string; password: string },
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: any[]) => any) => { h.handlers.set(channel, fn) } },
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd(), getVersion: () => '0.0.0-test' },
  BrowserWindow: class {},
  safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.from(''), decryptString: () => '' },
  shell: { openExternal: async () => {} },
  dialog: {},
}))

vi.mock('../src/main/cloud/registry-auth', async (importOriginal) => {
  const real = await importOriginal<any>()
  // 公開の本番と同じ門（hasRegistryCredentials() && loadRegistryCredentials()）を通すので、両方を差し替える。
  const ok = () => !!h.regCreds && !!h.regCreds.name && !!h.regCreds.user && !!h.regCreds.password
  return { ...real, loadRegistryCredentials: () => h.regCreds, hasRegistryCredentials: ok }
})

import { registerCloudHandlers } from '../src/main/ipc/cloud'
import { defaultSpec } from '../src/main/cloud/spec'

registerCloudHandlers({} as any)

const SECRET_USER = 'USER-VALUE-XYZ'
const SECRET_PASS = 'PASS-VALUE-XYZ'
let dir: string

function setup(meta?: Record<string, unknown>) {
  const cloud = path.join(dir, '.sakura-cloud')
  fs.mkdirSync(cloud, { recursive: true })
  fs.writeFileSync(path.join(cloud, 'env.json'), JSON.stringify(defaultSpec({ name: 'myapp', hasDockerfile: true })))
  if (meta) {
    fs.writeFileSync(path.join(cloud, 'state.json'), JSON.stringify({ name: 'myapp', backend: 'apprun', resources: [], meta }))
  }
}
const creds = (name: string) => ({ name, user: SECRET_USER, password: SECRET_PASS })
async function regAction() {
  const r = await h.handlers.get('cloud:plan')!({}, dir)
  expect(r.ok).toBe(true)
  const json = JSON.stringify(r)
  expect(json).not.toContain(SECRET_USER)
  expect(json).not.toContain(SECRET_PASS)
  return r.plan.actions.find((a: any) => a.kind === 'registry') as { name: string; description: string; reuse?: true; type: string }
}
const USE = (n: string) => `コンテナレジストリ『${n}』を使用（新規作成なし）`

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-plan-')); h.regCreds = null })
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

describe('cloud:plan のレジストリの行', () => {
  it('(a) 記録と接続情報が同じ → 使用・name は使う名前', async () => {
    setup({ registryName: 'r641reg-1203' }); h.regCreds = creds('r641reg-1203')
    const a = await regAction()
    expect(a.description).toBe(USE('r641reg-1203'))
    expect(a.reuse).toBe(true); expect(a.name).toBe('r641reg-1203'); expect(a.type).toBe('create')
  })
  it('(b) 記録なし・接続情報あり → 接続情報の名前で使用（アプリ名ではない）', async () => {
    setup(); h.regCreds = creds('r641reg-1203')
    const a = await regAction()
    expect(a.description).toBe(USE('r641reg-1203'))
    expect(a.reuse).toBe(true); expect(a.name).toBe('r641reg-1203')
  })
  it('(c) 確認の行は記録の A。公開の本番は食い違いで止まる（記録 A・接続情報 B）', async () => {
    setup({ registryName: 'reg-a' }); h.regCreds = creds('reg-b')
    const a = await regAction()
    expect(a.description).toBe(USE('reg-a'))
    expect(a.reuse).toBe(true); expect(a.name).toBe('reg-a')
  })
  it('(d) 記録なし・接続情報なし → 今までどおり「用意」・reuse なし・name はアプリ名', async () => {
    setup(); h.regCreds = null
    const a = await regAction()
    expect(a.description).toBe('コンテナレジストリ『myapp』を用意（同名があれば再利用）')
    expect(a.reuse).toBeUndefined(); expect(a.name).toBe('myapp')
  })
  it('接続情報が name だけ（user か password が空）→ (d) と同じ扱い（新しい1件）', async () => {
    for (const c of [{ name: 'r641reg-1203', user: '', password: SECRET_PASS }, { name: 'r641reg-1203', user: SECRET_USER, password: '' }]) {
      setup(); h.regCreds = c
      const a = await regAction()
      expect(a.description).toBe('コンテナレジストリ『myapp』を用意（同名があれば再利用）')
      expect(a.reuse).toBeUndefined(); expect(a.name).toBe('myapp')
    }
  })
})
