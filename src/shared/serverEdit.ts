/**
 * 🗄 サーバーのファイルの、名前・型・純粋な関数（fs と electron に依存しない）。
 * publishExclude.ts を import しない（publishExclude.ts がここを import するので、循環を作らない）。
 */
import { quotePathForShell } from './shellQuote'

/** 🗄 サーバーで取得した写しを置く、プロジェクト直下のフォルダ。公開・GitHub保存から外す（publishExclude.ts の KOTO_WORK_DIRS） */
export const SERVER_EDIT_DIR = '.server-edit'

/** 🔰 の案内の題（画面と、失敗の文が名指す名前の正） */
export const SSH_KEY_GUIDE_TITLE = '🔰 SSH鍵の登録手順'

export const SSH_AUTH_FAILED_TEXT = '鍵認証で接続できませんでした。「🔰 SSH鍵の登録手順」を開き、鍵を登録してください。'
/** 鍵のパスが取れない所・コマンドの行を出さない所（取得・アップロードの結果の行など） */
export const SSH_KEY_PERMISSION_TEXT = '鍵のファイルの権限が広すぎるため、ssh がその鍵を使いませんでした。ターミナルで、詳細にある鍵のファイルに chmod 600 を実行してから、再度「🔌 接続テスト」を押してください。'
/** 帯の下に SshKeyChmodRow がある所だけ */
export const SSH_KEY_PERMISSION_CMD_TEXT = '鍵のファイルの権限が広すぎるため、ssh がその鍵を使いませんでした。chmod のコマンドをコピーしてターミナルで実行し、再度「🔌 接続テスト」を押してください。'

/** 鍵の権限を直すコマンド。`/` で始まり、quotePathForShell が囲めるパスだけ。ほかは null（行を出さない） */
export function keyChmodCommandOf(keyPath: string): string | null {
  if (typeof keyPath !== 'string' || !keyPath.startsWith('/')) return null
  const q = quotePathForShell(keyPath)
  return q === null ? null : `chmod 600 ${q}`
}

// ── 名前（画面と文書の正）──────────────────────────────────────────────
export const SERVER_BUTTON_LABEL = '🗄 サーバー'
export const SERVER_BUTTON_TITLE = 'サーバーのファイルを取得・編集・アップロードします'
export const SERVER_FILES_TITLE = '🗄 サーバーのファイル'
export const SSH_KEY_HELP_URL = 'https://help.sakura.ad.jp/rs/2804/'
/** 取得元の写しを置くリモートのフォルダ（ホーム直下。~/www の外） */
export const REMOTE_BACKUP_DIR = 'koto-backup'
/** 取得元の記録のファイル名（<プロジェクト>/.sakuraide/ の中） */
export const SERVER_EDIT_RECORD_FILE = 'server-edit.json'
export const SERVER_FILES_LIST_NAME = 'サーバーのファイル一覧'
export const REVEAL_BUTTON_LABEL = '📁 Finder で表示'
export const ORIGIN_UNKNOWN_LABEL = '取得元不明'
export const OPEN_BACKUP_DIR_LABEL = 'バックアップのフォルダを開く'

// ── 取得・アップロードの画面の文（名前は差し込まずに書き下す。名前と合っていることは tests/serverEdit.test.ts で見る）──
export const UPLOAD_ORIGIN_UNKNOWN = '取得元不明のため、アップロードしていません。サーバーのファイル一覧で、再度「取得して編集」を押してください。'
export const LIST_ORIGIN_UNKNOWN_NOTE = '取得元不明のファイルは、アップロードできません。サーバーのファイル一覧で再度「取得して編集」を押し、直した内容を写してからアップロードしてください。'
export function localConflictText(rel: string): string {
  return `手元の .server-edit/${rel} は取得元不明のため、上書きしていません。「📁 Finder で表示」で移すか削除してから、再度「取得して編集」を押してください。`
}
export const LOCAL_PATH_CONFLICT_TEXT = '手元の .server-edit に、名前の大文字と小文字だけが違うものか、リンクがあるため、取得していません。「📁 Finder で表示」で移すか削除してから、再度「取得して編集」を押してください。'
export const BACKUP_FAILED_TEXT = '元のファイルのバックアップを ~/koto-backup に作れなかったため、上書きしていません。サーバーの ~/koto-backup を確認してから、再度「アップロード」を押してください。'
/** 壊れた記録の写しを作れなかったとき。本物の原文が無いので、詳細は付けない */
export const RECORD_COPY_FAILED_TEXT = '取得の記録が壊れていて写しを作れなかったため、取得していません。'
export function backupKeptText(p: string): string {
  return `元のファイルは ${p} に残しています。`
}

