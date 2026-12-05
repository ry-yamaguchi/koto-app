// storageProbe.ts — 保存場所の有無を、鍵を作らずに問い合わせる口（1か所・掟10）。
// 事前チェック（ipc/cloud.ts の preflight）と、HANAMII の送る前の確かめ（storageForTarget.ts の storageStopBeforeSend）が通る。
// アダプタ（createStorageAdapter）は一時キーを発行するので使わない。

import type { CloudCredentials } from './auth'
import { ObjectStorageClient } from './objectStorage'
import type { BucketPresenceProbe } from './bucketPresence'

export async function makeBucketProbe(creds: CloudCredentials): Promise<BucketPresenceProbe> {
  const os = new ObjectStorageClient({ credentials: creds, dryRun: false })
  const site = await os.pickSite()
  return { isSiteReady: () => os.isSiteReady(site.id), listBucketNames: async () => (await os.listBuckets(site.id)).map(b => b.name) }
}
