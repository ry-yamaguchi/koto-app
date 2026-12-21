// serverEditFs.ts — 🗄 サーバーで取得した写し（<プロジェクト>/.server-edit）と、取得元の記録の手元の守り（fs だけ・electron に依存しない）。
// 「この手元のファイルを、記録の送り先へ送ってよいか」の判断は trustedSourceFs の1か所、
// 「手元の置き場のフォルダの段が正しいか」の判断は checkLocalDirsFs の1か所に置く（掟10）。

import * as fs from 'fs'
import * as path from 'path'
import { randomBytes } from 'crypto'
import {
  SERVER_EDIT_DIR,
  SERVER_EDIT_RECORD_FILE,
  UPLOAD_ORIGIN_UNKNOWN,
  LOCAL_PATH_CONFLICT_TEXT,
  RECORD_COPY_FAILED_TEXT,
  localConflictText,
  isHomeRel,
  entryMatches,
  parseServerEditRecord,
  partialNameOf,
  isPartialName,
  type ServerEditRecord,
  type RemoteDownloadResult,
  type FetchedFile,
} from '../shared/serverEdit'
import { createSerialQueue } from '../shared/serialQueue'
import { failureText } from '../shared/failureText'
import { NOISE_FILES } from '../shared/publishExclude'
import { atomicWriteFileSync } from './atomicWriteFs'
import { realpathLoose } from './realpathLoose'
import { readFileState, copyBrokenOnce } from './chatStore/brokenCopy'

const SIDE_DIR = '.sakuraide'
const MAX_DEPTH = 20
const MAX_FILES = 2000

export function recordPathOf(projectDir: string): string {
  return path.join(projectDir, SIDE_DIR, SERVER_EDIT_RECORD_FILE)
}

export type ReadRecord =
  | { kind: 'ok'; record: ServerEditRecord }
  | { kind: 'broken'; bytes: Buffer }
  | { kind: 'unreadable'; error: unknown }

/** 記録を読む。無ければ空の記録。読めない・壊れているときは、空と見なさずにそう返す */
export function readRecordFs(projectDir: string): ReadRecord {
  const file = recordPathOf(projectDir)
  const st = readFileState(file)
  if (st.kind === 'missing') return { kind: 'ok', record: { version: 1, files: {} } }
  let bytes: Buffer
  if (st.kind === 'unreadable') {
    // 読み直す。読めたらその中身で判断し、読めなければ本物の失敗を持たせる（起きていない失敗は作らない）
    try {
      bytes = fs.readFileSync(file)
    } catch (e) {
      return { kind: 'unreadable', error: e }
    }
  } else {
    bytes = st.bytes
  }
  const record = parseServerEditRecord(bytes.toString('utf-8'))
  return record ? { kind: 'ok', record } : { kind: 'broken', bytes }
}

/** 壊れた記録の写しを作れなかったことを、書く側へ知らせる印。画面の文は RECORD_COPY_FAILED_TEXT で、原文は無い */
export class RecordCopyFailedError extends Error {
  constructor() {
    super(RECORD_COPY_FAILED_TEXT)
    this.name = 'RecordCopyFailedError'
  }
}

/** 記録を書く。壊れていた記録は先に写しを作り（作れなければ書かない）、読めなかった記録には書かない */
export function writeRecordFs(projectDir: string, read: ReadRecord, next: ServerEditRecord, now: Date = new Date()): void {
  const file = recordPathOf(projectDir)
  if (read.kind === 'unreadable') throw read.error
  if (read.kind === 'broken') {
    const copy = copyBrokenOnce(file, read.bytes, now)
    if (copy.backupName === null) throw new RecordCopyFailedError()
  }
  atomicWriteFileSync(file, JSON.stringify(next, null, 2))
}

const queue = createSerialQueue()

/** 取得の確かめ・記録の書き込み・置き換えを1つずつ行う。前が投げても次は走る */
export function withServerEditLock<T>(fn: () => Promise<T>): Promise<T> {
  return queue.run(fn)
}

export function checkProjectDir(projectDir: string): void {
  let ok = false
  try {
    ok = typeof projectDir === 'string' && path.isAbsolute(projectDir) && fs.statSync(projectDir).isDirectory()
  } catch {
    ok = false
  }
  if (!ok) throw new Error('プロジェクトのフォルダが見つかりません')
}

function expectedNative(projectDir: string, segs: string[]): string {
  return path.join(fs.realpathSync.native(projectDir), SERVER_EDIT_DIR, ...segs)
}

function looseNative(p: string): string {
  return realpathLoose(p, fs.realpathSync.native)
}

