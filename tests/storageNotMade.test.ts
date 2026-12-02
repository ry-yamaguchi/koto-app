import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import { h, resetHarness, newProjectDir, setup, APP } from './sharedTeardownHarness'
import { splitFailureDetail } from '../src/shared/failureDetail'

// ── 保存場所を作る口（storage:createBucket・storage:prepare）が、作る要求が届いていない失敗で「保存場所を作る前に止まりました」と言うこと ──
// 本物の main に、段ごとに指定の失敗で投げる偽の client を流し、返る message で固定する（掟10）。
// 言える回: 書き込みより前の、読むだけの段（サイトの選び・利用開始の確かめ）の失敗は種類によらず（既にある保存場所を選んだ回＝相乗りは言わない）。
// 言わない回: 書き込みの段（利用開始の POST・作る PUT）の失敗（転送を辿った回の最初の要求は届いているので、届いていないとは言い切れない）。
// 書き込みの段・PUT のあとの段（一覧の確かめ）の失敗は、つながる前の失敗（時間切れを含む）でも「済んだか確認できていません」を残す。

const cfg = vi.hoisted(() => ({ failAt: '' as string, code: '', siteReady: true }))

vi.mock('electron', async () => (await import('./sharedTeardownHarness')).electronMock())
vi.mock('../src/main/cloud/auth', async (orig) => (await import('./sharedTeardownHarness')).authMock(await orig()))
vi.mock('../src/main/cloud/storageAdapter', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  createStorageAdapter: async () => ({ putMarker: async () => undefined, dispose: async () => undefined }),
}))
vi.mock('../src/main/cloud/objectStorage', async (orig) => {
  const real = await orig<Record<string, unknown>>()
  const fail = (at: string) => {
    if (cfg.failAt !== at) return
    throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`${cfg.code} 203.0.113.5:443`), { code: cfg.code }) })
  }
  class Fake {
    dryRun = false
    async pickSite() { fail('pickSite'); return { id: 's1', display_name: 'site' } }
    async isSiteReady() { fail('isSiteReady'); return cfg.siteReady }
    async startSite() { fail('startSite'); return undefined }
    async createBucket() { fail('createBucket'); return { status: 201, text: '' } }
    async listBuckets() { fail('listBuckets'); return [{ name: 'koto-data-test' }] }
  }
  return { ...real, ObjectStorageClient: Fake }
})

import { registerCloudHandlers } from '../src/main/ipc/cloud'
import { resetProjectOpsForTests } from '../src/main/projectOps'

registerCloudHandlers({} as any)
const call = (name: string, ...args: unknown[]): Promise<any> => Promise.resolve(h.handlers.get(name)!({}, ...args))

let dir = ''
beforeEach(() => {
  resetProjectOpsForTests(); resetHarness()
  dir = newProjectDir()
  setup(dir, { env: [], resources: [APP] })
})
afterEach(() => { cfg.failAt = ''; cfg.siteReady = true; fs.rmSync(dir, { recursive: true, force: true }) })

const NOT_MADE = '保存場所を作る前に止まりました'
const UNSURE = '操作が済んだか確認できていません'

async function textOf(channel: 'storage:createBucket' | 'storage:prepare', failAt: string, code: string, piggyback = false): Promise<string> {
  cfg.failAt = failAt; cfg.code = code
  const r = channel === 'storage:createBucket' ? await call(channel, 'koto-data-test') : await call(channel, dir, piggyback ? { bucket: 'koto-data-test' } : {})
  expect(r.ok).toBe(false)
  return splitFailureDetail(r.message).text
}

