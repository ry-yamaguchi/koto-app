import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// 確かめられなかったときに「見つかりませんでした」と言わない（0.6.41 T2）。
// 偽の依存で collectInventory を流し、rows・partial・totalYen・notice・画面の文を固定する。
const handlers: Record<string, unknown> = {}
vi.mock('electron', () => ({ ipcMain: { handle: (ch: string, fn: unknown) => { handlers[ch] = fn } } }))

import { collectInventory, registerInventoryHandler, type InventoryDeps } from '../src/main/ipc/cloudInventory'
import { ObjectStorageClient } from '../src/main/cloud/objectStorage'
import InventoryResultView from '../src/renderer/components/InventoryResultView'
import { inventoryCoverage, inventoryEmptyText, totalNotice, INVENTORY_KINDS, INVENTORY_KIND_NAME } from '../src/shared/inventory'

const ok = (data: unknown) => ({ dryRun: false as const, ok: true, status: 200, data })
const ng = (status: number) => ({ dryRun: false as const, ok: false, status, data: {} })
const creds = { token: 't', secret: 's' } as any
// 原本の形（レジストリ: CommonServiceItems／専有型: { clusters: [...] }／アプリ: { data: [...] }）
const regItem = (label: string) => ({ ID: `id-${label}`, Provider: { Class: 'containerregistry' }, Status: { registry_name: label } })

type Opt = {
  apps?: 'ok' | 'fail' | 'throw' | 'badbody' | 'badshape'
  registry?: 'ok' | 'fail' | 'throw' | 'empty'
  storage?: 'ready' | 'not-started' | 'unknown'
  storageThrow?: boolean
  listBucketsThrow?: boolean
  clusters?: 'ok' | 'fail' | 'none'
}
function make(o: Opt = {}) {
  const calls = { listBuckets: 0 }
  const deps: InventoryDeps = {
    loadCredentials: () => creds,
    cloudClient: () => ({
      async listApps() {
        if (o.apps === 'throw') throw new Error('network')
        if (o.apps === 'badbody') return ok('<html>')
        if (o.apps === 'badshape') return ok({ data: 'x' })
        return o.apps === 'fail' ? ng(500) : ok({ data: [] })
      },
      async getApp() { return ok({}) },
      async listContainerRegistries() {
        if (o.registry === 'throw') throw new Error('network')
        if (o.registry === 'fail') return ng(500)
        return ok({ CommonServiceItems: o.registry === 'empty' || o.registry === undefined ? [] : [regItem('reg1')] })
      },
    }),
    storageClient: () => ({
      async pickSite() { if (o.storageThrow) throw new Error('network'); return { id: 'is1a' } },
      async siteState() { return o.storage ?? 'ready' },
      async listBuckets() { calls.listBuckets++; if (o.listBucketsThrow) throw new Error('boom'); return [] },
    }),
    listClusters: async () => (o.clusters === 'fail'
      ? ({ ok: false, status: 500, message: 'x' } as any)
      : ({ ok: true, data: { clusters: o.clusters === 'ok' ? [{ clusterID: 'cl-1', name: 'c' }] : [] } } as any)),
    readClusterId: () => null,
  }
  return { deps, calls }
}
const allFail: Opt = { apps: 'fail', registry: 'fail', storage: 'unknown', clusters: 'fail' }
const html = (r: any) => renderToStaticMarkup(createElement(InventoryResultView, { inventory: r, checkedKey: null }))

describe('inventoryCoverage / inventoryEmptyText / totalNotice', () => {
  it('4種の名前は1か所・1字も変えない', () => {
    expect(INVENTORY_KINDS).toEqual(['公開したアプリ', 'コンテナレジストリ', 'データの保存場所', '専有型のクラスタ'])
  })
  it('all / some / none', () => {
    expect(inventoryCoverage([])).toBe('all')
    expect(inventoryCoverage(['コンテナレジストリ'])).toBe('some')
    expect(inventoryCoverage([...INVENTORY_KINDS])).toBe('none')
  })
  it('partial の文（3通り）', () => {
    expect(totalNotice([], [])).toContain('月額が続くものはありません。')
    expect(totalNotice([], ['コンテナレジストリ'])).toContain('確認できた範囲では、月額が続くものはありません。')
    expect(totalNotice([], [...INVENTORY_KINDS])).toContain('確認できなかったため、月額が続くものがあるか分かりません。')
    expect(totalNotice([], [...INVENTORY_KINDS])).not.toContain('見つかりませんでした')
  })
  it('空のときの文', () => {
    expect(inventoryEmptyText([])).toBe('費用のかかるものはありません。')
    expect(inventoryEmptyText(['公開したアプリ'])).toBe('確認できた範囲では、費用のかかるものはありません。')
    expect(inventoryEmptyText([...INVENTORY_KINDS])).toBeNull()
  })
})

describe('siteState（原本 v1.7.1 の GET /account）', () => {
  const stateFor = async (status: number | 'throw') => {
    const c = new ObjectStorageClient({ credentials: creds, dryRun: false })
    ;(c as any).api = async () => { if (status === 'throw') throw new Error('network'); return { ok: status >= 200 && status < 300, status, data: null, text: '' } }
    return c.siteState('is1a')
  }
  it('200 は ready・404 だけが not-started', async () => {
    expect(await stateFor(200)).toBe('ready')
    expect(await stateFor(404)).toBe('not-started')
  })
  it.each([401, 403, 500, 502])('%i は unknown', async s => { expect(await stateFor(s)).toBe('unknown') })
  it('通信の例外は unknown', async () => { expect(await stateFor('throw')).toBe('unknown') })
})

