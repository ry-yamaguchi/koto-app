import React, { useState, useCallback, useEffect, useMemo, useRef, Suspense } from 'react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import type { Layout } from 'react-resizable-panels'
import Sidebar from './components/Sidebar'
import ChatPanel from './components/ChatPanel'
import ChatApp from './components/ChatApp'
import TerminalPanel from './components/TerminalPanel'
import { TermExec, TermExecOutcome, issueTermExec, markTermExecHandled, createTermExecWaiters } from './termExec'
import PublishModal from './components/PublishModal'
import ServerFilesModal from './components/ServerFilesModal'
import WorkflowBar, { ProjectMeta } from './components/WorkflowBar'
import StatusBar from './components/StatusBar'
import TitleBar, { AppMode } from './components/TitleBar'
import OfflineBanner from './components/OfflineBanner'
import NewProjectModal from './components/NewProjectModal'
import SettingsModal from './components/SettingsModal'
import { subscribeSettingsRequest } from './settingsRequest'
import CredentialsModal, { getAiEngineKeyInfo } from './components/CredentialsModal'
import OnboardingModal from './components/OnboardingModal'
import KnowledgeModal from './components/KnowledgeModal'
import HistoryModal from './components/HistoryModal'
import GithubSaveModal from './components/GithubSaveModal'
import ErrorBoundary from './components/ErrorBoundary'
import { createRetryableLazy } from './retryableLazy'
import PublishedListModal from './components/PublishedListModal'
import CostModal from './components/CostModal'
import { useFileDrag } from './hooks/useFileDrag'
import { resolvePublishRoot } from './publishRootRenderer'
import { cleanAiRelPath } from '../shared/publishRoot'
import { primeLearningMirror } from './learningMirror'
import { primeUsageMirror } from './usageMirror'
import { primeZonesCache } from './zonesCache'
import { resumeHanamiiDeletionsIn } from './teardown/hanamiiResume'
import { getWorkspaceDir } from './workspace'
import { mergeProjectMeta } from './projectMeta'
import {
  type OpenFile, loadOpenFile, loadOpenFiles, upsertLoaded, afterAiWrite, reloadOpenFiles, applyReloaded, saveTab,
  autosaveTargets, saveAllAndQuit, saveBeforeLeave, keepMyEdit, recreateTab, reloadTabFromDisk,
} from './editorTabs'
import { snapshotBeforeManualSave as snapshotBeforeManualSaveOf, type ManualSnapshotGroup } from './manualSnapshot'
import { quitBlockedNotice, leaveUnsavedNotice, type LeaveAction } from './editorSyncBand'
import { useConfirm } from './useConfirm'
import { switchProjectDir, isPathInProject, acceptProjectMeta, projectMetaFor, type MetaOf } from './projectSwitch'

// 読み込みに失敗しても、領域の「この部分を読み込み直す」でやり直せる（retryableLazy.ts）
const EditorPanel = createRetryableLazy(() => import('./components/EditorPanel'))

export type Theme = 'dark' | 'light'

export type { OpenFile }

function loadLayout(id: string): Layout | undefined {
  try {
    const raw = localStorage.getItem(`sakura_layout_v2_${id}`)
    return raw ? JSON.parse(raw) : undefined
  } catch { return undefined }
}

function saveLayout(id: string, layout: Layout) {
  try { localStorage.setItem(`sakura_layout_v2_${id}`, JSON.stringify(layout)) } catch {}
}

