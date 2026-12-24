// imageLimits.ts — 1回に付けられる画像の枚数の判断。
// 上限は modelSpecs.ts の表の maxImages から引く（ここに数を持たない）。
// 出典: https://manual.sakura.ad.jp/cloud/ai-engine/chat-models.html
// 純関数。emit は呼ばない（何をいつ出すかは chatTurn.ts の側）。

import { modelSpecOf } from './modelSpecs'

/**
 * 画像を受け取るモデルへ count 枚を付けて送ってよいかを判断する。
 * 表の maxImages を超えたときだけ案内の文を返し、超えない・上限の記載が無い・表に無いモデルは null。
 */
export function imageCountStopOf(receiver: string, count: number): string | null {
  const max = modelSpecOf(receiver)?.maxImages
  if (max === null || max === undefined) return null
  if (count <= max) return null
  return `画像は1回に${max}枚まで送れます。${max}枚以下にして再度送信してください。`
}
