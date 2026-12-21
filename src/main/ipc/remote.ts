// さくらのレンタルサーバ：SSH/SCP によるリモート操作の IPC（remote:*）。deps は使わない。
// セキュリティ最重要: すべて execFile（配列引数）で実行し、シェル文字列連結はしない。
// host/account/リモートパスは下記ヘルパーで厳格に検証してから引数へ渡す。
import { ipcMain } from 'electron'
import { execFile } from 'child_process'
import type { IpcDeps } from './types'
import { failureText, withFailureDetail } from '../../shared/failureText'
import { splitFailureDetail, joinFailureDetail } from '../../shared/failureDetail'
import { friendlySshError, sshKeyPathOf, sshTransportFailureText } from '../remoteSshText'
import {
  homeAbsOf,
  backupDirOf,
  backupPathOf,
  BACKUP_FAILED_TEXT,
  SERVER_FILES_LIST_NAME,
  type RemoteDownloadResult,
  type RemoteUploadResult,
  type FetchedListResult,
} from '../../shared/serverEdit'
import { checkProjectDir, downloadToServerEditFs, listFetchedFs } from '../serverEditFs'
import { snapshotUploadSourceFs } from '../serverEditSnapshot'

// 共通SSHオプション。BatchMode=yes でパスワード要求時は即失敗（鍵認証前提）。
const SSH_OPTS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=accept-new']
const SSH_TIMEOUT = 20000 // execFile 側のタイムアウト（ssh の ConnectTimeout と併用）

/** ホスト名の検証。英数字・ドット・ハイフンのみ許可。先頭は英数字（先頭の「-」は ssh のオプションに読まれる）。不正は例外。 */
function validateHost(host: string): string {
  if (typeof host !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(host)) {
    throw new Error('ホスト名が不正です（英数字・ドット・ハイフンのみ）')
  }
  return host
}

/** アカウント名の検証。英数字・ドット・アンダースコア・ハイフンのみ許可。先頭は英数字（「-」はオプション、「.」「..」は別の場所を指す）。不正は例外。 */
function validateAccount(acc: string): string {
  if (typeof acc !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(acc)) {
    throw new Error('アカウント名が不正です（英数字・ドット・アンダースコア・ハイフンのみ）')
  }
  return acc
}

/**
 * リモートパスの検証。次を「すべて」満たすときのみ許可、外れたら例外。
 * - 文字種は英数字・ドット・アンダースコア・ハイフン・スラッシュ・チルダのみ
 *   （空白やシェルメタ文字 ; | & $ ( ) < > * ? ! " ' \ 改行 を一切含まない）
 * - `..` を含まない
 * - /home/<account>/ 配下、または ~/、または www/ ・先頭スラッシュ無しの相対（ホーム基準）に限定。
 *   絶対パスの場合は必ず /home/<account>/ で始まること（/etc 等ホーム外は拒否）。
 */
function validateRemotePath(p: string, account: string): string {
  validateAccount(account)
  if (typeof p !== 'string' || p.length === 0) throw new Error('リモートパスが空です')
  if (!/^[A-Za-z0-9._\-\/~]+$/.test(p)) {
    throw new Error('リモートパスに使えない文字が含まれています')
  }
  if (p.includes('..')) throw new Error('リモートパスに「..」は使えません')
  // チルダは「~」単体か「~/」始まり（自分のホーム基準）のみ許可。
  // 「~root/...」のような他ユーザ展開や、語中の「~」を含むパスは拒否。
  if (p.includes('~') && p !== '~' && !p.startsWith('~/')) {
    throw new Error('リモートパスのチルダ（~）の使い方が不正です')
  }
  // チルダ始まり（ホーム基準）はOK
  if (p === '~' || p.startsWith('~/')) return p
  if (p.startsWith('/')) {
    // 絶対パスは /home/<account>/ 配下のみ許可
    const homePrefix = `/home/${account}/`
    if (p !== `/home/${account}` && !p.startsWith(homePrefix)) {
      throw new Error('リモートパスはホームディレクトリの外を指定できません')
    }
    return p
  }
  // 先頭スラッシュ無しの相対パス（www/ 等）はホーム基準としてOK
  return p
}

const REMOTE_OUTPUT_MAX = 8000

