// cloudInventory.ts — 「さくら側にあるものの棚卸し」（cloud:inventory）。
//
// さくら側にあるものを棚卸しする（改善案 1-3 / 1-4・2026-08-18）。
// **何も作らず、何も消しません。** 一覧を4種類引いて、手元の記録と突き合わせるだけ。
//
// 2026-08-14、Koto の記録に無いアプリとレジストリが残り、コントロールパネルで消してもらった
// （非エンジニアにはできない作業）。**放置は毎月のお金になる。**
// 突き合わせの判断は shared/inventory.ts に集約（**名前が似ているだけで引き取らない**——
// 利用者が自分で作ったものを乗っ取らないため）。
//
// 0.6.41: cloud.ts（2,100 行）から切り出した。集める本体（collectInventory）は electron に
// 依存せず、依存を引数で受ける（偽物で流せる）。ipcMain の登録（registerInventoryHandler）は薄い。
// **確かめられなかった種類は partial に積み、「0件」と混ぜない**（4種とも確かめられなければ金額も出さない）。
import { ipcMain } from 'electron'
import { loadCredentials, type CloudCredentials } from '../cloud/auth'
import { SakuraCloudClient, readContainerRegistryList, type RequestResult } from '../cloud/client'
import { ObjectStorageClient } from '../cloud/objectStorage'
import { collectAppRunApps, collectDedicatedClusters, type AppRunInventoryClient, type ListClustersFn } from '../cloud/inventoryCollect'
import { listClusters } from '../cloud/apprunDedicated'
import { readApprunDedicatedFs } from '../publishMetaFs'
import {
  parseLocalRecords, buildInventory, sumMonthly, totalNotice, inventoryCoverage, INVENTORY_KIND_NAME,
  type ActualResource, type InventoryRow,
} from '../../shared/inventory'

/** 棚卸しに使うさくらのクラウド側の口（実体は SakuraCloudClient）。 */
export type InventoryCloudClient = AppRunInventoryClient & {
  listContainerRegistries(zone: string): Promise<RequestResult>
}

/** 棚卸しに使うオブジェクトストレージ側の口（実体は ObjectStorageClient）。 */
export type InventoryStorageClient = {
  pickSite(): Promise<{ id: string }>
  siteState(siteId: string): Promise<'ready' | 'not-started' | 'unknown'>
  listBuckets(siteId: string): Promise<Array<{ name: string }>>
}

export type InventoryDeps = {
  loadCredentials: () => CloudCredentials | null
  cloudClient: (creds: CloudCredentials) => InventoryCloudClient
  storageClient: (creds: CloudCredentials) => InventoryStorageClient
  listClusters: (creds: CloudCredentials) => ReturnType<ListClustersFn>
  /** 手元の記録（.sakuraide.json）の専有型のクラスタID。読めなければ null。 */
  readClusterId: (dir: string) => string | null
}

export type InventoryReply = {
  ok: boolean
  message?: string
  rows: InventoryRow[]
  /** 4種とも確かめられなかったときは null（0円と言わない）。 */
  totalYen?: number | null
  notice?: string
  partial?: string[]
}

