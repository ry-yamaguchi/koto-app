import { describe, it, expect, afterEach } from 'vitest'
import http from 'node:http'
import type { Server } from 'node:http'
import { removeAppRoutings } from '../src/main/cloud/monitoringCleanup'

// G-4: アプリを消すときのルーティング削除。実APIは叩かない（掟4）。ローカルの偽サーバに対して本物のクライアントで確かめる。
let server: Server | null = null
afterEach(() => { if (server) { server.close(); server = null } })

const CREDS = { token: 't', secret: 's' }
const RID = '100000000003'

// 原本の行には数値の id もある。削除は uid で呼ぶ（id で呼んだら、偽サーバの uid と合わず消えない）
type Row = { id: number; uid?: string; resource_id: number | null; publisher: { code: string }; variant: string }
let seq = 0
const mk = (uid: string, o: Partial<Row> = {}): Row => ({ id: 110000000000 + (++seq), uid, resource_id: Number(RID), publisher: { code: 'apprun' }, variant: 'applicationlog', ...o })
const mkM = (uid: string, o: Partial<Row> = {}): Row => mk(uid, { variant: 'applicationmetrics', ...o })

type Opts = {
  logs?: Row[]; metrics?: Row[]
  /** サーバが絞り込みを無視して全件を返す（既定）。false なら from/count だけ効かせる＝同じ */
  total?: (kind: string) => number | undefined
  listStatus?: Partial<Record<string, number>>
  deleteStatus?: Partial<Record<string, number>>  // key: `${kind}/${uid}`
  keepAfterDelete?: boolean                          // 204 でも一覧に残す
  removeOnAnyStatus?: boolean                        // 404 などを返しても一覧から外す（すでに消えていた回）
  failListAfterDelete?: boolean                      // DELETE のあとの一覧だけ 500
  destroyList?: string                               // この種類の一覧は接続を切る（fetch が投げる）
  ignoreFrom?: boolean                               // from を無視して毎回先頭を返す
  appearAfterDelete?: Row                            // DELETE のあと、この行が一覧に現れる
  badShape?: 'no-results' | 'no-total'
}

async function start(o: Opts) {
  const state = { logs: [...(o.logs ?? [])], metrics: [...(o.metrics ?? [])] } as Record<string, Row[]>
  const gets: string[] = []
  const deletes: string[] = []
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '', 'http://x')
    const m = url.pathname.match(/^\/(logs|metrics)\/routings\/(.*)$/)
    if (!m) { res.statusCode = 404; res.end('{}'); return }
    const kind = m[1]
    if (req.method === 'GET') {
      gets.push(`${kind}${url.search}`)
      if (o.destroyList === kind) { req.socket.destroy(); return }
      if (o.failListAfterDelete && deletes.some(d => d.startsWith(`/${kind}/`))) { res.statusCode = 500; res.end('after-err'); return }
      const st = o.listStatus?.[kind]
      if (st && st !== 200) { res.statusCode = st; res.end('err'); return }
      const from = o.ignoreFrom ? 0 : Number(url.searchParams.get('from') ?? 0)
      const count = Number(url.searchParams.get('count') ?? 100)
      const all = state[kind]
      const total = o.total?.(kind) ?? all.length
      const body: any = { count, from, total, results: all.slice(from, from + count) }
      if (o.badShape === 'no-results') delete body.results
      if (o.badShape === 'no-total') delete body.total
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); return
    }
    if (req.method === 'DELETE') {
      const uid = decodeURIComponent(m[2].replace(/\/$/, ''))
      deletes.push(`/${kind}/routings/${m[2]}`)
      const st = o.deleteStatus?.[`${kind}/${uid}`] ?? 204
      if ((st === 204 || o.removeOnAnyStatus) && !o.keepAfterDelete) state[kind] = state[kind].filter(r => r.uid !== uid)
      if (o.appearAfterDelete) state[kind].push(o.appearAfterDelete)
      res.statusCode = st; res.end(); return
    }
    res.statusCode = 405; res.end()
  })
  const base = await new Promise<string>(resolve => server!.listen(0, () => resolve(`http://127.0.0.1:${(server!.address() as any).port}`)))
  return { base, gets, deletes }
}

