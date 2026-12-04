import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'

// G-7: 共用型の破棄 cloud:teardown で、保存場所がすでに無い回。本物の main に偽の client・偽の保存場所を流し、要求の一覧と返り値で固定する。
//   ・中身に届かない（listAllKeys が投げる）＋一覧に名前が無い → 破棄は最後まで済み、行は「すでにありませんでした」、公開の記録（📡 の行）も消える
//   ・一覧に名前がある／一覧を読めない → 今までどおり止まる（行が残る）
import { A, APP, OK_AUTH, bucketRef, h, resetHarness, newProjectDir, setup, envBuckets, stateKinds, writePublishRecord, publishTargets } from './sharedTeardownHarness'
import { shownTeardown } from './shownFromEnv'

vi.mock('electron', async () => (await import('./sharedTeardownHarness')).electronMock())
vi.mock('../src/main/cloud/auth', async (orig) => (await import('./sharedTeardownHarness')).authMock(await orig()))
vi.mock('../src/main/cloud/storageAdapter', async (orig) => (await import('./sharedTeardownHarness')).storageAdapterMock(await orig()))
vi.mock('../src/main/cloud/client', async (orig) => (await import('./sharedTeardownHarness')).clientMock(await orig()))

import { registerCloudHandlers } from '../src/main/ipc/cloud'
import { resetProjectOpsForTests } from '../src/main/projectOps'
import { bucketAlreadyGoneLine } from '../src/main/cloud/bucketPresence'

registerCloudHandlers({} as any)
const teardown = shownTeardown(h.handlers.get('cloud:teardown')!)
const EVENT = {}
const GO = { confirmed: true, deleteRegistry: false, registryName: null }

let dir = ''
beforeEach(() => { resetProjectOpsForTests(); resetHarness(); dir = newProjectDir() })
afterEach(() => { h.hold = null; fs.rmSync(dir, { recursive: true, force: true }) })

const record = () => writePublishRecord(dir, { 'sakura-apprun': { publishedAt: '2026-10-01T00:00:00.000Z', url: 'https://x.test' } })

describe('G-7 共用型の破棄: 保存場所がすでに無い', () => {
  it('中身に届かない＋一覧に名前が無い → ok:true・行は「すでにありませんでした」だけ・deleteKeys/deleteBucket 0回・env と記録が片づき・公開の記録が消える', async () => {
    setup(dir, { env: [A], resources: [APP, bucketRef(A)], meta: { storagePermissionId: 'perm-1' } })
    record()
    h.fail[`listAllKeys ${A}`] = 'throw'
    h.bucketNames = []

    const reply = await teardown(EVENT, dir, OK_AUTH, GO)
    expect(reply.ok, JSON.stringify(reply)).toBe(true)
    expect(h.calls.filter(c => /^(deleteKeys|deleteBucket) /.test(c))).toEqual([])
    expect(h.calls.filter(c => c === 'deletePermission perm-1')).toHaveLength(1)
    const lines: string[] = reply.executed ?? []
    expect(lines.filter(l => l === bucketAlreadyGoneLine(A))).toHaveLength(1)
    expect(lines.filter(l => l.includes('データを削除しました'))).toEqual([])
    expect(reply.keptOnly, '何も消さなかった回に数えない').toBeUndefined()
    expect(stateKinds(dir)).toEqual([])
    expect(envBuckets(dir)).toEqual([])
    expect(publishTargets(dir)['sakura-apprun']).toBeUndefined()
  })

  it('一覧に名前がある（中身だけ届かない）→ 今までどおり ok:false・行が残る', async () => {
    setup(dir, { env: [A], resources: [APP, bucketRef(A)] })
    record()
    h.fail[`listAllKeys ${A}`] = 'throw'
    h.bucketNames = [A]
    const reply = await teardown(EVENT, dir, OK_AUTH, GO)
    expect(reply.ok).toBe(false)
    expect(h.calls.filter(c => /^(deleteKeys|deleteBucket) /.test(c))).toEqual([])
    expect(publishTargets(dir)['sakura-apprun']).toBeDefined()
  })

  it('一覧を読めない → 今までどおり ok:false・行が残る', async () => {
    setup(dir, { env: [A], resources: [APP, bucketRef(A)] })
    record()
    h.fail[`listAllKeys ${A}`] = 'throw'
    h.bucketNames = null
    const reply = await teardown(EVENT, dir, OK_AUTH, GO)
    expect(reply.ok).toBe(false)
    expect(publishTargets(dir)['sakura-apprun']).toBeDefined()
  })
})
