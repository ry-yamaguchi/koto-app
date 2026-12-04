import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// G-7: 専有型の「すべて削除」で、保存場所がすでに無い回（中身に届かない＋アカウントの一覧に名前が無い）。
// done に alreadyGone が運ばれ、結果の行は「すでにありませんでした」だけ。一覧に名前がある回は今までどおり止まる。

vi.mock('electron', async () => (await import('./dedicatedTeardownShellMocks')).electronMock())
vi.mock('../src/main/cloud/storageAdapter', async (orig) => (await import('./dedicatedTeardownShellMocks')).storageAdapterMock(await orig()))
vi.mock('../src/main/cloud/apprunDedicatedApply', async (orig) => (await import('./dedicatedTeardownShellMocks')).applyMock(await orig()))
vi.mock('../src/main/publishMetaFs', async (orig) => (await import('./dedicatedTeardownShellMocks')).publishMetaMock(await orig()))

import { registerApprunDedicatedHandlers } from '../src/main/ipc/apprunDedicated'
import { bucketAlreadyGoneLine } from '../src/main/cloud/bucketPresence'
import { shownTeardown } from './shownFromEnv'
import { h } from './dedicatedTeardownShellMocks'
import { AUTH, EVENT, setupEach, teardownEach, startServer, LB_ASG_CLUSTER_GONE, project } from './dedicatedTeardownShellHarness'

registerApprunDedicatedHandlers({} as any)
const teardown = shownTeardown(h.handlers.get('apprunDedicated:teardown')!)

let dir = ''
beforeEach(() => { dir = setupEach(); h.bucketNames = null; h.listThrows = false; h.storageCalls = []; h.deletedBuckets = [] })
afterEach(() => { h.bucketNames = null; h.listThrows = false; teardownEach() })

const LB_RECORD = { clusterID: 'c1', asgID: 'a1', loadBalancerID: 'l1' }

describe('G-7 専有型の破棄: 保存場所がすでに無い', () => {
  it('中身に届かない＋一覧に名前が無い → ok:true・行は「すでにありませんでした」だけ・消す要求0回', async () => {
    project({ record: LB_RECORD, storage: true })
    await startServer(LB_ASG_CLUSTER_GONE)
    h.listThrows = true
    h.bucketNames = []
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })

    expect(r.ok, JSON.stringify(r)).toBe(true)
    const lines: string[] = r.executed ?? []
    expect(lines.filter(l => /^保存場所『.+』は、すでにありませんでした$/.test(l))).toHaveLength(1)
    expect(lines.filter(l => l.includes('データを削除しました'))).toEqual([])
    expect(h.storageCalls.filter(c => /^delete(Keys|Bucket) /.test(c))).toEqual([])
    expect(bucketAlreadyGoneLine('x')).toBe('保存場所『x』は、すでにありませんでした')
  })

  it('一覧を読めない → 今までどおり ok:false（削除していません）', async () => {
    project({ record: LB_RECORD, storage: true })
    await startServer(LB_ASG_CLUSTER_GONE)
    h.listThrows = true
    h.bucketNames = null
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(false)
    expect(String(r.message)).toContain('中身を確認できないため、削除していません')
  })
})
