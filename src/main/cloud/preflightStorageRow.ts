// preflightStorageRow.ts — 共用型の事前チェックの「データの保存場所」の行（ipc/cloud.ts の cloud:preflight から切り出し）。
// 有無の判断は bucketPresenceOf、無いときの止める／続けるは missingBucketVerdict の1か所。

import { bucketPresenceOf, bucketMissingMessage, bucketSkippedMessage, bucketUnknownText, type BucketPresenceProbe } from './bucketPresence'
import { missingBucketVerdict } from './missingBucket'

/** skippedBucket（保存場所なしで続ける）と blockedBucket（保存場所が使えず止まる）は同時に付かない。 */
export type PreflightStorageRow =
  | { status: 'ok' | 'warn'; note: string; skippedBucket?: undefined; blockedBucket?: undefined }
  | { status: 'warn'; note: string; skippedBucket: string; blockedBucket?: undefined }
  | { status: 'ng'; note: string; skippedBucket?: undefined; blockedBucket?: string }

export async function preflightStorageRow(opts: {
  /** 問い合わせの用意（サイトの解決を含む。投げたら unknown と同じ warn の行になる）。 */
  makeProbe: () => Promise<BucketPresenceProbe>
  bucket: string
  projectDir: string
}): Promise<PreflightStorageRow> {
  const head = '確認できませんでした。'
  try {
    const presence = await bucketPresenceOf(await opts.makeProbe(), opts.bucket)
    switch (presence.state) {
      case 'unknown': return { status: 'warn', note: bucketUnknownText(presence.error, head) }
      case 'site-not-ready': return { status: 'ng', note: '利用が始まっていません。保存場所を用意してください。', blockedBucket: opts.bucket }
      case 'present': return { status: 'ok', note: `『${opts.bucket}』が使えます。` }
      case 'missing':
        return missingBucketVerdict(opts.projectDir) === 'stop'
          ? { status: 'ng', note: bucketMissingMessage(opts.bucket), blockedBucket: opts.bucket }
          : { status: 'warn', note: bucketSkippedMessage(opts.bucket), skippedBucket: opts.bucket }
    }
  } catch (e) {
    return { status: 'warn', note: bucketUnknownText(e, head) }
  }
}