/** execFile を Promise でラップ（タイムアウト・出力上限つき） */
function runExecFile(cmd: string, args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number | null; timedOut: boolean }> {
  return new Promise(resolve => {
    execFile(cmd, args, { timeout: SSH_TIMEOUT, maxBuffer: 4 * 1024 * 1024 }, (err: any, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout ?? '').slice(0, REMOTE_OUTPUT_MAX),
        stderr: String(stderr ?? '').slice(0, REMOTE_OUTPUT_MAX),
        // 終了コード。数でないもの（コマンドが無い ENOENT・時間切れ）は null（「無い」と読まない）
        exitCode: err ? (typeof err.code === 'number' ? err.code : null) : 0,
        // 時間切れで止めたとき（stderr は空のことが多い）
        timedOut: !!(err && err.killed),
      })
    })
  })
}

/**
 * 接続テスト・一覧の失敗。画面は帯の下に鍵の権限を直すコマンドの行を出すので keyCommandShown を渡し、
 * 同じ stderr から鍵のパスを求めて返す（文の選びと keyPath の有無は同じ関数で決まるので食い違わない）。
 */
function keyFailureOf(stderr: string, timedOut: boolean): { ok: false; message: string; keyPath?: string } {
  const message = friendlySshError(stderr, { timedOut, readOnly: true, keyCommandShown: true })
  const keyPath = sshKeyPathOf(stderr)
  return keyPath ? { ok: false, message, keyPath } : { ok: false, message }
}

/** アップロード本体（仕様書 4-5）。scp は確かめた直後に取った写し（src.copyPath）を送る。送り先は記録の値 */
async function uploadWithBackup(
  src: { copyPath: string; remotePath: string },
  host: string,
  account: string,
  rel: string,
): Promise<RemoteUploadResult> {
  const remotePath = validateRemotePath(src.remotePath, account)
  const target = `${account}@${host}`
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = validateRemotePath(backupDirOf(account, rel), account)
  const bak = validateRemotePath(backupPathOf(account, rel, stamp), account)

  const mk = await runExecFile('ssh', [...SSH_OPTS, target, 'mkdir', '-p', '--', dir])
  if (!mk.ok) {
    const m = sshTransportFailureText(mk.stderr, { timedOut: mk.timedOut, readOnly: true }) ?? withFailureDetail(BACKUP_FAILED_TEXT, mk.stderr)
    return { ok: false, backedUp: false, message: m }
  }
  const cp = await runExecFile('ssh', [...SSH_OPTS, target, 'cp', '-f', '--', remotePath, bak])
  const backedUp = cp.ok
  if (!backedUp) {
    // test には「--」を付けない（引数3つの形が POSIX で未規定。パスは必ず「/」で始まる）
    const t = await runExecFile('ssh', [...SSH_OPTS, target, 'test', '-e', remotePath])
    if (!t.timedOut && t.exitCode === 1) {
      // 元のファイルが無いと確かめられた
    } else if (t.exitCode === 0) {
      return { ok: false, backedUp: false, message: withFailureDetail(BACKUP_FAILED_TEXT, cp.stderr) }
    } else {
      const m = sshTransportFailureText(t.stderr, { timedOut: t.timedOut, readOnly: true }) ?? withFailureDetail(BACKUP_FAILED_TEXT, cp.stderr)
      return { ok: false, backedUp: false, message: m }
    }
  }

  const r = await runExecFile('scp', [...SSH_OPTS, src.copyPath, `${target}:${remotePath}`])
  if (!r.ok) {
    const m = friendlySshError(r.stderr, { timedOut: r.timedOut, checkAt: SERVER_FILES_LIST_NAME })
    if (!backedUp) return { ok: false, backedUp: false, message: m }
    // バックアップの場所は、文の後ろでなく詳細の行へ入れる（共有の文はそのまま・原文の後ろに日本語が直結しない）
    const { text, detail } = splitFailureDetail(m)
    const message = joinFailureDetail(text, `バックアップ: ${bak}${detail ? ' / ' + detail : ''}`)
    return { ok: false, backedUp: true, backupPath: bak, message }
  }
  return backedUp ? { ok: true, backedUp: true, backupPath: bak, remotePath } : { ok: true, backedUp: false, remotePath }
}

