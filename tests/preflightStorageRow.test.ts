import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import { h, resetHarness, newProjectDir, setup } from './sharedTeardownHarness'

// G-5: 共用型の事前チェックの「データの保存場所」の行。判断は bucketPresenceOf を通るが、
// 出す文と ok/ng/warn は変えない（4状態を本物の main に流して固定する）。

const os = vi.hoisted(() => ({ ready: true as boolean, names: ['koto-data-a'] as string[] | 'throw', pickThrows: false }))

vi.mock('electron', async () => (await import('./sharedTeardownHarness')).electronMock())
vi.mock('../src/main/cloud/auth', async (orig) => (await import('./sharedTeardownHarness')).authMock(await orig()))
vi.mock('../src/main/cloud/objectStorage', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ObjectStorageClient: class {
    async pickSite() { if (os.pickThrows) throw new Error('サイトの一覧を取得できませんでした（テスト）'); return { id: 'site1' } }
    async isSiteReady() { return os.ready }
    async listBuckets() { if (os.names === 'throw') throw new Error('socket hang up'); return os.names.map(name => ({ name })) }
  },
}))

import { registerCloudHandlers } from '../src/main/ipc/cloud'
import { resetProjectOpsForTests } from '../src/main/projectOps'

registerCloudHandlers({} as any)
let dir = ''
beforeEach(() => { resetProjectOpsForTests(); resetHarness(); dir = newProjectDir(); setup(dir, { env: ['koto-data-a'], resources: [] }); os.ready = true; os.names = ['koto-data-a']; os.pickThrows = false })
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

const row = async () => {
  const r = await Promise.resolve(h.handlers.get('cloud:preflight')!({}, dir))
  const c = (r.checks as any[]).find(x => x.id === 'storage')
  expect(c).toBeTruthy()
  return c
}

