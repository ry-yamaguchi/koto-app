import { describe, it, expect } from 'vitest'
import { applyPlan, type CloudClientLike } from '../src/main/cloud/apply'
import type { RemoveRoutingsResult } from '../src/main/cloud/monitoringCleanup'
import { toTeardownView } from '../src/shared/teardownResult'
import { TELEMETRY_ROUTINGS_LEFT } from '../src/shared/appLog'
import { defaultSpec } from '../src/main/cloud/spec'
import { emptyState, type EnvState } from '../src/main/cloud/state'
import { isolatedProjectDir } from './isolatedProject'

// G-4: アプリを消したと分かった回だけ、残るルーティングを消す。偽のクライアントと、呼ばれた順を記録する偽の cleanup。
const PROJECT_DIR = isolatedProjectDir('koto-g4-')

type Cfg = {
  dryRun?: boolean
  getApp?: 'ok' | 'no-rid' | 'throw' | 'not-ok'
  deleteApp?: { ok: boolean; status?: number }
  listed?: boolean | 'error'
}

function setup(cfg: Cfg, cleanup?: (rid: string) => Promise<RemoveRoutingsResult>) {
  const order: string[] = []
  const client: CloudClientLike = {
    dryRun: cfg.dryRun ?? false,
    async ensureUser() { return { ok: true } },
    async listApps() {
      order.push('listApps')
      if (cfg.listed === 'error') return { ok: false, dryRun: false }
      return { ok: true, dryRun: false, data: cfg.listed ? [{ id: 'app1', name: 'myapp' }] : [] }
    },
    async getApp() {
      order.push('getApp')
      if (cfg.getApp === 'throw') throw new Error('boom')
      if (cfg.getApp === 'not-ok') return { ok: false, dryRun: false }
      return { ok: true, dryRun: false, data: cfg.getApp === 'no-rid' ? {} : { resource_id: 100000000003 } }
    },
    async createApp() { return { ok: true, dryRun: false, data: { id: 'x' } } },
    async patchApp() { return { ok: true, dryRun: false } },
    async deleteApp() { order.push('deleteApp'); const d = cfg.deleteApp ?? { ok: true }; return { dryRun: false, ...d } },
  }
  const wrapped = cleanup ? async (rid: string) => { order.push(`cleanup:${rid}`); return cleanup(rid) } : undefined
  const spec = defaultSpec({ name: 'myapp', hasDockerfile: false })
  const state: EnvState = emptyState('myapp', 'sakura-apprun')
  state.resources.push({ kind: 'apprun-app', id: 'app1', stateful: false, key: 'apprun-app:myapp' })
  const plan = { actions: [{ type: 'delete', kind: 'apprun-app', name: 'myapp', description: 'AppRunアプリ『myapp』を削除', destructive: true }] } as any
  const run = () => applyPlan({ plan, spec, state, client, confirmed: true, projectDir: PROJECT_DIR, ...(wrapped ? { telemetryCleanup: wrapped } : {}) })
  return { run, order }
}
const OK = async () => ({ ok: true, deleted: 2 }) as RemoveRoutingsResult

