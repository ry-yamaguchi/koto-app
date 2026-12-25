// contextLimit.ts — 「長さが超えた」という返事の文から、読める長さと入力の長さを読む（読み取りはここ1か所）。
// 使うのは、上限を縮めて送り直す側（main/sakura/engine.ts の safeMaxTokens）と、画面の文（aiToolsCore.ts の formatChatError）。

export interface ContextLimit {
  /** モデルが一度に読める長さ（入力と出力の合計・トークン）。 */
  limit: number
  /** 送った入力の長さ。文に書かれていなければ null。 */
  input: number | null
}

const LIMIT_PATTERNS: readonly RegExp[] = [
  /maximum context length is (\d+)/i,
  /max_model_len=max_total_tokens=(\d+)/i,
  /max_model_len=(\d+)/i,
  // vLLM の別の版の文（"… However, the model's context length is only N tokens, …"）。さくらの AI Engine では未確認。
  // この文の入力の数（"You passed N input tokens"）は読まず、手元の見積りを使う。
  /context length is only (\d+)/i,
]

const INPUT_PATTERNS: readonly RegExp[] = [
  /has (\d+) input tokens/i,
  // vLLM の別の版の文（"… (N in the messages, M in the completion)"）。さくらの AI Engine では未確認。
  /\((\d+) in the messages/i,
]

function firstNumber(text: string, patterns: readonly RegExp[]): number | null {
  for (const p of patterns) {
    const m = p.exec(text)
    if (m) return Number(m[1])
  }
  return null
}

/** 返事の文から読める長さを読む。書かれていなければ null。 */
export function readContextLimit(message: string): ContextLimit | null {
  const limit = firstNumber(message, LIMIT_PATTERNS)
  if (limit == null) return null
  return { limit, input: firstNumber(message, INPUT_PATTERNS) }
}
