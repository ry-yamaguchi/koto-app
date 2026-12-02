// 接続テストの結果の文から、いま使ったキー・パスワードの値を伏せる。相手の応答が値をそのまま返してきても、画面・コピーに出さない。
// 4文字未満の値は、ほかの語まで伏せてしまうので対象にしない（秘密の形そのものは failureDetailOf が伏せる）。
export function scrubSecrets(text: string, ...secrets: string[]): string {
  let out = text
  for (const s of secrets) {
    if (typeof s === 'string' && s.length >= 4) out = out.split(s).join('••••')
  }
  return out
}
