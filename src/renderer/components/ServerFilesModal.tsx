import { uploadDoneNotice } from '../serverFilesText'
import React, { useState, useEffect, useCallback } from 'react'
import { ProjectMeta } from './WorkflowBar'
import Modal from '../ui/Modal'
import ErrorBand from './ErrorBand'
import FailureLines from './FailureLines'
import { knowledgeFailureNotice } from './knowledgeNotice'
import SshKeyGuide, { SshKeyChmodRow } from './SshKeyGuide'
import ServerEditUploadSection from './ServerEditUploadSection'
import {
  SERVER_FILES_TITLE,
  SERVER_EDIT_DIR,
  REVEAL_BUTTON_LABEL,
  OPEN_BACKUP_DIR_LABEL,
  backupDirOf,
  backupDisplayPathOf,
  type FetchedFile,
} from '../../shared/serverEdit'

// 「🗄 サーバー」の画面：さくらのレンタルサーバを SSH 経由で手動操作する。
// - 接続テスト（remote:test）
// - リモート一覧（remote:list、読み取り専用。ディレクトリ移動・パンくず・親へ）
// - 「取得して編集」：remote:download で <プロジェクト>/.server-edit/<ホームからの相対パス> に保存して開く（手元の置き場と取得元の記録は main が決める）
// - 「サーバーへアップロード」：.server-edit/ 配下の取得済みファイルのうち、取得元が分かるものを選び remote:upload
//   （送り先は取得元の記録だけが決める。上書き前に ~/koto-backup へ自動バックアップ）
// 認証情報は保管しない（ユーザーのSSH鍵/ssh-agent に委ねる）。読み取りは確認不要、書き込みは常に確認。

interface Props {
  open: boolean
  onClose: () => void
  projectDir: string
  meta: ProjectMeta | null
}

interface RemoteEntry {
  name: string
  isDir: boolean
}

// 結果の行の後ろに置くボタンの種類（知らせは showNotice を通し、ボタンの種類を必ず一緒に決める。出さない回は null）
type NoticeAction = { kind: 'reveal'; path: string } | { kind: 'backupDir'; dir: string }

// 末尾スラッシュを正規化してパスを連結する（リモートパス用）
function joinRemote(base: string, name: string): string {
  const b = base.endsWith('/') ? base.slice(0, -1) : base
  return `${b}/${name}`
}

