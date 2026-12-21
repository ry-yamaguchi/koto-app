// closeGuard.ts — Koto のウィンドウを閉じるとき、閉じてよいかを確かめる（main の歯止め・electron に触れない）。
//
// ── なぜ要るか（P-229）──────────────────────────────────────────
// 前の形は main.ts の close の受け口の中にあり、2つの欠陥があった。
// 1. 未保存の確認で「保存して終了」「保存せずに終了」を選んでも、ウィンドウを閉じるだけで Koto は終わらなかった（macOS は Dock に残る）。
// 2. そのとき立てた印（forceQuit）が戻らず、ウィンドウを開き直しても Koto を終えるまで、閉じるときの確認（処理中・未保存）が出なくなっていた。
//
// ── 何をするか ───────────────────────────────────────────────
// ・判断は純関数 `closeGuardDecision`（印と道から、通す・処理中の確認・未保存の確認のどれかを返す）。
// ・道（'quit' か 'close'）で確認のボタン名を言い分け、選んだとおりに本当に終える・閉じるだけにする。
// ・ダイアログと app は main.ts が渡す（偽物でテストできるよう、electron は import しない）。
import type { CloseRoute } from '../shared/closeRoute'

/** 処理中の確認の見出し。 */
export const CLOSE_BUSY_MESSAGE = '処理を実行中です'
/** 処理中の確認の 0 番目のボタン（差し替えが無いとき）。押すとウィンドウを閉じるだけ（Koto は終わらない）。 */
export const CLOSE_BUSY_CONFIRM_FALLBACK = '中断してウィンドウを閉じる'
export const CLOSE_CANCEL_LABEL = 'キャンセル'
/** 未保存の確認の見出し。本文は描かない（ボタン名が言う）。 */
export const UNSAVED_MESSAGE = '未保存の変更があります'
/** 未保存の確認のボタン名。道で言い分ける。閉じる道は、エディタのタブを閉じる確認（「保存せずに閉じる」）と見分けて「ウィンドウを閉じる」と言う。 */
export const UNSAVED_LABELS: Readonly<Record<CloseRoute, { save: string; discard: string }>> = {
  quit: { save: '保存して終了', discard: '保存せずに終了' },
  close: { save: '保存してウィンドウを閉じる', discard: '保存せずにウィンドウを閉じる' },
}
export const UNSAVED_SAVE_INDEX = 0
export const UNSAVED_DISCARD_INDEX = 1
/** 処理中の確認で、閉じる側のボタンの番号。 */
export const BUSY_CLOSE_INDEX = 0

/** main の印（main.ts の変数をそのまま渡す）。 */
export type CloseMarks = {
  hasUnsavedChanges: boolean
  closeBlockingBusy: boolean
  closeBlockingLabel: string
  closeBlockingDetail: string
  closeBlockingConfirm: string
  /** quitGuard で「終了する」を選んだあとか（isQuitConfirmed）。 */
  quitConfirmed: boolean
}

/** `dialog.showMessageBox` に渡す設定（electron の型には依存しない）。detail は処理中の確認だけ。 */
export type CloseDialogOptions = {
  type: 'warning'
  buttons: string[]
  defaultId: number
  cancelId: number
  message: string
  detail?: string
}

export type CloseGuardDecision =
  | { kind: 'pass' }
  | { kind: 'busy'; dialog: CloseDialogOptions }
  | { kind: 'unsaved'; dialog: CloseDialogOptions }

