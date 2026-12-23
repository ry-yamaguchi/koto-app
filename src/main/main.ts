import { app, BrowserWindow, dialog, shell, session, Menu } from 'electron'
import { execFileSync } from 'child_process'
import { findOtherKoto } from '../shared/singleInstance'
import type { MenuItemConstructorOptions } from 'electron'
import * as path from 'path'
import * as fs from 'fs'
import { registerAllHandlers } from './ipc'
import { checkClaudeBinary } from './claude/client'
import { buildFeedbackUrl } from './feedback'
import { applyLoginPath, describeLoginPathResult } from './loginPath'
import { sendToWindow } from './windowSend'
import { initUpdater } from './updater'
import { scheduleBrowserCacheTrim } from './browserCacheLimit'
import { listRunningOps } from './projectOps'
import { armInFlightOps, inFlightHasWork } from './inFlightOpsArm'
import { createQuitGuard, createQuitAsk } from './quitGuard'
import { createCloseGuard } from './closeGuard'
import { createCrashGuard, createCrashLogWriter } from './crashGuard'
import { guardNavigation, guardWindowOpen, isDevRun, ownPageUrl, rendererPageOf } from './navigationGuard'

const APP_NAME = 'Koto'
const SAKURA_AI_URL = 'https://ai.sakura.ad.jp/sakura-ai/ai-engine/'
app.setName(APP_NAME)

let mainWindow: BrowserWindow | null = null
let hasUnsavedChanges = false
// 実行中フラグ（AI応答・公開処理・VPS操作・プロジェクト作成）。renderer の activity.ts が
// win:busy で通知する。自動更新の再起動ゲート（isBusy()/busyLabel()・アプリごと終了するので
// AI応答も含めて見る）に使う。
let isBusy = false
let busyLabel = ''
// 「窓を閉じると本当に中断される」実行中フラグ（B'-3d-3）。公開処理・VPS操作・プロジェクト作成
// だけが対象（AI応答は main でターンが完走するようになったため対象外・activity.ts の
// blocksClose コメント参照）。終了確認ダイアログはこちらだけを見る。
let closeBlockingBusy = false
let closeBlockingLabel = ''
// close 警告文の差し替え（roadmap #14）。公開処理は main の1 invoke で完走するため
// 「中断されます」が実態と合わない——空文字（未指定）なら従来文言のまま。
let closeBlockingDetail = ''
let closeBlockingConfirm = ''

// ── 終了の歯止め（2026-10-10・rc.1 の実機で、開き直したあとの ⌘Q が警告なしに終了し、削除が途中で止まった）──────
// 閉じるときの処理中の確認（closeGuard.ts）は、画面が win:busy で登録した印（closeBlockingBusy）しか見ない。その印は「ウィンドウを閉じる」で外れ、
// 開き直したウィンドウでは、その処理を映す画面を開くまで登録されず、ウィンドウが無いときの ⌘Q は 'close' が起きない——**main の中では処理が走っている
// （projectOps の記録）のに、聞かずに終了できた。** そこで app の 'before-quit'（⌘Q・Dock・メニューの「終了」のすべてが通る）で、
// 画面の登録ではなく main の記録（listRunningOps）を直接読んで聞く。判断と流れは quitGuard.ts（electron に触れない）。
// 「終了する」を選んだあとは、閉じるときの処理中の確認だけ飛ばす（closeGuard.ts）——同じことを二重に聞かない。
// **未保存の確認は、この印で飛ばさない**（closeGuard.ts）。以前は未保存の確認まで飛ばす別の印があり、一度選ぶと Koto を終えるまで確認が出なくなっていた（0.6.45 で無くした）。
const quitGuard = createQuitGuard({
  listRunning: listRunningOps,
  // ダイアログの設定と、押されたボタンの番号の扱いは quitGuard.ts（偽のダイアログでテスト済み）。ここは electron の dialog につなぐだけ。
  // ウィンドウがあればそれを親にする（無ければ親なし。Dock に残っているだけでも出る）
  ask: createQuitAsk<BrowserWindow>({
    getParent: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    showMessageBox: (opts, parent) => (parent ? dialog.showMessageBox(parent, opts) : dialog.showMessageBox(opts)),
  }),
  quit: () => app.quit(),
  // 閉じるときの確認（closeGuard）を出している間の終了の頼みは、聞かずに止める。closeGuard は下で定義する（この quitGuard を呼ぶ app.on('before-quit') は main.ts の終わりで付けるので、呼ばれる時点で定義済み。順番は QW11 が見る）
  closeAsking: () => closeGuard.isAsking(),
})