describe('collectInventory（偽の依存で流す）', () => {
  it('4種とも失敗 → none・totalYen は null・文は「分かりません」・画面に「見つかりませんでした」が1つも出ない', async () => {
    const r = await collectInventory([], make(allFail).deps)
    expect(r.partial).toEqual([...INVENTORY_KINDS])
    expect(r.rows).toEqual([])
    expect(r.totalYen).toBeNull()
    expect(r.notice).toContain('確認できなかったため、月額が続くものがあるか分かりません。')
    const h = html(r)
    expect(h).not.toContain('見つかりませんでした')
    expect(h).toContain('月額 確認できませんでした')
    expect(h).not.toContain('0円')
    expect(h).not.toContain('税込・分かっているぶん')
    expect(h).toContain('text-brand-yellow') // 注意は色で見える（印は付けない）
  })
  it('例外で4種とも落ちても none', async () => {
    const r = await collectInventory([], make({ apps: 'throw', registry: 'throw', storageThrow: true, clusters: 'fail' }).deps)
    expect(r.partial).toEqual([...INVENTORY_KINDS])
    expect(r.totalYen).toBeNull()
  })
  it.each([
    ['apps', { apps: 'fail' } as Opt, INVENTORY_KIND_NAME.app],
    ['registry', { registry: 'fail' } as Opt, INVENTORY_KIND_NAME.registry],
    ['storage', { storage: 'unknown' } as Opt, INVENTORY_KIND_NAME.storage],
    ['clusters', { clusters: 'fail' } as Opt, INVENTORY_KIND_NAME.cluster],
  ])('1種だけ失敗（%s）→ some・金額は出す・「確認できた範囲では」が付く', async (_n, o, name) => {
    const r = await collectInventory([], make(o).deps)
    expect(r.partial).toEqual([name])
    expect(r.totalYen).toBe(0)
    expect(r.notice).toContain('確認できた範囲では、月額が続くものはありません。')
    const h = html(r)
    expect(h).toContain('確認できた範囲では、費用のかかるものはありません。')
    expect(h).toContain('月額 0円')
    expect(h).not.toContain('>費用のかかるものはありません。')
  })
  it.each(['not-started', 'ready'] as const)('保存場所が %s → partial に入らない', async st => {
    const r = await collectInventory([], make({ storage: st }).deps)
    expect(r.partial).toBeUndefined()
  })
  it('保存場所が unknown（401・403・500・通信の例外のどれでも）のとき listBuckets は1度も呼ばれない', async () => {
    const m = make({ storage: 'unknown' })
    await collectInventory([], m.deps)
    expect(m.calls.listBuckets).toBe(0)
    const m2 = make({ storageThrow: true })
    await collectInventory([], m2.deps)
    expect(m2.calls.listBuckets).toBe(0)
  })
  it.each(['badbody', 'badshape'] as const)('アプリ一覧が 200 でも形が読めない（%s）→ 0件にせず確認できなかった扱い', async a => {
    const r = await collectInventory([], make({ apps: a }).deps)
    expect(r.partial).toEqual([INVENTORY_KIND_NAME.app])
  })
  it('保存場所が ready でも listBuckets が例外 → 保存場所が確認できなかった扱い', async () => {
    const r = await collectInventory([], make({ storage: 'ready', listBucketsThrow: true }).deps)
    expect(r.partial).toEqual([INVENTORY_KIND_NAME.storage])
  })
  it('4種の名前に当たらない値だけが partial に入っても all とは言わない', () => {
    expect(inventoryCoverage(['未知の名前'])).not.toBe('all')
    expect(inventoryCoverage(['未知の名前'])).toBe('some')
  })
  it('保存場所が not-started でも listBuckets は呼ばれない', async () => {
    const m = make({ storage: 'not-started' })
    await collectInventory([], m.deps)
    expect(m.calls.listBuckets).toBe(0)
  })
  it('全部成功で0件 → 従来どおりの文', async () => {
    const r = await collectInventory([], make().deps)
    expect(r.partial).toBeUndefined()
    expect(r.totalYen).toBe(0)
    expect(r.notice).toContain('月額が続くものはありません。')
    expect(r.notice).not.toContain('確認できた範囲では')
    expect(html(r)).toContain('費用のかかるものはありません。')
  })
  it('全部成功で専有型あり → 言い切れない文・行が出る', async () => {
    const r = await collectInventory([], make({ clusters: 'ok' }).deps)
    expect(r.partial).toBeUndefined()
    expect(r.rows.map(x => x.kind)).toEqual(['dedicated-cluster'])
    expect(r.notice).not.toContain('月額でかかり続けるものは見つかりませんでした')
    expect(html(r)).not.toContain('見つかりませんでした')
  })
  it('キーが無ければ ok:false', async () => {
    const m = make()
    expect((await collectInventory([], { ...m.deps, loadCredentials: () => null })).ok).toBe(false)
  })
})

describe('配線', () => {
  it('cloud:inventory の登録は cloudInventory.ts に1つだけ・cloud.ts から消えた', () => {
    registerInventoryHandler()
    expect(typeof handlers['cloud:inventory']).toBe('function')
    const cloud = readFileSync(join(__dirname, '..', 'src/main/ipc/cloud.ts'), 'utf-8')
    expect(cloud).not.toContain("'cloud:inventory'")
    expect(cloud).toContain('registerInventoryHandler()')
    expect(readFileSync(join(__dirname, '..', 'src/main/ipc/cloudInventory.ts'), 'utf-8').split("ipcMain.handle('cloud:inventory'").length - 1).toBe(1)
  })
  it('棚卸しは siteState を使い、isSiteReady を使わない', () => {
    const t = readFileSync(join(__dirname, '..', 'src/main/ipc/cloudInventory.ts'), 'utf-8')
    expect(t).toContain('os.siteState(site.id)')
    expect(t).not.toContain('isSiteReady')
  })
})
