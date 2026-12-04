// sh・bash・zsh の単一引用。中の $ ` \ " は解釈されない。
export function shellQuote(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'"
}

// パスをシェルへ渡すときの囲み方を決める唯一の口。空・制御文字（\x00-\x1f・\x7f）を含むものは null（渡さない）。
export function quotePathForShell(p: string): string | null {
  if (!p || /[\x00-\x1f\x7f]/.test(p)) return null
  return shellQuote(p)
}