/** 手元の置き場（.server-edit/<segs>）のフォルダの段が正しいか。リンク・フォルダでない段・綴りの違う段は ok でなく、その段を返す */
export function checkLocalDirsFs(projectDir: string, segs: string[]): { ok: true } | { ok: false; revealPath: string } {
  const parts = [SERVER_EDIT_DIR, ...segs]
  let deepest = path.join(projectDir, SERVER_EDIT_DIR)
  for (let i = 1; i <= parts.length; i++) {
    const p = path.join(projectDir, ...parts.slice(0, i))
    let st: fs.Stats
    try {
      st = fs.lstatSync(p)
    } catch (e) {
      if ((e as NodeJS.ErrnoException | null)?.code === 'ENOENT') break
      return { ok: false, revealPath: p }
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, revealPath: p }
    deepest = p
  }
  let same = false
  try {
    same = looseNative(path.join(projectDir, ...parts)) === expectedNative(projectDir, segs)
  } catch {
    same = false
  }
  return same ? { ok: true } : { ok: false, revealPath: deepest }
}

function localPathOf(projectDir: string, rel: string): string {
  return path.join(projectDir, SERVER_EDIT_DIR, ...rel.split('/'))
}

function parentSegsOf(rel: string): string[] {
  return rel.split('/').slice(0, -1)
}

/** この手元のファイルを、記録の送り先へ送ってよいか。送ってよいのは、記録と合い、リンクでなく、ハードリンクでなく、綴りが合う通常のファイルだけ */
export function trustedSourceFs(
  projectDir: string,
  record: ServerEditRecord,
  host: string,
  account: string,
  rel: string,
): { ok: true; localPath: string; remotePath: string } | { ok: false; reason: 'untrusted' | 'missing' } {
  if (!isHomeRel(rel)) return { ok: false, reason: 'untrusted' }
  const entry = record.files[rel]
  if (!entryMatches(entry, host, account, rel)) return { ok: false, reason: 'untrusted' }
  if (!checkLocalDirsFs(projectDir, parentSegsOf(rel)).ok) return { ok: false, reason: 'untrusted' }
  const localPath = localPathOf(projectDir, rel)
  let st: fs.Stats
  try {
    st = fs.lstatSync(localPath)
  } catch (e) {
    return { ok: false, reason: (e as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? 'missing' : 'untrusted' }
  }
  if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1) return { ok: false, reason: 'untrusted' }
  try {
    if (fs.realpathSync.native(localPath) !== expectedNative(projectDir, rel.split('/'))) return { ok: false, reason: 'untrusted' }
  } catch {
    return { ok: false, reason: 'untrusted' }
  }
  return { ok: true, localPath, remotePath: entry!.remotePath }
}

export interface DownloadArgs {
  projectDir: string
  host: string
  account: string
  /** 取得元のリモートの絶対パス（/home/<account>/<homeRel>） */
  abs: string
  homeRel: string
  now: Date
  /** 一時のファイル（tmpPath）へ受ける。失敗は ok:false の message で返す */
  fetch: (tmpPath: string) => Promise<{ ok: true } | { ok: false; message: string }>
}

function conflictAt(revealPath: string): RemoteDownloadResult {
  return { ok: false, message: LOCAL_PATH_CONFLICT_TEXT, revealPath }
}

/** 取得して .server-edit に置き、取得元を記録する。一時のファイルへ受けてから置き換える */
export function downloadToServerEditFs(a: DownloadArgs): Promise<RemoteDownloadResult> {
  return withServerEditLock(() => downloadLocked(a))
}