// ── 閉じるときの確認（処理中・未保存）と、「…して終了」で本当に終わること（0.6.45）──────────────
// どの確認を出すか・ボタンの名前・答えのあとに閉じるか終了をやり直すかは closeGuard.ts（electron に触れない）。
// ここは main の印・ダイアログ・ウィンドウ・quitGuard をつなぐだけ。前の形と、直した理由も closeGuard.ts の頭。
const closeGuard = createCloseGuard({
  marks: () => ({ hasUnsavedChanges, closeBlockingBusy, closeBlockingLabel, closeBlockingDetail, closeBlockingConfirm, quitConfirmed: quitGuard.isQuitConfirmed() }),
  quitting: () => quitGuard.isQuitting(),
  quitBlocks: () => quitGuard.blockCount(),
  cancelQuit: () => quitGuard.reset(),
  // ウィンドウがあればそのシートとして出す（前と同じ）。無ければ親なし
  ask: (opts) => (mainWindow && !mainWindow.isDestroyed() ? dialog.showMessageBox(mainWindow, opts) : dialog.showMessageBox(opts)),
  requestSaveAll: (route) => sendToWindow(mainWindow, 'app:save-all', route),
  closeWindow: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close() },
  quit: (keepConfirmed) => quitGuard.quitAgain(keepConfirmed),
  markSaved: () => { hasUnsavedChanges = false },
  // 閉じたウィンドウの画面が登録した印を下ろす。isBusy・busyLabel（自動更新の門）は触れない
  forgetWindowMarks: () => { hasUnsavedChanges = false; closeBlockingBusy = false },
})

// ── 画面の異常と main の例外（落ちた・読み込めない・応答しない・想定外の例外）──────────────────────────
// 何を無視し、どこで再読み込みを止め、どの文を出すかは crashGuard.ts（electron に触れない）。ここは道具をつなぐだけで、
// 5つの出来事（画面の3つは createWindow、main の2つは下の process.on）は、選り分けずに全部そちらへ渡す。
// 窓は親を付けずに出す（窓が最小化されていても、閉じていても見える）。準備前に起きた例外は、準備ができるまで待って出す。
// 終了は app.quit()（上の quitGuard の 'before-quit' を通る。app.exit や process.exit では抜けない）。
// 画面が止まったあとは、画面が登録した印（未保存・実行中）が当てにならない。残すと、終了の途中で「保存して終了」が出て、
// 止まった画面へ保存を頼み続ける。再読み込みでも終了でも、画面の異常のときは印を捨ててから進む。
function forgetRendererMarks(): void {
  hasUnsavedChanges = false
  isBusy = false
  busyLabel = ''
  closeBlockingBusy = false
  closeBlockingLabel = ''
  closeBlockingDetail = ''
  closeBlockingConfirm = ''
}
const writeCrashLog = createCrashLogWriter(() => app.getPath('logs'))
const crashGuard = createCrashGuard({
  dialog: async (opts) => {
    await app.whenReady()
    return (await dialog.showMessageBox(opts)).response
  },
  reload: () => {
    forgetRendererMarks()
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload()
  },
  quit: (family) => {
    // 閉じるときの確認が出ていても終える（その答えは捨てる）。確認の間の終了の頼みを止める closeAsking に、この「終了」を止めさせない
    closeGuard.abandonAsk()
    if (family === 'renderer') forgetRendererMarks()
    app.quit()
  },
  now: () => Date.now(),
  // 例外を拾うと、Node は標準エラーへ出さなくなる。開発中に見えなくならないよう、エラーは標準エラーにも出す
  log: (level, message) => {
    if (level === 'error') console.error('[crash]', message)
    writeCrashLog(level, message)
  },
})
process.on('uncaughtException', (error) => crashGuard.onUncaughtException(error))
process.on('unhandledRejection', (reason) => crashGuard.onUnhandledRejection(reason))

