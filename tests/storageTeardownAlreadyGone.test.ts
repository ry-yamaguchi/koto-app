import { describe, it, expect, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { teardownStorage, KEY_REVOKE_FAILED_WARNING, type StorageTeardownClientLike } from '../src/main/cloud/storageTeardown'
import { bucketAlreadyGoneLine } from '../src/main/cloud/bucketPresence'

// G-7: 保存場所がすでに無いとき、teardownStorage は「削除していません」で止まらず、片づいた扱い（alreadyGone）で返す。
// 根拠は二重: 中身に届かない（listAllKeys が投げた）＋ アカウントの一覧が読めて名前が無い。片方だけでは「無い」と言わない（掟10）。
// 偽の client に流し、呼ばれた要求の一覧を数えて固定する。

const BUCKET = 'koto-data-old'
const PLACEMENT = { bucket: BUCKET, prefix: 'projects/myapp/', shared: true }
const dirs: string[] = []
const projectDir = (): string => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-g7-'))
  dirs.push(ws)
  const d = path.join(ws, 'myapp'); fs.mkdirSync(d)
  return d
}
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }) })

type Opts = {
  listAllKeys?: 'throw' | string[]
  ready?: boolean | 'throw'
  names?: string[] | 'throw'
  deletePermission?: 'throw' | 'ok'
}
function fake(o: Opts) {
  const calls: string[] = []
  const c: StorageTeardownClientLike = {
    async isSiteReady() { calls.push('isSiteReady'); if (o.ready === 'throw') throw new Error('x'); return o.ready ?? true },
    async listBucketNames() { calls.push('listBucketNames'); if (o.names === 'throw') throw new Error('x'); return o.names ?? [] },
    async listAllKeys(b) { calls.push(`listAllKeys ${b}`); if (o.listAllKeys === 'throw' || o.listAllKeys === undefined) throw new Error('HTTP 404 NoSuchBucket'); return o.listAllKeys },
    async deleteKeys(b) { calls.push(`deleteKeys ${b}`) },
    async deleteBucket(b) { calls.push(`deleteBucket ${b}`) },
    async deletePermission(id) { calls.push(`deletePermission ${id}`); if (o.deletePermission === 'throw') throw new Error('x') },
  }
  return { c, count: (re: RegExp) => calls.filter(x => re.test(x)).length }
}
const run = async (o: Opts, extra: { permissionId?: string | null; mustKeepData?: boolean } = {}) => {
  const f = fake(o)
  const r = await teardownStorage({ storage: f.c, placement: PLACEMENT, projectDir: projectDir(), ...extra })
  return { r, f }
}

describe('G-7 teardownStorage: 保存場所がすでに無い回', () => {
  it('(a) 中身に届かない＋一覧に名前が無い＋鍵あり → 片づいた扱い。deleteKeys 0・deleteBucket 0・deletePermission 1・鍵は無効にできた', async () => {
    const { r, f } = await run({ names: ['other'] }, { permissionId: 'perm-1' })
    expect(r).toEqual({ ok: true, deletedBucket: true, alreadyGone: true, note: `保存場所『${BUCKET}』は、すでにありませんでした`, permissionRevoked: true, warnings: [] })
    expect(r.ok && r.note).toBe(bucketAlreadyGoneLine(BUCKET))
    expect(f.count(/^deleteKeys/)).toBe(0)
    expect(f.count(/^deleteBucket/)).toBe(0)
    expect(f.count(/^deletePermission/)).toBe(1)
  })
  it('(b) 鍵なし → deletePermission 0', async () => {
    const { r, f } = await run({ names: [] })
    expect(r.ok && r.alreadyGone).toBe(true)
    expect(r.ok && r.permissionRevoked).toBe(false)
    expect(f.count(/^deletePermission/)).toBe(0)
  })
  it('(c) 鍵の無効化が投げる → ok:true・警告つき・permissionRevoked:false', async () => {
    const { r } = await run({ names: [], deletePermission: 'throw' }, { permissionId: 'perm-1' })
    expect(r).toMatchObject({ ok: true, alreadyGone: true, deletedBucket: true, permissionRevoked: false, warnings: [KEY_REVOKE_FAILED_WARNING] })
  })
  it('(d) 中身に届かない＋一覧に名前がある → 今までどおり ok:false（削除していません）。何も消さない', async () => {
    const { r, f } = await run({ names: [BUCKET] }, { permissionId: 'perm-1' })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.message).toContain(`保存場所『${BUCKET}』の中身を確認できないため、削除していません。`)
    expect(f.count(/^delete/)).toBe(0)
  })
  it('(e) 中身に届かない＋一覧が投げる → ok:false', async () => {
    const { r, f } = await run({ names: 'throw' }, { permissionId: 'perm-1' })
    expect(r.ok).toBe(false)
    expect(f.count(/^delete/)).toBe(0)
  })
  it('(f) 中身に届かない＋利用開始を確かめられない（false／投げる）→ ok:false', async () => {
    for (const ready of [false, 'throw'] as const) {
      const { r, f } = await run({ ready, names: [] }, { permissionId: 'perm-1' })
      expect(r.ok, String(ready)).toBe(false)
      expect(f.count(/^delete/)).toBe(0)
    }
  })
  it('(g) 中身に届く（空）＋一覧に名前が無い → 今までどおり判断に任せる（alreadyGone は付かない・一覧も見ない）', async () => {
    const { r, f } = await run({ listAllKeys: [], names: [] })
    expect(r.ok).toBe(true)
    expect(r.ok && r.alreadyGone).toBeUndefined()
    expect(f.count(/^listBucketNames/)).toBe(0)
  })
  it('(h) mustKeepData → 要求0回', async () => {
    const { r, f } = await run({ names: [] }, { permissionId: 'perm-1', mustKeepData: true })
    expect(r).toMatchObject({ ok: true, keptData: true, deletedBucket: false })
    expect(r.ok && r.alreadyGone).toBeUndefined()
    expect(f.count(/./)).toBe(0)
  })
})
