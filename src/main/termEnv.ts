// pty へ渡す環境変数。ロケールの無い環境（Finder から起動した場合など）でも、
// bash が日本語の行を崩さないように LC_CTYPE だけを補う（ロケールが無い bash は、日本語のバイトを
// Meta のキーと読んで行の編集の命令を走らせる。2026-12-03 に pty で実測）。LANG は足さない（メッセージの言語が変わるため）。
// 値は 'UTF-8' だけにしない。macOS の ssh は既定で LC_* を接続先へ送る（/etc/ssh/ssh_config の SendEnv LANG LC_*）。
// 'UTF-8' は macOS 以外では正しいロケールの名前でなく、受け取った接続先で警告が出ることがある。
// 日本語の Mac のターミナルがふだん送っている名前（ja_JP.UTF-8）に揃える。
export const PTY_LC_CTYPE = 'ja_JP.UTF-8'

export function ptyEnvOf(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === 'string') out[k] = v
  }
  if (!out.LC_ALL && !out.LC_CTYPE && !out.LANG) out.LC_CTYPE = PTY_LC_CTYPE
  return out
}