// 開発の版か。配布した版は NODE_ENV を付けて起動しても開発の版にしない。読み込み・CSP・メニューの開発者ツールが、どれもこれを見る（P-230）
const IS_DEV = isDevRun(app.isPackaged, process.env.NODE_ENV)
// Koto の画面。読み込む URL（ownPageUrl）と、画面が移ってよい先（will-navigate）は、どちらもこれから作る（判断は navigationGuard.ts・P-230）
const RENDERER_PAGE = rendererPageOf(IS_DEV, path.join(__dirname, '../renderer/index.html'))
// 外部リンクを既定のブラウザで開く（移ってよい先の守りと、新しいウィンドウの守りの両方から呼ぶ）
const openInBrowser = (url: string) => shell.openExternal(url)

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    // 起動直後（レンダラ描画前）のウィンドウ背景。テーマ既定がライトのため白に合わせる
    // （ダーク選択済みユーザーは一瞬白が見えるが、Electron標準の挙動と同じ）。
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,            // レンダラをサンドボックス化（多層防御）
      webSecurity: true,
      // 落としたファイル・リンクで画面を移さない（Electron の既定も false。書いて固定する・P-230）
      navigateOnDragDrop: false,
    }
  })

  // 初回ペイント可能になってから表示する（空ウィンドウのちらつき防止・体感起動を速く）
  mainWindow.once('ready-to-show', () => { mainWindow?.show() })

  // **閉じたら必ず null に戻す。** これを忘れると mainWindow に破棄済みの
  // BrowserWindow が残り、`mainWindow?.webContents` の `?.` をすり抜けて
  // 「Object has been destroyed」で main プロセスごと落ちる（2026-08-09 実機で発生）。
  // macOS はウィンドウを閉じてもアプリが常駐するため、この状態が普通に起きる。
  // 終了の印と、閉じたウィンドウの画面が登録した印（未保存・処理中）を戻す（closeGuard.ts の onClosed）。ウィンドウが閉じただけで Koto が終了しなかったとき、次の ⌘Q で聞かずに終了しないように
  mainWindow.on('closed', () => { mainWindow = null; closeGuard.onClosed() })

  // 画面の異常。読み込みを始める前に付ける（読み込みの失敗を取りこぼさない）
  const crashWc = mainWindow.webContents
  crashWc.on('render-process-gone', (_e, details) => crashGuard.onRenderProcessGone(details))
  crashWc.on('did-fail-load', (_e, errorCode, errorDescription, _url, isMainFrame) => crashGuard.onDidFailLoad({ errorCode, errorDescription, isMainFrame }))
  crashWc.on('unresponsive', () => crashGuard.onUnresponsive())
  crashWc.on('responsive', () => crashGuard.onResponsive())
  // 応答を待っている最中に窓が閉じたら、待ちも取り消す（窓が無いのに「停止しました」を出さない）
  mainWindow.on('closed', () => crashGuard.onWindowClosed())

  // 開発の版は Vite、製品の版は index.html を、ownPageUrl が作る URL で読む（% などを含むパスでも、移ってよい先の判断と同じ URL になる・P-230）。開発者ツールを最初から開くときは、次のコメントを外す
  // mainWindow.webContents.openDevTools()
  mainWindow.loadURL(ownPageUrl(RENDERER_PAGE))

  const wc = mainWindow.webContents

  // 新しいウィンドウは開かない。http(s) だけ既定のブラウザで開く（判断は navigationGuard.ts・P-230）
  wc.setWindowOpenHandler(({ url }) => guardWindowOpen(url, openInBrowser))

  // 画面は Koto 自身の画面（RENDERER_PAGE）のほかへ移らない。http(s) は止めて既定のブラウザで開く（判断は navigationGuard.ts・P-230）
  wc.on('will-navigate', (e) => { guardNavigation(e, RENDERER_PAGE, openInBrowser) })

  // WebView の作成を禁止
  wc.on('will-attach-webview', (e) => e.preventDefault())

  // 閉じるときの確認（処理中・未保存）は closeGuard.ts。止めるときは、この受け口が戻る前に preventDefault する
  mainWindow.on('close', (e) => closeGuard.onClose(e))
}

