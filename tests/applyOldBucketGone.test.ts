import { describe, it, expect } from 'vitest'
import { applyPlan as applyPlanWith, type ApplyOptions, type StorageClientLike, type CloudClientLike } from '../src/main/cloud/apply'
import { computePlan } from '../src/main/cloud/planner'
import { isolatedProjectDir } from './isolatedProject'
import { defaultSpec, type EnvSpec } from '../src/main/cloud/spec'
import { emptyState, type EnvState } from '../src/main/cloud/state'
import { bucketAlreadyGoneLine } from '../src/main/cloud/bucketPresence'

// G-7: 保存場所を選び直したあとの公開。env.json は新しい保存場所 new、state.json には古い old の記録が残り、old はもう無い。
// 以前は old の削除（teardownStorage の一覧）が投げて「削除していません」で止まり、公開のたびに同じ所で止まった。
// 偽の storage に流し、呼ばれた要求の一覧と、返った state・executed を固定する。

const PROJECT_DIR = isolatedProjectDir('koto-g7-')
const OLD = 'koto-data-old'
const NEW = 'koto-data-new'
const PREFIX = 'projects/myapp/'

function fake(names: string[] | 'throw') {
  const calls = { created: 0, issued: [] as string[], markers: [] as string[], deletedKeys: 0, deletedBuckets: 0, deletedPermissions: [] as string[] }
  const client = {
    async isSiteReady() { return true },
    async createBucket() { calls.created++ },
    async ensureBucket() { calls.created++ },
    async listBucketNames() { if (names === 'throw') throw new Error('list-err'); return names },
    async listAllKeys(b: string) { if (b === OLD) throw new Error('HTTP 404 NoSuchBucket'); return [] },
    async putMarker(b: string) { calls.markers.push(b) },
    async deleteKeys() { calls.deletedKeys++ },
    async deleteBucket() { calls.deletedBuckets++ },
    async issueKey(b: string) { calls.issued.push(b); return { accessKey: 'AK', secretKey: 'SK', permissionId: 'perm-new' } },
    async deletePermission(id: string) { calls.deletedPermissions.push(id) },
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

function newSpec(): EnvSpec {
  const s = defaultSpec({ name: 'myapp', hasDockerfile: false })
  s.service.source = { type: 'image', image: 'example.sakuracr.jp/myapp:latest' } as any
  s.persistence = { objectStorage: [{ bucket: NEW, prefix: PREFIX, shared: true, consentedAt: '2026-08-14T00:00:00.000Z' }] }
  return s
}
function oldState(): EnvState {
  const st = emptyState('myapp', 'sakura-apprun')
  st.resources.push({ kind: 'bucket', id: OLD, stateful: true, key: `bucket:${OLD}`, prefix: PREFIX })
  st.resources.push({ kind: 'apprun-app', id: 'app1', stateful: false, key: 'apprun-app:myapp' })
  st.meta = { storagePermissionId: 'perm-old' }
  return st
}

const publish = async (names: string[] | 'throw') => {
  const { client, calls } = fake(names)
  const { c, reqs } = cloud()
  const spec = newSpec()
  const state = oldState()
  const plan = computePlan(spec, state)
  const opts: ApplyOptions = { plan, spec, state, client: c, storage: client, confirmed: true, projectDir: PROJECT_DIR }
  const r = await applyPlanWith(opts)
  return { r, calls, reqs, spec }
}

describe('G-7 選び直したあとの公開（古い保存場所がもう無い）', () => {
  it('古い保存場所が一覧に無く中身に届かない → 公開は通る。古い記録は外れ、行は「すでにありませんでした」が1回だけ', async () => {
    const { r, calls, reqs } = await publish([NEW])
    expect(r.ok, String(r.message)).toBe(true)
    expect(r.state.resources.some(x => x.kind === 'bucket' && x.id === OLD)).toBe(false)
    expect(r.state.resources.some(x => x.kind === 'bucket' && x.id === NEW)).toBe(true)
    const line = bucketAlreadyGoneLine(OLD)
    expect(r.executed.filter(x => x === line)).toHaveLength(1)
    expect(r.executed.filter(x => x.includes('データを削除')), '「データを削除」の文と並べない').toEqual([])
    expect(calls.created, '作る呼び出し').toBe(0)
    expect(calls.deletedKeys + calls.deletedBuckets).toBe(0)
    // アプリは新しい保存場所の鍵で更新される
    expect(calls.issued).toEqual([NEW])
    expect(reqs.patch).toBe(1)
    expect(reqs.create).toBe(0)
    // 無効にするのは古い鍵だけ。新しい鍵は無効にせず、記録に残る（削除の枝は新しい鍵を記録する前に走る）
    expect(calls.deletedPermissions).toEqual(['perm-old'])
    expect(r.state.meta?.storagePermissionId).toBe('perm-new')
  })

  it('続けてもう一度計画を立てると、old の delete が出ない', async () => {
    const { r, spec } = await publish([NEW])
    const again = computePlan(spec, r.state)
    expect(again.actions.filter(a => a.kind === 'bucket' && a.type === 'delete')).toEqual([])
  })

  it('古い保存場所が一覧にある（中身だけ届かない）ときは今までどおり止まる（「無い」と言わない）', async () => {
    const { r } = await publish([NEW, OLD])
    expect(r.ok).toBe(false)
    expect(String(r.message)).toContain(`保存場所『${OLD}』の中身を確認できないため、削除していません。`)
  })
})