describe('applyPlan: アプリの削除でルーティングも消す', () => {
  it('削除が通る → getApp → deleteApp → cleanup(resource_id) が1回・文はどこにも出ない', async () => {
    const { run, order } = setup({}, OK)
    const r = await run()
    expect(r.ok).toBe(true)
    expect(order).toEqual(['getApp', 'deleteApp', 'cleanup:100000000003'])
    expect([...r.executed, ...r.skipped].join('')).not.toContain(TELEMETRY_ROUTINGS_LEFT)
  })

  it('cleanup が ok:false → ok のまま executed に ⚠️ つきの文と detail（skipped には入れない）', async () => {
    const { run } = setup({}, async () => ({ ok: false, detail: 'ログ: HTTP 500' }))
    const r = await run()
    expect(r.ok).toBe(true)
    const line = r.executed.find(s => s.includes(TELEMETRY_ROUTINGS_LEFT))
    expect(line).toBeTruthy()
    expect(line!.startsWith(`⚠️ ${TELEMETRY_ROUTINGS_LEFT}`)).toBe(true)
    expect(line).toContain('ログ: HTTP 500')
    expect(r.skipped.join('')).not.toContain(TELEMETRY_ROUTINGS_LEFT)
  })

  it('cleanup が投げる → ok のまま executed に ⚠️ つきで入る（原文つき）', async () => {
    const { run } = setup({}, async () => { throw new Error('network-down') })
    const r = await run()
    expect(r.ok).toBe(true)
    const line = r.executed.find(s => s.includes(TELEMETRY_ROUTINGS_LEFT))
    expect(line).toBeTruthy()
    expect(line!.startsWith('⚠️ ')).toBe(true)
    expect(line).toContain('network-down')
  })

  it('破棄の結果の画面: 消せなかった文は警告に出て、実行した行には出ない', async () => {
    const { run } = setup({}, async () => ({ ok: false, detail: 'メトリクス: HTTP 503' }))
    const r = await run()
    const view = toTeardownView('sakura-apprun', { ok: true, executed: r.executed, skipped: r.skipped })
    expect(view.warnings.some(w => w.includes(TELEMETRY_ROUTINGS_LEFT) && w.includes('メトリクス: HTTP 503'))).toBe(true)
    expect(view.executed.join('')).not.toContain(TELEMETRY_ROUTINGS_LEFT)
  })

  it('deleteApp が 500（アプリが残る）→ cleanup を呼ばず止まる', async () => {
    const { run, order } = setup({ deleteApp: { ok: false, status: 500 } }, OK)
    const r = await run()
    expect(r.ok).toBe(false)
    expect(order.some(o => o.startsWith('cleanup'))).toBe(false)
  })

  it('404 で一覧にも居ない（gone）: getApp が resource_id を返していれば cleanup を呼ぶ', async () => {
    const { run, order } = setup({ deleteApp: { ok: false, status: 404 }, listed: false }, OK)
    const r = await run()
    expect(r.ok).toBe(true)
    expect(order.filter(o => o.startsWith('cleanup'))).toEqual(['cleanup:100000000003'])
  })

  it('404 で一覧にも居ない（gone）: getApp が resource_id を返さなければ cleanup を呼ばない', async () => {
    const { run, order } = setup({ deleteApp: { ok: false, status: 404 }, listed: false, getApp: 'not-ok' }, OK)
    const r = await run()
    expect(r.ok).toBe(true)
    expect(order.some(o => o.startsWith('cleanup'))).toBe(false)
  })

  it('404 で一覧に居る・確かめられない → 止まる・cleanup を呼ばない', async () => {
    for (const listed of [true, 'error'] as const) {
      const { run, order } = setup({ deleteApp: { ok: false, status: 404 }, listed }, OK)
      const r = await run()
      expect(r.ok).toBe(false)
      expect(order.some(o => o.startsWith('cleanup'))).toBe(false)
    }
  })

  it('getApp が投げる・ok でない・resource_id が無い → cleanup を呼ばず、削除は進む', async () => {
    for (const getApp of ['throw', 'not-ok', 'no-rid'] as const) {
      const { run, order } = setup({ getApp }, OK)
      const r = await run()
      expect(r.ok).toBe(true)
      expect(order).toContain('deleteApp')
      expect(order.some(o => o.startsWith('cleanup'))).toBe(false)
    }
  })

  it('dryRun では cleanup を呼ばない', async () => {
    const { run, order } = setup({ dryRun: true }, OK)
    await run()
    expect(order.some(o => o.startsWith('cleanup'))).toBe(false)
  })

  it('telemetryCleanup を渡さなければ何も起きない（今までどおり）', async () => {
    const { run, order } = setup({})
    const r = await run()
    expect(r.ok).toBe(true)
    expect(order).toEqual(['deleteApp'])
    expect(r.skipped).toEqual([])
  })
})
