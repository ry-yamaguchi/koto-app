// ターミナルのシェルが前面（入力待ち）かを、端末の前面プロセスグループで見分ける。
// 実測（2026-12-03・node-pty 1.1.0・macOS）: シェルの pid ＝ プロセスグループ ＝ セッション。
// `ps -o tpgid= -p <shell pid>` が shell pid と等しいときだけ、シェル自身が前面。
//   入力待ち: true／sleep 実行中: false／bash -c 'read -s x'（パスワード入力相当）: false／
//   Ctrl+C のあと: true／入れ子の zsh: false。
import { execFile } from 'child_process'

export type PsRunner = (file: string, args: string[], opts: { timeout: number }) => Promise<string>

const defaultRunner: PsRunner = (file, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: opts.timeout }, (err, stdout) => {
      if (err) reject(err)
      else resolve(String(stdout))
    })
  })

export async function shellIsForeground(pid: number, run: PsRunner = defaultRunner): Promise<boolean | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null
  try {
    const out = (await run('/bin/ps', ['-o', 'tpgid=', '-p', String(pid)], { timeout: 2000 })).trim()
    if (!/^\d+$/.test(out)) return null
    const n = Number(out)
    if (n <= 0) return null
    return n === pid
  } catch {
    return null
  }
}
