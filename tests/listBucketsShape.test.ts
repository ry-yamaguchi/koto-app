import { describe, it, expect, vi, afterEach } from 'vitest'
import { ObjectStorageClient } from '../src/main/cloud/objectStorage'
import { bucketPresenceOf } from '../src/main/cloud/bucketPresence'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }))

// 原本（objectstorage-api v1.7.1）: GET /buckets の応答は { data: [{ name, resource_id }] }（data・name は required）。
// 形が違う応答を「0件」と読むと、実在する保存場所を「無い」と判断して公開を止めてしまう。形が違うときは投げる（掟10）。

afterEach(() => { vi.unstubAllGlobals() })
const stub = (status: number, body: unknown) => vi.stubGlobal('fetch', async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
const client = () => new ObjectStorageClient({ credentials: { token: 't', secret: 's' } as any, dryRun: false })

describe('ObjectStorageClient.listBuckets: 応答の形', () => {
  it('正しい形 → 名前が返る（0件も正しい形）', async () => {
    stub(200, { data: [{ name: 'a', resource_id: '1' }, { name: 'b', resource_id: '2' }] })
    expect((await client().listBuckets('s')).map(b => b.name)).toEqual(['a', 'b'])
    stub(200, { data: [] })
    expect(await client().listBuckets('s')).toEqual([])
  })
  it.each([
    ['data が無い', {}],
    ['応答が空', ''],
    ['data が配列でない', { data: { name: 'a' } }],
    ['name の無い要素', { data: [{ name: 'a' }, { resource_id: '2' }] }],
    ['name が文字列でない要素', { data: [{ name: 5 }] }],
    ['name が空の要素', { data: [{ name: '' }] }],
  ])('★ %s → 投げる（0件と読まない）', async (_n, body) => {
    stub(200, body)
    await expect(client().listBuckets('s')).rejects.toThrow('保存場所の一覧を読み取れませんでした。')
  })
  it('★ 投げた一覧は bucketPresenceOf で unknown（無いと言わない）', async () => {
    stub(200, {})
    const c = client()
    const r = await bucketPresenceOf({ isSiteReady: async () => true, listBucketNames: async () => (await c.listBuckets('s')).map(b => b.name) }, 'koto-data-x')
    expect(r.state).toBe('unknown')
  })
})