async function downloadLocked(a: DownloadArgs): Promise<RemoteDownloadResult> {
  const { projectDir, host, account, abs, homeRel, now } = a
  if (!isHomeRel(homeRel)) throw new Error('リモートパスに使えない文字が含まれています')
  checkProjectDir(projectDir)

  const read = readRecordFs(projectDir)
  let record: ServerEditRecord
  if (read.kind === 'unreadable') return { ok: false, message: failureText(read.error) }
  if (read.kind === 'broken') {
    const copy = copyBrokenOnce(recordPathOf(projectDir), read.bytes, now)
    if (copy.backupName === null) return { ok: false, message: RECORD_COPY_FAILED_TEXT }
    record = { version: 1, files: {} }
  } else {
    record = read.record
  }

  const segs = parentSegsOf(homeRel)
  const before = checkLocalDirsFs(projectDir, segs)
  if (!before.ok) return conflictAt(before.revealPath)
  const parent = path.join(projectDir, SERVER_EDIT_DIR, ...segs)
  fs.mkdirSync(parent, { recursive: true })
  const after = checkLocalDirsFs(projectDir, segs)
  if (!after.ok) return conflictAt(after.revealPath)

  const localPath = localPathOf(projectDir, homeRel)
  let existing: fs.Stats | null = null
  try {
    existing = fs.lstatSync(localPath)
  } catch (e) {
    if ((e as NodeJS.ErrnoException | null)?.code !== 'ENOENT') return { ok: false, message: failureText(e) }
  }
  if (existing) {
    let native = ''
    try {
      native = fs.realpathSync.native(localPath)
    } catch {
      native = ''
    }
    if (existing.isSymbolicLink() || native !== expectedNative(projectDir, homeRel.split('/'))) return conflictAt(localPath)
    if (!existing.isFile() || existing.nlink !== 1 || !entryMatches(record.files[homeRel], host, account, homeRel)) {
      return { ok: false, message: localConflictText(homeRel), revealPath: localPath }
    }
  }

  const tmp = path.join(parent, partialNameOf(path.basename(homeRel), randomBytes(4).toString('hex')))
  const dropTmp = () => fs.rmSync(tmp, { force: true })
  let got: { ok: true } | { ok: false; message: string }
  try {
    got = await a.fetch(tmp)
  } catch (e) {
    dropTmp()
    throw e
  }
  if (!got.ok) {
    dropTmp()
    return { ok: false, message: got.message }
  }

  const recheck = checkLocalDirsFs(projectDir, segs)
  if (!recheck.ok) {
    dropTmp()
    return conflictAt(recheck.revealPath)
  }

  try {
    const next: ServerEditRecord = {
      version: 1,
      files: { ...record.files, [homeRel]: { host, account, remotePath: abs, fetchedAt: now.toISOString() } },
    }
    writeRecordFs(projectDir, read, next, now)
  } catch (e) {
    dropTmp()
    return { ok: false, message: e instanceof RecordCopyFailedError ? RECORD_COPY_FAILED_TEXT : failureText(e) }
  }
  try {
    fs.renameSync(tmp, localPath)
  } catch (e) {
    dropTmp()
    return { ok: false, message: failureText(e) }
  }
  return { ok: true, localPath, rel: homeRel, remotePath: abs }
}

/** .server-edit の中の取得したファイル。取得元の記録と守りを通ったものだけ remotePath を持ち、ほかは null（取得元不明） */
export function listFetchedFs(projectDir: string, host: string, account: string): FetchedFile[] {
  checkProjectDir(projectDir)
  const root = path.join(projectDir, SERVER_EDIT_DIR)
  try {
    const st = fs.lstatSync(root)
    if (st.isSymbolicLink() || !st.isDirectory()) return []
  } catch (e) {
    // 無いときだけ空。読めないなどは「無い」と言わずに投げる
    if ((e as NodeJS.ErrnoException | null)?.code === 'ENOENT') return []
    throw e
  }
  const noise = new Set<string>(NOISE_FILES)
  const rels: string[] = []
  const walk = (dir: string, prefix: string, depth: number) => {
    if (depth > MAX_DEPTH || rels.length >= MAX_FILES) return
    const names = fs.readdirSync(dir)
    for (const name of names) {
      if (rels.length >= MAX_FILES) return
      if (noise.has(name) || isPartialName(name)) continue
      let st: fs.Stats
      try {
        st = fs.lstatSync(path.join(dir, name))
      } catch (e) {
        // 調べる間に消えたときだけ飛ばす。読めないなどは黙って捨てず投げる
        if ((e as NodeJS.ErrnoException | null)?.code === 'ENOENT') continue
        throw e
      }
      if (st.isSymbolicLink()) continue
      const rel = prefix ? `${prefix}/${name}` : name
      if (st.isDirectory()) walk(path.join(dir, name), rel, depth + 1)
      else if (st.isFile()) rels.push(rel)
    }
  }
  walk(root, '', 1)
  const read = readRecordFs(projectDir)
  const record = read.kind === 'ok' ? read.record : null
  return rels
    .sort()
    .map((rel) => {
      const t = record ? trustedSourceFs(projectDir, record, host, account, rel) : null
      return { rel, localPath: localPathOf(projectDir, rel), remotePath: t && t.ok ? t.remotePath : null }
    })
}

/** アップロードの元と送り先を決める唯一の口。送り先は記録の値で、呼び手から受け取らない */
export function resolveUploadSourceFs(
  projectDir: string,
  host: string,
  account: string,
  rel: string,
): { ok: true; localPath: string; remotePath: string } | { ok: false; message: string } {
  checkProjectDir(projectDir)
  const read = readRecordFs(projectDir)
  if (read.kind !== 'ok') return { ok: false, message: UPLOAD_ORIGIN_UNKNOWN }
  const t = trustedSourceFs(projectDir, read.record, host, account, rel)
  if (t.ok) return t
  if (t.reason === 'missing') return { ok: false, message: failureText(new Error('アップロード元ファイルが見つかりません')) }
  return { ok: false, message: UPLOAD_ORIGIN_UNKNOWN }
}