describe.each(['storage:createBucket', 'storage:prepare'] as const)('%s', (channel) => {
  it.each(['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'])('書き込みより前の段（サイトの選び）の %s は「作られていません」。「済んだか」は言わない', async (code) => {
    const t = await textOf(channel, 'pickSite', code)
    expect(t).toContain(NOT_MADE)
    expect(t).not.toContain(UNSURE)
  })
  it.each(['UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND'])('作る PUT の段の %s は「作られていません」と言い切らない（転送を辿った回の最初の要求は届いている）', async (code) => {
    const t = await textOf(channel, 'createBucket', code)
    expect(t).not.toContain(NOT_MADE)
  })
  it.each(['UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT', 'ECONNRESET'])('作る PUT の段の %s は届いたか分からない（つなぐ前の時間切れも、転送を辿った回の最初の要求は届いている）。「済んだか」の断りを言う', async (code) => {
    expect(await textOf(channel, 'createBucket', code)).toContain(UNSURE)
  })
  it.each(['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_SOCKET'])('サイトの利用開始（課金の始まりの POST）の段の %s は、届いたかもしれない。「作られていません」と言わず、「済んだか」の断りを言う', async (code) => {
    cfg.siteReady = false
    const t = await textOf(channel, 'startSite', code)
    expect(t).toContain(UNSURE)
    expect(t).not.toContain(NOT_MADE)
  })
  it.each(['UND_ERR_CONNECT_TIMEOUT', 'ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT'])('PUT のあとの段（一覧の確かめ）の %s は、作られた可能性がある。「作られていません」と言わず、「済んだか」の断りを残す', async (code) => {
    const t = await textOf(channel, 'listBuckets', code)
    expect(t).toContain(UNSURE)
    expect(t).not.toContain(NOT_MADE)
  })
  // 利用開始の POST が済んだあと（月額の始まり）に作る PUT がつながらずに落ちた回。「まだ済んでいない」と読める文にしない（P-152 検分）
  it.each(['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'UND_ERR_CONNECT_TIMEOUT'])('利用開始の POST が済んだあとの作る PUT の段の %s は、「済んだか」の断りを言い、「作る前に止まりました」とも「もう一度お試しください」とも言わない', async (code) => {
    cfg.siteReady = false
    const t = await textOf(channel, 'createBucket', code)
    expect(t).toContain(UNSURE)
    expect(t).not.toContain(NOT_MADE)
    expect(t).not.toContain('もう一度お試しください')
  })
  it('利用開始の POST が済んだあとの作る PUT が ENOTFOUND のとき、最初の文は「つながらなかった」と言う（「途中で切れました」と言わない）', async () => {
    cfg.siteReady = false
    const t = await textOf(channel, 'createBucket', 'ENOTFOUND')
    expect(t).toContain('インターネットに接続できませんでした。')
    expect(t).not.toContain('通信が途中で切れました')
  })
  // 利用開始の確かめ（GET）は読むだけ。2つの口で、同じ側（作る前）に置く
  it.each(['ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT'])('利用開始の確かめ（GET）の段の %s は、読むだけの段。「作る前に止まりました」と言う', async (code) => {
    const t = await textOf(channel, 'isSiteReady', code)
    expect(t).toContain(NOT_MADE)
    expect(t).not.toContain(UNSURE)
  })
  // 最初の文は、失敗の事実に合わせる（つながらなかった・切れた・時間切れを取り違えない）
  it('サイトの選びの段の ECONNRESET の最初の文は「通信が途中で切れました」（時間切れと言わない）', async () => {
    const t = await textOf(channel, 'pickSite', 'ECONNRESET')
    expect(t).toContain('通信が途中で切れました。')
    expect(t).not.toContain('時間内に返事がありませんでした')
  })
  it('一覧の確かめの段の ENOTFOUND の最初の文は「つながらなかった」（「途中で切れました」と言わない）', async () => {
    const t = await textOf(channel, 'listBuckets', 'ENOTFOUND')
    expect(t).toContain('インターネットに接続できませんでした。')
    expect(t).not.toContain('通信が途中で切れました')
  })
  it('つなぐ前の時間切れ（作る PUT の段）は、最初の文を「つながりませんでした」にし、断りを残して「もう一度お試しください」とは言わない', async () => {
    const t = await textOf(channel, 'createBucket', 'UND_ERR_CONNECT_TIMEOUT')
    expect(t).toContain('時間内につながりませんでした')
    expect(t).toContain(UNSURE)
    expect(t).not.toContain('もう一度お試しください')
  })
})

describe('storage:prepare（既にある保存場所を選んだ回）', () => {
  it.each(['pickSite', 'createBucket', 'listBuckets'])('%s の段の失敗で「作られていません」と言わない（保存場所はもともとある）', async (at) => {
    expect(await textOf('storage:prepare', at, 'ECONNRESET', true)).not.toContain(NOT_MADE)
  })
})