describe('removeAppRoutings', () => {
  it('一致2件だけ消す（ほかのアプリ・専有型・別 variant は残す）', async () => {
    const f = await start({
      logs: [mk('log-mine'), mk('log-other', { resource_id: 1 }), mk('log-ded', { publisher: { code: 'apprun-dedicated' } }), mk('log-metrics-variant', { variant: 'applicationmetrics' })],
      metrics: [mkM('met-mine'), mkM('met-other', { resource_id: 2 })],
    })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r).toEqual({ ok: true, deleted: 2 })
    expect(f.deletes.sort()).toEqual(['/logs/routings/log-mine/', '/metrics/routings/met-mine/'])
  })

  it('要求の URL に resource_id の絞り込みが無く、publisher__code と variant が付く', async () => {
    const f = await start({ logs: [mk('a')] })
    await removeAppRoutings(CREDS, RID, f.base)
    expect(f.gets.length).toBeGreaterThan(0)
    for (const g of f.gets) {
      expect(g).not.toContain('resource_id')
      expect(g).toContain('publisher__code=apprun')
    }
    expect(f.gets.some(g => g.startsWith('logs') && g.includes('variant=applicationlog'))).toBe(true)
    expect(f.gets.some(g => g.startsWith('metrics') && g.includes('variant=applicationmetrics'))).toBe(true)
  })

  it('ページ送り: 2ページ目にある一致も見つけて消す', async () => {
    const filler = Array.from({ length: 100 }, (_, i) => mk(`o${i}`, { resource_id: 7 }))
    const f = await start({ logs: [...filler, ...Array.from({ length: 50 }, (_, i) => mk(i === 10 ? 'late' : `p${i}`, { resource_id: i === 10 ? Number(RID) : 7 }))] })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r).toEqual({ ok: true, deleted: 1 })
    expect(f.gets.some(g => g.startsWith('logs') && g.includes('from=100'))).toBe(true)
    expect(f.deletes).toEqual(['/logs/routings/late/'])
  })

  it('一致0件なら DELETE を出さず ok・deleted 0', async () => {
    const f = await start({ logs: [mk('x', { resource_id: 1 })], metrics: [] })
    expect(await removeAppRoutings(CREDS, RID, f.base)).toEqual({ ok: true, deleted: 0 })
    expect(f.deletes).toEqual([])
  })

  it('形の違う一覧（results 無し・total 無し）は ok:false・DELETE 0', async () => {
    for (const badShape of ['no-results', 'no-total'] as const) {
      const f = await start({ logs: [mk('a')], metrics: [mkM('b')], badShape })
      const r = await removeAppRoutings(CREDS, RID, f.base)
      expect(r.ok).toBe(false)
      expect(f.deletes).toEqual([])
      server!.close(); server = null
    }
  })

  it('一覧が 500 なら ok:false・DELETE 0（detail は「ログ: …」「メトリクス: …」と応答の本文）', async () => {
    const f = await start({ logs: [mk('a')], metrics: [mkM('b')], listStatus: { logs: 500, metrics: 500 } })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.detail).toContain('ログ: 一覧の取得に失敗（HTTP 500 err）')
      expect(r.detail).toContain('メトリクス: 一覧の取得に失敗（HTTP 500 err）')
      expect(r.detail).not.toContain('logs:')
    }
    expect(f.deletes).toEqual([])
  })

  it('DELETE が 500 なら ok:false（detail に 500）・ほかの uid の DELETE は出る', async () => {
    const f = await start({ logs: [mk('bad'), mk('good')], deleteStatus: { 'logs/bad': 500 } })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.detail).toContain('500')
    expect(f.deletes.sort()).toEqual(['/logs/routings/bad/', '/logs/routings/good/'])
  })

  it('DELETE が 204 でも、読み直しで一覧に残っていれば ok:false', async () => {
    const f = await start({ logs: [mk('stay')], keepAfterDelete: true })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r.ok).toBe(false)
    expect(f.deletes).toEqual(['/logs/routings/stay/'])
  })

  it('logs が失敗しても metrics の DELETE は出る', async () => {
    const f = await start({ logs: [mk('a')], metrics: [mkM('m')], listStatus: { logs: 500 } })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r.ok).toBe(false)
    expect(f.deletes).toEqual(['/metrics/routings/m/'])
  })

  it('logs の一覧で接続が切れて投げても、metrics の DELETE は出る（detail は「ログ: 」から）', async () => {
    const f = await start({ logs: [mk('a')], metrics: [mkM('m')], destroyList: 'logs' })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.detail.startsWith('ログ: ')).toBe(true)
    expect(f.deletes).toEqual(['/metrics/routings/m/'])
  })

  it('DELETE のあとの読み直しが失敗したら ok:false（「確認」）', async () => {
    const f = await start({ logs: [mk('a')], failListAfterDelete: true })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.detail).toContain('確認ができませんでした')
    expect(f.deletes).toEqual(['/logs/routings/a/'])
  })

  it('DELETE が 404 でも、読み直しで一覧に居なければ ok（すでに消えていた）', async () => {
    const f = await start({ logs: [mk('gone')], deleteStatus: { 'logs/gone': 404 }, removeOnAnyStatus: true })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r.ok).toBe(true)
    expect(f.deletes).toEqual(['/logs/routings/gone/'])
  })

  it('uid の無い一致行があれば ok:false（消したと言わない）・その種類の DELETE は出ない', async () => {
    const f = await start({ logs: [mk('a'), mk('', { uid: undefined })] })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.detail).toContain('uid の無い設定が 1 件')
    expect(f.deletes).toEqual([])
  })

  it('消したあとの一覧に、uid の無い一致行があれば ok:false（残っている）', async () => {
    const f = await start({ logs: [mk('a')], appearAfterDelete: mk('', { uid: undefined }) })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.detail).toContain('1 件残っています')
    expect(f.deletes).toEqual(['/logs/routings/a/'])
  })

  it('from を無視するサーバ（total が大きい）: 20 ページで打ち切り ok:false・DELETE 0・各種類 GET 20 本', async () => {
    const f = await start({ logs: [mk('a')], metrics: [mkM('m')], ignoreFrom: true, total: () => 1_000_000 })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.detail).toContain('20 ページ')
    expect(f.deletes).toEqual([])
    expect(f.gets.filter(g => g.startsWith('logs'))).toHaveLength(20)
    expect(f.gets.filter(g => g.startsWith('metrics'))).toHaveLength(20)
  })

  it('total が実際より多くても、空のページで読み終える', async () => {
    const f = await start({ logs: [mk('a'), mk('b', { resource_id: 9 }), mk('c', { resource_id: 9 })], total: k => (k === 'logs' ? 53 : undefined) })
    const r = await removeAppRoutings(CREDS, RID, f.base)
    expect(r).toEqual({ ok: true, deleted: 1 })
    // 消す前に2本（3件・空）、消したあとに2本（2件・空）
    expect(f.gets.filter(g => g.startsWith('logs'))).toHaveLength(4)
  })
})
