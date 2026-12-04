import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// G-7: HANAMII の破棄で、保存場所がすでに無い回（中身に届かない＋アカウントの一覧に名前が無い）。
// teardownStorageForProject の done に alreadyGone が運ばれ、結果の行は「すでにありませんでした」だけ。破棄は最後まで済む。
// 一覧に名前がある回は今までどおり止まる。

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  hanamiiCalls: [] as string[],
  names: [] as string[],
  storageCalls: [] as string[],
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
      async ensureBucket() {},
      async putMarker() {},
      async listAllKeys(bucket: string) { h.storageCalls.push(`listAllKeys ${bucket}`); throw new Error('HTTP 404 NoSuchBucket（テスト）') },
      async deleteKeys(bucket: string) { h.storageCalls.push(`deleteKeys ${bucket}`) },
      async deleteBucket(bucket: string) { h.storageCalls.push(`deleteBucket ${bucket}`) },
      async deletePermission(id: string) { h.storageCalls.push(`deletePermission ${id}`) },
      async issueKey() { return { accessKey: 'AK', secretKey: 'SK', permissionId: 'perm-tmp' } },
      async listPermissions() { return [] },
      async dispose() {},
    }),
  }
})

import { registerHanamiiHandlers } from '../src/main/ipc/hanamii'
import { defaultSpec, type EnvSpec } from '../src/main/cloud/spec'
import { resetProjectOpsForTests } from '../src/main/projectOps'
import { bucketAlreadyGoneLine } from '../src/main/cloud/bucketPresence'
import { deleteProjectReply, useFastHanamiiDeletionWait } from './hanamiiTeardownFixtures'
import { isolatedProjectDir } from './isolatedProject'
import { shownTeardown } from './shownFromEnv'

registerHanamiiHandlers({} as any)
const teardown = shownTeardown(h.handlers.get('hanamii:teardown')!)
const PROJECT_ID = 'hnm-proj-1'
const BUCKET = 'koto-data-x'
const PREFIX = 'projects/myapp/'

let projectDir = ''
const realFetch = globalThis.fetch
useFastHanamiiDeletionWait()
beforeEach(() => {
  resetProjectOpsForTests()
  projectDir = isolatedProjectDir('koto-hanamii-gone-')
  h.hanamiiCalls = []; h.names = []; h.storageCalls = []
  const spec: EnvSpec = defaultSpec({ name: 'myapp', hasDockerfile: false })
  spec.persistence = { objectStorage: [{ bucket: BUCKET, prefix: PREFIX, shared: true, consentedAt: '2026-08-14T00:00:00.000Z' }] } as any
  fs.mkdirSync(path.join(projectDir, '.sakura-cloud'), { recursive: true })
  fs.writeFileSync(path.join(projectDir, '.sakura-cloud', 'env.json'), JSON.stringify(spec, null, 2), 'utf-8')
  fs.writeFileSync(path.join(projectDir, '.sakuraide.json'), JSON.stringify({ publish: { hanamii: { projectId: PROJECT_ID } } }, null, 2), 'utf-8')
  globalThis.fetch = (async (input: unknown, init: any) => {
    h.hanamiiCalls.push(`${init?.method ?? 'GET'} ${String(input)}`)
    return deleteProjectReply(200, PROJECT_ID)
  }) as unknown as typeof fetch
})
afterEach(() => { globalThis.fetch = realFetch; fs.rmSync(projectDir, { recursive: true, force: true }) })

const run = () => teardown({}, projectDir, { token: 'hnm_test' }, { confirmed: true, projectId: PROJECT_ID })

describe('G-7 HANAMII の破棄: 保存場所がすでに無い', () => {
  it('中身に届かない＋一覧に名前が無い → ok:true・行は「すでにありませんでした」だけ・消す要求0回', async () => {
    const result = await run()
    expect(result.ok, JSON.stringify(result)).toBe(true)
    const lines: string[] = result.executed ?? []
    expect(lines.filter(l => l === bucketAlreadyGoneLine(BUCKET))).toHaveLength(1)
    expect(lines.filter(l => l.includes('データを削除しました'))).toEqual([])
    expect(h.storageCalls.filter(c => /^delete(Keys|Bucket) /.test(c))).toEqual([])
    // 片づいた扱い: 設定の保存場所の記録も外れる
    const raw = JSON.parse(fs.readFileSync(path.join(projectDir, '.sakura-cloud', 'env.json'), 'utf-8'))
    expect(raw.persistence?.objectStorage ?? []).toEqual([])
  })

  it('一覧に名前がある → 今までどおり ok:false（削除していません）', async () => {
    h.names = [BUCKET]
    const result = await run()
    expect(result.ok).toBe(false)
    expect(result.message).toContain('中身を確認できないため、削除していません')
    expect(result.remainingBucket).toBe(BUCKET)
  })
})
