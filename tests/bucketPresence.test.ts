import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// G-5: 記録の保存場所が実在するかの判断は bucketPresenceOf の1か所。
// issueStorageEnvFor は、鍵を発行する前に見て、**無いと確かめられたときだけ**止める（掟10・振る舞いで固定）。

const h = vi.hoisted(() => ({
  ready: true as boolean | 'throw',
  names: ['koto-data-x'] as string[] | 'throw',
  issued: 0,
  markers: 0,
  disposed: 0,
  /** missing の枝の走査を差し替える（real＝本物の一時フォルダを走査）。 */
  scan: 'real' as 'real' | 'throw' | 'truncated',
}))

vi.mock('electron', () => ({
  ipcMain: { handle: () => {} },
  app: { getPath: () => '/tmp', getAppPath: () => process.cwd(), getVersion: () => '0.0.0-test' },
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
      async isSiteReady() { if (h.ready === 'throw') throw new Error('確認できません（テスト）'); return h.ready },
      async listBucketNames() { if (h.names === 'throw') throw new Error('一覧が読めません（テスト）'); return h.names },
      async issueKey() { h.issued++; return { accessKey: 'AKIA-X', secretKey: 'S3CRET-X', permissionId: 'perm-new' } },
      async putMarker() { h.markers++ },
      async dispose() { h.disposed++ },
    }),
  }
})

vi.mock('../src/main/dataLayer', async (importOriginal) => {
  const real = await importOriginal<any>()
  return {
    ...real,
    scanDataUsage: (dir: string) => {
      if (h.scan === 'throw') throw new Error('走査できません（テスト）')
      const r = real.scanDataUsage(dir)
      return h.scan === 'truncated' ? { ...r, truncated: true } : r
    },
  }
})

import { bucketPresenceOf, bucketMissingMessage } from '../src/main/cloud/bucketPresence'
import { issueStorageEnvFor } from '../src/main/cloud/storageForTarget'
import { defaultSpec } from '../src/main/cloud/spec'

const probe = (ready: boolean | 'throw', names: string[] | 'throw') => ({
  isSiteReady: async () => { if (ready === 'throw') throw new Error('ready-err'); return ready },
  listBucketNames: async () => { if (names === 'throw') throw new Error('list-err'); return names },
})

describe('bucketPresenceOf: 4つの状態', () => {
  it('利用開始を確かめられない → site-not-ready（一覧は引かない）', async () => {
    const listed = vi.fn(async () => ['a'])
    const r = await bucketPresenceOf({ isSiteReady: async () => false, listBucketNames: listed }, 'a')
    expect(r.state).toBe('site-not-ready')
    expect(listed).not.toHaveBeenCalled()
  })
  it('一覧が読めて名前がある → present', async () => {
    expect((await bucketPresenceOf(probe(true, ['a', 'b']), 'b')).state).toBe('present')
  })
  it('一覧が読めて名前が無い → missing（0件でも）', async () => {
    expect((await bucketPresenceOf(probe(true, ['a']), 'b')).state).toBe('missing')
    expect((await bucketPresenceOf(probe(true, []), 'b')).state).toBe('missing')
  })
  it('★ 一覧で投げた → unknown（理由の Error を持つ・無いとは言わない）', async () => {
    const r = await bucketPresenceOf(probe(true, 'throw'), 'b')
    expect(r.state).toBe('unknown')
    expect((r as any).error.message).toBe('list-err')
  })
  it('利用開始の問い合わせで投げた → unknown', async () => {
    expect((await bucketPresenceOf(probe('throw', ['b']), 'b')).state).toBe('unknown')
  })
  it('文は共用型の事前チェックと同じ', () => {
    expect(bucketMissingMessage('X')).toBe('『X』が見つかりません。選び直してください。')
  })
})