// 閉じる・終了するときの確認。(1) 処理中なら最優先で確認（中断されることを明示）→ (2) 未保存の変更。
//
// ── B'-3d-3: (1)が見るのは closeBlockingBusy だけ（isBusy 全体ではない）─────────────
// AI応答は main でターンが完走するようになり、ウィンドウを閉じても中断されない（activity.ts の
// blocksClose コメント参照）。isBusy（自動更新の再起動ゲート用・AI応答も含む）をそのまま
// この判断で見ると、「実際には中断されないのに中断すると警告する」誤りになるため、
// 「本当に閉じると中断されるもの」だけを別に持つ closeBlockingBusy を見る。
export function closeGuardDecision(input: CloseMarks & { route: CloseRoute; busyAcknowledged: boolean }): CloseGuardDecision {
  // (1) 処理中なら最優先で確認する（公開処理・VPS操作・プロジェクト作成の途中で閉じると中断される）。
  // ただし before-quit で「終了する」を選んだあとは聞かない（同じことを二重に聞かない）。中断を承諾した直後の1回（busyAcknowledged）も聞かない。
  if (input.closeBlockingBusy && !input.quitConfirmed && !input.busyAcknowledged) {
    return {
      kind: 'busy',
      // 公開処理は文言差し替え（roadmap #14）。closeBlockingDetail/closeBlockingConfirm が
      // 空（未指定）のときだけ、従来どおり「中断されます」の一律文言にフォールバックする。
      // フォールバックのボタン名も、押したときの実際の動きどおりにする（2026-10-08 検分 H の双子）: 押すと**ウィンドウが閉じる**
      // だけで、Koto 自体は終了しない（macOS。main.ts の window-all-closed）。この経路（closeWarning を渡さない処理＝新規プロジェクト作成・
      // 公開済みの取り込み・VPS）は画面側が処理を持っているので、ウィンドウを閉じると処理は実際に中断される——「処理は続きます」ではなく、
      // 「中断してウィンドウを閉じる」と言う。以前の「中断して終了」は、アプリが終了するように読めた。
      // （「処理は続きます」〔activity.ts の PUBLISH_CLOSE_CONFIRM_LABEL〕が正しいのは macOS だけ: darwin 以外は window-all-closed で
      // app.quit() するので処理も止まる。配布は mac だけ〔electron-builder.config.js〕なので今は問題ない。）
      // defaultId=1（キャンセル）に Return が付いて青くなるよう、cancelId はボタンの数（2）以上にする。cancelId を defaultId と同じ 1 にすると、
      // macOS ではその Return が Escape に上書きされてどのボタンも青くならず、省くと Electron が defaultId≠0 のとき cancelId=0
      // （＝閉じる側）を当てる。範囲外の cancelId には Escape が付かない。理由と原本の行は quitGuard.ts の quitGuardDecision のコメント。
      // 実機で未確認（署名した版の実機でしか確かめられない）。
      dialog: {
        type: 'warning',
        buttons: [input.closeBlockingConfirm || CLOSE_BUSY_CONFIRM_FALLBACK, CLOSE_CANCEL_LABEL],
        defaultId: 1,
        cancelId: 2,
        message: CLOSE_BUSY_MESSAGE,
        detail: input.closeBlockingDetail || `${input.closeBlockingLabel || '処理'}が進行中です。いま閉じると中断されます。`,
      },
    }
  }
  // (2) 未保存の変更があれば確認ダイアログを出す。「終了する」の印では飛ばさない（ボタン名は道で言い分ける）
  if (!input.hasUnsavedChanges) return { kind: 'pass' }
  const l = UNSAVED_LABELS[input.route]
  return {
    kind: 'unsaved',
    dialog: { type: 'warning', buttons: [l.save, l.discard, CLOSE_CANCEL_LABEL], defaultId: 0, cancelId: 2, message: UNSAVED_MESSAGE },
  }
}

type Pass = { route: 'close' } | { route: 'quit'; blocks: number }
type PendingSave = { route: CloseRoute; keep: boolean; ack: boolean }

