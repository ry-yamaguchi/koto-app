import { describe, it, expect } from 'vitest'
import { applyPlan as applyPlanWith, type ApplyOptions, type StorageClientLike, type CloudClientLike } from '../src/main/cloud/apply'
import { computePlan } from '../src/main/cloud/planner'
import { isolatedProjectDir } from './isolatedProject'
import { defaultSpec, type EnvSpec } from '../src/main/cloud/spec'
import { emptyState, type EnvState } from '../src/main/cloud/state'
import { bucketMissingMessage, bucketSkippedMessage } from '../src/main/cloud/bucketPresence'

// G-6（お金）: 公開（applyPlan）は保存場所を作らない（月額495円）。偽の storage に作る呼び出しの数を数え、どの状態でも 0 回であることを固定する。
// 作るのは利用者が押す【保存場所を用意する】と設定の「データの保存」だけ（ipc/cloud.ts）。

const PROJECT_DIR = isolatedProjectDir('koto-g6-')
const BUCKET = 'koto-data-x'
const PREFIX = 'projects/myapp/'

type World = { ready?: boolean | 'throw'; names?: string[] | 'throw' }
function fake(w: World = {}) {
  const calls = { created: 0, issued: 0, markers: 0, listed: 0, deletedPermissions: 0 }
  const client = {
    async isSiteReady() { if (w.ready === 'throw') throw new Error('ready-err'); return w.ready ?? true },
    async ensureBucket() { calls.created++ },
    async createBucket() { calls.created++ },
    async listBucketNames() { calls.listed++; if (w.names === 'throw') throw new Error('list-err'); return w.names ?? [BUCKET] },
    async listAllKeys() { return [] },
    async putMarker() { calls.markers++ },
    async deleteKeys() {},
    async deleteBucket() {},
    async issueKey() { calls.issued++; return { accessKey: 'AK', secretKey: 'SK', permissionId: 'perm-new' } },
    async deletePermission() { calls.deletedPermissions++ },
    async listPermissions() { return [] },
    siteInfo() { return { s3Endpoint: 's3.isk01.sakurastorage.jp', region: 'jp-north-1' } },
  } as unknown as StorageClientLike
  return { client, calls }
}

function cloud() {
  const reqs = { create: 0, patch: 0, bodies: [] as any[] }
  const c: CloudClientLike = {
    dryRun: false,
    async ensureUser() { return { ok: true } },
    async listApps() { return { ok: true, data: [] } },
    async getApp() { return { ok: true, dryRun: false, data: { min_scale: 0 } } },
    async createApp(b: unknown) { reqs.create++; reqs.bodies.push(b); return { ok: true, dryRun: false, data: { id: 'app1' } } },
    async patchApp(_id: string, b: unknown) { reqs.patch++; reqs.bodies.push(b); return { ok: true, dryRun: false } },
    async deleteApp() { return { ok: true } },
  }
  return { c, reqs }
}

function imageSpec(): EnvSpec {
  const s = defaultSpec({ name: 'myapp', hasDockerfile: false })
  s.service.source = { type: 'image', image: 'example.sakuracr.jp/myapp:latest' } as any
  s.persistence = { objectStorage: [{ bucket: BUCKET, prefix: PREFIX, shared: true, consentedAt: '2026-08-14T00:00:00.000Z' }] }
  return s
}

const run = (o: { w?: World; verdict?: 'stop' | 'continue' | 'omit'; state?: EnvState }) => {
  const { client, calls } = fake(o.w)
  const { c, reqs } = cloud()
  const spec = imageSpec()
  const state = o.state ?? emptyState('myapp', 'sakura-apprun')
  const plan = computePlan(spec, state)
  const opts: ApplyOptions = {
    plan, spec, state, client: c, storage: client, confirmed: true, projectDir: PROJECT_DIR,
    ...(o.verdict === 'omit' || !o.verdict ? {} : { missingBucketVerdict: () => o.verdict as 'stop' | 'continue' }),
  }
  return applyPlanWith(opts).then(r => ({ r, calls, reqs }))
}

const recorded = (): EnvState => {
  const st = emptyState('myapp', 'sakura-apprun')
  st.resources.push({ kind: 'bucket', id: BUCKET, stateful: true, key: `bucket:${BUCKET}`, prefix: PREFIX })
  return st
}