describe('issueStorageEnvFor: 鍵を発行する前に保存場所の有無を見る', () => {
  let dir = ''
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-presence-'))
    const spec: any = defaultSpec({ name: 'myapp', hasDockerfile: false })
    spec.persistence = { objectStorage: [{ bucket: 'koto-data-x', prefix: 'projects/myapp/', shared: true, consentedAt: '2026-08-14T00:00:00.000Z' }] }
    fs.mkdirSync(path.join(dir, '.sakura-cloud'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.sakura-cloud', 'env.json'), JSON.stringify(spec), 'utf-8')
    h.ready = true; h.names = ['koto-data-x']; h.issued = 0; h.markers = 0; h.disposed = 0; h.scan = 'real'
  })
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

  /** koto-data を使うファイルを置く（本物の走査が usedBy を返す形）。 */
  const useKotoData = () => fs.writeFileSync(path.join(dir, 'server.js'), "import { get } from './koto-data.js'\nexport default () => get('k')\n", 'utf-8')

  it('★★ (a) 一覧が読めて名前が無い・koto-data を使う → 鍵を発行せず、目印も置かず、事前チェックと同じ文で止まる', async () => {
    useKotoData()
    h.names = ['別の名前']
    const r = await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(r).toEqual({ ok: false, reason: 'error', message: bucketMissingMessage('koto-data-x'), bucketMissing: true })
    expect((r as any).message).toBe('『koto-data-x』が見つかりません。選び直してください。')
    expect(h.issued).toBe(0)
    expect(h.markers).toBe(0)
  })
  it('★★ (a2) 無い・koto-data を使わない（全部見られた）→ reason:none で保存場所なしの公開を続けさせる。鍵も目印も無し', async () => {
    fs.writeFileSync(path.join(dir, 'server.js'), 'export default () => 1\n', 'utf-8')
    h.names = ['別の名前']
    const r = await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(r).toEqual({ ok: false, reason: 'none', message: '保存場所が用意されていません。' })
    expect(h.issued).toBe(0)
    expect(h.markers).toBe(0)
  })
  it('★ (a2b) 走査するのは公開の根（public/）だけ: 根の外のファイルが koto-data を使っていても、根の中が使っていなければ reason:none', async () => {
    // 公開の根が public/ のアプリ。根の外（下書きのフォルダ）のファイルは公開されないので数えない（cloud.ts の storage:scan・vercel.ts と同じ根）
    fs.mkdirSync(path.join(dir, 'public'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'public', 'server.js'), 'export default () => 1\n', 'utf-8')
    fs.mkdirSync(path.join(dir, 'drafts'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'drafts', 'old.js'), "import { get } from './koto-data.js'\nexport default () => get('k')\n", 'utf-8')
    h.names = ['別の名前']
    const r = await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(r).toEqual({ ok: false, reason: 'none', message: '保存場所が用意されていません。' })
    expect(h.issued).toBe(0)
  })
  it('★ (a2c) 公開の根（public/）の中が koto-data を使っていれば止める', async () => {
    fs.mkdirSync(path.join(dir, 'public'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'public', 'server.js'), "import { get } from './koto-data.js'\nexport default () => get('k')\n", 'utf-8')
    h.names = ['別の名前']
    const r = await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(r).toEqual({ ok: false, reason: 'error', message: bucketMissingMessage('koto-data-x'), bucketMissing: true })
    expect(h.issued).toBe(0)
  })
  it('★ (a3) 無い・走査が投げる → 使っていないと断定せず止める', async () => {
    h.names = ['別の名前']; h.scan = 'throw'
    const r = await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(r).toMatchObject({ ok: false, reason: 'error', bucketMissing: true })
    expect(h.issued).toBe(0)
  })
  it('★ (a4) 無い・使っていないが打ち切られた（truncated）→ 止める', async () => {
    h.names = ['別の名前']; h.scan = 'truncated'
    const r = await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(r).toMatchObject({ ok: false, reason: 'error', bucketMissing: true })
    expect(h.issued).toBe(0)
  })
  it('★ 走査は missing のときだけ走る（present・unknown・site-not-ready では走らない）', async () => {
    h.scan = 'throw' // 走ったら止まる側へ倒れるので、鍵が出たことで「走っていない」が分かる
    await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    h.names = 'throw'; await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    h.names = ['koto-data-x']; h.ready = false; await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(h.issued).toBe(3)
  })
  it('★ dispose は、止まる回・none で続ける回・present の回のどれでもちょうど1回', async () => {
    useKotoData(); h.names = ['別の名前']
    await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(h.disposed).toBe(1)
    fs.rmSync(path.join(dir, 'server.js'))
    await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(h.disposed).toBe(2)
    h.names = ['koto-data-x']
    await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(h.disposed).toBe(3)
  })
  it('(b) 名前がある → 鍵が1回・ok', async () => {
    const r = await issueStorageEnvFor({ projectDir: dir, target: 'vercel' })
    expect(r.ok).toBe(true)
    expect(h.issued).toBe(1)
  })
  it('★ (c) 一覧が投げる → 今までどおり鍵を発行する（確かめられないときに無いと言わない）', async () => {
    h.names = 'throw'
    const r = await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(r.ok).toBe(true)
    expect(h.issued).toBe(1)
  })
  it('★ (d) 利用開始を確かめられない → 今までどおり鍵を発行する', async () => {
    h.ready = false
    const r = await issueStorageEnvFor({ projectDir: dir, target: 'hanamii' })
    expect(r.ok).toBe(true)
    expect(h.issued).toBe(1)
  })
})