export default function ServerFilesModal({ open, onClose, projectDir, meta }: Props) {
  const host = meta?.publish?.host ?? ''
  const account = meta?.publish?.account ?? ''
  const configured = !!host && !!account
  const wwwRoot = account ? `/home/${account}/www` : ''

  // 接続状態: 未テスト / 確認中 / OK / NG
  const [conn, setConn] = useState<'idle' | 'testing' | 'ok' | 'ng'>('idle')
  const [connMsg, setConnMsg] = useState('')
  const [connKeyPath, setConnKeyPath] = useState('') // 鍵の権限の誤りのとき、chmod の行に出す鍵のパス

  // リモート一覧
  const [cwd, setCwd] = useState('') // 現在表示中のリモートパス
  const [entries, setEntries] = useState<RemoteEntry[]>([])
  const [listing, setListing] = useState(false)
  const [listError, setListError] = useState('')
  const [listKeyPath, setListKeyPath] = useState('')

  // 取得済みファイル一覧（取得元が分からないものは remotePath が null）
  const [edited, setEdited] = useState<FetchedFile[]>([])
  const [fetchedError, setFetchedError] = useState('')

  // アップロード確認ダイアログの対象（取得元の分かるものだけ）
  const [pendingUpload, setPendingUpload] = useState<FetchedFile | null>(null)
  const [uploading, setUploading] = useState(false)
  // 操作結果メッセージ（成功/失敗）と、その行の後ろに置くボタン
  const [notice, setNotice] = useState('')
  const [noticeAction, setNoticeAction] = useState<NoticeAction | null>(null)
  const showNotice = (text: string, action: NoticeAction | null = null) => { setNotice(text); setNoticeAction(action) }

  // モーダルを開いたら状態を初期化し、www を一覧する
  useEffect(() => {
    if (!open) return
    setConn('idle'); setConnMsg(''); setConnKeyPath(''); setListKeyPath('')
    showNotice('')
    setFetchedError('')
    setPendingUpload(null)
    setCwd(wwwRoot)
    if (configured) {
      loadList(wwwRoot)
      refreshFetched()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // 取得済みファイル（.server-edit/ 配下）の一覧。取得元の記録と手元の守りを通すのは main（remote:fetchedList）
  const refreshFetched = useCallback(async () => {
    if (!projectDir) { setEdited([]); setFetchedError(''); return }
    const r = await window.electronAPI.remote.fetchedList(host, account, projectDir)
    if (r.ok) { setEdited(r.files); setFetchedError('') }
    else { setEdited([]); setFetchedError(r.message) }
  }, [projectDir, host, account])

  // 接続テスト
  const testConn = useCallback(async () => {
    if (!configured) return
    setConn('testing'); setConnMsg(''); setConnKeyPath('')
    const r = await window.electronAPI.remote.test(host, account)
    if (r.ok) { setConn('ok'); setConnMsg(''); setConnKeyPath('') }
    else { setConn('ng'); setConnMsg(r.message ?? 'SSHで接続できませんでした。'); setConnKeyPath(r.keyPath ?? '') }
  }, [configured, host, account])

  // リモート一覧の取得
  const loadList = useCallback(async (path: string) => {
    if (!configured) return
    setListing(true); setListError(''); setListKeyPath('')
    const r = await window.electronAPI.remote.list(host, account, path)
    setListing(false)
    if (r.ok && r.entries) {
      setEntries(r.entries)
      if (r.path) setCwd(r.path)
    } else {
      setEntries([])
      setListError(r.message ?? '一覧を取得できませんでした。')
      setListKeyPath(r.keyPath ?? '')
    }
  }, [configured, host, account])

  // ディレクトリへ移動
  const enterDir = (name: string) => { loadList(joinRemote(cwd, name)) }

  // 親ディレクトリへ（www より上には行かせない＝ホーム配下にとどめる）
  const goParent = () => {
    const trimmed = cwd.endsWith('/') ? cwd.slice(0, -1) : cwd
    const idx = trimmed.lastIndexOf('/')
    if (idx <= 0) return
    const parent = trimmed.slice(0, idx)
    // /home/<account> より上には移動しない
    if (parent.length < `/home/${account}`.length) return
    loadList(parent)
  }

  // 取得して編集：remote:download → <プロジェクト>/.server-edit/<ホームからの相対> に保存 → エディタで開く
  const fetchAndEdit = async (name: string) => {
    showNotice('')
    const r = await window.electronAPI.remote.download(host, account, projectDir, joinRemote(cwd, name))
    if (r.ok) {
      await refreshFetched()
      // 既存のファイルオープン導線（App側のリスナ）で開く
      window.dispatchEvent(new CustomEvent('sakura:open-file', { detail: r.localPath }))
      showNotice(`「${name}」を取得して開きました（${SERVER_EDIT_DIR}/${r.rel}）。`)
    } else if (r.revealPath) {
      // 手元に別の取得元のファイルがあって断った回。文はそのまま（前置きを付けると3文になる）
      showNotice(r.message, { kind: 'reveal', path: r.revealPath })
    } else {
      showNotice(knowledgeFailureNotice('取得', r.message))
    }
  }

  // アップロード確認 → 実行。送り先は main が取得の記録から決める（ここからは rel だけを渡す）。
  const confirmUpload = (f: FetchedFile) => { showNotice(''); setPendingUpload(f) }

  const doUpload = async () => {
    if (!pendingUpload) return
    const f = pendingUpload
    setUploading(true)
    const r = await window.electronAPI.remote.upload(host, account, projectDir, f.rel)
    setUploading(false)
    setPendingUpload(null)
    if (r.ok) {
      showNotice(uploadDoneNotice(r))
    } else {
      showNotice(knowledgeFailureNotice('アップロード', r.message), r.backedUp ? { kind: 'backupDir', dir: backupDirOf(account, f.rel) } : null)
    }
    await refreshFetched()
  }

  if (!open) return null

  // パンくず用のセグメント（/home/<account> 以降を表示）
  const crumbBase = `/home/${account}`
  const crumbTail = cwd.startsWith(crumbBase) ? cwd.slice(crumbBase.length).replace(/^\//, '') : cwd

  return (
    // 枠は ui/Modal（0.6.26）。Esc・背景クリックも ✕・「閉じる」と同じ onClose を通る（画面の中の確認は枠の中のまま）。
    <Modal
      onRequestClose={onClose} labelledBy="server-files-title" backdropClassName="bg-black/50 backdrop-blur-sm"
      panelClassName="w-[620px] bg-elevated rounded-2xl border border-line shadow-xl p-6 fade-in"
    >
        <div className="flex items-center justify-between mb-1">
          <h2 id="server-files-title" className="text-lg font-bold text-ink">{SERVER_FILES_TITLE}</h2>
          <button onClick={onClose} aria-label="閉じる" className="text-ink-muted hover:text-ink text-lg leading-none">×</button>
        </div>
        <p className="text-xs text-ink-muted mb-4 truncate">{configured ? `${account}@${host}` : 'さくらのレンタルサーバ'}</p>

        {!configured ? (
          // ── 公開先が未設定 ──
          <div className="rounded-xl border border-brand-yellow/70 bg-surface p-4">
            <p className="text-sm text-ink leading-relaxed">
              【公開】でアカウント名・ホスト名を登録してください。
            </p>
          </div>
        ) : pendingUpload ? (
          // ── アップロード確認ダイアログ（書き込みは常に確認） ──
          <div className="space-y-3">
            <div className="rounded-xl border border-brand-yellow/70 bg-surface p-4 space-y-2">
              <p className="text-sm font-semibold text-ink">サーバーへアップロードします</p>
              <p className="text-sm text-ink-secondary leading-relaxed">
                <span className="font-mono text-ink">{host}</span> の{' '}
                <span className="font-mono text-ink break-all">{pendingUpload.remotePath}</span>{' '}
                を上書きします。バックアップ（
                <span className="font-mono text-ink break-all">{backupDisplayPathOf(pendingUpload.rel)}</span>
                ）を作成します。
              </p>
            </div>
            <div className="flex justify-between items-center">
              <button
                onClick={() => setPendingUpload(null)}
                disabled={uploading}
                className="bg-overlay text-ink border border-line rounded-lg px-4 py-2 text-sm font-medium hover:border-sakura disabled:opacity-40"
              >キャンセル</button>
              <button
                onClick={doUpload}
                disabled={uploading}
                className="sakura-gradient text-white rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-40"
              >{uploading ? 'アップロード中…' : 'アップロードする'}</button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <SshKeyGuide />
            {/* 接続状態＋接続テスト */}
            <div className="rounded-xl border border-line bg-surface p-3 flex items-center gap-3">
              <span className="flex-1 text-sm">
                {conn === 'ok' && <span className="text-brand-green font-semibold select-text">接続できました</span>}
                {conn === 'ng' && <span className="text-brand-red font-semibold select-text">接続できませんでした</span>}
                {conn === 'testing' && <span className="text-ink-secondary">接続を確認中…</span>}
              </span>
              <button
                onClick={testConn}
                disabled={conn === 'testing'}
                className="flex-none bg-overlay text-ink border border-line rounded-lg px-3 py-1.5 text-xs font-medium hover:border-sakura disabled:opacity-40"
              >🔌 接続テスト</button>
            </div>
            {conn === 'ng' && connMsg && (
              <>
                <ErrorBand text={connMsg} />
                {connKeyPath && <SshKeyChmodRow keyPath={connKeyPath} />}
              </>
            )}

            {/* 操作結果メッセージ */}
            {notice && (
              <p className="text-xs text-ink bg-surface border border-line rounded-lg px-3 py-2 leading-relaxed break-all">
                <FailureLines text={notice}>
                  {noticeAction?.kind === 'reveal' && (
                    <button
                      onClick={() => window.electronAPI.shell.showInFolder(noticeAction.path)}
                      className="ml-2 text-xs font-medium text-sakura hover:underline"
                    >{REVEAL_BUTTON_LABEL}</button>
                  )}
                  {noticeAction?.kind === 'backupDir' && (
                    <button
                      onClick={() => loadList(noticeAction.dir)}
                      className="ml-2 text-xs font-medium text-sakura hover:underline"
                    >{OPEN_BACKUP_DIR_LABEL}</button>
                  )}
                </FailureLines>
              </p>
            )}

            {/* リモート一覧（読み取り専用） */}
            <div className="rounded-xl border border-line bg-surface p-3 space-y-2">
              <div className="flex items-center gap-2">
                <button
                  onClick={goParent}
                  className="flex-none text-xs text-ink-secondary border border-line rounded-md px-2 py-1 hover:border-sakura"
                  title="親フォルダへ"
                >↑ 親へ</button>
                <span className="flex-1 text-[11px] text-ink-muted font-mono truncate" title={cwd}>
                  ~/{crumbTail}
                </span>
                <button
                  onClick={() => loadList(cwd)}
                  className="flex-none text-xs text-ink-secondary border border-line rounded-md px-2 py-1 hover:border-sakura"
                >↻ 更新</button>
              </div>
              <p className="text-[11px] text-ink-muted">公開ディレクトリ（~/www）。一覧は読み取り専用です。</p>
              {listing ? (
                <p className="text-sm text-ink-secondary py-3">読み込み中…</p>
              ) : listError ? (
                <>
                  <ErrorBand text={listError} />
                  {listKeyPath && <SshKeyChmodRow keyPath={listKeyPath} />}
                </>
              ) : entries.length === 0 ? (
                <p className="text-sm text-ink-muted py-3">ファイルがありません。</p>
              ) : (
                <ul className="divide-y divide-line max-h-60 overflow-y-auto">
                  {entries.map(e => (
                    <li key={e.name} className="flex items-center gap-2 py-1.5">
                      <span className="flex-none">{e.isDir ? '📁' : '📄'}</span>
                      {e.isDir ? (
                        <button
                          onClick={() => enterDir(e.name)}
                          className="flex-1 text-left text-sm text-ink hover:text-sakura truncate"
                        >{e.name}</button>
                      ) : (
                        <span className="flex-1 text-sm text-ink truncate">{e.name}</span>
                      )}
                      {!e.isDir && (
                        <button
                          onClick={() => fetchAndEdit(e.name)}
                          className="flex-none text-xs font-medium text-sakura hover:underline"
                        >取得して編集</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* サーバーへアップロード（取得済みファイル一覧） */}
            <ServerEditUploadSection
              files={edited}
              fetchedError={fetchedError}
              onRefresh={refreshFetched}
              onUpload={confirmUpload}
              onReveal={p => window.electronAPI.shell.showInFolder(p)}
            />

            <div className="flex justify-end">
              <button onClick={onClose} className="sakura-gradient text-white rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90">閉じる</button>
            </div>
          </div>
        )}
    </Modal>
  )
}
