// さくらのAI Engine が、提供を終えた・使えないモデルに返す文（HTTP 400 "This model is not available"。
// 実測の記録は docs/measure-openfile.md の Qwen3-Coder-480B）。
// 判定はここの1か所。チャットの失敗の文（formatChatError）と公開前の AI の確認（securityCheck.ts）が同じものを通る。
const MODEL_UNAVAILABLE_RE = /this\s+model\s+is\s+not\s+available/i

/** 失敗の文（原文）が「使えないモデル」を言っているか。大文字小文字・前後の文によらない。 */
export function isModelUnavailableMessage(text: unknown): boolean {
  return typeof text === 'string' && MODEL_UNAVAILABLE_RE.test(text)
}

/** AI の確認が使うモデルが使えなかったときの文。設定の欄の名前と、押すボタンの名前は画面に実在するもの。 */
export const AI_CHECK_MODEL_UNAVAILABLE =
  'AI の確認に使うモデルは使えませんでした。設定の「IDEで使うモデル（さくらのAI Engine）」を選び直して、再度「AIに確認してもらう」を押してください。'
