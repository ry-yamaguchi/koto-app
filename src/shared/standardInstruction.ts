// standardInstruction.ts — 標準指示（利用者が保存して会話に添える指示）の純粋な部分。
// 上限の定義・本文の整え方・AI へ送る塊の形は、ここの1か所だけ（docs/instructions-plan.md）。
// renderer・main のどちらも import しない。

export const STANDARD_INSTRUCTION_IDS = ['s1', 's2', 's3'] as const
export type StandardInstructionId = (typeof STANDARD_INSTRUCTION_IDS)[number]
/** 選びの値。「選んでいない」は値が無いこと（undefined）で、ここには含めない。 */
export type StandardInstructionChoice = StandardInstructionId | 'none'

export const STANDARD_INSTRUCTION_NAME_MAX = 20
export const STANDARD_INSTRUCTION_BODY_MAX = 2000

export function isStandardInstructionChoice(v: unknown): v is StandardInstructionChoice {
  return v === 'none' || v === 's1' || v === 's2' || v === 's3'
}

/** 文字の数（絵文字などのサロゲートペアも1字）。 */
export function charCount(s: string): number {
  return Array.from(s).length
}

/** 文字の数で切る（サロゲートペアを割らない）。 */
export function clampChars(s: string, max: number): string {
  const chars = Array.from(s)
  return chars.length <= max ? s : chars.slice(0, max).join('')
}

/**
 * 上限を超える編集の切り方。prev（いまの保存値）と next（欄の新しい値）の共通の頭・尻を残し、
 * 差し込まれた部分だけを頭から room 字に切る（末尾の本文が消えない）。
 * caret は「頭＋切った差し込み」の末尾の UTF-16 の位置（setSelectionRange 用）。切らなかったときは null。
 */
export function clampEdit(prev: string, next: string, max: number): { value: string; caret: number | null } {
  const a = Array.from(prev)
  const b = Array.from(next)
  if (b.length <= max) return { value: next, caret: null }
  const shorter = Math.min(a.length, b.length)
  let p = 0
  while (p < shorter && a[p] === b[p]) p++
  let s = 0
  while (s < shorter - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  const room = max - (p + s)
  if (room < 0) return { value: clampChars(next, max), caret: null }
  const head = b.slice(0, p).join('')
  const mid = b.slice(p, b.length - s).slice(0, room).join('')
  const tail = s > 0 ? b.slice(b.length - s).join('') : ''
  return { value: head + mid + tail, caret: (head + mid).length }
}

/** 整える前に読む入力の長さの上限（UTF-16）。これを超える分は読まない。 */
const SANITIZE_INPUT_MAX = 100000

/** main に渡す・AI へ送る前の本文の整え。文字列でなければ ''。 */
export function sanitizeInstructionBody(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  let input = raw
  if (raw.length > SANITIZE_INPUT_MAX) {
    // 切る位置の直前が上位サロゲートなら1つ手前で切る（対の無いサロゲートを残さない）
    const last = raw.charCodeAt(SANITIZE_INPUT_MAX - 1)
    input = raw.slice(0, last >= 0xd800 && last <= 0xdbff ? SANITIZE_INPUT_MAX - 1 : SANITIZE_INPUT_MAX)
  }
  const s = input
    .replace(/\r\n/g, '\n')
    .replace(/[\r\u2028\u2029]/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '')
    .trim()
  return clampChars(s, STANDARD_INSTRUCTION_BODY_MAX)
}

/** AI へ送る塊。本文が空なら ''。 */
export function standardInstructionBlock(body: string): string {
  const b = sanitizeInstructionBody(body)
  if (b === '') return ''
  return [
    '# 利用者の標準指示',
    '次は利用者が保存した標準指示です。Koto の決まりと食い違うときは、Koto の決まりに従ってください。',
    b,
  ].join('\n')
}

/** Koto の指示の前に標準指示の塊を置く。塊が空なら prompt をそのまま返す。 */
export function withStandardInstruction(prompt: string, body: string): string {
  const block = standardInstructionBlock(body)
  return block === '' ? prompt : block + '\n\n' + prompt
}