// 全ドメインの IPC ハンドラを登録する（実体は src/main/ipc/ 配下。共有状態は deps で注入）。
registerAllHandlers({
  getMainWindow: () => mainWindow,
  setHasUnsavedChanges: (dirty: boolean) => { hasUnsavedChanges = dirty },
  // 画面が全部を保存できたら（win:quit-after-save）、確認で選んだ道（閉じる・終了）を続ける。名前は前のまま
  requestQuitAfterSave: () => closeGuard.afterSaveAll(),
  setBusy: (busy: boolean, label: string, closeBlocking: boolean, closeBlockingLabelArg: string, closeBlockingDetailArg: string, closeBlockingConfirmArg: string) => {
    isBusy = busy
    busyLabel = label
    closeBlockingBusy = closeBlocking
    closeBlockingLabel = closeBlockingLabelArg
    closeBlockingDetail = closeBlockingDetailArg
    closeBlockingConfirm = closeBlockingConfirmArg
  },
  hasUnsavedChanges: () => hasUnsavedChanges,
  isBusy: () => isBusy,
  busyLabel: () => busyLabel,
})

// Content-Security-Policy（本番のみ。開発時はViteのHMRを壊さないため適用しない）
function applyCSP() {
  if (IS_DEV) return
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self'; " +
            "connect-src 'self' https://api.ai.sakura.ad.jp; " +
            "img-src 'self' data:; " +
            "style-src 'self' 'unsafe-inline'; " +
            "font-src 'self' data:; " +
            // Monaco の言語ワーカーが eval を使うため unsafe-eval を許可（その他は厳格に制限）
            "script-src 'self' 'unsafe-eval'; " +
            "worker-src 'self' blob:; " +
            "object-src 'none'; base-uri 'self'; frame-src 'none'",
        ],
      },
    })
  })
}

// ドキュメント表示用ウィンドウ（使い方ガイド・ライセンス一覧など）。
// docs/ 配下の HTML を表示する。パスは app.getAppPath() 基準で解決
// （開発時もパッケージ時(asar内)も、ownPageUrl の file:// の URL で読む）。
// file をキーに開いているウィンドウを保持し、多重起動を防止する。
const docWindows = new Map<string, BrowserWindow>()

// 絶対パスの HTML をドキュメントウィンドウで開く（ウィンドウ生成＋安全処理の本体）。
// key をキーに開いているウィンドウを保持し、多重起動を防止する。
function openDocWindowAbs(absPath: string, key: string, title: string) {
  const existing = docWindows.get(key)
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return
  }
  const win = new BrowserWindow({
    width: 900,
    height: 700,
    title,
    backgroundColor: '#ffffff',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // 落としたファイル・リンクで画面を移さない（Koto の画面と同じ・P-230）
      navigateOnDragDrop: false,
    },
  })
  docWindows.set(key, win)
  // このウィンドウ自身の画面。読み込む URL と、移ってよい先は、どちらもこれから作る（P-230）
  const page = { kind: 'file', path: absPath } as const
  win.loadURL(ownPageUrl(page))
  // ドキュメント内の http(s) リンクはアプリ内に読み込まず、既定ブラウザで開く（判断は navigationGuard.ts・P-230）
  win.webContents.setWindowOpenHandler(({ url }) => guardWindowOpen(url, openInBrowser))
  // 文書のウィンドウも、開いた HTML のほかへは移らない。http(s) は既定のブラウザで開く（判断は navigationGuard.ts・P-230）
  win.webContents.on('will-navigate', (e) => { guardNavigation(e, page, openInBrowser) })
  win.on('closed', () => { docWindows.delete(key) })
}

// docs/ 配下の HTML を表示する。パスは app.getAppPath() 基準で解決
// （開発時もパッケージ時(asar内)も、ownPageUrl の file:// の URL で読む）。
function openDocWindow(file: string, title: string) {
  openDocWindowAbs(path.join(app.getAppPath(), file), file, title)
}

// Electron 同梱の Chromium 等のライセンス（asar の外＝packaged時は
// process.resourcesPath/licenses/、dev時は node_modules/electron/dist/ にある）を開く。
function openChromiumLicense() {
  const abs = app.isPackaged
    ? path.join(process.resourcesPath, 'licenses', 'LICENSES.chromium.html')
    : path.join(app.getAppPath(), 'node_modules/electron/dist/LICENSES.chromium.html')
  openDocWindowAbs(abs, 'chromium-license', 'Chromium 等のライセンス')
}

