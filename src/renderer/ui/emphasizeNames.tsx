// emphasizeNames.tsx — 文の中の『…』で囲んだ名前を <strong> にする純関数（0.6.41）。
// 括弧『』は残す。画面に出る文字列（innerText）は1文字も変えない。
// 『と』の対応が取れない文字列（閉じていない・入れ子・閉じだけある）は、そのまま1つの文字列で返す。

import type { ReactNode } from 'react'

/** 『と』が入れ子なしで対応しているか。 */
export function hasBalancedNameBrackets(text: string): boolean {
  let open = false
  for (const ch of text) {
    if (ch === '『') {
      if (open) return false
      open = true
    } else if (ch === '』') {
      if (!open) return false
      open = false
    }
  }
  return !open
}

export function emphasizeNames(text: string): ReactNode[] {
  if (!text.includes('『') || !hasBalancedNameBrackets(text)) return [text]
  const out: ReactNode[] = []
  const re = /『[^』]*』/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push(<strong key={`n${i++}`} className="font-semibold text-ink">{m[0]}</strong>)
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}
