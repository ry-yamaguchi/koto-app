// outputLimit.ts — 返事が出力の上限で止まったことの判定と、その画面の文。
//
// 判定は終わりの理由（finish_reason）が 'length' のときだけ。見るのはここの1か所。
// 終わりの理由が届かない回（null・undefined）は、これまでの動きのまま。

import { streamTimeoutMessage, type StreamTimeoutKind } from './chatTimeouts'
import { joinFailureDetail } from './failureDetail'

export function isOutputLimit(finishReason: unknown): boolean {
  return finishReason === 'length'
}

/** チャット（IDE・チャットモード）の失敗の吹き出し。 */
export const OUTPUT_LIMIT_CHAT_TEXT = 'AIの返事が出力の上限で止まりました。再度送るか、別のモデルを選んでください。'

/** 【🗂 まとめる】の結果の吹き出し。 */
export function outputLimitCompactText(model: string): string {
  return `「${model}」の返事が出力の上限で止まり、まとめを作れませんでした。別のモデルでお試しください。`
}

/** 🛡 AI の確認の結果。 */
export const OUTPUT_LIMIT_SECURITY_TEXT = 'AI の返事が出力の上限で止まりました。再度実行するか、別のモデルを選んでください。'

/** 1回分のストリームの終わり方から、失敗の吹き出しに出す文と、周回を止めるかを決める（純関数）。
 *  ⏹ は呼び出し側が本文に書くので、ここでは文を作らない。時間切れは待ち時間の文。
 *  上限で止まったのは、ツールの呼び出しが無い回だけ（呼び出しがある回は今のまま）。 */
export function stopNoteOf(r: {
  aborted?: boolean
  timedOut?: StreamTimeoutKind
  finishReason?: string | null
  hasToolCalls?: boolean
}): { note: string | null; outputLimit: boolean } {
  if (r.aborted) return { note: null, outputLimit: false }
  if (r.timedOut) return { note: streamTimeoutMessage(r.timedOut), outputLimit: false }
  if (isOutputLimit(r.finishReason) && !r.hasToolCalls) {
    return { note: joinFailureDetail(OUTPUT_LIMIT_CHAT_TEXT, 'finish_reason: length'), outputLimit: true }
  }
  return { note: null, outputLimit: false }
}