// macOS 画面上部のアプリケーションメニュー（ヘルプ含む）
function buildMenu() {
  const isMac = process.platform === 'darwin'
  const isDev = IS_DEV

  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion(),
    version: '',
    copyright: '© 2026 meryo',
  })

  // 「更新を確認…」（2026-11-13 作者の要望: 一般のアプリのように画面上部のメニューから更新へ行けるように）。
  // 更新の欄そのものは設定の中のまま。押すと設定の窓の「Koto の更新」へ送り、確認を始める（画面側が決める）。
  // 定義は1つにして、アプリのメニューとヘルプの2か所で使い回す。ショートカットキーは付けない。
  const checkUpdateItem: MenuItemConstructorOptions = {
    label: '更新を確認…',
    click: () => sendToWindow(mainWindow, 'menu:check-update'),
  }

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [{
          label: APP_NAME,
          submenu: [
            { role: 'about', label: `${APP_NAME} について` },
            checkUpdateItem,
            { type: 'separator' },
            // macOS では ⌘, が設定の定位置。以前はここが「認証情報」だったが、
            // 設定（⚙️）が画面の中にしか無く、メニューから探した利用者が辿り着けなかった
            // （2026-08-11 Ryosuke 指摘）。⌘, は設定に譲り、認証情報はその下に置く。
            {
              label: '設定…',
              accelerator: 'CmdOrCtrl+,',
              click: () => sendToWindow(mainWindow, 'menu:open-settings'),
            },
            {
              label: '認証情報（APIキー）…',
              accelerator: 'CmdOrCtrl+Shift+,',
              click: () => sendToWindow(mainWindow, 'menu:open-credentials'),
            },
            { type: 'separator' },
            { role: 'hide', label: `${APP_NAME} を隠す` },
            { role: 'hideOthers', label: 'ほかを隠す' },
            { role: 'unhide', label: 'すべて表示' },
            { type: 'separator' },
            { role: 'quit', label: `${APP_NAME} を終了` },
          ],
        } as MenuItemConstructorOptions]
      : []),
    {
      label: '編集',
      submenu: [
        { role: 'undo', label: '取り消す' },
        { role: 'redo', label: 'やり直す' },
        { type: 'separator' },
        { role: 'cut', label: 'カット' },
        { role: 'copy', label: 'コピー' },
        { role: 'paste', label: 'ペースト' },
        { role: 'selectAll', label: 'すべて選択' },
      ],
    },
    {
      label: '表示',
      submenu: [
        // 「公開したもの一覧」: プロジェクトを開いていなくても見られるようメニューへ置く
        // （サービス側の障害時に「何を公開していたか」を確認する用途・2026-07-31 ユーザー要望）。
        { label: '公開したもの一覧…', click: () => sendToWindow(mainWindow, 'menu:open-published') },
        { label: '費用と上限…', click: () => sendToWindow(mainWindow, 'menu:open-cost') },
        { type: 'separator' },
        { role: 'reload', label: '再読み込み' },
        ...(isDev ? [{ role: 'toggleDevTools', label: '開発者ツール' } as MenuItemConstructorOptions] : []),
        { type: 'separator' },
        { role: 'resetZoom', label: '実際のサイズ' },
        { role: 'zoomIn', label: '拡大' },
        { role: 'zoomOut', label: '縮小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'フルスクリーン' },
      ],
    },
    {
      label: 'ウインドウ',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: 'ズーム' },
        { role: 'close', label: '閉じる' },
      ],
    },
    {
      role: 'help',
      label: 'ヘルプ',
      submenu: [
        { label: '使い方ガイド', click: () => openDocWindow('docs/usage-guide.html', '使い方ガイド') },
        { label: 'オープンソースライセンス', click: () => openDocWindow('docs/third-party-licenses.html', 'オープンソースライセンス') },
        { label: 'Chromium 等のライセンス（Electron同梱）', click: () => openChromiumLicense() },
        { type: 'separator' },
        { label: `${APP_NAME} について`, click: () => app.showAboutPanel() },
        { label: `バージョン ${app.getVersion()}（ベータ提供中）`, enabled: false },
        checkUpdateItem,
        { type: 'separator' },
        // フィードバック導線。宛先は公開リポジトリ（koto-app）なので、投稿は誰でも読める（feedback.ts が注意の段落を添える）。
        // macOS の版は process.getSystemVersion()。os.release() は Darwin のカーネルの版で、macOS の版ではない。
        { label: 'フィードバックを送る…', click: () => shell.openExternal(buildFeedbackUrl(app.getVersion(), process.getSystemVersion(), process.arch)) },
        { label: 'さくらのAI Engine を開く', click: () => shell.openExternal(SAKURA_AI_URL) },
      ],
    },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// Dock アイコン（macOS・開発時も反映）
