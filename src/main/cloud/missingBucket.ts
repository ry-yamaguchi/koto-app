// missingBucket.ts — 記録の保存場所が無いと確かめられたとき、公開・事前チェック・鍵の発行が「止めるか続けるか」を決める（判断は1か所・掟10）。
//
// - データの保存（koto-data）を使っているアプリ → 'stop'（選び直してもらう。保存場所なしで公開すると、データが消えるアプリになる）
// - 使っていないアプリ → 'continue'（選び直す口が画面に無く、止めると行き止まりになる。保存場所なしで公開する）
// - 調べきれない（走査が投げた・打ち切られた）→ 使っている側に倒して 'stop'

import { scanDataUsage } from '../dataLayer'
import { resolvePublishRoot } from '../publishRootFs'
import { bucketMissingMessage } from './bucketPresence'

export type MissingBucketVerdict = 'stop' | 'continue'

export function missingBucketVerdict(projectDir: string): MissingBucketVerdict {
  try {
    const scan = scanDataUsage(resolvePublishRoot(projectDir))
    return scan.usedBy.length === 0 && !scan.truncated ? 'continue' : 'stop'
  } catch {
    return 'stop'
  }
}

/**
 * 記録の保存場所が無いと確かめられたときの「止めるか続けるか→文」（issueStorageEnvFor と、送る前の確かめが同じこれを通る）。
 * 止めない（続ける）なら stop: false。
 */
export function missingBucketStop(projectDir: string, bucket: string): { stop: false } | { stop: true; message: string } {
  if (missingBucketVerdict(projectDir) === 'continue') return { stop: false }
  return { stop: true, message: bucketMissingMessage(bucket) }
}