// ── 🔰 SSH鍵の登録手順の中身と、鍵を置くコマンド─────────────────────────
// 文の定数に ' " $ ` \ ! を入れない（コマンドの引用が壊れる。tests/sshKeyGuide.test.ts で固定）。
export const SSH_KEY_GUIDE_LEAD = 'Koto からの接続は SSH の鍵認証だけで、パスワードは使えません。'
export const KEY_CMD_EXISTS = '~/.ssh/id_ecdsa がすでにあるため、中止しました。その鍵を使うときは、その鍵の公開鍵をサーバーコントロールパネルの［作成済みの公開鍵を登録］で登録してください。'
export const KEY_CMD_BOTH = '「ダウンロード」フォルダに id_ecdsa で始まる鍵が2つ以上あるため、中止しました。使う鍵だけを残してから、再度実行してください。'
export const KEY_CMD_NOTFOUND = '「ダウンロード」フォルダに id_ecdsa.pem も id_ecdsa も無いため、中止しました。鍵の名前を id_ecdsa.pem にして「ダウンロード」フォルダに置いてから、再度実行してください。'
export const KEY_CMD_FAILED = '鍵を ~/.ssh/id_ecdsa へ移せなかったため、中止しました。表示されたエラーを確認してから、再度実行してください。'
export const KEY_CMD_DONE = '鍵を ~/.ssh/id_ecdsa に置きました。Koto の「🔌 接続テスト」を押してください。'

/**
 * ダウンロードした鍵を ~/.ssh/id_ecdsa へ置く1行。失敗したら止まり、既にある鍵は上書きしない。
 * `$HOME`・`$k` などはシェルの変数（JS の差し込みは `${KEY_CMD_*}` だけ）。sh -c なので利用者のシェルに依らない。
 * macOS の mv -n は移せなくても 0 を返すので、mv のあとに移ったことを確かめる。
 */
export const SSH_KEY_INSTALL_COMMAND = `sh -c 'k="$HOME/.ssh/id_ecdsa"; d="$HOME/Downloads"; if [ -e "$k" ] || [ -L "$k" ]; then echo "${KEY_CMD_EXISTS}"; exit 1; fi; n=0; for x in "$d"/id_ecdsa*; do case "$x" in *.pub) ;; *) if [ -f "$x" ]; then n=$((n+1)); fi;; esac; done; if [ "$n" -gt 1 ]; then echo "${KEY_CMD_BOTH}"; exit 1; fi; f="$d/id_ecdsa.pem"; [ -f "$f" ] || f="$d/id_ecdsa"; if [ ! -f "$f" ]; then echo "${KEY_CMD_NOTFOUND}"; exit 1; fi; if [ ! -d "$HOME/.ssh" ]; then mkdir -m 700 "$HOME/.ssh" || { echo "${KEY_CMD_FAILED}"; exit 1; }; fi; chmod 600 "$f" && mv -n "$f" "$k" && [ ! -e "$f" ] && [ -f "$k" ] && echo "${KEY_CMD_DONE}" || { echo "${KEY_CMD_FAILED}"; exit 1; }'`

// ── 取得元の記録・型（main と renderer が同じものを使う。global.d.ts はインラインの import で参照）──
export interface ServerEditEntry { host: string; account: string; remotePath: string; fetchedAt: string }
export interface ServerEditRecord { version: 1; files: Record<string, ServerEditEntry> }
export type RemoteDownloadResult =
  | { ok: true; localPath: string; rel: string; remotePath: string }
  | { ok: false; message: string; revealPath?: string }
export type RemoteUploadResult =
  | { ok: true; backedUp: true; backupPath: string; remotePath: string }
  | { ok: true; backedUp: false; remotePath: string }
  | { ok: false; backedUp: true; backupPath: string; message: string }
  | { ok: false; backedUp: false; message: string }
/** remotePath が null のものは取得元不明 */
export type FetchedFile = { rel: string; localPath: string; remotePath: string | null }
export type FetchedListResult = { ok: true; files: FetchedFile[] } | { ok: false; message: string }
export interface RemoteApi {
  test(host: string, account: string): Promise<{ ok: boolean; message?: string; keyPath?: string }>
  list(host: string, account: string, path?: string): Promise<{ ok: boolean; path?: string; entries?: { name: string; isDir: boolean }[]; message?: string; keyPath?: string }>
  download(host: string, account: string, projectDir: string, remotePath: string): Promise<RemoteDownloadResult>
  upload(host: string, account: string, projectDir: string, rel: string): Promise<RemoteUploadResult>
  fetchedList(host: string, account: string, projectDir: string): Promise<FetchedListResult>
}