function setDockIcon() {
  if (process.platform !== 'darwin' || !app.dock) return
  try {
    const iconPath = path.join(app.getAppPath(), 'build', 'icon.png')
    if (fs.existsSync(iconPath)) app.dock.setIcon(iconPath)
  } catch { /* アイコン設定失敗は無視 */ }
}

// C系 C1-4: パッケージ版から Agent SDK のネイティブバイナリが実行できるかの検証ゲート。
// 通常起動では実行せず、smoke-test.mjs が SMOKE_CLAUDE_BINARY_CHECK=1 を付けて起動したときだけ動く。
async function runClaudeBinarySmokeCheckIfRequested() {
  if (process.env.SMOKE_CLAUDE_BINARY_CHECK !== '1') return
  try {
    const r = await checkClaudeBinary()
    if (r.ok) console.log(`[claude-binary-check] ok ${r.version}`)
    else console.log(`[claude-binary-check] fail ${r.message}`)
  } catch (e: any) {
    console.log(`[claude-binary-check] fail ${e?.message ?? String(e)}`)
  }
}

// GUI（Finder/Dock）起動では PATH が最小限になり、Homebrew等で入れた node/npm/docker が
// 「入っているのに見つからない」状態になる。ウィンドウ生成より前に一度だけ補正する（loginPath.ts 参照）。
// これで proc:run（AIのrun_command）・ターミナル・shell:which の3か所がまとめて直る。
// 2026-09-16: 一度調べた PATH を覚えるようにした（loginPath.ts の「覚える」節）。
// 前と同じ状況なら **シェルを起動しない**（cached＝0 秒。以前は毎回 1.22 秒かかっていた）。
//
// 2026-09-16（D-18）: 覚えが無い／古いときは **窓を出す前に待たない**。
// ここでは取得を始めるだけで先へ進み、決まったら process.env.PATH へ入る
// （子プロセスに受け継がれるので、あとから起動する道具にはすべて効く）。
// 決まる前に道具を押された場合に備えて、道具を起動する入口は `awaitLoginPath()` を通す。
const pathFix = applyLoginPath()
console.log(`[login-path] ${describeLoginPathResult(pathFix.immediate)} PATH=${process.env.PATH}`)
if (pathFix.immediate.source === 'pending') {
  // **窓より後の結果も必ず1行残す。** でないと「いつ PATH が直ったのか」が追えない。
  pathFix.done
    .then(r => console.log(`[login-path] ${describeLoginPathResult(r)} PATH=${process.env.PATH}`))
    .catch(e => console.log(`[login-path] skip (${e?.message ?? String(e)}・あとから反映)`))
}

// ── 同じ保存領域で2つ動かさない（2026-08-19 の事故）──────────────────────
// Koto の設定とAPIキー（中央ストア）は **localStorage（leveldb）** にある。
// 同じ保存領域を2つのアプリが同時に開くと壊れうる。実際、2026-08-19 に
// スモークテストが利用者と同じ領域でアプリを起動して**強制終了**し、
// leveldb が作り直されて **APIキーが全部消えた**（復元手段は無かった）。
//
// **黙って前の窓を出さない。** 「別の版を試しているつもりで、古い版を見ている」
// のは、この一週間ずっと直してきた「成功に見えて壊れている」と同じ形になる。
// 後から起動したほうは、何が起きたかを伝えて終了する。
/**
 * 同じ保存領域を使う別の Koto が動いていないか、**こちらから見に行く**。
 *
 * `requestSingleInstanceLock` は互いに名乗り合う仕組みなので、**相手が古い版だと
 * 効かない**（2026-08-19 実測: 守りの無い版が先に動いていると、こちらの鍵の要求は
 * 通ってしまい二重起動になる。逆に古い版を後から起動すると、そちらが異常終了した）。
 * 判断は shared/singleInstance.ts。**読めなければ通す**（追加の守りであって唯一の砦ではない）。
 */