export async function collectInventory(projects: unknown, deps: InventoryDeps): Promise<InventoryReply> {
  const creds = deps.loadCredentials()
  if (!creds) return { ok: false, message: 'さくらのクラウドのAPIキーが未登録です', rows: [] }
  const actual: ActualResource[] = []
  const failed: string[] = []
  const client = deps.cloudClient(creds)

  // (1) 公開したアプリ（詳細（getApp）まで引いて min_scale を読む・roadmap #31 検分で修理。
  //    原本 apprun-shared-api.json v1.5.0: 一覧に min_scale は無く、詳細にしか無い）。
  try {
    const { actual: apps, failed: appsFailed } = await collectAppRunApps(client)
    actual.push(...apps)
    if (appsFailed) failed.push(INVENTORY_KIND_NAME.app)
  } catch { failed.push(INVENTORY_KIND_NAME.app) }

  // (2) イメージの置き場（コンテナレジストリ）
  try {
    // レジストリは全ゾーン共通（グローバル資源）。既定のゾーンで引く
    // 2026-09-08 実測で裏づけ済み: is1a/tk1a/tk1b/is1b の4ゾーンで GET /commonserviceitem を
    // 引いたところ、どのゾーンでも同一の一覧（レジストリ2件）が返った（roadmap #34）。
    const r = await client.listContainerRegistries('is1a')
    if (r.dryRun === false && r.ok) {
      // 形が読めない応答は「0件」ではなく「確認できなかった」（棚卸しが残りを見落とさない）
      const regs = readContainerRegistryList(r.data)
      if (regs === null) failed.push(INVENTORY_KIND_NAME.registry)
      else for (const g of regs) {
        if (g.subdomainLabel) actual.push({ kind: 'registry', id: g.subdomainLabel, name: g.subdomainLabel })
      }
    } else failed.push(INVENTORY_KIND_NAME.registry)
  } catch { failed.push(INVENTORY_KIND_NAME.registry) }

  // (3) データの保存場所（バケット）。**利用開始前（404）だけは問い合わせない**（無いので）。
  //    401・403・500・通信の失敗は「利用開始前」ではなく「確かめられなかった」（バケットの一覧は引かない）。
  try {
    const os = deps.storageClient(creds)
    const site = await os.pickSite()
    const state = await os.siteState(site.id)
    if (state === 'ready') {
      for (const b of await os.listBuckets(site.id)) {
        if (b?.name) actual.push({ kind: 'bucket', id: b.name, name: b.name })
      }
    } else if (state === 'unknown') {
      failed.push(INVENTORY_KIND_NAME.storage)
    }
  } catch { failed.push(INVENTORY_KIND_NAME.storage) }

  // (4) 専有型のクラスタ（常時課金）。金額は不明のまま返す（0円と決めつけない）。
  try {
    const { actual: clusters, failed: clustersFailed } = await collectDedicatedClusters(() => deps.listClusters(creds))
    actual.push(...clusters)
    if (clustersFailed) failed.push(INVENTORY_KIND_NAME.cluster)
  } catch { failed.push(INVENTORY_KIND_NAME.cluster) }

  // 手元の記録との突き合わせ。専有型クラスタは通常の apprunState とは別の置き場
  // （`.sakuraide.json` の `publish.apprunDedicated.clusterID`）に記録されるので、fs から読み足す。
  const baseRecords = parseLocalRecords(Array.isArray(projects) ? projects as any[] : [])
  const records = baseRecords.map(r => {
    if (!r.dir) return r
    try {
      const clusterID = deps.readClusterId(r.dir)
      return clusterID ? { ...r, clusterIds: [clusterID] } : r
    } catch {
      return r // 読めなくても棚卸しそのものは止めない（心当たりなし扱いになるだけ）
    }
  })
  const rows = buildInventory({ actual, records })
  const none = inventoryCoverage(failed) === 'none'
  return {
    ok: true,
    rows,
    // 4種とも確かめられなかったときの 0 は「ない」ではなく「分からない」
    totalYen: none ? null : sumMonthly(rows),
    notice: totalNotice(rows, failed),
    // **引けなかったものは黙って0件にしない**（「何も無い」と誤解させる）
    ...(failed.length > 0 ? { partial: failed } : {}),
  }
}

/** 実物の依存。 */
const realDeps: InventoryDeps = {
  loadCredentials,
  cloudClient: creds => new SakuraCloudClient({ credentials: creds, dryRun: false }),
  storageClient: creds => new ObjectStorageClient({ credentials: creds, dryRun: false }),
  listClusters: creds => listClusters(creds),
  readClusterId: dir => {
    const rec = readApprunDedicatedFs(dir)
    return typeof rec?.clusterID === 'string' && rec.clusterID ? rec.clusterID : null
  },
}

export function registerInventoryHandler(): void {
  ipcMain.handle('cloud:inventory', (_e, projects: unknown) => collectInventory(projects, realDeps))
}
