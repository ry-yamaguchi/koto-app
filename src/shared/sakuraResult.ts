// sakuraResult.ts — さくらのAI Engine を呼ぶ関数（engine.ts）の戻り値の型。
//
// 型の持ち主はここだけ。engine.ts（main）・preload.ts・global.d.ts（renderer）は
// ここから引く（同じ形の型を3か所に書くと、片方だけ直して食い違う）。

import type { StreamTimeoutKind } from './chatTimeouts'

export type SakuraUsage = { prompt_tokens?: number; completion_tokens?: number }

/** 非ストリーミング（sakura:chat）の戻り値。 */
export interface SakuraChatResult {
  content: string
  usage: SakuraUsage | null
  /** 返事の終わりの理由（choices[0].finish_reason）。文字列でなければ null。 */
  finishReason: string | null
}

/** ストリーミング（sakura:chat-stream）の戻り値。 */
export interface SakuraStreamResult {
  usage: SakuraUsage | null
  aborted?: boolean
  /** 待ち時間の上限で打ち切ったとき。⏹ 停止（aborted）とは別物。 */
  timedOut?: StreamTimeoutKind
  toolCalls?: any[] | null
  reasoningText?: string | null
  /** 返事の終わりの理由。最後まで届いた回だけ付く（⏹・時間切れには付けない）。届かなければ null。 */
  finishReason?: string | null
}