function anotherKotoIsRunning(): boolean {
  try {
    const ps = execFileSync('/bin/ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8', timeout: 3000 })
    const dir = app.getPath('userData')
    const other = findOtherKoto({ psOutput: ps, myPid: process.pid, myUserDataDir: dir })
    // **判断をログに残す。** 効いているかどうかを、あとから推測しないで済むように
    // （[login-path] と同じ流儀。2026-08-19、効かない理由が分からず時間を溶かした）
    console.log(`[single-instance] userData=${dir} other=${other ? other.pid : 'none'}`)
    return other !== null
  } catch (e: any) {
    console.log(`[single-instance] 確認できませんでした: ${e?.message ?? e}`)
    return false
  }
}

function warnAlreadyRunningAndQuit(): void {
  dialog.showMessageBoxSync({
    type: 'warning',
    title: 'Koto はすでに起動しています',
    message: 'Koto はすでに起動しています。',
    detail: '先に起動している Koto を終了してから、開き直してください。',
    buttons: ['閉じる'],
  })
  app.quit()
}

const gotLock = app.requestSingleInstanceLock()
console.log(`[single-instance] lock=${gotLock}`)
// 鍵を取れて、動いている別の Koto も無い、ときだけ「本体の Koto」。anotherKotoIsRunning() を呼ぶのは鍵を取れたときだけ・1回だけ。
// 起動時の読み戻し（下の armInFlightOps）は、本体の Koto だけが行う: 鍵を持たない古い版が先に動いていて自分が終了に入る側でも
// app.hasSingleInstanceLock() は true のままなので、それを条件にすると、動いているほうの処理の記録を書き換えてしまう（設計書 10.13.1 の11）。
const otherKotoRunning = gotLock && anotherKotoIsRunning()
const isPrimaryInstance = gotLock && !otherKotoRunning
if (!isPrimaryInstance) {
  app.whenReady().then(warnAlreadyRunningAndQuit)
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

app.whenReady().then(() => {
  if (!app.hasSingleInstanceLock()) return  // 上で終了処理に入っている
  // 途中で止まった回の読み戻し（設計書 10.13.5）。窓を作る前に1回だけ。何があっても投げない（読み戻せなくても窓は出す）。
  // registerAllHandlers の中には置かない（あとから起動して自分で終了する側でも走る）。
  if (isPrimaryInstance) {
    try {
      armInFlightOps({
        version: app.getVersion(), exists: fs.existsSync, hasWork: inFlightHasWork,
        onWillQuit: fn => { app.on('will-quit', fn) },
      })
    } catch { /* 読み戻せなくても起動する */ }
  }
  applyCSP(); buildMenu(); setDockIcon(); createWindow(); runClaudeBinarySmokeCheckIfRequested()
  // 自動更新。既定は「ダウンロードだけして、次回起動時に適用」（勝手に再起動しない）。
  // 配信元が未公開・オフラインでも、状態が error になるだけでアプリの動作には影響しない。
  initUpdater({ getMainWindow: () => mainWindow, autoCheck: true })
  // ブラウザの一時ファイル（Cache / Code Cache）の上限（browserCacheLimit.ts）。
  // **窓を出したあと**に遅らせて実行する（起動を遅くしない）。消すのは Electron の API 経由で
  // 一時ファイルだけ——認証情報・利用実績・学習・Local Storage には触れない。
  scheduleBrowserCacheTrim({
    userDataDir: app.getPath('userData'),
    clearCache: () => session.defaultSession.clearCache(),
    clearCodeCaches: (options) => session.defaultSession.clearCodeCaches(options),
  })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
// 終了の前に、走っている処理があれば聞く（上の quitGuard。ウィンドウの有無・画面の登録に関係なく main の記録を見る）
app.on('before-quit', (e) => quitGuard.onBeforeQuit(e))
// Dock やアイコンのクリックで飛ぶ。**準備前にも飛ぶ**ので、そのまま窓を作ると
// `Cannot create BrowserWindow before app is ready` で落ちる（2026-08-19 実機）。
// 二重起動で終了しようとしている側でも飛ぶため、鍵を持っていないときも作らない。
app.on('activate', () => {
  if (!app.isReady() || !app.hasSingleInstanceLock()) return
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})
