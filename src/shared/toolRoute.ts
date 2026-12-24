// toolRoute.ts — ツールの崩れで別のモデルへ替えるとき、替える先を選ぶ。
//
// お金の歯止め: 候補は「表にあり・月ごとの利用枠の対象・公式でツールが非対応でない」モデルだけ
// （modelSpecs.ts の isRouteCandidate）。表に無いモデルや利用枠の対象外のモデルへは替えない。
// 候補が無ければ null を返し、呼び出し側（chatTurn.ts）は替えない。
// 何をいつ出すかは chatTurn.ts が持つ。ここは emit を呼ばない（掟7）。
//
// 仕様の表は https://manual.sakura.ad.jp/cloud/ai-engine/chat-models.html

import { isRouteCandidate } from './modelSpecs'

/** 学習した対応状況の問い合わせ（chatTurn.ts の ports.toolSupport の一部）。 */
export interface ToolRouteSupport {
  isKnownToolCapable(model: string): boolean | Promise<boolean>
  shouldSendTools(model: string): boolean | Promise<boolean>
}

/** Array.prototype.find の非同期版。先頭から順に await して最初の一致を返す。 */
async function findAsync<T>(items: readonly T[], pred: (item: T) => boolean | Promise<boolean>): Promise<T | undefined> {
  for (const item of items) {
    if (await pred(item)) return item
  }
  return undefined
}

/**
 * 替える先の id を返す。無ければ null（替えない）。返すのは候補の中の id だけ。
 * 選び方は 1. pickBest(候補) が既知で使えるならそれ、2. 候補の順で最初の既知で使えるもの、
 * 3. 候補の順で最初の「使えないと分かっていない」もの。
 */
export async function pickToolRoute(
  ids: readonly string[],
  current: string,
  support: ToolRouteSupport,
  pickBest: (ids: string[]) => string,
): Promise<string | null> {
  const candidates = ids.filter((id) => id !== current && isRouteCandidate(id))
  if (candidates.length === 0) return null
  // pickBest([]) は既定のモデルを返すので、候補が空のときは呼ばない（上で返している）。
  const best = pickBest(candidates)
  if (candidates.includes(best) && (await support.isKnownToolCapable(best))) return best
  return (await findAsync(candidates, (id) => support.isKnownToolCapable(id)))
    ?? (await findAsync(candidates, (id) => support.shouldSendTools(id)))
    ?? null
}
