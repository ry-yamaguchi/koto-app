import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// G-5: 記録の保存場所がさくらに無いと確かめられた回の HANAMII の公開は、鍵を発行せず、
// HANAMII へプロジェクトの作成・env の書き換え・デプロイの要求を1件も出さずに止まる（偽 client で固定）。

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  names: ['koto-data-x'] as string[],
  issued: 0,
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
  return { ...real, loadCredentials: () => ({ token: 'tok', secret: 'sec' }) }
})
vi.mock('../src/main/cloud/storageAdapter', async (importOriginal) => {
  const real = await importOriginal<any>()
  return {
    ...real,
    createStorageAdapter: async () => ({
      siteInfo: () => ({ s3Endpoint: 's3.isk01.sakurastorage.jp', region: 'jp-north-1' }),
      async isSiteReady() { return true },
      async listBucketNames() { return h.names },
      async issueKey() { h.issued++; return { accessKey: 'AKIA-X', secretKey: 'S3CRET-X', permissionId: 'perm-new' } },
      async putMarker() {},
      async listPermissions() { return [] },
      async deletePermission() {},
      async dispose() {},
    }),
  }
})

import { registerHanamiiHandlers } from '../src/main/ipc/hanamii'
import { registerProjectOpsHandlers } from '../src/main/ipc/projectOps'
import { registerPublishMetaHandlers } from '../src/main/ipc/publishMeta'
import { resetProjectOpsForTests } from '../src/main/projectOps'
import { defaultSpec } from '../src/main/cloud/spec'

registerHanamiiHandlers({} as any)
registerPublishMetaHandlers()
registerProjectOpsHandlers({ getMainWindow: () => null } as any)

const BASE = 'https://hanamii.jp'
const UPLOAD_URL = 'https://upload.example.test/put'
let projectDir = ''
let realFetch: typeof globalThis.fetch
let reqs: string[] = []
let bodies: string[] = []
const jsonRes = (status: number, data: unknown) => ({ ok: status >= 200 && status < 300, status, async text() { return JSON.stringify(data) } })

beforeEach(() => {
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-hnm-missing-'))
  reqs = []; bodies = []; h.issued = 0; h.names = ['koto-data-x']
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
    bodies.push(typeof init?.body === 'string' ? init.body : '')
    if (method === 'POST' && url === `${BASE}/api/v1/uploads`) return jsonRes(200, { upload: { uploadUrl: UPLOAD_URL, id: 'up-1' } })
    if (method === 'PUT' && url === UPLOAD_URL) return jsonRes(200, {})
    if (method === 'POST' && url === `${BASE}/api/v1/uploads/up-1/check`) return jsonRes(200, { result: { canDeploy: true, checkId: 'chk-1' } })
    return jsonRes(404, { error: { message: `想定外の要求: ${method} ${url}` } })
  }) as unknown as typeof fetch
})
afterEach(() => { globalThis.fetch = realFetch; fs.rmSync(projectDir, { recursive: true, force: true }) })

const publish = () => h.handlers.get('hanamii:publish')!({}, projectDir, { token: 'hnm_TEST-TOKEN-0123456789', workspaceId: 'ws-1', name: 'myapp', envs: [], withStorage: true })
/** プロジェクトの作成・再デプロイ・env/ヘルスチェックの書き換え。 */
const writes = () => reqs.filter(r => /\/projects(\/|$)/.test(r) && !r.startsWith('GET'))

const useKotoData = () => fs.writeFileSync(path.join(projectDir, 'server.js'), "import { get } from './koto-data.js'\nexport default () => get('k')\n", 'utf-8')

describe('HANAMII の公開: 記録の保存場所が無いと確かめられた回', () => {
  it('★★ koto-data を使わない公開の根 → 止めずに POST /projects まで進む。鍵0件・env に保存場所の変数なし', async () => {
    h.names = ['別の名前']
    const r = await publish()
    expect(h.issued).toBe(0)
    expect(r.message ?? '').not.toContain('見つかりません')
    const create = reqs.find(q => q === `POST ${BASE}/api/v1/projects`)
    expect(create, `外へ出た要求: ${reqs.join(' / ')}`).toBeTruthy()
    expect(bodies.join('\n')).not.toContain('KOTO_STORAGE')
  })
  it('★★ koto-data を使う → 今までどおり止まる', async () => {
    useKotoData(); h.names = ['別の名前']
    const r = await publish()
    expect(r.ok).toBe(false)
    expect(r.message).toBe('『koto-data-x』が見つかりません。選び直してください。')
    expect(h.issued).toBe(0)
    expect(writes(), `外へ出た要求: ${reqs.join(' / ')}`).toEqual([])
  })

  it('★★ 鍵を発行せず、プロジェクトの作成・env の書き換え・デプロイを1件も出さず、「見つかりません」で止まる', async () => {
    useKotoData(); h.names = ['別の名前']
    const r = await publish()
    expect(r.ok).toBe(false)
    expect(r.message).toBe('『koto-data-x』が見つかりません。選び直してください。')
    expect(h.issued).toBe(0)
    expect(writes(), `外へ出た要求: ${reqs.join(' / ')}`).toEqual([])
  })

  it('名前があれば、今までどおり鍵を発行して公開の依頼まで進む', async () => {
    const r = await publish()
    expect(h.issued).toBe(1)
    expect(r.message ?? '').not.toContain('見つかりません。選び直してください')
    expect(reqs.some(q => q === `POST ${BASE}/api/v1/projects`)).toBe(true)
  })
})