// ── 純粋な関数 ────────────────────────────────────────────────────────
/** ホームからの相対パス（取得した写しの置き場所の名前）。`~`・`..`・空の段・`.` の段・先頭と末尾の `/` を通さない */
export function isHomeRel(rel: unknown): rel is string {
  if (typeof rel !== 'string' || !/^[A-Za-z0-9._\-\/]+$/.test(rel)) return false
  if (rel.startsWith('/') || rel.endsWith('/')) return false
  return rel.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..')
}

/**
 * validateRemotePath を通ったパスを、リモートの絶対パスとホームからの相対パスにする。
 * ホーム自体・ホームの外・`..`・段の中の `~` は投げる（文は validateRemotePath のものを使い回す）。
 */
export function homeAbsOf(p: string, account: string): { abs: string; homeRel: string } {
  if (typeof p !== 'string' || p.length === 0) throw new Error('リモートパスが空です')
  const home = `/home/${account}`
  if (p === '~' || p === home) throw new Error('リモートパスが空です')
  let rest: string
  if (p.startsWith('~/')) rest = p.slice(2)
  else if (p.startsWith(`${home}/`)) rest = p.slice(home.length + 1)
  else if (p.startsWith('/')) throw new Error('リモートパスはホームディレクトリの外を指定できません')
  else rest = p
  const segs = rest.split('/').filter((s) => s !== '' && s !== '.')
  if (segs.some((s) => s === '..')) throw new Error('リモートパスに「..」は使えません')
  if (segs.some((s) => s.includes('~'))) throw new Error('リモートパスのチルダ（~）の使い方が不正です')
  if (segs.length === 0) throw new Error('リモートパスが空です')
  const homeRel = segs.join('/')
  if (!isHomeRel(homeRel)) throw new Error('リモートパスに使えない文字が含まれています')
  return { abs: `${home}/${homeRel}`, homeRel }
}

/** バックアップを置くリモートのフォルダ（/home/<a>/koto-backup[/<homeRel の親>]） */
export function backupDirOf(account: string, homeRel: string): string {
  const i = homeRel.lastIndexOf('/')
  const base = `/home/${account}/${REMOTE_BACKUP_DIR}`
  return i < 0 ? base : `${base}/${homeRel.slice(0, i)}`
}

export function backupPathOf(account: string, homeRel: string, stamp: string): string {
  return `/home/${account}/${REMOTE_BACKUP_DIR}/${homeRel}.bak-${stamp}`
}

/** 画面に出すバックアップの場所（日時は伏せる） */
export function backupDisplayPathOf(homeRel: string): string {
  return `~/${REMOTE_BACKUP_DIR}/${homeRel}.bak-…`
}

/** 記録の項目が、この接続・この rel の送り先と合っているか。送り先を本当に固定している判断 */
export function entryMatches(e: ServerEditEntry | undefined, host: string, account: string, homeRel: string): boolean {
  return !!e && e.host === host && e.account === account && e.remotePath === `/home/${account}/${homeRel}`
}

/** 記録のファイルを読む。壊れていれば null。files の中は、キーが isHomeRel で4つの文字列を持つ項目だけを残す */
export function parseServerEditRecord(text: string): ServerEditRecord | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (!v || typeof v !== 'object' || (v as { version?: unknown }).version !== 1) return null
  const files = (v as { files?: unknown }).files
  if (!files || typeof files !== 'object' || Array.isArray(files)) return null
  const out: Record<string, ServerEditEntry> = {}
  for (const [k, raw] of Object.entries(files as Record<string, unknown>)) {
    if (!isHomeRel(k) || !raw || typeof raw !== 'object') continue
    const e = raw as Record<string, unknown>
    if (typeof e.host === 'string' && typeof e.account === 'string' && typeof e.remotePath === 'string' && typeof e.fetchedAt === 'string') {
      out[k] = { host: e.host, account: e.account, remotePath: e.remotePath, fetchedAt: e.fetchedAt }
    }
  }
  return { version: 1, files: out }
}

/** 取得の途中の一時ファイルの名前（一覧に出さない） */
export function partialNameOf(base: string, hex8: string): string {
  return `.${base}.koto-part-${hex8}`
}

export function isPartialName(name: string): boolean {
  return /^\..+\.koto-part-[0-9a-f]{8}$/.test(name)
}