export function registerRemoteHandlers(_deps: IpcDeps) {
  // 1. 接続テスト: ssh <opts> <target> echo sakura-ide-ok
  ipcMain.handle('remote:test', async (_, args: { host: string; account: string }) => {
    try {
      const host = validateHost(args.host)
      const account = validateAccount(args.account)
      const target = `${account}@${host}`
      const r = await runExecFile('ssh', [...SSH_OPTS, target, 'echo', 'sakura-ide-ok'])
      if (r.ok && r.stdout.includes('sakura-ide-ok')) return { ok: true }
      return keyFailureOf(r.stderr, r.timedOut)
    } catch (e: any) {
      return { ok: false, message: failureText(e, { readOnly: true }) }
    }
  })

  // 2. リモート一覧: ssh <opts> <target> ls -1Ap -- <path>
  ipcMain.handle('remote:list', async (_, args: { host: string; account: string; path?: string }) => {
    try {
      const host = validateHost(args.host)
      const account = validateAccount(args.account)
      const rawPath = args.path && args.path.length ? args.path : `/home/${account}/www`
      const remotePath = validateRemotePath(rawPath, account)
      const r = await runExecFile('ssh', [...SSH_OPTS, `${account}@${host}`, 'ls', '-1Ap', '--', remotePath])
      if (!r.ok) return keyFailureOf(r.stderr, r.timedOut)
      const entries = r.stdout
        .split('\n')
        .map(s => s.replace(/\r$/, ''))
        .filter(s => s.length > 0)
        .map(name => {
          const isDir = name.endsWith('/')
          return { name: isDir ? name.slice(0, -1) : name, isDir }
        })
      return { ok: true, path: remotePath, entries }
    } catch (e: any) {
      return { ok: false, message: failureText(e, { readOnly: true }) }
    }
  })

  // 3. 取得: scp <opts> <target>:<abs> <一時のファイル>。手元の置き場（<プロジェクト>/.server-edit/<ホームからの相対>）と
  //    取得元の記録は main が決める。renderer からは手元のパスを受け取らない。
  ipcMain.handle('remote:download', async (_, args: { host: string; account: string; projectDir: string; remotePath: string }): Promise<RemoteDownloadResult> => {
    try {
      const host = validateHost(args.host)
      const account = validateAccount(args.account)
      const { abs, homeRel } = homeAbsOf(validateRemotePath(args.remotePath, account), account)
      validateRemotePath(abs, account)
      checkProjectDir(args.projectDir)
      return await downloadToServerEditFs({
        projectDir: args.projectDir,
        host,
        account,
        abs,
        homeRel,
        now: new Date(),
        fetch: async tmp => {
          const r = await runExecFile('scp', [...SSH_OPTS, `${account}@${host}:${abs}`, tmp])
          if (!r.ok) return { ok: false, message: friendlySshError(r.stderr, { timedOut: r.timedOut, readOnly: true }) }
          return { ok: true }
        },
      })
    } catch (e: any) {
      // 手元の置き場を作れない失敗（権限・空き）もここ。検証の日本語の文は見分けられない失敗として、そのまま通る
      return { ok: false, message: failureText(e, { readOnly: true }) }
    }
  })

  // 4. アップロード。送り先は取得の記録だけが決める（snapshotUploadSourceFs が resolveUploadSourceFs で確かめ、直後に写しを取る）。流れは 仕様書 4-5:
  //    ssh mkdir -p（バックアップのフォルダ）→ ssh cp -f（~/koto-backup の下へ）→ scp。
  //    バックアップを作れたと確かめられない限り scp は呼ばない（元のファイルが無いと確かめられた回だけ、なしで送る）。
  ipcMain.handle('remote:upload', async (_, args: { host: string; account: string; projectDir: string; rel: string }): Promise<RemoteUploadResult> => {
    try {
      const host = validateHost(args.host)
      const account = validateAccount(args.account)
      checkProjectDir(args.projectDir)
      const src = snapshotUploadSourceFs(args.projectDir, host, account, args.rel)
      if (!src.ok) return { ok: false, backedUp: false, message: src.message }
      try {
        return await uploadWithBackup(src, host, account, args.rel)
      } finally {
        src.cleanup()
      }
    } catch (e: any) {
      return { ok: false, backedUp: false, message: failureText(e) }
    }
  })

  // 5. 取得済みの一覧: <プロジェクト>/.server-edit の中を、取得元の記録と手元の守りに通して返す（取得元不明は remotePath が null）
  ipcMain.handle('remote:fetchedList', async (_, args: { host: string; account: string; projectDir: string }): Promise<FetchedListResult> => {
    try {
      const host = validateHost(args.host)
      const account = validateAccount(args.account)
      checkProjectDir(args.projectDir)
      return { ok: true, files: listFetchedFs(args.projectDir, host, account) }
    } catch (e: any) {
      return { ok: false, message: failureText(e, { readOnly: true }) }
    }
  })
}
