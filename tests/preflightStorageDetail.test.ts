import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import { h, resetHarness, newProjectDir, setup } from './sharedTeardownHarness'
import { splitFailureDetail } from '../src/shared/failureDetail'

// P-160（検分の指摘）: 公開前の確認の「データの保存場所」の行。保存場所の一覧が 403 のとき、listBuckets の Error は
// すでに「文＋詳細: HTTP 403 …」の形。これを withFailureDetail で包むと、詳細の字面が文の中に入り、番号が文と詳細で割れた。
// 本物の main に、一覧が 403 になる偽の ObjectStorageClient を流し、行の note を文と詳細に分けて固定する（掟10）。

const os = vi.hoisted(() => ({ error: null as unknown as Error }))

vi.mock('electron', async () => (await import('./sharedTeardownHarness')).electronMock())
vi.mock('../src/main/cloud/auth', async (orig) => (await import('./sharedTeardownHarness')).authMock(await orig()))
vi.mock('../src/main/cloud/objectStorage', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ObjectStorageClient: class {
    async pickSite() { return { id: 'site1' } }
    async isSiteReady() { return true }
    async listBuckets(): Promise<never> { throw os.error }
  },
}))

import { registerCloudHandlers } from '../src/main/ipc/cloud'
import { resetProjectOpsForTests } from '../src/main/projectOps'

registerCloudHandlers({} as any)
const call = (name: string, ...args: unknown[]): Promise<any> => Promise.resolve(h.handlers.get(name)!({}, ...args))

let dir = ''
beforeEach(() => { resetProjectOpsForTests(); resetHarness(); dir = newProjectDir(); setup(dir, { env: ['koto-data-a'], resources: [] }) })
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

const storageNote = async (): Promise<string> => {
  const r = await call('cloud:preflight', dir)
  const row = (r.checks as any[]).find(c => c.id === 'storage')
  expect(row, `storage の行が無い: ${JSON.stringify(r).slice(0, 300)}`).toBeTruthy()
  return row.note
}

describe('公開前の確認: 保存場所の一覧が失敗したときの行', () => {
  it('★ 詳細つきの Error（403）は、文に前置きがつながり、詳細は最後の1行に1つだけ残る', async () => {
    os.error = new Error('保存場所の一覧を見る権限がありません。APIキーを確認してください。\n詳細: HTTP 403 not allowed')
    const { text, detail } = splitFailureDetail(await storageNote())
    expect(text).toBe('確認できませんでした。保存場所の一覧を見る権限がありません。APIキーを確認してください。')
    expect(detail).toBe('HTTP 403 not allowed')
  })

  it('詳細を持たない Error は、今までどおり原文が詳細に付く', async () => {
    os.error = new Error('socket hang up')
    const { text, detail } = splitFailureDetail(await storageNote())
    expect(text).toBe('確認できませんでした。')
    expect(detail).toContain('socket hang up')
  })
})
