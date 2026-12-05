// bucketPresence.ts — 記録にある保存場所が、さくらのオブジェクトストレージに実際にあるか（判断は1か所・掟10）。
//
// 共用型の公開前チェック（cloud:preflight の「データの保存場所」）と、鍵を発行する前の確認
// （storageForTarget.ts の issueStorageEnvFor）と、HANAMII の送る前の確かめ（storageStopBeforeSend）が、同じこの関数を通る。
//   - 利用開始を確かめられない（isSiteReady が false）→ 'site-not-ready'
//   - 一覧が読めて名前がある → 'present'、読めて名前が無い → 'missing'
//   - 問い合わせで投げた → 'unknown'（理由の Error を error に持つ）。**「無い」とは言わない**

import { splitFailureDetail, wrapFailureText } from '../../shared/failureDetail'
import { withFailureDetail } from '../../shared/failureText'

/** 有無を確かめるのに要る2つの問い合わせ（アダプタ・クライアントの違いはここで吸収する）。 */
export type BucketPresenceProbe = {
  isSiteReady(): Promise<boolean>
  listBucketNames(): Promise<string[]>
}

export type BucketPresence =
  | { state: 'present' | 'missing' | 'site-not-ready' }
  | { state: 'unknown'; error: unknown }

export async function bucketPresenceOf(probe: BucketPresenceProbe, bucket: string): Promise<BucketPresence> {
  try {
    if (!(await probe.isSiteReady())) return { state: 'site-not-ready' }
    const names = await probe.listBucketNames()
    return { state: names.includes(bucket) ? 'present' : 'missing' }
  } catch (error) {
    return { state: 'unknown', error }
  }
}

/** 保存場所が無いと確かめられたときの文（共用型の事前チェックと、公開の鍵の発行前が同じ文を使う）。 */
export function bucketMissingMessage(bucket: string): string {
  return `『${bucket}』が見つかりません。選び直してください。`
}

/** 保存場所がすでに無かった（中身に届かず、一覧にも名前が無い）ので、片づいた扱いにした回の文（公開の削除・各破棄の結果の行が同じ文を使う。G-7）。 */
export function bucketAlreadyGoneLine(bucket: string): string {
  return `保存場所『${bucket}』は、すでにありませんでした`
}

/** 保存場所が無く、データの保存（koto-data）を使わないアプリなので、保存場所なしで進めるときの文（事前チェックの warn と公開の skipped が同じ文を使う）。 */
export function bucketSkippedMessage(bucket: string): string {
  return `『${bucket}』が見つかりません。保存場所なしで公開します。`
}

/**
 * 有無を確かめられなかった（unknown）ときの文。`head` の文に、原文の詳細を最後の1行として添える。
 * 一覧の 403 の Error は、すでに「文＋詳細」の形（listBuckets）。そのまま withFailureDetail で包むと詳細が文の中へ入るので、
 * 文だけを前置きにつなぎ、詳細は最後の1行のまま残す（番号が文と詳細で割れない）。
 */
export function bucketUnknownText(error: unknown, head: string): string {
  const carried = String((error as { message?: unknown } | null)?.message ?? '')
  return splitFailureDetail(carried).detail
    ? wrapFailureText(carried, t => `${head}${t}`)
    : withFailureDetail(head, error)
}
