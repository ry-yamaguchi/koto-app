import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// P-181: HANAMII の公開は、zip・アップロード・koto-data の配置・鍵の発行より前に、保存場所の有無を確かめる（鍵は作らない）。

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  names: ['koto-data-x'] as string[],
  mode: 'ok' as 'ok' | 'throw',
  issued: 0,
  adapterCreated: 0,
  hasCreds: true,
  probeCalls: 0,
  pickThrows: false,
  ready: true,
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (c: string, fn: (...a: any[]) => any) => { h.handlers.set(c, fn) } },
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd(), getVersion: () => '0.0.0-test', on: () => {} },
  BrowserWindow: class {},
  safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.from(''), decryptString: () => '' },
  shell: { openExternal: async () => {} },
  dialog: {},
}))
vi.mock('../src/main/cloud/auth', async (importOriginal) => {
  const real = await importOriginal<any>()
  return { ...real, loadCredentials: () => (h.hasCreds ? { token: 'tok', secret: 'sec' } : null) }
})
vi.mock('../src/main/cloud/objectStorage', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ObjectStorageClient: class {
    async pickSite() { h.probeCalls++; if (h.pickThrows) throw new Error('サイトの一覧を取得できませんでした（テスト）'); return { id: 'site1' } }
    async isSiteReady() { return h.ready }
    async listBuckets() { if (h.mode === 'throw') throw new Error('socket hang up'); return h.names.map(name => ({ name })) }
  },
}))
vi.mock('../src/main/cloud/storageAdapter', async (importOriginal) => {
  const real = await importOriginal<any>()
  return {
    ...real,
    createStorageAdapter: async () => {
      h.adapterCreated++
      return {
        siteInfo: () => ({ s3Endpoint: 's3.isk01.sakurastorage.jp', region: 'jp-north-1' }),
        async isSiteReady() { return true },
        async listBucketNames() { return h.names },
        async issueKey() { h.issued++; return { accessKey: 'AKIA-X', secretKey: 'S3CRET-X', permissionId: 'perm-new' } },
        async putMarker() {},
        async listPermissions() { return [] },
        async deletePermission() {},
        async dispose() {},
      }
    },
  }
})

import { registerHanamiiHandlers } from '../src/main/ipc/hanamii'
import { registerProjectOpsHandlers } from '../src/main/ipc/projectOps'
import { registerPublishMetaHandlers } from '../src/main/ipc/publishMeta'
import { resetProjectOpsForTests } from '../src/main/projectOps'
import { defaultSpec } from '../src/main/cloud/spec'
import { DATA_LAYER_FILES } from '../src/shared/objectStorage'
import { storageStopBeforeSend } from '../src/main/cloud/storageForTarget'

registerHanamiiHandlers({} as any)
registerPublishMetaHandlers()
registerProjectOpsHandlers({ getMainWindow: () => null } as any)

const BASE = 'https://hanamii.jp'
const UPLOAD_URL = 'https://upload.example.test/put'
const MSG = '『koto-data-x』が見つかりません。選び直してください。'
let projectDir = ''
let realFetch: typeof globalThis.fetch
let reqs: string[] = []
const jsonRes = (status: number, data: unknown) => ({ ok: status >= 200 && status < 300, status, async text() { return JSON.stringify(data) } })

beforeEach(() => {
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-hnm-pre-'))
  reqs = []; h.issued = 0; h.adapterCreated = 0; h.probeCalls = 0; h.names = ['別の名前']; h.mode = 'ok'; h.hasCreds = true; h.pickThrows = false; h.ready = true
  resetProjectOpsForTests()
  registerProjectOpsHandlers({ getMainWindow: () => null } as any)
  const spec: any = defaultSpec({ name: 'myapp', hasDockerfile: false })
  spec.persistence = { objectStorage: [{ bucket: 'koto-data-x', prefix: 'projects/myapp/', shared: true, consentedAt: '2026-08-14T00:00:00.000Z' }] }
  fs.mkdirSync(path.join(projectDir, '.sakura-cloud'), { recursive: true })
  fs.writeFileSync(path.join(projectDir, '.sakura-cloud', 'env.json'), JSON.stringify(spec), 'utf-8')
  fs.writeFileSync(path.join(projectDir, 'package.json'), JSON.stringify({ name: 'myapp', version: '1.0.0' }), 'utf-8')
  fs.writeFileSync(path.join(projectDir, 'index.html'), '<html></html>', 'utf-8')
  realFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown, init: any) => {
    const url = String(input); const method = init?.method ?? 'GET'
    reqs.push(`${method} ${url}`)
    if (method === 'POST' && url === `${BASE}/api/v1/uploads`) return jsonRes(200, { upload: { uploadUrl: UPLOAD_URL, id: 'up-1' } })
    if (method === 'PUT' && url === UPLOAD_URL) return jsonRes(200, {})
    if (method === 'POST' && url === `${BASE}/api/v1/uploads/up-1/check`) return jsonRes(200, { result: { canDeploy: true, checkId: 'chk-1' } })
    return jsonRes(404, { error: { message: `想定外の要求: ${method} ${url}` } })
  }) as unknown as typeof fetch
})
afterEach(() => { globalThis.fetch = realFetch; fs.rmSync(projectDir, { recursive: true, force: true }) })