describe('事前チェックの「データの保存場所」の行（G-5: 文と判定は変えない）', () => {
  it('利用開始を確かめられない → ng', async () => {
    os.ready = false
    const c = await row()
    expect([c.status, c.note]).toEqual(['ng', '利用が始まっていません。保存場所を用意してください。'])
  })
  it('名前がある → ok', async () => {
    const c = await row()
    expect([c.status, c.note]).toEqual(['ok', '『koto-data-a』が使えます。'])
  })
  const useKotoData = () => fs.writeFileSync(`${dir}/server.js`, "import { get } from './koto-data.js'\nexport default () => get('k')\n", 'utf-8')
  it('名前が無い・データの保存（koto-data）を使う → ng（公開を止める）', async () => {
    os.names = ['other']
    useKotoData()
    const r = await Promise.resolve(h.handlers.get('cloud:preflight')!({}, dir))
    const c = (r.checks as any[]).find(x => x.id === 'storage')
    expect([c.status, c.note]).toEqual(['ng', '『koto-data-a』が見つかりません。選び直してください。'])
    expect(r.canPublish).toBe(false)
  })
  it('★ G-6: 名前が無い・koto-data を使わない → warn で、公開は止めない（canPublish が true）', async () => {
    os.names = ['other']
    fs.writeFileSync(`${dir}/server.js`, 'export default () => 1\n', 'utf-8')
    const r = await Promise.resolve(h.handlers.get('cloud:preflight')!({}, dir))
    const c = (r.checks as any[]).find(x => x.id === 'storage')
    expect([c.status, c.note]).toEqual(['warn', '『koto-data-a』が見つかりません。保存場所なしで公開します。'])
    expect(c.skippedBucket).toBe('koto-data-a')
    expect(r.canPublish).toBe(true)
  })
  it('★ P-179: skippedBucket は missing＋続けるのときだけ。止める・ある・利用開始前・一覧の失敗では付かない', async () => {
    os.names = ['other']
    useKotoData()
    expect((await row()).skippedBucket).toBeUndefined()
    os.names = ['koto-data-a']
    expect((await row()).skippedBucket).toBeUndefined()
    os.ready = false
    expect((await row()).skippedBucket).toBeUndefined()
    os.ready = true; os.names = 'throw'
    expect((await row()).skippedBucket).toBeUndefined()
    os.names = []; os.pickThrows = true
    expect((await row()).skippedBucket).toBeUndefined()
  })
  it('★ P-179: koto-data を使わないアプリでも、ある・利用開始前・一覧の失敗・用意で投げた回には skippedBucket が付かない', async () => {
    fs.writeFileSync(`${dir}/server.js`, 'export default () => 1\n', 'utf-8')
    os.names = ['koto-data-a']
    expect((await row()).skippedBucket).toBeUndefined()
    os.ready = false
    expect((await row()).skippedBucket).toBeUndefined()
    os.ready = true; os.names = 'throw'
    expect((await row()).skippedBucket).toBeUndefined()
    os.names = []; os.pickThrows = true
    expect((await row()).skippedBucket).toBeUndefined()
    // 付くのは「無い＋続ける」の回だけ（比べ）
    os.pickThrows = false; os.names = ['other']
    expect((await row()).skippedBucket).toBe('koto-data-a')
  })
  it('★ P-183: ng の回（missing＋koto-data を使う／missing＋走査の打ち切り／利用開始前）は blockedBucket が bucket で、skippedBucket は無い', async () => {
    os.names = ['other']
    useKotoData()
    let c = await row()
    expect([c.status, c.blockedBucket, c.skippedBucket]).toEqual(['ng', 'koto-data-a', undefined])
    // 走査が打ち切られた（大きすぎて読み飛ばした）→ 使っている側に倒して stop
    fs.rmSync(`${dir}/server.js`)
    fs.writeFileSync(`${dir}/big.js`, 'x'.repeat(600 * 1024), 'utf-8')
    c = await row()
    expect([c.status, c.blockedBucket, c.skippedBucket]).toEqual(['ng', 'koto-data-a', undefined])
    fs.rmSync(`${dir}/big.js`)
    os.ready = false
    c = await row()
    expect([c.status, c.blockedBucket, c.skippedBucket]).toEqual(['ng', 'koto-data-a', undefined])
  })
  it('★ P-183: 続ける回は skippedBucket だけ。ある・一覧の失敗・用意で投げた回は、どちらの印も無い', async () => {
    fs.writeFileSync(`${dir}/server.js`, 'export default () => 1\n', 'utf-8')
    os.names = ['other']
    let c = await row()
    expect([c.status, c.skippedBucket, c.blockedBucket]).toEqual(['warn', 'koto-data-a', undefined])
    for (const set of [() => { os.names = ['koto-data-a'] }, () => { os.names = 'throw' }, () => { os.names = []; os.pickThrows = true }]) {
      os.ready = true; os.pickThrows = false; set()
      c = await row()
      expect(c.skippedBucket).toBeUndefined()
      expect(c.blockedBucket).toBeUndefined()
    }
  })
  it('★ P-183: ipc/cloud.ts は blockedBucket を add に渡して落とさない', () => {
    const src = fs.readFileSync('src/main/ipc/cloud.ts', 'utf-8')
    expect(src).toContain('...(blockedBucket ? { blockedBucket } : {})')
    expect(src).toContain('row.skippedBucket, row.blockedBucket)')
    expect(fs.readFileSync('src/renderer/global.d.ts', 'utf-8')).toContain('skippedBucket?: string; blockedBucket?: string')
  })
  it('一覧で投げた → warn', async () => {
    os.names = 'throw'
    const c = await row()
    expect(c.status).toBe('warn')
    expect(c.note).toContain('確認できませんでした。')
  })
  it('★ サイトを決められない（問い合わせの用意で投げた）→ warn で「確認できませんでした。」から始まり、公開は止めない', async () => {
    os.pickThrows = true
    const r = await Promise.resolve(h.handlers.get('cloud:preflight')!({}, dir))
    const c = (r.checks as any[]).find(x => x.id === 'storage')
    expect(c.status).toBe('warn')
    expect(c.note.startsWith('確認できませんでした。')).toBe(true)
    expect(c.note).toContain('サイトの一覧を取得できませんでした（テスト）')
    expect(r.canPublish).toBe(true)
  })
})