// ── 流れ（createCloseGuard）──────────────────────────────────────────
// 決まり（変異テストが固定している。消すと確認が重なる・終わらない・閉じない）:
// ・pass・busyAck は、どの close でも頭で読んで下ろす（1回だけ効く）。pass の片づけは多重の守り（close の pass は onClosed が、quit の pass は quitting と blocks の比べで古いものを捨てる）。
// ・asking を下ろすのは、答えを扱う関数の最初の行で、自分が最新の確認のときだけ（shown === mine）。答えのあとの closeWindow・quit は同期に close を起こしうるので、asking が真だと自分の頼んだ close や終了のやり直しを止めてしまう。最新のときだけなのは、abandonAsk・onClosed のあとに届いた古いシートの遅れた答えが、新しい確認の asking を消さないため。
// ・keep は cancelQuit の前に読む（後だと必ず false）。
// ・pass・busyAck は closeWindow・quit を呼ぶ前に置く（同期に close が起きても受け取れる）。afterSaveAll の閉じる道でも busyAck を closeWindow の前に置く。
// ・ダイアログの失敗は cancelId と同じ。答えの扱いの中で投げたら asking・pass・busyAck・pendingSave を下ろす（投げる前に新しい確認が出ていたら下ろさない）。どれも投げ直さない。
// ・.catch の pendingSave の片づけは、requestSaveAll が投げたときにしか効かない（多重の守り。決まり1 の pass と同じ形）。
// ・答えが届いた時点でウィンドウが閉じていれば（世代が違えば）何もしない。
// ・afterSaveAll は、頼んだ保存（pendingSave）が無ければ閉じない・終えない。
// ・確認を出すときは、前の保存の頼みを捨てる。確認を出す前と、確認を出している間の close を止めるときに、cancelQuit で終了の印を戻す（閉じるのを止めた時点で、進行中の終了は取り消されている）。
// ・処理中の確認の答えでは、どの道でも closeWindow だけを呼ぶ（quit を呼ばない）。
//
// ── main.ts の close の受け口から移したコメント（0.6.45）───────────────
// （判断の分は上の closeGuardDecision の各行の上、答えの扱いの分はこの下の createCloseGuard の各行の上。closed の受け口のコメントは、文を直して main.ts の 'closed' の行の上に残してある）
export function createCloseGuard(deps: {
  /** main の印をいま読む。 */
  marks: () => CloseMarks
  /** quitGuard.isQuitting()。 */
  quitting: () => boolean
  /** quitGuard.blockCount()。 */
  quitBlocks: () => number
  /** quitGuard.reset()（進行中の終了が取り消されたとき）。 */
  cancelQuit: () => void
  /** ダイアログを出し、押されたボタンの番号を返す（拒んだら「キャンセル」と同じに扱う）。 */
  ask: (opts: CloseDialogOptions) => Promise<{ response: number }>
  /** 画面へ全部の保存を頼む（app:save-all）。 */
  requestSaveAll: (route: CloseRoute) => void
  /** Koto のウィンドウを閉じ直す（もう一度 close が起きる）。 */
  closeWindow: () => void
  /** 終了をやり直す（quitGuard.quitAgain）。 */
  quit: (keepConfirmed: boolean) => void
  /** 画面が全部を保存できた（hasUnsavedChanges = false）。 */
  markSaved: () => void
  /** 閉じたウィンドウの画面が登録した印を下ろす（未保存・処理中）。 */
  forgetWindowMarks: () => void
}) {
  let asking = false
  let pass: Pass | null = null
  let busyAck = false
  let pendingSave: PendingSave | null = null
  let generation = 0
  let shown = 0
  return {
    /** mainWindow の 'close' から呼ぶ。止めるなら、戻る前に preventDefault する。投げない・拒まない。 */
    onClose(e: { preventDefault: () => void }): void {
      const p = pass
      pass = null
      const ack = busyAck
      busyAck = false
      if (p && p.route === 'close') return
      if (p && p.route === 'quit' && deps.quitting() && deps.quitBlocks() === p.blocks) return
      if (asking) { e.preventDefault(); deps.cancelQuit(); return }
      const route: CloseRoute = deps.quitting() ? 'quit' : 'close'
      const marks = deps.marks()
      const decision = closeGuardDecision({ ...marks, route, busyAcknowledged: ack })
      if (decision.kind === 'pass') return
      e.preventDefault()
      // ここで進行中の終了は取り消された。「終了する」の印は、どの答えでもここで戻す（次の ⌘Q でまた聞く）。
      // 「保存して終了」で保存に失敗するとウィンドウは開いたままになる——印が残っていると、あとの ⌘Q が聞かずに通り抜ける。
      // 答えのあと終了をやり直すときだけ、戻す前に読んだ「終了する」の印を持ち越す（keep）。
      const keep = marks.quitConfirmed
      deps.cancelQuit()
      pendingSave = null
      asking = true
      const gen = generation
      const mine = ++shown
      const cancelId = decision.dialog.cancelId
      Promise.resolve()
        .then(() => deps.ask(decision.dialog))
        .then(r => r.response, () => cancelId)
        .then(answer => {
          // 自分が最新の確認のときだけ下ろす（abandonAsk・onClosed のあとに届いた古い答えが、新しい確認の asking を消さない）
          if (shown === mine) asking = false
          if (gen !== generation) return
          if (decision.kind === 'busy') {
            // 0（閉じる側）だけ進む。キャンセル（1）・想定外の値・ダイアログの失敗（cancelId の 2）は閉じない
            if (answer !== BUSY_CLOSE_INDEX) return
            // 中断を承諾 → 次の close の1回だけ処理中の確認を飛ばして閉じ直す（busyAck。画面の印は下ろさない）。⌘Q から来ても、閉じるのはウィンドウだけ。
            // 未保存があれば、続けて閉じる道の未保存の確認を出す（「保存してウィンドウを閉じる」なら、保存のあとの close まで飛ばす印を持ち越す）
            busyAck = true
            deps.closeWindow()
            return
          }
          if (answer === UNSAVED_SAVE_INDEX) {
            // 保存して終了・保存してウィンドウを閉じる：画面に全部の保存を頼み、全部書けたら（afterSaveAll）選んだ道を続ける
            pendingSave = { route, keep, ack }
            deps.requestSaveAll(route)
            return
          }
          // キャンセル（2）・想定外の値・ダイアログの失敗: 閉じない・終えない
          if (answer !== UNSAVED_DISCARD_INDEX) return
          if (route === 'quit') {
            pass = { route: 'quit', blocks: deps.quitBlocks() }
            deps.quit(keep)
            return
          }
          pass = { route: 'close' }
          deps.closeWindow()
        })
        .catch(() => {
          if (shown !== mine) return
          asking = false
          pass = null
          busyAck = false
          pendingSave = null
        })
    },
    /** 画面が全部を保存できた（win:quit-after-save）。頼んだ道を続ける。頼んでいなければ印を下ろすだけ。投げない。 */
    afterSaveAll(): void {
      deps.markSaved()
      const a = pendingSave
      pendingSave = null
      if (!a) return
      try {
        if (a.route === 'quit') { deps.quit(a.keep); return }
        busyAck = a.ack
        deps.closeWindow()
      } catch {
        busyAck = false
      }
    },
    /** 確認（処理中・未保存）のシートを出していて、答えをまだ扱っていないか。quitGuard の closeAsking へ渡す。 */
    isAsking(): boolean {
      return asking
    },
    /** 画面の異常・main の例外の「終了」から呼ぶ。出ている確認の答えを捨て、印を下ろす。続く app.quit() を closeAsking と onClose の asking で止めない。シートは、続く close があればその前に Electron が cancelId で終わらせる。残ったシートの答えは世代で捨てる。 */
    abandonAsk(): void {
      generation++
      asking = false
      pass = null
      busyAck = false
      pendingSave = null
    },
    /** mainWindow の 'closed' から呼ぶ。 */
    onClosed(): void {
      generation++
      asking = false
      pass = null
      busyAck = false
      pendingSave = null
      deps.cancelQuit()
      deps.forgetWindowMarks()
    },
  }
}