export default function App() {
  const [mode, setMode] = useState<AppMode>(() =>
    (localStorage.getItem('sakura_mode') as AppMode) ?? 'ide'
  )
  const [theme, setTheme] = useState<Theme>(() =>
    // 既定はライト（2026-07-17 ユーザー要望）。一度でも切り替えれば localStorage の選択が優先。
    (localStorage.getItem('sakura_theme') as Theme) ?? 'light'
  )
  const [openFiles, setOpenFilesState] = useState<OpenFile[]>([])
  // 保存が「いまの基準（diskContent）」を読めるよう、最新の一覧を同期で持つ（描き直しを待たない）。
  // 続けて2回保存を頼んだとき、2回目が1回目の結果を見られるようにするため。
  const openFilesRef = useRef<OpenFile[]>([])
  const setOpenFiles = useCallback((update: OpenFile[] | ((prev: OpenFile[]) => OpenFile[])) => {
    const next = typeof update === 'function' ? update(openFilesRef.current) : update
    openFilesRef.current = next
    setOpenFilesState(next)
  }, [])
  const [activeFile, setActiveFile] = useState<string | null>(null)
  const [showChat, setShowChat] = useState(true)
  /** 画面全体にファイルを重ねているか（落とせることを見せる）。 */
  const windowDrag = useFileDrag()
  // いまファイル一覧の上に居るか（案内の文面を切り替えるだけ）
  const [overTree, setOverTree] = useState(false)
  const [showTerminal, setShowTerminal] = useState(true)
  const [currentDir, setCurrentDir] = useState<string | null>(null)
  const currentDirRef = useRef<string | null>(null)
  currentDirRef.current = currentDir
  // プロジェクトの形が変わった合図（ファイル一覧の更新と、各画面の「根」の取り直しに使う）。
  const [treeRefresh, setTreeRefresh] = useState(0)
  // ターミナルを開く場所も`public/` に揃える（2026-08-20）。
  // ここがずれると、アプリ型で `npm install` が別の場所に入ってしまう。
  const [termDir, setTermDir] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    if (!currentDir) { setTermDir(null); return }
    void resolvePublishRoot(currentDir).then(r => { if (!cancelled) setTermDir(r || currentDir) })
    return () => { cancelled = true }
  }, [currentDir, treeRefresh])
  const [showNewProject, setShowNewProject] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  // 「更新を確認…」メニューの依頼の回数（nonce）。真偽値だと2回目以降が効かないので数で渡す。0 は依頼なし（閉じるときに戻す）。
  const [updateRequest, setUpdateRequest] = useState(0)
  // 「指示を編集…」（チャット欄の上のメニュー）の依頼の回数。updateRequest と同じ形。
  const [standardInstructionRequest, setStandardInstructionRequest] = useState(0)
  const [showCredentials, setShowCredentials] = useState(false)
  const [showPublish, setShowPublish] = useState(false)
  // 「表示 → 公開したもの一覧…」（メニューから開く。プロジェクト未オープンでも見られる）
  const [showPublishedList, setShowPublishedList] = useState(false)
  // 「表示 → 費用と上限…」（メニュー・サイドバー・📡 の窓の下のボタンから開く。プロジェクト未オープンでも見られる）
  const [showCost, setShowCost] = useState(false)
  // 📡 と 💰 は同時に開かない。どの入口（サイドバー・メニュー・窓内のリンク）からも相手を閉じて開く
  const openPublishedList = useCallback(() => { setShowCost(false); setShowPublishedList(true) }, [])
  const openCost = useCallback(() => { setShowPublishedList(false); setShowCost(true) }, [])
  const [showServer, setShowServer] = useState(false)
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [showKnowledge, setShowKnowledge] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [showGithubSave, setShowGithubSave] = useState(false)
  // プロジェクトに属する画面（作者の決定 2026-12-08）。切り替えたら閉じ、切り替えた先で開き直すと、そのプロジェクトの内容で出る。
  const closeProjectScreens = useCallback(() => {
    setShowPublish(false)
    setShowGithubSave(false)
    setShowServer(false)
    setShowHistory(false)
  }, [])
  const [termExec, setTermExec] = useState<TermExec | null>(null)

  // 公開コマンドをターミナルで実行（ターミナルが隠れていれば表示する）
  const execSeqRef = useRef(0)
  const [execWaiters] = useState(createTermExecWaiters)
  // cdTo は、コマンドが走る先のフォルダ（送れたらシェルがそこにいると覚える）。無ければ null（必ず明示する）
  // opts.server は【試す】のサーバーのコマンドだけに付ける（送れたら「⏹ サーバー停止」の印を立てる側）
  const runInTerminal = useCallback((cmd: string, cdTo: string | null, opts?: { server?: boolean; publish?: boolean }): Promise<TermExecOutcome> => {
    setShowTerminal(true)
    const exec = issueTermExec(execSeqRef, cmd, cdTo, opts)
    setTermExec(exec)
    return execWaiters.wait(exec.seq)
  }, [execWaiters])

  // 実行中プロセスへ Ctrl+C を送る（【試す】で起動したサーバーの停止用）
  const stopInTerminal = useCallback(() => { void runInTerminal('\x03', null) }, [runInTerminal])

  // 【試す】のサーバーがもう前面にいないかもしれない合図（利用者の Return・Ctrl+C・Ctrl+D、別のコマンドの送り、シェルの終了）。WorkflowBar が印を下ろす
  const [serverLostGen, setServerLostGen] = useState(0)
  const onServerLost = useCallback(() => setServerLostGen(g => g + 1), [])

  // 処理した印（送った・断った。ターミナルを隠して出し直しても、同じコマンドを二度送らない）
  const markExecHandled = useCallback((seq: number, outcome: TermExecOutcome) => {
    setTermExec(prev => markTermExecHandled(prev, seq))
    execWaiters.settle(seq, outcome)
  }, [execWaiters])

  // ターミナルが出ていない・IDE の画面でないときは、まだ手を付けていないコマンドを「送っていない」で片づける
  // （チャットの画面の古い閉包が runInTerminal を呼んだ回も含む。出ている普段の流れは、同じ描画で showTerminal が真なので片づけない）
  useEffect(() => {
    if (!termExec || termExec.handled) return
    if (showTerminal && mode === 'ide') return
    markExecHandled(termExec.seq, 'superseded')
  }, [showTerminal, mode, termExec, markExecHandled])

  // ターミナルの付け直し（終了したシェルを新しく立てる）。付け直すと古い pty は片づき、新しいシェルが今の cwd で立つ
  const [termGen, setTermGen] = useState(0)
  const restartTerminal = useCallback(() => setTermGen(g => g + 1), [])

  // プロジェクトのメタ情報（.sakuraide.json）。ワークフローバー・ステータスバーで使う
  const [projectMetaOf, setProjectMetaOf] = useState<MetaOf<ProjectMeta>>(null)
  const projectMeta = projectMetaFor(projectMetaOf, currentDir)
  const reloadMeta = useCallback(async (dir: string | null) => {
    if (!dir) { setProjectMetaOf(null); return }
    let meta: ProjectMeta | null = null
    // メタ無し（既存フォルダ等）は null
    try { meta = JSON.parse(await window.electronAPI.fs.readFile(`${dir}/.sakuraide.json`)) } catch { meta = null }
    // 読み終えた時点で見ているプロジェクトのものだけ入れる（素早く切り替えたとき、前のプロジェクトの答えで上書きしない）
    setProjectMetaOf(prev => acceptProjectMeta(prev, { dir, meta }, currentDirRef.current))
  }, [])
  useEffect(() => { reloadMeta(currentDir) }, [currentDir, reloadMeta])
  useEffect(() => {
    const h = () => reloadMeta(currentDir)
    window.addEventListener('sakura-meta-changed', h)
    return () => window.removeEventListener('sakura-meta-changed', h)
  }, [currentDir, reloadMeta])

  // 公開先（target）を後から変更する。.sakuraide.json の target だけ上書きし、
  // 既存フィールド（name/description/publish 等）は書く直前にディスクから読み直したものを保つ
  // （差分だけを main へ渡す・src/renderer/projectMeta.ts。メタ無し＝既存フォルダは新規に作る）。
  const changeTarget = useCallback(async (newTarget: string) => {
    if (!currentDir) return
    await mergeProjectMeta(currentDir, { target: newTarget })
    // メタ再読込 → 公開先を変えた知らせ。dir は変えたプロジェクト（待つ間に切り替わっても、
    // 別のプロジェクトの会話に吹き出しを入れないための印）
    window.dispatchEvent(new Event('sakura-meta-changed'))
    window.dispatchEvent(new CustomEvent('sakura-target-changed', { detail: { target: newTarget, dir: currentDir } }))
  }, [currentDir])

  // ワークフローバー「作る」→ AIチャットへフォーカス
  const focusChat = useCallback(() => {
    setShowChat(true)
    // ChatPanel 側がこのイベントで入力欄にフォーカスする
    setTimeout(() => window.dispatchEvent(new Event('sakura:focus-chat')), 50)
  }, [])

  // ── 「AIに修正させる」を押したら、AIが働く様子が見える場所へ移す（2026-08-19）──
  // 実機（Ryosuke）: 公開の画面を開いたまま裏でAIが動き、**何が起きているのか
  // 分からなかった**。押した人の目的は「直してもらうこと」なので、
  // 公開の画面を閉じてチャットを前に出す（送信は ChatPanel 側が行う）。
  useEffect(() => {
    const h = () => {
      setShowPublish(false)
      setShowChat(true)
      setMode('ide') // チャットモードにはプロジェクトのファイルを直す道具が無い
    }
    window.addEventListener('sakura:fix-with-ai', h)
    return () => window.removeEventListener('sakura:fix-with-ai', h)
  }, [])

  // 起動時に1度だけ、モデルの学習キャッシュ（ツール対応・画像対応）の写しを作る（B'-3d-1a）。
  // 読みが要るのは送信時・モデル選択時・ChatPanel の表示ヒントだけで、初回描画の同期読みには
  // 使われないため、非同期プライムで足りる（learningMirror.ts のコメント参照）。
  // 予算設定・利用実績の写し（B'-3d-1b）も同じ理由で並べて作る（usageMirror.ts のコメント参照）。
  // ゾーン一覧（roadmap #28）も同様に起動時へ寄せる: 専有型・共用型どちらの画面でも
  // 【公開】を押さずに（＝起動直後から）選べるようにするため。失敗しても起動は止めない
  // （zonesCache.ts の primeZonesCache のコメント参照）。
  useEffect(() => { primeLearningMirror(); primeUsageMirror(); primeZonesCache() }, [])

  // 起動のあと1回、作業場所が分かってから、HANAMII の削除の受け付けの印があるプロジェクトの続きを自動で確かめる
  // （待ち切れなかった回・確認が要った回・待っている間に Koto を終えた回。押し直しは要らない）。呼ぶのは teardown/hanamiiResume.ts の1つだけ。
  useEffect(() => {
    void getWorkspaceDir().then(ws => resumeHanamiiDeletionsIn(ws)).catch(() => {})
  }, [])

  // メニューバー「認証情報（APIキー）…」から開く
  useEffect(() => {
    return window.electronAPI.app.onOpenCredentials(() => setShowCredentials(true))
  }, [])

  // メニューバー「表示 → 公開したもの一覧…」から開く
  useEffect(() => {
    return window.electronAPI.app.onOpenPublished(openPublishedList)
  }, [])

  // メニューバー「表示 → 費用と上限…」から開く
  useEffect(() => {
    return window.electronAPI.app.onOpenCost(openCost)
  }, [])

  // メニューバー「Koto → 設定…」（⌘,）から開く。
  // 設定（⚙️）が画面の中にしか無く、メニューから探した利用者が辿り着けなかった（2026-08-11 Ryosuke 指摘）
  useEffect(() => {
    return window.electronAPI.app.onOpenSettings(() => setShowSettings(true))
  }, [])

  // メニューバー「更新を確認…」から、設定の窓を開いて「Koto の更新」の枠へ送る（2026-11-13 作者の要望）。
  // SettingsModal はモード・プロジェクトの有無に関係なく同じ場所（return の末尾）で出るので、どの場面でも効く。
  useEffect(() => {
    return window.electronAPI.app.onCheckUpdate(() => {
      setShowSettings(true)
      setUpdateRequest(n => n + 1)
    })
  }, [])
  // チャット欄の上の「指示を編集…」から、設定の窓を開いて「標準指示」の節へ送る（settingsRequest.ts）。
  useEffect(() => {
    return subscribeSettingsRequest(section => {
      if (section !== 'standard-instruction') return
      setShowSettings(true)
      setStandardInstructionRequest(n => n + 1)
    })
  }, [])
  const [sakuraApiKey, setSakuraApiKey] = useState('')
  const [version, setVersion] = useState('')

  useEffect(() => {
    window.electronAPI.app.getVersion().then(setVersion).catch(() => {})
  }, [])

  // 文書（ウィンドウ全体）のスクロールを常に (0,0) に固定するガード。
  // このアプリは html/body overflow:hidden で各領域が内側スクロールする設計だが、
  // scrollIntoView 等のブラウザ挙動は overflow:hidden でも祖先＝文書のスクロール位置を動かせる。
  // コンテンツが窓幅を超えているときに文書が横スクロールすると、アプリ全体がずれて
  // 「左端に前の画面のアイコンの切れ端が残って見える」原因になった（2026-07-14 ユーザー報告）。
  // 個別の scrollIntoView は内側スクロールに置換済みだが、将来の混入（Monaco/xterm/フォーカス移動等）に
  // 備えて文書スクロールを検知したら即座に戻す。window の scroll イベントは文書スクロールのみで発火する
  // （内側要素のスクロールはバブルしない）ため、通常操作への影響は無い。
  useEffect(() => {
    const reset = () => {
      if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0)
      const de = document.documentElement
      if (de.scrollLeft !== 0 || de.scrollTop !== 0) { de.scrollLeft = 0; de.scrollTop = 0 }
    }
    reset()
    window.addEventListener('scroll', reset, { passive: true })
    return () => window.removeEventListener('scroll', reset)
  }, [])

  // APIキーの起動時読み込み。
  // C-1修正（2026-07-13 ユーザー報告「削除したキーが復活する」）: 認証情報の中央ストア
  // （sakura_credentials_enc・CredentialsModal が管理）を「正」とする。ストアが存在する場合、
  // アプリ側の旧位置（sakura_api_key / sakura_api_key_enc）は複製＝復活の種になるため常に掃除する。
  // ストアがまだ無い場合（初回・旧バージョンから）だけ旧位置から読む（後で認証情報を開くと移行される）。
  useEffect(() => {
    ;(async () => {
      let found = false
      try {
        const info = await getAiEngineKeyInfo()
        if (info.storeExists) {
          localStorage.removeItem('sakura_api_key')
          localStorage.removeItem('sakura_api_key_enc')
          if (info.key) { setSakuraApiKey(info.key); found = true }
          return
        }
        const plain = localStorage.getItem('sakura_api_key')
        if (plain) {
          const enc = await window.electronAPI.secure.encrypt(plain)
          if (enc) {
            localStorage.setItem('sakura_api_key_enc', enc)
            localStorage.removeItem('sakura_api_key')
          }
          setSakuraApiKey(plain)
          found = true
          return
        }
        const enc = localStorage.getItem('sakura_api_key_enc')
        if (enc) {
          const dec = await window.electronAPI.secure.decrypt(enc)
          if (dec) { setSakuraApiKey(dec); found = true }
        }
      } catch { /* 読み込み失敗時はキー未設定として扱う */ }
      finally {
        // キー未設定かつ未オンボーディングなら初回案内を表示
        if (!found && !localStorage.getItem('sakura_onboarded')) {
          setShowOnboarding(true)
        }
      }
    })()
  }, [])

  const switchMode = (m: AppMode) => {
    setMode(m)
    localStorage.setItem('sakura_mode', m)
  }

  const switchTheme = (t: Theme) => {
    setTheme(t)
    localStorage.setItem('sakura_theme', t)
  }

  const setApiKey = useCallback(async (key: string) => {
    setSakuraApiKey(key)
    try {
      // C-1修正: キーが空（＝ユーザーが削除して保存）のときは旧位置の複製も必ず消す。
      // 残すと次回起動時に「削除したはずのキーが復活する」原因になる。
      if (!key.trim()) {
        localStorage.removeItem('sakura_api_key')
        localStorage.removeItem('sakura_api_key_enc')
        return
      }
      const enc = await window.electronAPI.secure.encrypt(key)
      if (enc) {
        localStorage.setItem('sakura_api_key_enc', enc)
        localStorage.removeItem('sakura_api_key')
      } else {
        // 暗号化が使えない環境ではフォールバック（従来通り）
        localStorage.setItem('sakura_api_key', key)
      }
    } catch {
      localStorage.setItem('sakura_api_key', key)
    }
  }, [])

  const openFile = useCallback(async (filePath: string) => {
    const existing = openFiles.find(f => f.path === filePath)
    if (existing) { setActiveFile(filePath); return }
    const file = await loadOpenFile(filePath)
    setOpenFiles(prev => [...prev, file])
    setActiveFile(filePath)
  }, [openFiles])

  // ── 自分で編集したときの履歴（🕘）────────────────────────────────────────────
  // AIの変更だけでなく、エディタで自分が書き換えた内容も「前の状態に戻す」の対象にする
  // （2026-08-05 の利用者要望。これが無いと、時点復元のときに自分の編集だけが退避されず消える）。
  // オートセーブが1.5秒ごとに走るため1回ずつ履歴に積むと一覧が埋まる。一定時間内の手動保存は
  // 同じスナップショットにまとめる（同一ファイルの2回目以降は退避しない＝「編集を始める前」が残る）。
  // 5分間は同じ時点にまとめる（manualSnapshot.ts）。外で書き換わったファイルを「自分の編集を保存する」で上書きするときは、
  // 先にこの印を空にして、外の版を新しい時点に残す。
  const manualSnapshotRef = useRef<ManualSnapshotGroup | null>(null)
  const snapshotBeforeManualSave = useCallback((filePath: string, content: string) =>
    snapshotBeforeManualSaveOf(
      manualSnapshotRef,
      { currentDir, now: Date.now, snapshot: (dir, id, rel, c, label) => window.electronAPI.backup.snapshotBeforeWrite(dir, id, rel, c, label) },
      filePath, content),
  [currentDir])

  // 保存の処理が見る口（最新のタブの一覧・一覧の更新・退避）。書く入口（自動保存・⌘S・プレビュー前・「保存して終了」「保存してウィンドウを閉じる」）と帯の操作は、すべてこれを通る
  const saveDeps = useMemo(
    () => ({ getFiles: () => openFilesRef.current, updateFiles: setOpenFiles, beforeWrite: snapshotBeforeManualSave }),
    [snapshotBeforeManualSave, setOpenFiles])

  // 保存は、タブが覚えている基準（diskContent）を main に渡し、外で変わっていれば書かない（印を立てる）
  const saveFile = useCallback((filePath: string, content: string) => saveTab(saveDeps, filePath, content), [saveDeps])

  // 帯の操作。外で書き換わったファイルを自分の編集で上書きするときは、外の版を新しい時点に残してから書く
  const keepMine = useCallback((filePath: string) =>
    keepMyEdit({ ...saveDeps, resetSnapshotGroup: () => { manualSnapshotRef.current = null } }, filePath), [saveDeps])
  const recreateFile = useCallback((filePath: string) => recreateTab(saveDeps, filePath), [saveDeps])
  const reloadFromDisk = useCallback((filePath: string) => reloadTabFromDisk(saveDeps, filePath), [saveDeps])

  const updateFileContent = useCallback((filePath: string, content: string) => {
    setOpenFiles(prev => prev.map(f => f.path === filePath ? { ...f, content, isDirty: true } : f))
  }, [])

  const closeFile = useCallback((filePath: string) => {
    setOpenFiles(prev => {
      const next = prev.filter(f => f.path !== filePath)
      if (activeFile === filePath) setActiveFile(next[next.length - 1]?.path ?? null)
      return next
    })
  }, [activeFile])

  // AIが生成したファイルをプロジェクトに適用（保存→エディタで開く→ツリー更新）
  //
  // root: 書き込む根（省略時は currentDir にフォールバック）。
  // ── なぜ root を受け取るか（2026-08-27 発見の不具合）─────────────────────
  // ChatPanel は AI の読み書きの根として writeRoot（public/ があればその中）を
  // 別に持っている。ここが currentDir 決め打ちだと、public/ を持つプロジェクトで
  // 「AIが書いたファイルが public/ の外（プロジェクト直下）へ出る」——退避（🕘）の
  // 記録は public/ 前提で作られるので「元に戻す」も効かなくなる。
  //
  // opts.openProjectDir: チャットモード（ChatApp）専用の経路（2026-09-04・掟11）。
  // ChatApp は保存のたび、会話専用の新規プロジェクト（root の親）を openProjectDir として渡す。
  // それが今の currentDir と違うプロジェクトなら、書き込みはそのまま root 基準で行いつつ、
  // 未保存の編集（isDirty）が無いときだけそのプロジェクトへ画面ごと切り替える。ChatPanel 等の
  // 従来経路（opts 無し）はこの分岐を一切通らない＝これまでどおり。
  const applyAiFile = useCallback(async (
    relPath: string, content: string, root?: string | null, opts?: { openProjectDir?: string },
  ) => {
    let base = root ?? currentDir
    if (!base) {
      base = await window.electronAPI.fs.pickDirectory()
      if (!base) throw new Error('保存先のフォルダが選択されていません')
      closeProjectScreens()
      setCurrentDir(base)
    }
    const clean = cleanAiRelPath(relPath) // 一元定義（shared/publishRoot.ts・掟10）
    const full = `${base}/${clean}`
    // AIが書き換えた後の手動編集は、別の履歴として積む（同じグループに入れると
    // 「AIの成果物」が退避されないまま自分の編集で上書きされ、戻せなくなる）
    manualSnapshotRef.current = null
    // 利用者が押した「反映」の書き込みなので、基準では確かめない（見て選んだ内容をそのまま書く）。書いたあとは基準を進める
    await window.electronAPI.fs.writeFile(full, content)
    setTreeRefresh(n => n + 1)

    const switchTarget = opts?.openProjectDir && opts.openProjectDir !== currentDir ? opts.openProjectDir : null
    if (switchTarget) {
      // 未保存の編集があるプロジェクトを見ている間は切り替えない（利用者の編集を落とさない・掟11）。
      // 書き込みとツリー更新だけ行い、エディタ・activeFile には触れない。
      if (openFiles.some(f => f.isDirty)) return
      pendingOpenAfterSwitchRef.current = { dir: switchTarget, full }
      closeProjectScreens()
      setCurrentDir(switchTarget)
      return
    }

    // エディタで開く / 既に開いていれば内容と基準を更新
    setOpenFiles(prev => afterAiWrite(prev, full, content))
    setActiveFile(full)
  }, [currentDir, openFiles, setOpenFiles, closeProjectScreens])

  // AIがmainプロセス側（B'-3d-2b・チャットの main 直実行）で書いたファイルを、エディタへ反映する。
  //
  // ── applyAiFile と何が違うか ─────────────────────────────────────────
  // applyAiFile は「保存も表示も renderer が行う」経路（手元にある content をそのまま使う）。
  // こちらは main の io.applyFile が既にディスクへ保存し終えたあとの通知（ChatEvent
  // 'aiFileWritten'）を受けて、**表示だけ**を行う。手元に content が無いため、必ずディスクから
  // 読み直す（loadOpenFile。applyRestoreResult と同じ作法）。
  //
  // 掟11（環境の独立）: このイベントは「いま見ているプロジェクトの分だけ」開く。呼び出し側
  // （ChatPanel）が projectDir の一致を確認してから呼ぶので、ここでは常に「いま見ている分」として扱う。
  const showAiFileInEditor = useCallback(async (full: string) => {
    // AIが書き換えた後の手動編集は、別の履歴として積む（applyAiFile と同じ理由）
    manualSnapshotRef.current = null
    setTreeRefresh(n => n + 1)
    try {
      const file = await loadOpenFile(full)
      setOpenFiles(prev => upsertLoaded(prev, file))
      setActiveFile(full)
    } catch { /* 直後に消える等で読めなくても、開いていなければ実害は無い */ }
  }, [setOpenFiles])

  // 「🕘 履歴」からの復元結果をエディタ・ツリーへ反映する。
  // 復元されたタブはディスクから読み直し（isDirty:false ＝ オートセーブが古い内容で上書きしないように）、
  // 削除されたファイルのタブは閉じる。ツリーは fs watcher でも更新されるが、即時反映のため明示更新する。
  const applyRestoreResult = useCallback(async (restoredRel: string[], deletedRel: string[]) => {
    if (!currentDir) return
    // 復元後・Claudeの書き込み後の手動編集は別の履歴として積む（applyAiFile と同じ理由）
    manualSnapshotRef.current = null
    const restoredAbs = new Set(restoredRel.map(r => `${currentDir}/${r}`))
    const deletedAbs = new Set(deletedRel.map(r => `${currentDir}/${r}`))
    const reloaded = await reloadOpenFiles(openFiles, restoredAbs)
    setOpenFiles(prev => applyReloaded(prev, deletedAbs, reloaded))
    // 閉じたタブがいま見ているタブなら選びを外す（未保存の編集があって残したタブは、そのまま）
    setActiveFile(prev => (prev && !openFilesRef.current.some(f => f.path === prev)) ? null : prev)
    setTreeRefresh(n => n + 1)
  }, [currentDir, openFiles, setOpenFiles])

  const activeFileObj = openFiles.find(f => f.path === activeFile) ?? null
  const anyDirty = openFiles.some(f => f.isDirty)

  // ── (3) 前回の状態を復元（マウント時に1回）。タブはプロジェクト（フォルダ）ごとに保存する ──
  const [restored, setRestored] = useState(false)
  // いま openFiles がどのプロジェクトのものか。切替中の誤保存を避けるために保持する。
  const loadedDirRef = useRef<string | null>(null)
  const tabsKey = (dir: string) => `sakura_tabs:${dir}`

  // AIチャット（ChatApp）が会話専用の新規プロジェクトへ保存した直後、そのプロジェクトへ
  // 切り替えてから開くファイルの退避（ChatPanel.tsx の pendingNewProjectRef と同じ
  // 「退避→setCurrentDir→再評価で消費」の作法）。applyAiFile が setCurrentDir する時点では
  // まだ currentDir は古いプロジェクトのままなので、下のプロジェクト切替 effect が
  // 新しい currentDir で走った最後に、dir が一致するときだけ消費する。
  const pendingOpenAfterSwitchRef = useRef<{ dir: string; full: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const dir = localStorage.getItem('sakura_current_dir')
        if (dir && !cancelled) setCurrentDir(dir)
        // プロジェクト別キーを優先。無ければ旧・共通キー（sakura_open_tabs）を移行用に読む。
        const raw = (dir ? localStorage.getItem(tabsKey(dir)) : null) ?? localStorage.getItem('sakura_open_tabs')
        if (raw) {
          const { paths, active } = JSON.parse(raw) as { paths: string[]; active: string | null }
          const files = await loadOpenFiles(paths ?? [])
          if (!cancelled && files.length) {
            setOpenFiles(files)
            setActiveFile(files.some(f => f.path === active) ? active : files[files.length - 1].path)
          }
        }
        loadedDirRef.current = dir // 現在のタブはこの dir のもの
      } catch { /* 復元失敗は無視 */ }
      finally { if (!cancelled) setRestored(true) }
    })()
    return () => { cancelled = true }
  }, [])

  // 現在のフォルダを保存
  useEffect(() => {
    if (!restored) return
    if (currentDir) localStorage.setItem('sakura_current_dir', currentDir)
    else localStorage.removeItem('sakura_current_dir')
  }, [currentDir, restored])

  // プロジェクトを切り替えたら、そのプロジェクトのタブに入れ替える（他プロジェクトのタブは閉じる）。
  // 次に戻ってきたときは、そのプロジェクトで開いていたタブが復元される。
  useEffect(() => {
    if (!restored) return
    if (loadedDirRef.current === currentDir) return // 既に読込済み（初期復元・保存の再実行など）
    let cancelled = false
    ;(async () => {
      const raw = currentDir ? localStorage.getItem(tabsKey(currentDir)) : null
      const files: OpenFile[] = []
      let active: string | null = null
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { paths: string[]; active: string | null }
          active = parsed.active
          files.push(...await loadOpenFiles(parsed.paths ?? []))
        } catch { /* 壊れていたら空で開始 */ }
      }
      if (cancelled) return
      setOpenFiles(files)
      setActiveFile(files.some(f => f.path === active) ? active : (files.length ? files[files.length - 1].path : null))
      loadedDirRef.current = currentDir

      // AIチャット（ChatApp）が新規プロジェクトへ保存した直後の切替なら、退避しておいたファイルを
      // 開く（掟11・pendingNewProjectRef と同じ「退避→再評価で消費」の作法。dir が一致するときだけ）。
      const pending = pendingOpenAfterSwitchRef.current
      if (pending && pending.dir === currentDir) {
        pendingOpenAfterSwitchRef.current = null
        try {
          const file = await loadOpenFile(pending.full)
          if (!cancelled) {
            setOpenFiles(prev => upsertLoaded(prev, file))
            setActiveFile(file.path)
          }
        } catch { /* 直後に消える等で読めなくても、開いていなければ実害は無い */ }
      }
    })()
    return () => { cancelled = true }
  }, [currentDir, restored])

  // 開いているタブをプロジェクト別に保存（切替の途中＝新タブ読込前は保存しない）。
  useEffect(() => {
    if (!restored) return
    if (!currentDir || loadedDirRef.current !== currentDir) return
    localStorage.setItem(tabsKey(currentDir), JSON.stringify({
      paths: openFiles.map(f => f.path),
      active: activeFile,
    }))
  }, [openFiles, activeFile, currentDir, restored])

  // ── (2) オートセーブ（編集停止から1.5秒後に未保存を保存） ──
  const autosaveTimer = useRef<number | undefined>(undefined)
  // 保存を止めた印のあるタブは自動では書かない（利用者が帯で選ぶまで。同じ答えを周期ごとに繰り返さない）
  useEffect(() => {
    const dirty = autosaveTargets(openFiles)
    if (dirty.length === 0) return
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    autosaveTimer.current = window.setTimeout(() => {
      dirty.forEach(f => saveFile(f.path, f.content))
    }, 1500)
    return () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current) }
  }, [openFiles, saveFile])

  // ツリーでの削除・リネームをエディタのタブに反映（消えたファイルの自動再保存を防ぐ）
  useEffect(() => {
    const onDeleted = (e: Event) => {
      const p = (e as CustomEvent).detail as string
      setOpenFiles(prev => prev.filter(f => f.path !== p && !f.path.startsWith(p + '/')))
      setActiveFile(prev => (prev === p || prev?.startsWith(p + '/')) ? null : prev)
    }
    const onRenamed = (e: Event) => {
      const { from, to } = (e as CustomEvent).detail as { from: string; to: string }
      setOpenFiles(prev => prev.map(f => {
        if (f.path === from) return { ...f, path: to, name: to.split('/').pop() ?? to }
        if (f.path.startsWith(from + '/')) return { ...f, path: to + f.path.slice(from.length) }
        return f
      }))
      setActiveFile(prev => prev === from ? to : (prev?.startsWith(from + '/') ? to + prev.slice(from.length) : prev))
    }
    window.addEventListener('sakura:file-deleted', onDeleted)
    window.addEventListener('sakura:file-renamed', onRenamed)
    return () => {
      window.removeEventListener('sakura:file-deleted', onDeleted)
      window.removeEventListener('sakura:file-renamed', onRenamed)
    }
  }, [])

  // 絶対パスのファイルをエディタで開くイベント（サーバ操作モーダル等から利用）
  useEffect(() => {
    const onOpen = (e: Event) => {
      const p = (e as CustomEvent).detail as string
      // 前のプロジェクトのファイルを、切り替えた先のエディタへ開かない（🗄 の取得が切り替えのあとに返った場合など）
      if (typeof p === 'string' && p && isPathInProject(p, currentDirRef.current)) openFile(p)
    }
    window.addEventListener('sakura:open-file', onOpen)
    return () => window.removeEventListener('sakura:open-file', onOpen)
  }, [openFile])

  // ── 未保存状態をメインへ通知（終了・ウィンドウを閉じるときの未保存の確認に使う。closeGuard.ts） ──
  useEffect(() => {
    window.electronAPI.win.setDirty(anyDirty)
  }, [anyDirty])

  // ── 「保存して終了」「保存してウィンドウを閉じる」を選んだとき：全部保存してから、選んだ道（終了・ウィンドウを閉じる）を続ける ──
  // 書くのは saveFile と同じ道（基準つき・退避つき）。外で変わった・消えた・読めないファイルがあれば、続けずに知らせる（題は道で言い分ける）
  const { confirm: askUser, element: confirmElement } = useConfirm()

  // プロジェクトを切り替える入口（サイドバー・公開したもの一覧・新規作成）は、すべてここを通る。
  // 切り替えるとタブはまるごと入れ替わり、画面の中だけにある編集（保存を止めたタブのもの）は消える。
  // 先に保存し、保存できなかったものがあれば捨ててよいか確かめる。断られたら切り替えない。開いていたプロジェクトを消したとき（null）は確かめない
  // 切り替えたら【公開】・💾・🗄・🕘 を閉じる（projectSwitch.ts）
  // タブをまるごと手放す前の口（保存 → 確認）。フォルダの整理（ChatPanel）も同じ口を通る
  const leaveProject = useCallback(
    (action: LeaveAction = 'switch') => saveBeforeLeave({ ...saveDeps, confirmDiscard: unsaved => askUser(leaveUnsavedNotice(unsaved, action)) }),
    [saveDeps, askUser])

  const changeDir = useCallback((dir: string | null): Promise<boolean> =>
    switchProjectDir(currentDir, dir, { leave: () => leaveProject(), closeScreens: closeProjectScreens, setDir: setCurrentDir }),
  [currentDir, leaveProject, closeProjectScreens])

  useEffect(() => {
    return window.electronAPI.win.onSaveAll(route => {
      void saveAllAndQuit({
        ...saveDeps,
        notifyUnsaved: unsaved => {
          const notice = quitBlockedNotice(unsaved, route)
          void askUser(notice).then(show => { if (show) { setMode('ide'); setActiveFile(unsaved[0].path) } })
        },
        quit: () => window.electronAPI.win.quitAfterSave(),
      })
    })
  }, [saveDeps, askUser])

  return (
    <div className={`${theme === 'light' ? 'theme-light' : ''} flex flex-col h-screen bg-base text-ink overflow-hidden`}>
      <TitleBar
        mode={mode}
        onSwitchMode={switchMode}
        theme={theme}
        onSwitchTheme={switchTheme}
        hasProject={!!currentDir}
        showChat={showChat}
        showTerminal={showTerminal}
        onToggleChat={() => setShowChat(v => !v)}
        onToggleTerminal={() => setShowTerminal(v => !v)}
        onOpenSettings={() => setShowSettings(true)}
        onPublish={() => {
          if (!currentDir) return // 押せない状態（TitleBar で disabled）。念のための守り
          setShowPublish(true)
        }}
        onOpenKnowledge={() => setShowKnowledge(true)}
        onOpenGithubSave={() => {
          if (!currentDir) return // 押せない状態（TitleBar で disabled）。念のための守り
          setShowGithubSave(true)
        }}
        onOpenHistory={() => {
          if (!currentDir) return // 押せない状態（TitleBar で disabled）。念のための守り
          setShowHistory(true)
        }}
        version={version}
      />
      <OfflineBanner />

      {/* 作る → 試す → 公開 のワークフローバー（IDEモードでプロジェクトを開いている時） */}
      {mode === 'ide' && currentDir && (
        <WorkflowBar
          projectDir={currentDir}
          refreshKey={treeRefresh}
          meta={projectMeta}
          onFocusChat={focusChat}
          onRunCmd={runInTerminal}
          serverLostGen={serverLostGen}
          onStopCmd={stopInTerminal}
          terminalShown={showTerminal}
          onOpenPublish={() => setShowPublish(true)}
          onChangeTarget={changeTarget}
          onOpenServer={() => setShowServer(true)}
        />
      )}

      <div className="flex-1 overflow-hidden">
        {/* ⚠️ ChatApp は**アンマウントせず隠す**（2026-08-29 実機で発覚。応急処置）。
            会話の保存先は B'-3e-a で main（convStore.ts・appSessionsStore.ts）へ移ったが、
            AIのターン（送信ループ）自体はまだ renderer（useAiChat.ts）の中で走っている
            （toolsProjectDir=null のまま・ターンの main 直結は B'-3e-b）。IDE モードへの
            切替でアンマウントすると、走っているターンの返事の行き先（React state）が消え、
            画面上は返事が失われて見える（保存自体は main 側に届いていれば失われない）。
            この隠す化は害が無いのでそのまま残す（撤去は B'-3e-b 後の任意の後片づけ）。 */}
        <div className={mode === 'chat' ? 'h-full fade-in bg-base' : 'hidden'}>
          <ErrorBoundary scope="region">
            <ChatApp apiKey={sakuraApiKey} onSetApiKey={setApiKey} onOpenCredentials={() => setShowCredentials(true)} onApplyFile={applyAiFile} visible={mode === 'chat'} />
          </ErrorBoundary>
        </div>
        {mode === 'ide' && (
          <Group
            orientation="horizontal"
            id="sakura-ide-h"
            defaultLayout={loadLayout('sakura-ide-h')}
            onLayoutChanged={l => saveLayout('sakura-ide-h', l)}
            className="h-full fade-in flex relative"
            /* ── どこに落としても受け取る（2026-08-19 Ryosuke 指摘）──────────────
               これまで受け取れたのは「ファイル一覧」と「チャットの履歴」だけで、
               **エディタの上に落としても無反応**だった。落とせる場所が見た目で
               分からないので、画面全体で受ける。
               ファイル一覧の上に落としたときは、そちらの動き（プロジェクトへ取り込む）
               が優先される（Sidebar 側で止めている）。 */
            /* 表示の出し入れは useFileDrag が持つ（2026-08-19 実機）。
               ここで自前に持っていたときは、**窓の外へ出したときに消えず**、
               受け入れたままの見た目で操作できなくなった。 */
            onDragOver={e => {
              // 落とす先で結果が変わるのは**ファイル一覧だけ**。どこに居るかを見て文面を変える
              setOverTree(!!(e.target as HTMLElement | null)?.closest?.('[data-drop="tree"]'))
              windowDrag.onDragOver(e)
            }}
            onDragLeave={windowDrag.onDragLeave}
            onDrop={e => {
              if (!e.dataTransfer.files?.length) return
              e.preventDefault(); windowDrag.end()
              // ChatPanel が受け取って添付にする（同じ道を2つ持たない）
              window.dispatchEvent(new CustomEvent('sakura:attach-images', { detail: { files: e.dataTransfer.files } }))
            }}
          >
            {/* ── 案内はひとつだけ（2026-08-19 実機・Ryosuke 指摘）────────────────
                以前は「ファイル一覧」と「チャット」だけが受け口で、その2か所を
                桜色の枠で光らせていた。**いまは画面全体で受ける**ので、枠と
                全体の案内が二重に出て「以前の名残」に見えていた。
                出すのはこの1つにし、**ファイル一覧の上だけ文面を変える**
                （そこだけ結果が違う＝プロジェクトへ取り込む）。 */}
            {windowDrag.over && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-base/60 pointer-events-none">
                <span className="text-sm font-semibold text-sakura bg-surface border border-sakura rounded-xl px-4 py-2">
                  {overTree
                    ? 'ここにドロップすると、プロジェクトに取り込みます'
                    : 'ここにドロップすると、チャットに添付します'}
                </span>
              </div>
            )}
            {/* Sidebar */}
            <Panel id="sidebar" defaultSize="18%" minSize="12%" maxSize="32%">
              <div className="h-full bg-surface">
                <ErrorBoundary scope="region">
                <Sidebar
                  currentDir={currentDir}
                  onSetDir={changeDir}
                  onOpenFile={openFile}
                  onNewProject={() => setShowNewProject(true)}
                  onOpenHistory={() => setShowHistory(true)}
                  onOpenPublishedList={openPublishedList}
                  onOpenCost={openCost}
                  refreshKey={treeRefresh}
                />
                </ErrorBoundary>
              </div>
            </Panel>

            <Separator className="sep sep-v" />

            {/* Editor + Terminal */}
            <Panel id="center" minSize="30%">
              <Group
                orientation="vertical"
                id="sakura-ide-v"
                defaultLayout={loadLayout('sakura-ide-v')}
                onLayoutChanged={l => saveLayout('sakura-ide-v', l)}
                className="h-full flex flex-col"
              >
                <Panel id="editor" minSize="20%">
                  <ErrorBoundary scope="region">
                  <Suspense fallback={<div className="h-full w-full flex items-center justify-center bg-surface text-ink-muted text-sm">エディタを読み込み中…</div>}>
                    <EditorPanel
                      openFiles={openFiles}
                      activeFile={activeFile}
                      onSetActive={setActiveFile}
                      onClose={closeFile}
                      onSave={saveFile}
                      onReloadFromDisk={reloadFromDisk}
                      onKeepMine={keepMine}
                      onRecreate={recreateFile}
                      onContentChange={updateFileContent}
                      apiKey={sakuraApiKey}
                      theme={theme}
                    />
                  </Suspense>
                  </ErrorBoundary>
                </Panel>
                {showTerminal && (
                  <>
                    <Separator className="sep sep-h" />
                    <Panel id="terminal" defaultSize="28%" minSize="8%" maxSize="70%">
                      <ErrorBoundary scope="region">
                        <TerminalPanel key={termGen} theme={theme} cwd={termDir ?? currentDir} exec={termExec} onExecHandled={markExecHandled} onRestart={restartTerminal} onStop={stopInTerminal} onServerLost={onServerLost} />
                      </ErrorBoundary>
                    </Panel>
                  </>
                )}
              </Group>
            </Panel>

            {/* Chat panel */}
            {showChat && (
              <>
                <Separator className="sep sep-v" />
                <Panel id="chat" defaultSize="24%" minSize="16%" maxSize="45%">
                  <div className="h-full bg-surface">
                    <ErrorBoundary scope="region">
                    <ChatPanel apiKey={sakuraApiKey} onSetApiKey={setApiKey} activeFile={activeFileObj} projectDir={currentDir} onBeforeProjectFilesMove={() => leaveProject('organize')} onOpenCredentials={() => setShowCredentials(true)} onApplyFile={applyAiFile} onAiFileWritten={showAiFileInEditor} onExternalFilesChanged={rels => { void applyRestoreResult(rels, []) }}
                      onProjectFilesMoved={() => {
                        // フォルダの整理でファイルが動いた。開いているタブは古い場所を
                        // 指したままなので、**保存で元の場所に復活させないよう全部閉じる**
                        // （2026-07-11 の stale tab 事故と同じ形を避ける）。
                        setOpenFiles([])
                        setActiveFile(null)
                        // **プロジェクトの形が変わった。** ファイル一覧だけでなく、
                        // 各画面が持っている「根」も取り直させる（treeRefresh を合図に使う）。
                        // これを忘れると、移行後も古い場所を見たままになる
                        //（2026-08-20 実機: 「試す」が実行方法を見つけられなくなった）。
                        setTreeRefresh(n => n + 1)
                      }} />
                    </ErrorBoundary>
                  </div>
                </Panel>
              </>
            )}
          </Group>
        )}
      </div>

      {mode === 'ide' && <StatusBar activeFile={activeFileObj} meta={projectMeta} apiKey={sakuraApiKey} projectDir={currentDir} />}

      {showSettings && <SettingsModal apiKey={sakuraApiKey} updateRequest={updateRequest} standardInstructionRequest={standardInstructionRequest} onClose={() => { setShowSettings(false); setUpdateRequest(0); setStandardInstructionRequest(0) }} onOpenCredentials={() => setShowCredentials(true)} />}

      {showPublish && currentDir && (
        <PublishModal projectDir={currentDir} apiKey={sakuraApiKey} onClose={() => setShowPublish(false)} onRun={runInTerminal} onOpenCredentials={() => setShowCredentials(true)} onOpenPublishedList={openPublishedList} />
      )}

      {/* 公開したもの一覧（プロジェクト未オープンでも開ける＝currentDir を条件にしない） */}
      {showPublishedList && (
        <PublishedListModal
          onClose={() => setShowPublishedList(false)}
          onOpenProject={dir => { void changeDir(dir) }}
          onOpenCost={openCost}
        />
      )}

      {/* 費用と上限（プロジェクト未オープンでも開ける＝currentDir を条件にしない） */}
      {showCost && (
        <CostModal
          onClose={() => setShowCost(false)}
        />
      )}

      {currentDir && (
        <ServerFilesModal
          key={currentDir}
          open={showServer}
          onClose={() => setShowServer(false)}
          projectDir={currentDir}
          meta={projectMeta}
        />
      )}

      {showCredentials && (
        <CredentialsModal
          apiKey={sakuraApiKey}
          onSetApiKey={setApiKey}
          onClose={() => setShowCredentials(false)}
        />
      )}

      {showKnowledge && (
        <KnowledgeModal
          apiKey={sakuraApiKey}
          projectDir={currentDir}
          onClose={() => setShowKnowledge(false)}
          onOpenCredentials={() => { setShowKnowledge(false); setShowCredentials(true) }}
        />
      )}

      {showHistory && currentDir && (
        <HistoryModal
          projectDir={currentDir}
          onClose={() => setShowHistory(false)}
          onRestored={applyRestoreResult}
        />
      )}

      {showGithubSave && currentDir && (
        <GithubSaveModal
          projectDir={currentDir}
          onClose={() => setShowGithubSave(false)}
          onOpenCredentials={() => { setShowGithubSave(false); setShowCredentials(true) }}
        />
      )}

      {showOnboarding && (
        <OnboardingModal
          onSetApiKey={setApiKey}
          onClose={() => { localStorage.setItem('sakura_onboarded', '1'); setShowOnboarding(false) }}
          onCreateProject={() => { localStorage.setItem('sakura_onboarded', '1'); setShowOnboarding(false); setShowNewProject(true) }}
          onOpenCredentials={() => { localStorage.setItem('sakura_onboarded', '1'); setShowOnboarding(false); setShowCredentials(true) }}
        />
      )}

      {showNewProject && (
        <NewProjectModal
          apiKey={sakuraApiKey}
          onClose={() => setShowNewProject(false)}
          onOpenCredentials={() => { setShowNewProject(false); setShowCredentials(true) }}
          onCreated={async (root, openRelPath) => {
            setShowNewProject(false)
            setMode('ide')
            localStorage.setItem('sakura_mode', 'ide')
            if (!(await changeDir(root))) return // 未保存の編集を捨てないために断られたら、新しいプロジェクトは開かない（作ったものは残る）
            if (openRelPath) openFile(`${root}/${openRelPath}`)
          }}
        />
      )}

      {confirmElement}
    </div>
  )
}
