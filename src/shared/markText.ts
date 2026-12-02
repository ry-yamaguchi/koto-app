// markText.ts — 文の頭の印（⚠️ ✅ ❌ ⏳ ℹ️ 🔔 など）を外す純関数。**定義はこの1か所**（掟10）。
//
// 作者 2026-12-01 決定: 「文・状態・結果・進み具合・見出しの文」の頭の絵文字は外す（ボタン・メニュー・画面・公開先の名前の絵文字は残す）。
// 色の調子（成功・注意・失敗・待ち）は印ではなく、描く側が tone で持つ。ここは「印を外して、調子を返す」だけ。
// 印の一覧は shared/opsText.ts の WARN_MARK（⚠️・⚠・※）と食い違わせない（WARN_MARK は main の「警告の行」というデータの意味なので、そちらは残す）。

const OK_MARKS = ['✅', '✓', '✔']
const WARN_MARKS = ['⚠', '※']
const NG_MARKS = ['❌', '✗', '✘', '⛔']
const WAIT_MARKS = ['⏳', '⌛', '⏱', '⏰']
// 色を持たない印（知らせ・動作を表す絵文字）。文のときだけ外す（ボタンの名前には使わない）。
const PLAIN_MARKS = [
  'ℹ', '⏭', '⏸', '🔔', '💡', '📎', '🔀', '✋', '🔒', '🟢',
  '🌐', '📚', '🔍', '🚀', '🗑', '🩺', '📝', '📄', '✏', '⚡', '🧩', '🔧', '🤝', '🧹', '📦', '💾', '🕘', '🖼', '📥', '⏪', '🗂', '📁',
]

export type MarkTone = 'ok' | 'warn' | 'ng' | 'wait' | 'plain'

const ALL_MARKS = [...OK_MARKS, ...WARN_MARKS, ...NG_MARKS, ...WAIT_MARKS, ...PLAIN_MARKS]
// 印のあとに付く異体字選択子（U+FE0F）と、続く空白（改行は含めない）
const HEAD = new RegExp(`^(${ALL_MARKS.join('|')})\\uFE0F?[ \\t\\u3000]*`)

function toneOf(mark: string): MarkTone {
  if (OK_MARKS.includes(mark)) return 'ok'
  if (WARN_MARKS.includes(mark)) return 'warn'
  if (NG_MARKS.includes(mark)) return 'ng'
  if (WAIT_MARKS.includes(mark)) return 'wait'
  return 'plain'
}

/**
 * 頭の印と、続く空白を外し、色の調子を返す。✅✓=ok／⚠️⚠※=warn／❌✗⛔=ng／⏳⌛⏱⏰=wait／それ以外の印と印なし=plain。
 * 頭の空白は見てから外す（先頭の空白のあとの印も印）。印が無ければ文はそのまま返す。
 */
export function splitMark(text: string): { tone: MarkTone; text: string } {
  const s = String(text ?? '')
  const lead = /^\s*/.exec(s)![0]
  const m = HEAD.exec(s.slice(lead.length))
  if (!m) return { tone: 'plain', text: s }
  let rest = s.slice(lead.length + m[0].length)
  // 印が続くとき（「⚠️ ⚠️ …」）は、最初の印の調子を採って残りも外す
  for (let guard = 0; guard < 4; guard++) {
    const n = HEAD.exec(rest)
    if (!n) break
    rest = rest.slice(n[0].length)
  }
  return { tone: toneOf(m[1]), text: rest }
}

/** 各行の頭の印を外す（複数行）。行頭の字下げは残す。文の途中の印・印のあとの文は触らない。 */
export function stripMarks(text: string): string {
  return String(text ?? '').split('\n').map(line => {
    const lead = /^[ \t　]*/.exec(line)![0]
    const { tone: _t, text: rest } = splitMark(line.slice(lead.length))
    return lead + rest
  }).join('\n')
}

/**
 * 色の調子（tone）を、文字の色の class にする。成功＝緑・注意＝黄・失敗＝赤。待ち・知らせ（wait・plain）は色を足さず、`plain` をそのまま返す。
 * Tailwind は組み立てた class 名を拾わないので、丸ごと書いた表から引く。
 */
export function toneTextClass(tone: MarkTone, plain = ''): string {
  switch (tone) {
    case 'ok': return 'text-brand-green'
    case 'warn': return 'text-brand-yellow'
    case 'ng': return 'text-brand-red'
    default: return plain
  }
}
