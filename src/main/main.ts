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
import { createCrashGuard, createCrashLogWriter } from './crashGuard'

const APP_NAME = 'Koto'
const SAKURA_AI_URL = 'https://ai.sakura.ad.jp/'
app.setName(APP_NAME)

let mainWindow: BrowserWindow | null = null
let hasUnsavedChanges = false
let forceQuit = false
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
// 下の 'close' の (1) は、画面が win:busy で登録した印（closeBlockingBusy）しか見ない。その印は「ウィンドウを閉じる」で外れ、
// 開き直したウィンドウでは、その処理を映す画面を開くまで登録されず、ウィンドウが無いときの ⌘Q は 'close' が起きない——**main の中では処理が走っている
// （projectOps の記録）のに、聞かずに終了できた。** そこで app の 'before-quit'（⌘Q・Dock・メニューの「終了」のすべてが通る）で、
// 画面の登録ではなく main の記録（listRunningOps）を直接読んで聞く。判断と流れは quitGuard.ts（electron に触れない）。
// 「終了する」を選んだあとは、'close' の (1)（処理中の警告）だけ飛ばす——同じことを二重に聞かない。
// **forceQuit は流用しない**: 立てると 'close' の (2)（未保存の変更の確認）まで飛ばしてしまう。(2) は今までどおり出す。
const quitGuard = createQuitGuard({
  listRunning: listRunningOps,
  // ダイアログの設定と、押されたボタンの番号の扱いは quitGuard.ts（偽のダイアログでテスト済み）。ここは electron の dialog につなぐだけ。
  // ウィンドウがあればそれを親にする（無ければ親なし。Dock に残っているだけでも出る）
  ask: createQuitAsk<BrowserWindow>({
    getParent: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    showMessageBox: (opts, parent) => (parent ? dialog.showMessageBox(parent, opts) : dialog.showMessageBox(opts)),
  }),
  quit: () => app.quit(),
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
    }
  })

  // 初回ペイント可能になってから表示する（空ウィンドウのちらつき防止・体感起動を速く）
  mainWindow.once('ready-to-show', () => { mainWindow?.show() })

  // **閉じたら必ず null に戻す。** これを忘れると mainWindow に破棄済みの
  // BrowserWindow が残り、`mainWindow?.webContents` の `?.` をすり抜けて
  // 「Object has been destroyed」で main プロセスごと落ちる（2026-08-09 実機で発生）。
  // macOS はウィンドウを閉じてもアプリが常駐するため、この状態が普通に起きる。
  // 終了の歯止めの「終了する」の印も戻す（ウィンドウが閉じただけで Koto が終了しなかったとき、次の ⌘Q で聞かずに終了しないように）
  mainWindow.on('closed', () => { mainWindow = null; quitGuard.reset() })

  // 画面の異常。読み込みを始める前に付ける（読み込みの失敗を取りこぼさない）
  const crashWc = mainWindow.webContents
  crashWc.on('render-process-gone', (_e, details) => crashGuard.onRenderProcessGone(details))
  crashWc.on('did-fail-load', (_e, errorCode, errorDescription, _url, isMainFrame) => crashGuard.onDidFailLoad({ errorCode, errorDescription, isMainFrame }))
  crashWc.on('unresponsive', () => crashGuard.onUnresponsive())
  crashWc.on('responsive', () => crashGuard.onResponsive())
  // 応答を待っている最中に窓が閉じたら、待ちも取り消す（窓が無いのに「停止しました」を出さない）
  mainWindow.on('closed', () => crashGuard.onWindowClosed())

  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://localhost:5173')
    // mainWindow.webContents.openDevTools()
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  const wc = mainWindow.webContents

  // 新規ウィンドウ/ポップアップは開かせず、http(s) は既定ブラウザで開く
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  // アプリ自身のURL以外への画面遷移を禁止（外部リンクはブラウザで開く）
  wc.on('will-navigate', (e, url) => {
    const isDev = process.env.NODE_ENV === 'development'
    const internal = isDev ? url.startsWith('http://localhost:5173') : url.startsWith('file://')
    if (!internal) {
      e.preventDefault()
      if (/^https?:\/\//.test(url)) shell.openExternal(url)
    }
  })

  // WebView の作成を禁止
  wc.on('will-attach-webview', (e) => e.preventDefault())

  // 終了時の確認。(1) 実行中なら最優先で確認（中断されることを明示）→ (2) 未保存の変更（既存ロジック）。
  //
  // ── B'-3d-3: (1)が見るのは closeBlockingBusy だけ（isBusy 全体ではない）─────────────
  // AI応答は main でターンが完走するようになり、窓を閉じても中断されない（activity.ts の
  // blocksClose コメント参照）。isBusy（自動更新の再起動ゲート用・AI応答も含む）をそのまま
  // ここで見ると、「実際には中断されないのに中断すると警告する」誤りになるため、
  // 「本当に閉じると中断されるもの」だけを別に持つ closeBlockingBusy を見る。
  mainWindow.on('close', async (e) => {
    if (forceQuit) return

    // (1) 実行中なら最優先で確認する（公開処理・VPS操作・プロジェクト作成の途中で閉じると中断される）。
    // ただし before-quit で「終了する」を選んだあとは聞かない（同じことを二重に聞かない）。
    if (closeBlockingBusy && !quitGuard.isQuitConfirmed()) {
      e.preventDefault()
      // 公開処理は文言差し替え（roadmap #14）。closeBlockingDetail/closeBlockingConfirm が
      // 空（未指定）のときだけ、従来どおり「中断されます」の一律文言にフォールバックする。
      // フォールバックのボタン名も、押したときの実際の動きどおりにする（2026-10-08 検分 H の双子）: 押すと**ウィンドウが閉じる**
      // だけで、Koto 自体は終了しない（macOS。下の window-all-closed）。この経路（closeWarning を渡さない処理＝新規プロジェクト作成・
      // 公開済みの取り込み・VPS）は画面側が処理を持っているので、ウィンドウを閉じると処理は実際に中断される——「処理は続きます」ではなく、
      // 「中断してウィンドウを閉じる」と言う。以前の「中断して終了」は、アプリが終了するように読めた。
      // （「処理は続きます」〔activity.ts の PUBLISH_CLOSE_CONFIRM_LABEL〕が正しいのは macOS だけ: darwin 以外は window-all-closed で
      // app.quit() するので処理も止まる。配布は mac だけ〔electron-builder.config.js〕なので今は問題ない。）
      // defaultId=1（キャンセル）に Return が付いて青くなるよう、cancelId はボタンの数（2）以上にする。cancelId を defaultId と同じ 1 にすると、
      // macOS ではその Return が Escape に上書きされてどのボタンも青くならず、省くと Electron が defaultId≠0 のとき cancelId=0
      // （＝閉じる側）を当てる。範囲外の cancelId には Escape が付かない。理由と原本の行は quitGuard.ts の quitGuardDecision のコメント。
      // 実機で未確認（署名した版の実機でしか確かめられない）。
      const { response } = await dialog.showMessageBox(mainWindow!, {
        type: 'warning',
        buttons: [closeBlockingConfirm || '中断してウィンドウを閉じる', 'キャンセル'],
        defaultId: 1,
        cancelId: 2,
        message: '処理を実行中です',
        detail: closeBlockingDetail || `${closeBlockingLabel || '処理'}が進行中です。いま閉じると中断されます。`,
      })
      if (response !== 0) return // 0（閉じる側）だけ進む。キャンセル（1）も想定外の値も閉じない
      // 中断を承諾 → busyを解除して閉じ直す（次の再入で未保存確認に進む or そのまま終了）
      closeBlockingBusy = false
      mainWindow!.close()
      return
    }

    // (2) 未保存の変更があれば確認ダイアログを出す
    if (!hasUnsavedChanges) return
    e.preventDefault()
    // ここで進行中の終了は取り消された。「終了する」の印は、どの答えでもここで戻す（次の ⌘Q でまた聞く）。
    // 「保存して終了」で保存に失敗するとウィンドウは開いたままになる——印が残っていると、あとの ⌘Q が聞かずに通り抜ける。
    quitGuard.reset()
    const { response } = await dialog.showMessageBox(mainWindow!, {
      type: 'warning',
      buttons: ['保存して終了', '保存せずに終了', 'キャンセル'],
      defaultId: 0,
      cancelId: 2,
      message: '未保存の変更があります',
      detail: '保存してから終了しますか？',
    })
    if (response === 0) {
      // 保存してから終了：レンダラに全保存を依頼し、完了後に閉じる
      sendToWindow(mainWindow, 'app:save-all')
    } else if (response === 1) {
      forceQuit = true
      mainWindow!.close()
    }
    // response === 2（キャンセル）: 閉じない
  })
}

// 全ドメインの IPC ハンドラを登録する（実体は src/main/ipc/ 配下。共有状態は deps で注入）。
registerAllHandlers({
  getMainWindow: () => mainWindow,
  setHasUnsavedChanges: (dirty: boolean) => { hasUnsavedChanges = dirty },
  requestQuitAfterSave: () => {
    forceQuit = true
    hasUnsavedChanges = false
    mainWindow?.close()
  },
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
  if (process.env.NODE_ENV === 'development') return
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
// （開発時もパッケージ時(asar内)も loadFile が動く）。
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
    },
  })
  docWindows.set(key, win)
  win.loadFile(absPath)
  // ドキュメント内の http(s) リンクはアプリ内に読み込まず、既定ブラウザで開く
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault()
      if (/^https?:\/\//.test(url)) shell.openExternal(url)
    }
  })
  win.on('closed', () => { docWindows.delete(key) })
}

// docs/ 配下の HTML を表示する。パスは app.getAppPath() 基準で解決
// （開発時もパッケージ時(asar内)も loadFile が動く）。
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
  const isDev = process.env.NODE_ENV === 'development'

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
