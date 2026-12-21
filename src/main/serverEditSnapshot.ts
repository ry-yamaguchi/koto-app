// serverEditSnapshot.ts — 🗄 アップロードの元の写し（確かめた直後に取り、scp は写しを送る。fs だけ・electron に依存しない）。
// 仕様書 14-1。「送ってよいか」の判断は serverEditFs の resolveUploadSourceFs の1か所で、ここはその直後の読み取りだけを持つ。

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { UPLOAD_ORIGIN_UNKNOWN } from '../shared/serverEdit'
import { failureText } from '../shared/failureText'
import { resolveUploadSourceFs } from './serverEditFs'

export interface SnapshotHooks {
  /** テストだけが渡す。確かめた直後・開く直前に呼ぶ */
  beforeOpen?: () => void
  /** テストだけが渡す。開いて fstat で確かめた直後・2回目の確かめの直前に呼ぶ */
  afterOpen?: () => void
}

export type UploadSnapshot =
  | { ok: true; copyPath: string; remotePath: string; cleanup: () => void }
  | { ok: false; message: string }

// 一時のフォルダを消す。消せなくても投げない（済んだアップロードの結果を、後片付けの失敗で置き換えない）
function dropDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // 消せなかった一時のフォルダは OS の一時置き場に残るだけで、送ったものには影響しない
  }
}

/**
 * 送ってよいと確かめた直後に、そのファイルの写しを取る。scp は写しを送る（確かめてから読むまでの間に、手元がリンクへ替えられても、外のファイルを送らない）。
 * リンクは開けず、ハードリンクは断り、開いたファイルが確かめたファイルそのものであることを dev・ino で確かめる。送り先は記録の値（remotePath）。
 */
export function snapshotUploadSourceFs(
  projectDir: string,
  host: string,
  account: string,
  rel: string,
  hooks: SnapshotHooks = {},
): UploadSnapshot {
  const first = resolveUploadSourceFs(projectDir, host, account, rel)
  if (!first.ok) return first
  const unknown: UploadSnapshot = { ok: false, message: UPLOAD_ORIGIN_UNKNOWN }
  hooks.beforeOpen?.()
  let fd = -1
  let dir = ''
  try {
    try {
      // O_NONBLOCK: 確かめたあとに FIFO へ替えられても、書き手を待って止まらない（普通のファイルには効かない。続く fstat の isFile で断る）
      fd = fs.openSync(first.localPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
    } catch (e) {
      // リンクだけが取得元不明。権限・消えたなどはほかの失敗と同じ道（下の failureText）で原文を返す
      if ((e as NodeJS.ErrnoException | null)?.code === 'ELOOP') return unknown
      throw e
    }
    const st = fs.fstatSync(fd)
    if (!st.isFile() || st.nlink !== 1) return unknown
    hooks.afterOpen?.()
    const again = resolveUploadSourceFs(projectDir, host, account, rel)
    if (!again.ok || again.remotePath !== first.remotePath) return unknown
    const now = fs.lstatSync(first.localPath)
    if (now.dev !== st.dev || now.ino !== st.ino) return unknown
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-upload-'))
    const copyPath = path.join(dir, path.basename(rel))
    const out = fs.openSync(copyPath, 'wx')
    try {
      const buf = Buffer.alloc(64 * 1024)
      for (;;) {
        const n = fs.readSync(fd, buf, 0, buf.length, null)
        if (n === 0) break
        let off = 0
        while (off < n) off += fs.writeSync(out, buf, off, n - off)
      }
    } finally {
      fs.closeSync(out)
    }
    fs.chmodSync(copyPath, st.mode & 0o777)
    const made = dir
    return { ok: true, copyPath, remotePath: again.remotePath, cleanup: () => dropDir(made) }
  } catch (e) {
    if (dir) dropDir(dir)
    return { ok: false, message: failureText(e, { readOnly: true }) }
  } finally {
    if (fd >= 0) fs.closeSync(fd)
  }
}
