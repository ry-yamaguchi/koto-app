import { toolInstallConfirm, HOMEBREW_INSTALL_CONFIRM, RUNTIME_LABEL } from '../runtimeInstall'
import { useCallback, useEffect, useRef, useState } from 'react'
import { planRun } from '../runPlan'
import { buildRunCommand } from '../runCommand'
import { UNSAFE_PATH_TEXT, STOP_SETTLE_MS } from '../termSend'
import { TARGET_PROFILES, getTargetProfile, isAvailableTarget, TargetId } from '../targetProfiles'
import { resolvePublishRoot } from '../publishRootRenderer'
import { useConfirm } from '../useConfirm'
import { hintLeftOf } from '../hintLeft'
import type { TermExecOutcome } from '../termExec'
import { SERVER_BUTTON_LABEL, SERVER_BUTTON_TITLE } from '../../shared/serverEdit'
import { webHrefOf } from '../../shared/webUrl'

export interface ProjectMeta {
  name?: string
  description?: string
  target?: string
  publish?: {
    account?: string
    host?: string
    registry?: string
    appName?: string
    url?: string
    lastPublishedAt?: string // ISO string
  }
}

interface Props {
  projectDir: string
  /** プロジェクトの形が変わった合図（移行など）。上がったら根を取り直す。 */
  refreshKey?: number
  meta: ProjectMeta | null
  onFocusChat: () => void        // focus the AI chat input
  onRunCmd: (cmd: string, cdTo: string | null, opts?: { server?: boolean }) => Promise<TermExecOutcome> // run a shell command in the IDE's terminal panel
  serverLostGen?: number         // 増えたら「⏹ サーバー停止」の印を下ろす（利用者の入力・別のコマンド・シェルの終了）
  onStopCmd: () => void          // send Ctrl+C to stop the running server
  terminalShown: boolean         // ターミナルが出ているか（隠すとシェルごと終わり、【試す】のサーバーも止まる）
  onOpenPublish: () => void      // open the publish modal
  onChangeTarget: (target: string) => void // change the publish target (公開先)
  onOpenServer: () => void       // open the server files (SSH) modal
}