const publish = (withStorage = true) => h.handlers.get('hanamii:publish')!({}, projectDir, { token: 'hnm_TEST-TOKEN-0123456789', workspaceId: 'ws-1', name: 'myapp', envs: [], withStorage })
const useKotoData = () => fs.writeFileSync(path.join(projectDir, 'server.js'), "import { get } from './koto-data.js'\nexport default () => get('k')\n", 'utf-8')
const dataLayerPlaced = () => DATA_LAYER_FILES.some(f => fs.existsSync(path.join(projectDir, f)))

describe('HANAMII の公開: 送る前の保存場所の確かめ', () => {
  it('(a) 保存場所が無く koto-data を使う → 外へ1件も出さず・koto-data も置かず・鍵もアダプタも無しで止まる', async () => {
    useKotoData()
    const r = await publish()
    expect(r.ok).toBe(false)
    expect(r.message).toBe(MSG)
    expect(reqs, `外へ出た要求: ${reqs.join(' / ')}`).toEqual([])
    expect(h.issued).toBe(0)
    expect(h.adapterCreated).toBe(0)
    expect(dataLayerPlaced()).toBe(false)
  })
  it('(b) 保存場所が無く koto-data を使わない → 続く（アップロードまで進む）', async () => {
    const r = await publish()
    expect(reqs).toContain(`POST ${BASE}/api/v1/uploads`)
    expect(r.message ?? '').not.toBe(MSG)
  })
  it('(c) 有無が分からない（一覧が投げる）→ 続く', async () => {
    useKotoData(); h.mode = 'throw'
    await publish()
    expect(reqs).toContain(`POST ${BASE}/api/v1/uploads`)
  })
  it('(d) withStorage が偽 → 事前の確かめを呼ばない', async () => {
    useKotoData()
    await publish(false)
    expect(h.probeCalls).toBe(0)
    expect(reqs).toContain(`POST ${BASE}/api/v1/uploads`)
  })
  it('(e) APIキーが無い → 送る前に、鍵の発行と同じ文で止まる', async () => {
    h.hasCreds = false
    const r = await publish()
    expect(r.ok).toBe(false)
    expect(r.message).toBe('さくらのクラウドのAPIキーが未登録のため、保存場所の設定を渡せません。「認証情報」で登録してください。')
    expect(reqs).toEqual([])
  })
})

describe('storageStopBeforeSend（単体）', () => {
  it('同意済みの保存場所が無い → 止めない', async () => {
    fs.rmSync(path.join(projectDir, '.sakura-cloud'), { recursive: true, force: true })
    expect(await storageStopBeforeSend({ projectDir })).toEqual({ stop: false })
  })
  it('present → 止めない / missing＋koto-data → 止める。どちらも鍵・アダプタを作らない', async () => {
    h.names = ['koto-data-x']
    expect(await storageStopBeforeSend({ projectDir })).toEqual({ stop: false })
    h.names = ['別']; useKotoData()
    expect(await storageStopBeforeSend({ projectDir })).toEqual({ stop: true, message: MSG })
    expect(h.adapterCreated).toBe(0)
    expect(h.issued).toBe(0)
  })
  it('★ 問い合わせの用意（pickSite）で投げる・利用開始前（isSiteReady が false）→ koto-data を使っていても止めない', async () => {
    useKotoData()
    h.pickThrows = true
    expect(await storageStopBeforeSend({ projectDir })).toEqual({ stop: false })
    h.pickThrows = false; h.ready = false
    expect(await storageStopBeforeSend({ projectDir })).toEqual({ stop: false })
  })
  it('missing＋koto-data 不使用 → 止めない', async () => {
    expect(await storageStopBeforeSend({ projectDir })).toEqual({ stop: false })
  })
})
