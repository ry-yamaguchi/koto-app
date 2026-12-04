// missingBucket.ts — 記録の保存場所が無いと確かめられたとき、公開・事前チェック・鍵の発行が「止めるか続けるか」を決める（判断は1か所・掟10）。
//
// - データの保存（koto-data）を使っているアプリ → 'stop'（選び直してもらう。保存場所なしで公開すると、データが消えるアプリになる）
// - 使っていないアプリ → 'continue'（選び直す口が画面に無く、止めると行き止まりになる。保存場所なしで公開する）
// - 調べきれない（走査が投げた・打ち切られた）→ 使っている側に倒して 'stop'

import { scanDataUsage } from '../dataLayer'
import { resolvePublishRoot } from '../publishRootFs'

export type MissingBucketVerdict = 'stop' | 'continue'

export function missingBucketVerdict(projectDir: string): MissingBucketVerdict {
  try {
    const scan = scanDataUsage(resolvePublishRoot(projectDir))
    return scan.usedBy.length === 0 && !scan.truncated ? 'continue' : 'stop'
  } catch {
    return 'stop'
  }
}