describe('公開は保存場所を作らない（G-6）', () => {
  it('(1) create＋present → 作る0回・目印1回・state に記録・鍵が出てアプリが作られる', async () => {
    const { r, calls, reqs } = await run({ verdict: 'stop' })
    expect(r.ok).toBe(true)
    expect(calls.created).toBe(0)
    expect(calls.markers).toBe(1)
    expect(r.state.resources.find(x => x.kind === 'bucket')?.id).toBe(BUCKET)
    expect(calls.issued).toBe(1)
    expect(reqs.create).toBe(1)
    expect(calls.listed, '有無の問い合わせは名前ごとに1回').toBe(1)
  })

  it('(2) create＋missing＋koto-data を使う → bucketMissingMessage で止まる・鍵0回・アプリの要求0回', async () => {
    const { r, calls, reqs } = await run({ w: { names: ['別'] }, verdict: 'stop' })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(bucketMissingMessage(BUCKET))
    expect(calls.created).toBe(0)
    expect(calls.issued).toBe(0)
    expect(reqs.create + reqs.patch).toBe(0)
    expect(r.state.resources.some(x => x.kind === 'bucket')).toBe(false)
  })

  it('(2b) 判断の関数が渡されなければ止める側', async () => {
    const { r, calls } = await run({ w: { names: ['別'] }, verdict: 'omit' })
    expect(r.ok).toBe(false)
    expect(calls.created + calls.issued).toBe(0)
  })

  it('(3) create＋missing＋koto-data を使わない → 作る0回・鍵0回・アプリは作られる（環境変数なし）・skipped は1回・state に記録なし', async () => {
    const { r, calls, reqs } = await run({ w: { names: ['別'] }, verdict: 'continue' })
    expect(r.ok).toBe(true)
    expect(calls.created).toBe(0)
    expect(calls.issued).toBe(0)
    expect(calls.markers).toBe(0)
    expect(reqs.create).toBe(1)
    expect(JSON.stringify(reqs.bodies[0])).not.toContain('KOTO_STORAGE')
    expect(r.skipped.filter(x => x === bucketSkippedMessage(BUCKET))).toHaveLength(1)
    expect(r.state.resources.some(x => x.kind === 'bucket')).toBe(false)
    expect(calls.listed).toBe(1)
  })

  it('(4) create＋missing＋走査が投げる／打ち切り（判断が stop）→ 止まる・鍵0回', async () => {
    const { r, calls } = await run({ w: { names: [] }, verdict: 'stop' })
    expect(r.ok).toBe(false)
    expect(calls.issued).toBe(0)
    expect(calls.created).toBe(0)
  })

  it('(5) create＋unknown（一覧で投げる）→ 「確認できませんでした」で止まる・作る0回・鍵0回', async () => {
    const { r, calls, reqs } = await run({ w: { names: 'throw' }, verdict: 'continue' })
    expect(r.ok).toBe(false)
    expect(String(r.message)).toContain(`保存場所『${BUCKET}』があるか確認できませんでした。`)
    expect(String(r.message)).toContain('list-err')
    expect(calls.created).toBe(0)
    expect(calls.issued).toBe(0)
    expect(reqs.create).toBe(0)
  })

  it('(6) create＋site-not-ready → 今の skipped の行・作る0回', async () => {
    const { r, calls } = await run({ w: { ready: false }, verdict: 'stop' })
    expect(calls.created).toBe(0)
    expect(r.skipped.join()).toContain('保存場所の利用開始がまだです（費用の確認が要ります）')
  })

  it('(7a) 記録がある（noop）＋missing＋使う → 鍵の前で止まる', async () => {
    const { r, calls, reqs } = await run({ w: { names: ['別'] }, verdict: 'stop', state: recorded() })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(bucketMissingMessage(BUCKET))
    expect(calls.issued).toBe(0)
    expect(calls.created).toBe(0)
    expect(reqs.create + reqs.patch).toBe(0)
  })

  it('(7b) 記録がある＋missing＋使わない → 鍵0回でアプリは作られる（skipped は1回）', async () => {
    const st = recorded()
    st.resources.push({ kind: 'apprun-app', id: 'app1', stateful: false, key: 'apprun-app:myapp' })
    const { r, calls, reqs } = await run({ w: { names: ['別'] }, verdict: 'continue', state: st })
    expect(r.ok).toBe(true)
    expect(calls.issued).toBe(0)
    expect(reqs.patch).toBe(1)
    expect(r.skipped.filter(x => x === bucketSkippedMessage(BUCKET))).toHaveLength(1)
  })

  it('(7c) 記録がある＋present → 鍵が出る', async () => {
    const st = recorded()
    st.resources.push({ kind: 'apprun-app', id: 'app1', stateful: false, key: 'apprun-app:myapp' })
    const { r, calls } = await run({ w: { names: [BUCKET] }, verdict: 'stop', state: st })
    expect(r.ok).toBe(true)
    expect(calls.issued).toBe(1)
    expect(calls.created).toBe(0)
  })

  it('(7d) 記録がある＋unknown → 今までどおり鍵を出す（確かめられないときは止めない）', async () => {
    const st = recorded()
    st.resources.push({ kind: 'apprun-app', id: 'app1', stateful: false, key: 'apprun-app:myapp' })
    const { r, calls } = await run({ w: { names: 'throw' }, verdict: 'stop', state: st })
    expect(r.ok).toBe(true)
    expect(calls.issued).toBe(1)
  })
})