// ISO 文字列を `M/D HH:mm 公開` 形式に整形する。失敗時は null を返す。
function formatPublishedAt(iso?: string): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const m = d.getMonth() + 1
  const day = d.getDate()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${m}/${day} ${hh}:${mm} 公開`
}

export default function WorkflowBar({ projectDir, refreshKey = 0, meta, onFocusChat, onRunCmd, onStopCmd, terminalShown, onOpenPublish, onChangeTarget, onOpenServer, serverLostGen }: Props) {
  // 公開先変更のドロップダウン開閉
  const [showTargetMenu, setShowTargetMenu] = useState(false)
  // 試す の検出中フラグ（ボタン無効化に使用）
  const [running, setRunning] = useState(false)
  // 試すで起動したサーバーが実行中かどうか（停止ボタンの表示に使用）
  const [serverRunning, setServerRunningState] = useState(false)
  // ensureRuntimeThenRun は await のあとで読むので、押したときの閉包でなく最新の値を見る。
  // ref は setter が state と一緒に書く（描画の中で写さない。古い state の描画が、下ろした印を真へ書き戻すのを防ぐ）
  const serverRunningRef = useRef(false)
  const setServerRunning = useCallback((v: boolean) => { serverRunningRef.current = v; setServerRunningState(v) }, [])
  // 【試す】のコマンドを送る前（入力待ちを確かめている間）。この間は停止ボタンを出さない（Ctrl+C が別のコマンドへ届くため）
  const [runPending, setRunPending] = useState(false)
  // 実行方法が見つからなかった時のインラインヒント表示フラグ
  const [showHint, setShowHint] = useState(false)
  // 試すの疎通確認がタイムアウトした時のインラインヒント表示フラグ（showHint と同じ8秒自動消去の作法・別枠）
  const [showPortHint, setShowPortHint] = useState(false)
  // フォルダの名前に使えない文字があって実行しなかったときの案内（8秒で自動消去）
  const [showUnsafeHint, setShowUnsafeHint] = useState(false)
  const unsafeHintTimer = useRef<number | null>(null)
  // 実行に必要なランタイムが見つからない時の導入パネル（runtime と Homebrew の有無）
  const [missingRuntime, setMissingRuntime] = useState<{ runtime: 'php' | 'node' | 'python3'; hasBrew: boolean } | null>(null)
  // インストール系の確認（判断9・2026-09-11）: window.confirm → ConfirmModal（Koto 様式）。
  const { confirm, element: confirmElement } = useConfirm()
  // ヒント自動消去用タイマー
  const hintTimer = useRef<number | null>(null)
  // 疎通確認タイムアウトヒント自動消去用タイマー
  const portHintTimer = useRef<number | null>(null)
  // バー全体の参照（外側クリック判定用）
  const containerRef = useRef<HTMLDivElement | null>(null)
  // 試すの疎通確認のポーリングを打ち切るフラグ（プロジェクト切替・アンマウントで真にする。下の effect 参照）
  const pollCancelledRef = useRef(false)
  // 案内の吹き出しの左端（ファイル一覧の切り替えボタンを隠さない位置。開くときに1回測る）
  const [hintLeft, setHintLeft] = useState(12)
  function measureHintLeft() {
    const bar = containerRef.current
    if (!bar) return
    const side = document.querySelector('[data-sidebar-root]')
    setHintLeft(hintLeftOf(bar.getBoundingClientRect(), side ? side.getBoundingClientRect() : null))
  }

  // ヒントを表示し、8秒後に自動で消すタイマーをセット
  function openHint() {
    measureHintLeft()
    setShowHint(true)
    if (hintTimer.current !== null) {
      window.clearTimeout(hintTimer.current)
    }
    hintTimer.current = window.setTimeout(() => {
      setShowHint(false)
      hintTimer.current = null
    }, 8000)
  }

  function closeHint() {
    setShowHint(false)
    if (hintTimer.current !== null) {
      window.clearTimeout(hintTimer.current)
      hintTimer.current = null
    }
  }

  // 試すの疎通確認タイムアウト用ヒント。openHint/closeHint と同じ作法（8秒で自動消去）
  function openPortHint() {
    measureHintLeft()
    setShowPortHint(true)
    if (portHintTimer.current !== null) {
      window.clearTimeout(portHintTimer.current)
    }
    portHintTimer.current = window.setTimeout(() => {
      setShowPortHint(false)
      portHintTimer.current = null
    }, 8000)
  }

  function openUnsafeHint() {
    measureHintLeft()
    setShowUnsafeHint(true)
    if (unsafeHintTimer.current !== null) window.clearTimeout(unsafeHintTimer.current)
    unsafeHintTimer.current = window.setTimeout(() => {
      setShowUnsafeHint(false)
      unsafeHintTimer.current = null
    }, 8000)
  }

  function closeUnsafeHint() {
    setShowUnsafeHint(false)
    if (unsafeHintTimer.current !== null) {
      window.clearTimeout(unsafeHintTimer.current)
      unsafeHintTimer.current = null
    }
  }

  function closePortHint() {
    setShowPortHint(false)
    if (portHintTimer.current !== null) {
      window.clearTimeout(portHintTimer.current)
      portHintTimer.current = null
    }
  }

  // ヒント・ランタイム導入パネル表示中に外側をクリックしたら閉じる
  useEffect(() => {
    if (!showHint && !missingRuntime && !showPortHint && !showUnsafeHint) return
    function onDocClick(e: MouseEvent) {
      if (containerRef.current && e.target instanceof Node && !containerRef.current.contains(e.target)) {
        closeHint()
        closePortHint()
        closeUnsafeHint()
        setMissingRuntime(null)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [showHint, missingRuntime, showPortHint, showUnsafeHint])

  // プロジェクトが切り替わったらサーバー実行中フラグをリセット
  const runSeqRef = useRef(0)
  useEffect(() => { setServerRunning(false); setRunPending(false); runSeqRef.current++ }, [projectDir])
  // ターミナルを隠すとシェルごと終わる（pty を destroy）ので、【試す】のサーバーも止まる。「⏹ サーバー停止」を出したままにしない。
  // 出し直しても前のコマンドはもう流れない（src/renderer/termExec.ts）。隠れているときに【試す】を押した回は、同じ描画でターミナルが出るので戻さない
  useEffect(() => { if (!terminalShown) setServerRunning(false) }, [terminalShown])
  // 利用者の Return・Ctrl+C・Ctrl+D、Koto の別のコマンドの送り、シェルの終了で、印を下ろす（前面が【試す】のサーバーでなくなったかもしれない）
  useEffect(() => { setServerRunning(false) }, [serverLostGen])

  // 試すの疎通確認のポーリング中断フラグ。プロジェクトが切り替わる・アンマウントされる直前の
  // クリーンアップで真にし、進行中のポーリングを止める（root effect と同じ cancelled の作法）。
  useEffect(() => {
    pollCancelledRef.current = false
    return () => { pollCancelledRef.current = true }
  }, [projectDir])

  // プロジェクトが替わったら、案内の吹き出しを閉じる（時計も止める）
  useEffect(() => {
    closeHint()
    closePortHint()
    closeUnsafeHint()
    setMissingRuntime(null)
  }, [projectDir])

  // 「試す」で動かすのは**実際に公開されるもの**（`public/`。無ければ直下）。
  // ここがずれると「試すと動くのに、公開すると別の中身」になる（2026-08-20）。
  const [root, setRoot] = useState<string>(projectDir)
  useEffect(() => {
    let cancelled = false
    if (!projectDir) { setRoot(''); return }
    void resolvePublishRoot(projectDir).then(r => { if (!cancelled) setRoot(r || projectDir) })
    return () => { cancelled = true }
  }, [projectDir, refreshKey])

  // アンマウント時にタイマーを掃除
  useEffect(() => {
    return () => {
      if (hintTimer.current !== null) {
        window.clearTimeout(hintTimer.current)
      }
      if (portHintTimer.current !== null) {
        window.clearTimeout(portHintTimer.current)
      }
      if (unsafeHintTimer.current !== null) {
        window.clearTimeout(unsafeHintTimer.current)
      }
    }
  }, [])

  // 試すの疎通確認: ポートが開通するまで500ms間隔・最大40回（20秒。npm install の時間を見込む）ポーリングし、
  // 開通したらブラウザを開く。開通しないまま終わればインラインで案内する
  // （2026-09-01 実機・helmet 欠けでサーバーが即クラッシュし、旧実装の固定1.5秒待ちでは
  // 「接続が拒否されました」だけが見えていた）。
  // serverRunning は戻さない——タイムアウトしても npm install 自体は進行中かもしれないため、
  // ⏹停止ボタンは出したままにする。
  async function waitForPortThenOpen(openUrl: string) {
    const port = Number(new URL(openUrl).port)
    const api = window.electronAPI
    for (let i = 0; i < 40; i++) {
      if (pollCancelledRef.current) return // プロジェクト切替・アンマウントで打ち切り
      if (await api.shell.portOpen(port)) {
        window.open(openUrl)
        return
      }
      await new Promise(r => setTimeout(r, 500))
    }
    if (!pollCancelledRef.current) openPortHint()
  }

  // 実行に必要なランタイムが無ければ導入パネルを出し、あれば cmd を実行する。
  // seq は【試す】を押したときの世代（handleRun が頭で控えた値）。ここで控え直すと、handleRun の await（ensureLayer・planRun）の間の切り替えを見逃す
  async function ensureRuntimeThenRun(runtime: 'php' | 'node' | 'python3', cmd: string, openUrl: string | undefined, seq: number) {
    const api = window.electronAPI
    // プロジェクトが替わると runSeqRef が増える（上の effect）ので、await のあとに違えば吹き出しを開かない（P-182）
    const found = await api.shell.which(runtime)
    if (!found) {
      // ランタイムが無い → コマンドは実行せず、導入パネルを表示
      const brew = await api.shell.which('brew')
      if (runSeqRef.current !== seq) return
      measureHintLeft()
      setMissingRuntime({ runtime, hasBrew: !!brew })
      return
    }
    // 既に前回のサーバーが動いていれば先に停止（ポート使用中エラー回避）
    if (serverRunningRef.current) { setServerRunning(false); onStopCmd(); await new Promise(r => setTimeout(r, STOP_SETTLE_MS)) }
    setServerRunning(false)
    setRunPending(true)
    const run = ++runSeqRef.current
    void onRunCmd(cmd, root, { server: true }).then(outcome => {
      if (runSeqRef.current !== run) return
      setRunPending(false)
      if (outcome !== 'sent') { setServerRunning(false); return }
      setServerRunning(true)
      if (openUrl) void waitForPortThenOpen(openUrl)
    })
  }

  // 試す: ファイルの実体から実行方法を決める。判定の本体は runPlan.ts の planRun（純粋・テスト対象）。
  //
  // ── 2026-09-01（Ryosuke の調査依頼）: 判定順を「サーバー優先」へ反転した ─────────
  // 従来はここに静的優先（index.html → … → server.js）の判定が埋め込まれており、
  // server.js＋index.html を持つ Node アプリ（AppRun 向け kickoff の標準形）で
  // サーバーを起動せず file:// で index.html を開いてしまっていた。理由と新しい順序は
  // runPlan.ts の冒頭コメントを参照。コマンドの文字列・ensureRuntimeThenRun の呼び方は
  // 従来と同一（順序と package.json の scripts.start 条件だけが変わった）。
  //
  // ── 2026-09-01（同日・実機の追加調査）: needsInstall で npm install を前置 ──────
  // 実機の ScheduleAPP（server.js・package.json に express+helmet）で試したところ、
  // node_modules に helmet が欠けており node server.js が即クラッシュしていた。
  // needsInstall のときは `npm install &&` を前置してから起動する（判定は runPlan.ts）。
  async function handleRun() {
    if (running) return
    setRunning(true)
    const seq = runSeqRef.current // プロジェクトが替わったら前の回の吹き出しを開かない（P-182）
    closeHint()
    closePortHint()
    closeUnsafeHint()
    setMissingRuntime(null)
    try {
      const api = window.electronAPI
      // **走らせる直前に koto-data を置く**（2026-09-23 検分）。
      // AI への指示（aiContext.ts の DATA_RULE）は「Koto が用意します」と約束している。
      // ところが以前の入口は 公開 の「保存場所を用意する」と「AIに書き直してもらう」
      // の2つだけで、いちばん通る道（作る → すぐ 試す）では1つも置かれなかった。
      // AI は指示どおり require('./koto-data.cjs') を書くので、ここを通さないと
      // `Cannot find module './koto-data.cjs'` でアプリが起動しない。
      // **既にあれば触らないので、何度押しても安全。**
      try { await api.storage.ensureLayer(projectDir) } catch { /* 置けなくても試すのは続ける */ }
      const join = (p: string) => `${root}/${p}`
      const plan = await planRun({
        exists: (rel) => api.fs.exists(join(rel)),
        readFile: (rel) => api.fs.readFile(join(rel)),
      })
      switch (plan.kind) {
        case 'node-server':
        case 'python':
        case 'npm-start':
        case 'php': {
          const cmd = buildRunCommand(plan, root)
          if (cmd === null) { if (runSeqRef.current === seq) openUnsafeHint(); return }
          // node の開く先は疎通確認と同じ 127.0.0.1（2026-09-01 実機: サーバーが IPv4（0.0.0.0）のみで
          // 待ち受けていると、ブラウザの localhost は ::1（IPv6）を先に試して「接続が拒否されました」になることがある。
          // 確認した先と開く先を一致させる）。php のバインドも開く先も 127.0.0.1（コマンドは runCommand.ts）。
          // python はポートが様々なのでブラウザは自動で開かない
          if (plan.kind === 'node-server') await ensureRuntimeThenRun('node', cmd, 'http://127.0.0.1:8080', seq)
          else if (plan.kind === 'python') await ensureRuntimeThenRun('python3', cmd, undefined, seq)
          else if (plan.kind === 'npm-start') await ensureRuntimeThenRun('node', cmd, undefined, seq)
          else await ensureRuntimeThenRun('php', cmd, 'http://127.0.0.1:8000', seq)
          return
        }
        case 'open':
          await api.shell.openPath(join(plan.rel))
          return
        case 'none':
          if (runSeqRef.current === seq) openHint()
      }
    } finally {
      setRunning(false)
    }
  }

  // 公開先メニュー表示中に外側をクリックしたら閉じる
  useEffect(() => {
    if (!showTargetMenu) return
    function onDocClick(e: MouseEvent) {
      if (containerRef.current && e.target instanceof Node && !containerRef.current.contains(e.target)) {
        setShowTargetMenu(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [showTargetMenu])

  const targetLabel = getTargetProfile(meta?.target).label

  const publishedAt = meta?.publish?.lastPublishedAt
  const publishedLabel = formatPublishedAt(publishedAt)
  const isPublished = !!publishedLabel || !!publishedAt
  const publishUrl = meta?.publish?.url

  // 「🗄 サーバー」ボタンの表示条件：レンサバ公開先で、host/account が揃っているとき
  const canUseServer = meta?.target === 'sakura-rental' && !!meta?.publish?.host && !!meta?.publish?.account

  // ランタイム導入パネル用のラベル・Homebrew パッケージ名・公式サイト URL
  const runtimeLabel = RUNTIME_LABEL
  const runtimeBrewPkg: Record<'php' | 'node' | 'python3', string> = { php: 'php', node: 'node', python3: 'python' }
  const runtimeDownloadUrl: Record<'php' | 'node' | 'python3', string> = {
    node: 'https://nodejs.org/ja/download',
    python3: 'https://www.python.org/downloads/',
    php: 'https://brew.sh',
  }

  return (
    // containerRef はメニュー/ヒントを含む全体に張る（外側クリック判定のため。公開先メニューはこの直下に置く）
    <div ref={containerRef} className="relative flex-none">
      <div
        className="flex items-center gap-1 px-3 h-10 bg-surface border-b border-line flex-none overflow-x-auto"
      >
        {/* 作る */}
        <button
          type="button"
          onClick={onFocusChat}
          className="rounded-lg px-3 py-1 flex items-center gap-2 hover:bg-overlay transition-colors flex-none"
        >
          <span className="flex flex-col items-start leading-tight">
            <span className="text-xs font-semibold text-ink">作る</span>
            <span className="text-[10px] text-ink-muted">AIに依頼</span>
          </span>
        </button>

        <span className="text-ink-muted text-xs flex-none">→</span>

        {/* 試す */}
        <button
          type="button"
          onClick={handleRun}
          disabled={running || runPending}
          className="rounded-lg px-3 py-1 flex items-center gap-2 hover:bg-overlay transition-colors flex-none disabled:opacity-50"
        >
          <span className="flex flex-col items-start leading-tight">
            <span className="text-xs font-semibold text-ink">試す</span>
            <span className="text-[10px] text-ink-muted">{running || runPending ? '確認中…' : '実行して確認'}</span>
          </span>
        </button>

        {/* 試すで起動したサーバーの停止ボタン（実行中のみ表示） */}
        {serverRunning && (
          <button
            type="button"
            onClick={() => { onStopCmd(); setServerRunning(false) }}
            className="rounded-lg px-2 py-1 flex items-center gap-1 hover:bg-overlay transition-colors flex-none text-[11px] text-ink-secondary border border-line"
          >⏹ サーバー停止</button>
        )}

        <span className="text-ink-muted text-xs flex-none">→</span>

        {/* 公開 */}
        <button
          type="button"
          onClick={onOpenPublish}
          className="rounded-lg px-3 py-1 flex items-center gap-2 hover:bg-overlay transition-colors flex-none"
        >
          <span className="flex flex-col items-start leading-tight">
            <span className="text-xs font-semibold text-ink">公開</span>
            <span className={`text-[10px] ${isPublished ? 'text-brand-green' : 'text-ink-muted'}`}>
              {isPublished ? '公開済み' : 'さくらで公開'}
            </span>
          </span>
        </button>

        {/* 公開済みの場合は公開日時と外部リンクを表示 */}
        {isPublished && publishedLabel && (
          <span className="text-[10px] text-ink-muted flex-none whitespace-nowrap">{publishedLabel}</span>
        )}
        {isPublished && webHrefOf(publishUrl) && (
          <a
            href={webHrefOf(publishUrl)}
            className="text-[10px] text-sakura hover:text-sakura-soft flex-none whitespace-nowrap"
          >
            🌐 開く
          </a>
        )}

        {/* 🗄 サーバー：さくらのレンタルサーバを SSH 経由で操作（レンサバ＋接続情報が揃っている時のみ） */}
        {canUseServer && (
          <button
            type="button"
            onClick={onOpenServer}
            className="rounded-lg px-2 py-1 flex items-center gap-1 hover:bg-overlay transition-colors flex-none text-[11px] text-ink-secondary border border-line"
            title={SERVER_BUTTON_TITLE}
          >{SERVER_BUTTON_LABEL}</button>
        )}

        {/* 公開先の変更（現在の公開先を表示し、クリックで選び直せる） */}
        <div className="relative flex-none ml-auto">
          <button
            type="button"
            onClick={() => setShowTargetMenu(v => !v)}
            className="flex flex-col items-end leading-tight px-2 py-1 rounded-lg hover:bg-overlay transition-colors"
          >
            <span className="text-[10px] text-ink-muted">公開先 ▾</span>
            <span className="text-[10px] text-ink-secondary whitespace-nowrap">{targetLabel}</span>
          </button>
        </div>
      </div>

      {/* 公開先メニュー本体。ツールバー（overflow-x-auto）の中に置くと縦方向のはみ出しも
          刈り取られて見えなくなるため、ヒントと同様にラッパー直下からバーの右下へ表示する */}
      {showTargetMenu && (
        <div className="absolute right-3 top-full mt-1 z-20 bg-elevated border border-line-soft rounded-lg py-1 shadow-lg min-w-[16rem]">
          {(Object.keys(TARGET_PROFILES) as TargetId[]).filter(id => isAvailableTarget(id)).map(id => {
            const selected = (meta?.target ?? 'local') === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => { setShowTargetMenu(false); onChangeTarget(id) }}
                className={`w-full text-left px-3 py-1.5 text-[11px] hover:bg-overlay transition-colors ${selected ? 'text-sakura font-semibold' : 'text-ink-secondary'}`}
              >
                {selected ? '✓ ' : ''}{TARGET_PROFILES[id].label}
                <span className="text-[10px] text-ink-muted ml-1">
                  {!TARGET_PROFILES[id].autoPublish && '（「公開」からは公開できません）'}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {/* 実行方法が見つからなかった時のインラインヒント（window.alert は使わない） */}
      {showHint && (
        <div style={{ left: hintLeft }} className="absolute top-full mt-1 z-10 bg-elevated border border-line-soft rounded-lg px-3 py-2 shadow-lg max-w-md">
          <p className="text-xs text-ink-secondary leading-snug">
            実行方法が見つかりませんでした。
          </p>
          <button
            type="button"
            onClick={() => {
              closeHint()
              onFocusChat()
              // チャット欄に依頼文を入れるだけ（送信はしない）
              window.dispatchEvent(new CustomEvent('sakura:ask-ai', { detail: { text: 'このアプリの実行方法を教えて' } }))
            }}
            className="mt-2 rounded-md px-2 py-1 text-xs font-semibold sakura-gradient text-white hover:opacity-90 transition-colors"
          >
            AIに聞く
          </button>
        </div>
      )}

      {/* フォルダの名前に使えない文字があって実行しなかった時（window.alert は使わない・8秒で自動消去） */}
      {showUnsafeHint && (
        <div style={{ left: hintLeft }} className="absolute top-full mt-1 z-10 bg-elevated border border-line-soft rounded-lg px-3 py-2 shadow-lg max-w-md">
          <p className="text-xs text-ink-secondary leading-snug">
            {UNSAFE_PATH_TEXT}
          </p>
          <button
            type="button"
            onClick={closeUnsafeHint}
            className="mt-2 text-[10px] text-ink-muted hover:text-ink-secondary whitespace-nowrap"
          >
            閉じる
          </button>
        </div>
      )}

      {/* 試すの疎通確認がタイムアウトした時のインラインヒント（window.alert は使わない・8秒で自動消去） */}
      {showPortHint && (
        <div style={{ left: hintLeft }} className="absolute top-full mt-1 z-10 bg-elevated border border-line-soft rounded-lg px-3 py-2 shadow-lg max-w-md">
          <p className="text-xs text-ink-secondary leading-snug">
            サーバーの起動を確認できませんでした。ターミナルのエラーを確認してください。
          </p>
          <button
            type="button"
            onClick={closePortHint}
            className="mt-2 text-[10px] text-ink-muted hover:text-ink-secondary whitespace-nowrap"
          >
            閉じる
          </button>
        </div>
      )}

      {/* 実行に必要なランタイムが見つからない時の導入パネル */}
      {missingRuntime && (
        <div style={{ left: hintLeft }} className="absolute top-full mt-1 z-10 bg-elevated border border-line-soft rounded-lg px-3 py-2 shadow-lg max-w-md">
          <p className="text-xs text-ink-secondary leading-snug">
            このアプリを試すには {runtimeLabel[missingRuntime.runtime]} が必要です。
          </p>
          {missingRuntime.hasBrew ? (
            <>
              <button
                type="button"
                onClick={async () => {
                  // 実行前に確認を挟む（所見16。プロジェクト削除等と同様、インストール系は確認を対称にする）。
                  const ok = await confirm(toolInstallConfirm(missingRuntime.runtime))
                  if (!ok) return
                  const run = runSeqRef.current
                  const outcome = await onRunCmd('brew install ' + runtimeBrewPkg[missingRuntime.runtime], null)
                  // プロジェクトを切り替えたあとに返った結果は捨てる。送れたときだけパネルを閉じる（断られたら開いたまま）
                  if (runSeqRef.current !== run) return
                  if (outcome === 'sent') setMissingRuntime(null)
                }}
                className="mt-2 rounded-md px-2 py-1 text-xs font-semibold sakura-gradient text-white hover:opacity-90 transition-colors"
              >
                Homebrew で {runtimeLabel[missingRuntime.runtime]} をインストール
              </button>
              <p className="mt-2 text-[10px] text-ink-muted leading-snug">
                終わったら、再度「試す」を押してください。
              </p>
            </>
          ) : (
            <>
              <p className="mt-2 text-[10px] text-ink-muted leading-snug">
                先に Homebrew（パッケージ管理ツール）が必要です。
              </p>
              <button
                type="button"
                onClick={async () => {
                  // 取得スクリプト（curl）の実行前に確認を挟む（所見16。開発ツールをMacへ導入する旨を明示）。
                  const ok = await confirm(HOMEBREW_INSTALL_CONFIRM)
                  if (!ok) return
                  const run = runSeqRef.current
                  const outcome = await onRunCmd('/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"', null)
                  if (runSeqRef.current !== run) return
                  if (outcome === 'sent') setMissingRuntime(null)
                }}
                className="mt-2 rounded-md px-2 py-1 text-xs font-semibold sakura-gradient text-white hover:opacity-90 transition-colors"
              >
                Homebrew をインストール
              </button>
              <p className="mt-2 text-[10px] text-ink-muted leading-snug">
                パスワードを求められることがあります。終わったらターミナルを開き直し、再度「試す」を押してください。
              </p>
            </>
          )}
          <div className="mt-2 flex items-center gap-3">
            <a
              href={runtimeDownloadUrl[missingRuntime.runtime]}
              className="text-[10px] text-sakura hover:text-sakura-soft whitespace-nowrap"
            >
              または公式サイトからインストール
            </a>
            <button
              type="button"
              onClick={() => setMissingRuntime(null)}
              className="text-[10px] text-ink-muted hover:text-ink-secondary whitespace-nowrap"
            >
              閉じる
            </button>
          </div>
        </div>
      )}
      {confirmElement}
    </div>
  )
}
