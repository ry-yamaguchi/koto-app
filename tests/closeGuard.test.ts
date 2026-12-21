import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  closeGuardDecision, createCloseGuard, UNSAVED_LABELS, UNSAVED_SAVE_INDEX, UNSAVED_DISCARD_INDEX, BUSY_CLOSE_INDEX,
  type CloseMarks, type CloseDialogOptions,
} from '../src/main/closeGuard'
import { createQuitGuard, quitGuardDialogOptions } from '../src/main/quitGuard'
import type { RunningOpInfo } from '../src/main/projectOps'
import type { CloseRoute } from '../src/shared/closeRoute'

// ── 閉じるときの確認の判断（P-229・closeGuard.ts の closeGuardDecision）──────────────────
// 「…して終了」を選んでも Koto が終わらない欠陥と、一度選ぶと確認が出なくなる欠陥を直すとき、
// どの確認を・どの道（終了・閉じる）の名前で出すかを表で固定する。流れ（createCloseGuard）の
// テストは、このファイルの下に P229-b2a 以降が足す。
//   CG1〜CG7 判断（純関数）  CG8 closeGuard.ts・closeRoute.ts の形（electron に触れない）
//   CG10〜CG17d・CG36 流れ（本物の quitGuard と closeGuard を、偽の Koto simulateKoto に流す）
//   CG18〜CG24・CG19b・CG32〜CG34・CG32b 終了の確認（quitGuard）との組み合わせ・処理中の確認・印の持ち越し
//   CG25〜CG31・CG25b・CG26b・CG30e・CG30f・CG35・CG37・CG38 閉じた・頼んでいない・失敗した・投げたとき、画面の異常・main の例外の「終了」

const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf-8')
/** ブロックコメントと、// だけの行を外して読む（コメントに書いた語で通らない・コメントを禁じる語に当てない）。 */
const codeLines = (src: string): string[] =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter(l => !l.trimStart().startsWith('//'))

const ROUTES: CloseRoute[] = ['quit', 'close']
const NONE: CloseMarks = {
  hasUnsavedChanges: false, closeBlockingBusy: false, closeBlockingLabel: '', closeBlockingDetail: '', closeBlockingConfirm: '', quitConfirmed: false,
}
const decide = (route: CloseRoute, marks: Partial<CloseMarks> = {}, busyAcknowledged = false) =>
  closeGuardDecision({ ...NONE, ...marks, route, busyAcknowledged })

const unsavedDialog = (buttons: string[]) => ({
  kind: 'unsaved',
  dialog: { type: 'warning', buttons, defaultId: 0, cancelId: 2, message: '未保存の変更があります' },
})
const busyDialog = (buttons: string[], detail: string) => ({
  kind: 'busy',
  dialog: { type: 'warning', buttons, defaultId: 1, cancelId: 2, message: '処理を実行中です', detail },
})

describe('CG: 閉じるときの確認の判断（closeGuardDecision）', () => {
  it('CG1 印が無ければ、どちらの道でも pass（quitConfirmed・busyAcknowledged の4通りすべて）', () => {
    for (const route of ROUTES) {
      for (const quitConfirmed of [false, true]) {
        for (const busyAcknowledged of [false, true]) {
          expect(decide(route, { quitConfirmed }, busyAcknowledged)).toStrictEqual({ kind: 'pass' })
        }
      }
    }
  })

  it('CG2 未保存・終了の道 → 「…して終了」の確認（detail のキーが無い）', () => {
    expect(decide('quit', { hasUnsavedChanges: true })).toStrictEqual(
      unsavedDialog(['保存して終了', '保存せずに終了', 'キャンセル']),
    )
    expect('detail' in (decide('quit', { hasUnsavedChanges: true }) as { dialog: object }).dialog).toBe(false)
  })

  it('CG3 未保存・閉じる道 → 「…ウィンドウを閉じる」の確認（同じ形でボタン名だけ違う）', () => {
    expect(decide('close', { hasUnsavedChanges: true })).toStrictEqual(
      unsavedDialog(['保存してウィンドウを閉じる', '保存せずにウィンドウを閉じる', 'キャンセル']),
    )
  })

  it('CG4 処理中 → どちらの道でも同じ busy の確認（差し替えなし・名前つき・差し替えあり）', () => {
    for (const route of ROUTES) {
      expect(decide(route, { closeBlockingBusy: true })).toStrictEqual(
        busyDialog(['中断してウィンドウを閉じる', 'キャンセル'], '処理が進行中です。いま閉じると中断されます。'),
      )
      expect(decide(route, { closeBlockingBusy: true, closeBlockingLabel: 'VPS操作' })).toStrictEqual(
        busyDialog(['中断してウィンドウを閉じる', 'キャンセル'], 'VPS操作が進行中です。いま閉じると中断されます。'),
      )
      expect(decide(route, { closeBlockingBusy: true, closeBlockingConfirm: 'ウィンドウを閉じる（処理は続きます）', closeBlockingDetail: 'X' })).toStrictEqual(
        busyDialog(['ウィンドウを閉じる（処理は続きます）', 'キャンセル'], 'X'),
      )
    }
  })

  it('CG5 処理中でも quitConfirmed か busyAcknowledged が真なら処理中の確認を飛ばす。未保存の確認は印で飛ばさない', () => {
    for (const route of ROUTES) {
      const l = UNSAVED_LABELS[route]
      const unsaved = unsavedDialog([l.save, l.discard, 'キャンセル'])
      // 未保存が無ければ pass
      expect(decide(route, { closeBlockingBusy: true, quitConfirmed: true })).toStrictEqual({ kind: 'pass' })
      expect(decide(route, { closeBlockingBusy: true }, true)).toStrictEqual({ kind: 'pass' })
      expect(decide(route, { closeBlockingBusy: true, quitConfirmed: true }, true)).toStrictEqual({ kind: 'pass' })
      // 未保存があれば、道の名前の未保存の確認が出る
      expect(decide(route, { closeBlockingBusy: true, hasUnsavedChanges: true, quitConfirmed: true })).toStrictEqual(unsaved)
      expect(decide(route, { closeBlockingBusy: true, hasUnsavedChanges: true }, true)).toStrictEqual(unsaved)
      // 「終了する」の印があっても、処理中でなくても、未保存の確認は出る
      expect(decide(route, { hasUnsavedChanges: true, quitConfirmed: true })).toStrictEqual(unsaved)
      expect(decide(route, { hasUnsavedChanges: true, quitConfirmed: true }, true)).toStrictEqual(unsaved)
    }
  })

  it('CG6 処理中と未保存が両方なら busy が先', () => {
    for (const route of ROUTES) {
      expect(decide(route, { closeBlockingBusy: true, hasUnsavedChanges: true }).kind).toBe('busy')
    }
  })

  it('CG7 ボタンの番号の定数が、どちらの道でも「保存して…」「保存せずに…」「閉じる側」を指す', () => {
    for (const route of ROUTES) {
      const unsaved = decide(route, { hasUnsavedChanges: true })
      if (unsaved.kind !== 'unsaved') throw new Error('unsaved の確認が出るはず')
      expect(unsaved.dialog.buttons[UNSAVED_SAVE_INDEX]).toBe(UNSAVED_LABELS[route].save)
      expect(unsaved.dialog.buttons[UNSAVED_DISCARD_INDEX]).toBe(UNSAVED_LABELS[route].discard)
      expect(unsaved.dialog.buttons[UNSAVED_SAVE_INDEX]).toMatch(/^保存して/)
      expect(unsaved.dialog.buttons[UNSAVED_DISCARD_INDEX]).toMatch(/^保存せずに/)
      const busy = decide(route, { closeBlockingBusy: true })
      if (busy.kind !== 'busy') throw new Error('busy の確認が出るはず')
      expect(busy.dialog.buttons[BUSY_CLOSE_INDEX]).toMatch(/^中断して/)
      expect(busy.dialog.buttons[BUSY_CLOSE_INDEX]).not.toBe('キャンセル')
    }
  })
})

describe('CG8: closeGuard.ts・closeRoute.ts は electron に触れず、強制終了の口を持たない', () => {
  const guard = codeLines(read('src/main/closeGuard.ts'))
  const route = codeLines(read('src/shared/closeRoute.ts'))

  it('CG8 closeGuard.ts のコードに electron の import・require・app.exit・process.exit・forceQuit が無い', () => {
    const text = guard.join('\n')
    for (const bad of ["from 'electron'", 'from "electron"', 'require(', 'app.exit(', 'process.exit(', 'forceQuit']) {
      expect(text).not.toContain(bad)
    }
    // 動的な import('electron') も禁じる（from と require( だけでは通る）
    expect(text).not.toMatch(/['"`]electron['"`]/)
    // import は shared の型だけ
    expect(guard.filter(l => l.startsWith('import '))).toStrictEqual(["import type { CloseRoute } from '../shared/closeRoute'"])
  })

  it('CG8 closeRoute.ts は道の型だけを持つ（import も値も無い）', () => {
    expect(route.filter(l => l.trim() !== '')).toStrictEqual(["export type CloseRoute = 'quit' | 'close'"])
  })
})

// ── 流れ（createCloseGuard）を偽の Koto に流す ───────────────────────────────
// 本物の quitGuard と closeGuard を main.ts と同じつなぎで組み、electron の app・ウィンドウ・ダイアログだけを偽にする。
// emit は before-quit・close・closed を出す速さ。'sync' はその場、'async' は setTimeout のあと、'electron' は確かめた Electron の形
// （app.quit()・win.close() の中で before-quit と close を出し、閉じる・終わるのは setTimeout のあと）。
type Emit = 'sync' | 'async' | 'electron'
const BOTH: readonly Emit[] = ['sync', 'async', 'electron']
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)) }

type FakeDialog = {
  opts: CloseDialogOptions
  /** ウィンドウが開いているときに出た（そのウィンドウのシートとして扱う） */
  sheet: boolean
  answered: boolean
  settle: (r: { response: number }) => void
  reject: (e: Error) => void
}

function simulateKoto({ emit }: { emit: Emit }) {
  const marks = {
    hasUnsavedChanges: false, closeBlockingBusy: false, closeBlockingLabel: '', closeBlockingDetail: '', closeBlockingConfirm: '',
  }
  const running: RunningOpInfo[] = []
  const win = { open: true }
  const state = { quitted: false, closeEvents: 0 }
  // ほかの before-quit の受け手が止める形（quitGuard より先に preventDefault する）
  const flags = { blockOtherBeforeQuit: false }
  const dialogs: FakeDialog[] = []
  const saveAll: CloseRoute[] = []
  const calls = { closeWindow: 0, quit: 0 }
  // 次の1回だけ失敗させる口。closeWindow は 'before'（閉じずに投げる）か 'after'（win.close() を呼んだあとで投げる）。ask は同期に投げる。quit は quitGuard へ渡す前に投げる
  const failNext: { closeWindow: null | 'before' | 'after'; ask: boolean; quit: boolean } = { closeWindow: null, ask: false, quit: false }

  const makeEvent = () => ({
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true },
  })

  const askDialog = (opts: CloseDialogOptions): Promise<{ response: number }> =>
    new Promise((resolve, reject) => {
      const d: FakeDialog = {
        opts, sheet: win.open, answered: false,
        settle: r => { d.answered = true; resolve(r) },
        reject: e => { d.answered = true; reject(e) },
      }
      dialogs.push(d)
    })

  // eslint-disable-next-line prefer-const
  let closeGuard: ReturnType<typeof createCloseGuard>
  const quitGuard = createQuitGuard({
    listRunning: () => running,
    ask: d => askDialog(quitGuardDialogOptions(d)).then(r => r.response),
    quit: () => app.quit(),
    closeAsking: () => closeGuard.isAsking(),
  })

  // 閉じるときの確認の受け口へ close を渡す。渡す前に付いている未回答のシートを控え、受け口が戻ったあとで、控えたシートだけを
  // cancelId で終わらせる（Electron は付いているシートを終わらせてから close を出す。その close の受け口が出した新しい確認は終わらせない）
  const dispatchClose = (): boolean => {
    state.closeEvents++
    const sheets = dialogs.filter(d => d.sheet && !d.answered)
    const ev = makeEvent()
    closeGuard.onClose(ev)
    for (const s of sheets) s.settle({ response: s.opts.cancelId })
    return ev.defaultPrevented
  }
  const closeNow = () => {
    if (!win.open) return
    win.open = false
    closeGuard.onClosed()
  }

  const app = {
    quit(): void {
      const run = () => {
        const ev = makeEvent()
        if (flags.blockOtherBeforeQuit) ev.preventDefault()
        quitGuard.onBeforeQuit(ev)
        if (ev.defaultPrevented) return
        if (!win.open) { state.quitted = true; return }
        if (dispatchClose()) return
        if (emit === 'electron') {
          setTimeout(() => { closeNow(); state.quitted = true }, 0)
          return
        }
        closeNow()
        state.quitted = true
      }
      if (emit === 'async') setTimeout(run, 0)
      else run()
    },
  }
  const winClose = (): void => {
    const run = () => {
      if (!win.open) return
      if (dispatchClose()) return
      if (emit === 'electron') setTimeout(closeNow, 0)
      else closeNow()
    }
    if (emit === 'async') setTimeout(run, 0)
    else run()
  }

  closeGuard = createCloseGuard({
    marks: () => ({ ...marks, quitConfirmed: quitGuard.isQuitConfirmed() }),
    quitting: () => quitGuard.isQuitting(),
    quitBlocks: () => quitGuard.blockCount(),
    cancelQuit: () => quitGuard.reset(),
    ask: o => {
      if (failNext.ask) { failNext.ask = false; throw new Error('ask threw') }
      return askDialog(o)
    },
    requestSaveAll: r => { saveAll.push(r) },
    closeWindow: () => {
      calls.closeWindow++
      if (failNext.closeWindow === 'before') { failNext.closeWindow = null; throw new Error('closeWindow threw') }
      winClose()
      if (failNext.closeWindow === 'after') { failNext.closeWindow = null; throw new Error('closeWindow threw after') }
    },
    quit: k => { calls.quit++; if (failNext.quit) { failNext.quit = false; throw new Error('quit threw') } quitGuard.quitAgain(k) },
    markSaved: () => { marks.hasUnsavedChanges = false },
    forgetWindowMarks: () => { marks.hasUnsavedChanges = false; marks.closeBlockingBusy = false },
  })

  const latest = (): FakeDialog => {
    const d = [...dialogs].reverse().find(x => !x.answered)
    if (!d) throw new Error('未回答のダイアログが無い')
    return d
  }
  return {
    marks, running, win, state, dialogs, saveAll, calls, failNext, quitGuard, closeGuard,
    get blockOtherBeforeQuit() { return flags.blockOtherBeforeQuit },
    set blockOtherBeforeQuit(v: boolean) { flags.blockOtherBeforeQuit = v },
    pressCmdQ: () => app.quit(),
    pressClose: () => winClose(),
    reopen: () => { win.open = true },
    rendererSaved: () => closeGuard.afterSaveAll(),
    // 画面の異常・main の例外のダイアログの「終了」（main.ts の crashGuard の quit と同じ順。画面の異常は forget: true・main の例外は false）
    crashQuit: ({ forget }: { forget: boolean }) => {
      closeGuard.abandonAsk()
      if (forget) { marks.hasUnsavedChanges = false; marks.closeBlockingBusy = false }
      app.quit()
    },
    /** いちばん新しい未回答のダイアログへ、ボタンの名前で答える（並びに頼らない） */
    answer: (label: string) => {
      const d = latest()
      const i = d.opts.buttons.indexOf(label)
      if (i < 0) throw new Error(`ボタンが無い: ${label}`)
      d.settle({ response: i })
    },
    answerIndex: (n: number) => latest().settle({ response: n }),
    fail: () => latest().reject(new Error('dialog failed')),
    buttonsOfLatest: () => dialogs[dialogs.length - 1].opts.buttons,
  }
}

describe('CG 流れ: createCloseGuard を偽の Koto に流す', () => {
  // 未処理の拒否は、どのテストでも 0（受け口・IPC の受け口へ例外を出さない）
  let unhandled = 0
  const onUnhandled = () => { unhandled++ }
  beforeEach(() => { unhandled = 0; process.on('unhandledRejection', onUnhandled) })
  afterEach(async () => {
    await settle()
    process.off('unhandledRejection', onUnhandled)
    expect(unhandled).toBe(0)
  })

  const QUIT = UNSAVED_LABELS.quit
  const CLOSE = UNSAVED_LABELS.close

  describe.each(BOTH)('［%s］', emit => {
    it('CG10 ⌘Q・未保存 → 確認は1つで「…して終了」→「保存せずに終了」→ 終わる', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressCmdQ()
      await settle()
      expect(k.dialogs).toHaveLength(1)
      expect(k.buttonsOfLatest()).toStrictEqual([QUIT.save, QUIT.discard, 'キャンセル'])
      expect(k.state.quitted).toBe(false)
      k.answer(QUIT.discard)
      await settle()
      expect(k.state.quitted).toBe(true)
      expect(k.dialogs).toHaveLength(1)
    })

    it('CG11 ⌘Q・未保存 →「保存して終了」→ saveAll が [quit] → 保存できたら終わる', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressCmdQ()
      await settle()
      k.answer(QUIT.save)
      await settle()
      expect(k.saveAll).toStrictEqual(['quit'])
      expect(k.state.quitted).toBe(false)
      k.rendererSaved()
      await settle()
      expect(k.state.quitted).toBe(true)
      expect(k.dialogs).toHaveLength(1)
    })

    it('CG13 閉じる道・未保存 →「保存せずにウィンドウを閉じる」→ 閉じるだけ。開き直して未保存にすると確認がまた出る', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      expect(k.buttonsOfLatest()).toStrictEqual([CLOSE.save, CLOSE.discard, 'キャンセル'])
      k.answer(CLOSE.discard)
      await settle()
      expect(k.win.open).toBe(false)
      expect(k.state.quitted).toBe(false)
      expect(k.marks.hasUnsavedChanges).toBe(false)
      expect(k.dialogs).toHaveLength(1)
      // 開き直して未保存にし、また閉じる: 確認がまた出る（前の「保存せずに」を使い回さない）
      k.reopen()
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      expect(k.dialogs).toHaveLength(2)
      // キャンセルして ⌘Q: 終了の道の確認が出る
      k.answer('キャンセル')
      await settle()
      k.pressCmdQ()
      await settle()
      expect(k.dialogs).toHaveLength(3)
      expect(k.buttonsOfLatest()).toStrictEqual([QUIT.save, QUIT.discard, 'キャンセル'])
    })

    it('CG14 閉じる道・未保存 →「保存してウィンドウを閉じる」→ saveAll が [close] → 保存できたら閉じる（終わらない）', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      k.answer(CLOSE.save)
      await settle()
      expect(k.saveAll).toStrictEqual(['close'])
      expect(k.win.open).toBe(true)
      k.rendererSaved()
      await settle()
      expect(k.win.open).toBe(false)
      expect(k.state.quitted).toBe(false)
      expect(k.dialogs).toHaveLength(1)
    })

    it('CG17 確認が出ている間の ⌘Q は before-quit で止まり、確認は残る。そのあと「保存せずにウィンドウを閉じる」で閉じるだけ', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      expect(k.state.closeEvents).toBe(1)
      const before = k.quitGuard.blockCount()
      k.pressCmdQ()
      await settle()
      expect(k.quitGuard.blockCount()).toBe(before + 1)
      expect(k.state.closeEvents).toBe(1)
      expect(k.dialogs).toHaveLength(1)
      expect(k.dialogs[0].answered).toBe(false)
      expect(k.state.quitted).toBe(false)
      k.answer(CLOSE.discard)
      await settle()
      expect(k.win.open).toBe(false)
      expect(k.state.quitted).toBe(false)
    })

    it('CG17b 確認が出ている間の ⌘Q のあと「キャンセル」→ 次に閉じると閉じる道の確認が出る', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      k.pressCmdQ()
      await settle()
      expect(k.dialogs).toHaveLength(1)
      expect(k.dialogs[0].answered).toBe(false)
      k.answer('キャンセル')
      await settle()
      expect(k.quitGuard.isQuitting()).toBe(false)
      k.pressClose()
      await settle()
      expect(k.buttonsOfLatest()).toStrictEqual([CLOSE.save, CLOSE.discard, 'キャンセル'])
      k.answer(CLOSE.discard)
      await settle()
      expect(k.win.open).toBe(false)
      expect(k.state.quitted).toBe(false)
    })

    it('CG17c 確認が出ている間にもう一度 close → 確認は重ならず、シートが cancelId で終わっても何も閉じない。次の close で確認がまた出る', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      k.pressClose()
      expect(k.dialogs).toHaveLength(1)
      await settle()
      expect(k.dialogs).toHaveLength(1)
      expect(k.dialogs[0].answered).toBe(true)
      expect(k.win.open).toBe(true)
      expect(k.state.quitted).toBe(false)
      expect(k.calls).toStrictEqual({ closeWindow: 0, quit: 0 })
      expect(k.saveAll).toStrictEqual([])
      k.pressClose()
      await settle()
      expect(k.dialogs).toHaveLength(2)
    })

    it('CG36 確認が出ている間に ⌘Q を2回 → 確認は1つのまま未回答。「保存せずに終了」で終わる（止めた ⌘Q が、やり直しの終了を止めない）', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressCmdQ()
      await settle()
      k.pressCmdQ()
      k.pressCmdQ()
      await settle()
      expect(k.dialogs).toHaveLength(1)
      expect(k.dialogs[0].answered).toBe(false)
      expect(k.state.quitted).toBe(false)
      k.answer(QUIT.discard)
      await settle()
      expect(k.state.quitted).toBe(true)
      expect(k.dialogs).toHaveLength(1)
    })
  })

  // P229-b2b: 終了の確認（quitGuard）との組み合わせ・処理中の確認・印の持ち越し
  const QG_QUIT = '終了する（処理は途中で止まります）'
  const BUSY_OP: RunningOpInfo = { projectDir: '/tmp/p', op: '公開', target: 'unknown' }
  const quitGuardAsked = (k: ReturnType<typeof simulateKoto>) => k.dialogs.filter(d => d.opts.buttons.includes(QG_QUIT)).length

  describe.each(BOTH)('［%s］', emit => {
    it('CG18 main の処理＋未保存＋⌘Q → quitGuard の確認 →「終了する」→ 未保存の確認 →「保存せずに終了」→ 終わる。quitGuard は二度聞かない', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.running.push(BUSY_OP)
      k.pressCmdQ()
      await settle()
      expect(k.buttonsOfLatest()).toStrictEqual(['キャンセル', QG_QUIT])
      k.answer(QG_QUIT)
      await settle()
      expect(k.buttonsOfLatest()).toStrictEqual([QUIT.save, QUIT.discard, 'キャンセル'])
      expect(k.state.quitted).toBe(false)
      k.answer(QUIT.discard)
      await settle()
      expect(k.state.quitted).toBe(true)
      expect(quitGuardAsked(k)).toBe(1)
      expect(k.dialogs).toHaveLength(2)
    })

    it('CG19b 保存の道が「終了する」の印を持ち越す: 保存の途中で処理が走り出すと、保存のあとに quitGuard の確認が出る（聞かずに終わらない）', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressCmdQ()
      await settle()
      k.answer(QUIT.save)
      await settle()
      expect(k.saveAll).toStrictEqual(['quit'])
      k.running.push(BUSY_OP)
      k.rendererSaved()
      await settle()
      expect(k.dialogs).toHaveLength(2)
      expect(k.buttonsOfLatest()).toStrictEqual(['キャンセル', QG_QUIT])
      expect(k.state.quitted).toBe(false)
      expect(k.win.open).toBe(true)
      k.answer('キャンセル')
      await settle()
      expect(k.state.quitted).toBe(false)
      expect(k.win.open).toBe(true)
      expect(k.quitGuard.isQuitConfirmed()).toBe(false)
    })

    it('CG20 未保存の確認の間に処理が走り出し、「保存せずに終了」→ quitGuard で「キャンセル」→ 終わらない。あとの ⌘Q では未保存の確認がまた出る。「終了する」なら未保存の確認がもう一度出る', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressCmdQ()
      await settle()
      k.running.push(BUSY_OP)
      k.answer(QUIT.discard)
      await settle()
      expect(k.buttonsOfLatest()).toStrictEqual(['キャンセル', QG_QUIT])
      k.answer('キャンセル')
      await settle()
      expect(k.state.quitted).toBe(false)
      k.running.length = 0
      k.pressCmdQ()
      await settle()
      expect(k.state.quitted).toBe(false)
      expect(k.dialogs).toHaveLength(3)
      expect(k.buttonsOfLatest()).toStrictEqual([QUIT.save, QUIT.discard, 'キャンセル'])

      // 別の流れ: quitGuard の確認で「終了する」→ 未保存の確認がもう一度出る（安全側）
      const j = simulateKoto({ emit })
      j.marks.hasUnsavedChanges = true
      j.pressCmdQ()
      await settle()
      j.running.push(BUSY_OP)
      j.answer(QUIT.discard)
      await settle()
      j.answer(QG_QUIT)
      await settle()
      expect(j.dialogs).toHaveLength(3)
      expect(j.buttonsOfLatest()).toStrictEqual([QUIT.save, QUIT.discard, 'キャンセル'])
      expect(j.state.quitted).toBe(false)
    })

    it('CG21 閉じる・処理中（main の記録なし）→ 処理中の確認 →「中断してウィンドウを閉じる」→ 閉じる（終わらない）', async () => {
      const k = simulateKoto({ emit })
      k.marks.closeBlockingBusy = true
      k.pressClose()
      await settle()
      expect(k.buttonsOfLatest()[BUSY_CLOSE_INDEX]).toBe('中断してウィンドウを閉じる')
      k.answer('中断してウィンドウを閉じる')
      await settle()
      expect(k.win.open).toBe(false)
      expect(k.state.quitted).toBe(false)
      expect(k.marks.closeBlockingBusy).toBe(false)
      expect(k.dialogs).toHaveLength(1)
    })

    it('CG22 処理中＋未保存 → 処理中 →「中断して…」→ 未保存（閉じる道）→「キャンセル」→ 開いたまま。閉じると処理中の確認がまた出る', async () => {
      const k = simulateKoto({ emit })
      k.marks.closeBlockingBusy = true
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      k.answer('中断してウィンドウを閉じる')
      await settle()
      expect(k.dialogs).toHaveLength(2)
      expect(k.buttonsOfLatest()).toStrictEqual([CLOSE.save, CLOSE.discard, 'キャンセル'])
      k.answer('キャンセル')
      await settle()
      expect(k.win.open).toBe(true)
      k.pressClose()
      await settle()
      expect(k.dialogs).toHaveLength(3)
      expect(k.buttonsOfLatest()[BUSY_CLOSE_INDEX]).toBe('中断してウィンドウを閉じる')
    })

    it('CG23 ⌘Q・処理中（画面の印だけ）→ 処理中の確認 →「中断してウィンドウを閉じる」→ 閉じるだけ。終わらない', async () => {
      const k = simulateKoto({ emit })
      k.marks.closeBlockingBusy = true
      k.pressCmdQ()
      await settle()
      expect(k.dialogs).toHaveLength(1)
      k.answer('中断してウィンドウを閉じる')
      await settle()
      expect(k.win.open).toBe(false)
      expect(k.state.quitted).toBe(false)
      expect(k.calls.quit).toBe(0)
      expect(k.calls.closeWindow).toBe(1)
    })

    it('CG32 処理中＋未保存 → 中断 → 未保存 →「保存してウィンドウを閉じる」→ 保存できたら閉じる。処理中の確認は全部で1つ', async () => {
      const k = simulateKoto({ emit })
      k.marks.closeBlockingBusy = true
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      k.answer('中断してウィンドウを閉じる')
      await settle()
      k.answer(CLOSE.save)
      await settle()
      expect(k.saveAll).toStrictEqual(['close'])
      k.rendererSaved()
      await settle()
      expect(k.win.open).toBe(false)
      expect(k.state.quitted).toBe(false)
      expect(k.dialogs).toHaveLength(2)
    })

    it('CG32b 未保存だけ →「保存してウィンドウを閉じる」→ 保存の途中で処理が走り出す → 保存できたあと処理中の確認が出る（承諾していない印を持ち越さない）', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      k.answer(CLOSE.save)
      await settle()
      expect(k.saveAll).toStrictEqual(['close'])
      k.marks.closeBlockingBusy = true
      k.rendererSaved()
      await settle()
      expect(k.win.open).toBe(true)
      expect(k.dialogs).toHaveLength(2)
      expect(k.buttonsOfLatest()[BUSY_CLOSE_INDEX]).toBe('中断してウィンドウを閉じる')
    })

    it('CG33 処理中の確認で、キャンセル・範囲外・-1・ダイアログの失敗 → 閉じない。次に閉じるとまた聞く', async () => {
      const answers: Array<(k: ReturnType<typeof simulateKoto>) => void> = [
        k => k.answer('キャンセル'),
        k => k.answerIndex(2),
        k => k.answerIndex(-1),
        k => k.fail(),
      ]
      for (const ans of answers) {
        const k = simulateKoto({ emit })
        k.marks.closeBlockingBusy = true
        k.pressClose()
        await settle()
        ans(k)
        await settle()
        expect(k.win.open).toBe(true)
        expect(k.calls.closeWindow).toBe(0)
        k.pressClose()
        await settle()
        expect(k.dialogs).toHaveLength(2)
        expect(k.buttonsOfLatest()[BUSY_CLOSE_INDEX]).toBe('中断してウィンドウを閉じる')
      }
    })

    it('CG34 「保存せずに終了」でやり直した終了を、ほかの before-quit の受け手が止めた → 終わらない。次の閉じるでは閉じる道の確認が出る', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressCmdQ()
      await settle()
      k.blockOtherBeforeQuit = true
      k.answer(QUIT.discard)
      await settle()
      expect(k.state.quitted).toBe(false)
      expect(k.quitGuard.isQuitting()).toBe(false)
      expect(k.win.open).toBe(true)
      k.blockOtherBeforeQuit = false
      k.pressClose()
      await settle()
      expect(k.win.open).toBe(true)
      expect(k.dialogs).toHaveLength(2)
      expect(k.buttonsOfLatest()).toStrictEqual([CLOSE.save, CLOSE.discard, 'キャンセル'])
    })
  })

  it('CG19 main の処理＋未保存＋⌘Q → quitGuard →「終了する」→ 未保存 →「保存して終了」→ 保存できたら終わる。quitGuard は二度聞かない', async () => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.hasUnsavedChanges = true
    k.running.push(BUSY_OP)
    k.pressCmdQ()
    await settle()
    k.answer(QG_QUIT)
    await settle()
    k.answer(QUIT.save)
    await settle()
    expect(k.saveAll).toStrictEqual(['quit'])
    expect(k.state.quitted).toBe(false)
    k.rendererSaved()
    await settle()
    expect(k.state.quitted).toBe(true)
    expect(quitGuardAsked(k)).toBe(1)
  })

  it('CG24 main の処理＋画面の処理中の印＋⌘Q → quitGuard →「終了する」→ 処理中の確認は出ない → 終わる', async () => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.closeBlockingBusy = true
    k.running.push(BUSY_OP)
    k.pressCmdQ()
    await settle()
    k.answer(QG_QUIT)
    await settle()
    expect(k.state.quitted).toBe(true)
    expect(k.dialogs).toHaveLength(1)
  })

  // 印の無いものは、厳しいほう（その場で出す）で流す
  it('CG12 ⌘Q・未保存 →「保存して終了」→ 保存できない → 開いたまま・終わらない・isQuitting は偽。続けて閉じると「…ウィンドウを閉じる」の確認', async () => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.hasUnsavedChanges = true
    k.pressCmdQ()
    await settle()
    k.answer(QUIT.save)
    await settle()
    expect(k.saveAll).toStrictEqual(['quit'])
    expect(k.win.open).toBe(true)
    expect(k.state.quitted).toBe(false)
    expect(k.quitGuard.isQuitting()).toBe(false)
    k.pressClose()
    await settle()
    expect(k.dialogs).toHaveLength(2)
    expect(k.buttonsOfLatest()).toStrictEqual([CLOSE.save, CLOSE.discard, 'キャンセル'])
  })

  const route = { quit: (k: ReturnType<typeof simulateKoto>) => k.pressCmdQ(), close: (k: ReturnType<typeof simulateKoto>) => k.pressClose() }

  it.each(['quit', 'close'] as const)('CG15 未保存の確認（%s の道）で キャンセル・範囲外・-1 → 何も起きない。次にまた聞く', async r => {
    const answers: Array<(k: ReturnType<typeof simulateKoto>) => void> = [
      k => k.answer('キャンセル'),
      k => k.answerIndex(3),
      k => k.answerIndex(-1),
    ]
    for (const ans of answers) {
      const k = simulateKoto({ emit: 'sync' })
      k.marks.hasUnsavedChanges = true
      route[r](k)
      await settle()
      ans(k)
      await settle()
      expect(k.win.open).toBe(true)
      expect(k.state.quitted).toBe(false)
      expect(k.quitGuard.isQuitting()).toBe(false)
      expect(k.quitGuard.isQuitConfirmed()).toBe(false)
      expect(k.calls).toStrictEqual({ closeWindow: 0, quit: 0 })
      expect(k.saveAll).toStrictEqual([])
      route[r](k)
      await settle()
      expect(k.dialogs).toHaveLength(2)
    }
  })

  it.each(['quit', 'close'] as const)('CG16 未保存の確認のダイアログが拒む（%s の道）→ キャンセルと同じ。次にまた聞く', async r => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.hasUnsavedChanges = true
    route[r](k)
    await settle()
    k.fail()
    await settle()
    expect(k.win.open).toBe(true)
    expect(k.state.quitted).toBe(false)
    expect(k.calls).toStrictEqual({ closeWindow: 0, quit: 0 })
    expect(k.saveAll).toStrictEqual([])
    route[r](k)
    await settle()
    expect(k.dialogs).toHaveLength(2)
  })

  it('CG17d 確認を出している間の onClose は止めて終了の印を戻す（ask は増えない）。答えが決着すると isAsking は偽。onClosed でも偽', async () => {
    let cancelQuit = 0
    let ask = 0
    let resolveAsk: (r: { response: number }) => void = () => {}
    const g = createCloseGuard({
      marks: () => ({ ...NONE, hasUnsavedChanges: true }),
      quitting: () => false,
      quitBlocks: () => 0,
      cancelQuit: () => { cancelQuit++ },
      ask: () => { ask++; return new Promise(r => { resolveAsk = r }) },
      requestSaveAll: () => {},
      closeWindow: () => {},
      quit: () => {},
      markSaved: () => {},
      forgetWindowMarks: () => {},
    })
    const ev = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true } })
    const e1 = ev()
    g.onClose(e1)
    expect(g.isAsking()).toBe(true)
    await settle()
    expect(e1.defaultPrevented).toBe(true)
    expect(ask).toBe(1)
    expect(cancelQuit).toBe(1)
    expect(g.isAsking()).toBe(true)
    const e2 = ev()
    g.onClose(e2)
    expect(e2.defaultPrevented).toBe(true)
    expect(cancelQuit).toBe(2)
    expect(ask).toBe(1)
    expect(g.isAsking()).toBe(true)
    await settle()
    expect(ask).toBe(1)
    expect(g.isAsking()).toBe(true)
    resolveAsk({ response: 2 })
    await settle()
    expect(g.isAsking()).toBe(false)
    // もう一度確認を出してから onClosed（決着しないシート）しても偽
    g.onClose(ev())
    await settle()
    expect(ask).toBe(2)
    expect(g.isAsking()).toBe(true)
    g.onClosed()
    expect(g.isAsking()).toBe(false)
  })

  // P229-b2c: 閉じた・頼んでいない・失敗した・投げたとき、画面の異常・main の例外の「終了」
  const evOf = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true } })
  const countingDeps = (over: Partial<Parameters<typeof createCloseGuard>[0]> = {}) => {
    const n = { cancelQuit: 0, forget: 0, ask: 0 }
    const deps: Parameters<typeof createCloseGuard>[0] = {
      marks: () => ({ ...NONE, hasUnsavedChanges: true }),
      quitting: () => false,
      quitBlocks: () => 0,
      cancelQuit: () => { n.cancelQuit++ },
      ask: () => { n.ask++; return new Promise<{ response: number }>(() => {}) },
      requestSaveAll: () => {},
      closeWindow: () => {},
      quit: () => {},
      markSaved: () => {},
      forgetWindowMarks: () => { n.forget++ },
      ...over,
    }
    return { n, deps }
  }

  it('CG25 確認が出ている間にウィンドウが閉じた（onClosed）→ 遅れて届いた答えは何も起こさない', async () => {
    const cases: Array<{ name: string; setup: (k: ReturnType<typeof simulateKoto>) => void; start: (k: ReturnType<typeof simulateKoto>) => void; label: string }> = [
      { name: '保存せずに終了', setup: k => { k.marks.hasUnsavedChanges = true }, start: k => k.pressCmdQ(), label: QUIT.discard },
      { name: '保存してウィンドウを閉じる', setup: k => { k.marks.hasUnsavedChanges = true }, start: k => k.pressClose(), label: CLOSE.save },
      { name: '中断してウィンドウを閉じる', setup: k => { k.marks.closeBlockingBusy = true }, start: k => k.pressClose(), label: '中断してウィンドウを閉じる' },
    ]
    for (const c of cases) {
      const k = simulateKoto({ emit: 'sync' })
      c.setup(k)
      c.start(k)
      await settle()
      expect(k.dialogs, c.name).toHaveLength(1)
      k.closeGuard.onClosed()
      k.answer(c.label)
      await settle()
      expect(k.calls, c.name).toStrictEqual({ closeWindow: 0, quit: 0 })
      expect(k.saveAll, c.name).toStrictEqual([])
    }
  })

  it('CG26 頼んでいない afterSaveAll は、未保存の印を下ろすだけ。閉じない・終わらない', async () => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.hasUnsavedChanges = true
    k.rendererSaved()
    await settle()
    expect(k.marks.hasUnsavedChanges).toBe(false)
    expect(k.win.open).toBe(true)
    expect(k.state.quitted).toBe(false)
    expect(k.calls.closeWindow).toBe(0)
    expect(k.calls.quit).toBe(0)
  })

  it('CG25b 保存を頼んだあとにウィンドウが閉じた（onClosed）→ 遅れて届いた afterSaveAll は閉じない', async () => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.hasUnsavedChanges = true
    k.pressClose()
    await settle()
    k.answer(CLOSE.save)
    await settle()
    expect(k.saveAll).toStrictEqual(['close'])
    k.closeGuard.onClosed()
    k.reopen()
    k.rendererSaved()
    await settle()
    expect(k.calls.closeWindow).toBe(0)
    expect(k.win.open).toBe(true)
  })

  it('CG26b 頼んだ保存は1回だけ効く: やり直した終了を quitGuard が止めて「キャンセル」→ もう一度 afterSaveAll が来ても何もしない', async () => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.hasUnsavedChanges = true
    k.pressCmdQ()
    await settle()
    k.answer(QUIT.save)
    await settle()
    expect(k.saveAll).toStrictEqual(['quit'])
    k.running.push({ projectDir: '/tmp/p', op: '公開', target: 'unknown' })
    k.rendererSaved()
    await settle()
    expect(k.dialogs).toHaveLength(2)
    k.answer('キャンセル')
    await settle()
    expect(k.calls.quit).toBe(1)
    k.rendererSaved()
    await settle()
    expect(k.calls.quit).toBe(1)
    expect(k.dialogs).toHaveLength(2)
    expect(k.state.quitted).toBe(false)
  })

  it('CG27a 保存の途中の閉じるで新しい確認が出ている間に、前の保存が終わっても閉じない。新しい確認で「キャンセル」→ 開いたまま', async () => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.hasUnsavedChanges = true
    k.pressClose()
    await settle()
    k.answer(CLOSE.save)
    await settle()
    expect(k.saveAll).toStrictEqual(['close'])
    k.pressClose()
    await settle()
    expect(k.dialogs).toHaveLength(2)
    k.rendererSaved()
    await settle()
    expect(k.calls.closeWindow).toBe(0)
    expect(k.win.open).toBe(true)
    k.answer('キャンセル')
    await settle()
    expect(k.win.open).toBe(true)
    expect(k.calls.closeWindow).toBe(0)
  })

  describe.each(BOTH)('［%s］', emit => {
    it('CG27b 保存の途中の閉じるで出た新しい確認に「キャンセル」→ そのあと前の保存が終わっても開いたまま', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      k.answer(CLOSE.save)
      await settle()
      k.pressClose()
      await settle()
      expect(k.dialogs).toHaveLength(2)
      k.answer('キャンセル')
      await settle()
      k.rendererSaved()
      await settle()
      expect(k.win.open).toBe(true)
      expect(k.calls.closeWindow).toBe(0)
    })

    it('CG28 印が無ければ、⌘Q で終わり、閉じるで閉じる（ダイアログなし）。ウィンドウが無くても ⌘Q で終わる', async () => {
      const a = simulateKoto({ emit })
      a.pressCmdQ()
      await settle()
      expect(a.state.quitted).toBe(true)
      expect(a.dialogs).toHaveLength(0)
      const b = simulateKoto({ emit })
      b.pressClose()
      await settle()
      expect(b.win.open).toBe(false)
      expect(b.state.quitted).toBe(false)
      expect(b.dialogs).toHaveLength(0)
      const c = simulateKoto({ emit })
      c.win.open = false
      c.pressCmdQ()
      await settle()
      expect(c.state.quitted).toBe(true)
    })

    it('CG35 CG32 の流れで、保存のあとの closeWindow が閉じずに投げる → afterSaveAll は投げず開いたまま。閉じると処理中の確認がまた出る', async () => {
      const k = simulateKoto({ emit })
      k.marks.closeBlockingBusy = true
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      k.answer('中断してウィンドウを閉じる')
      await settle()
      k.answer(CLOSE.save)
      await settle()
      expect(k.saveAll).toStrictEqual(['close'])
      k.failNext.closeWindow = 'before'
      expect(() => k.rendererSaved()).not.toThrow()
      await settle()
      expect(k.win.open).toBe(true)
      k.pressClose()
      await settle()
      expect(k.dialogs).toHaveLength(3)
      expect(k.buttonsOfLatest()[BUSY_CLOSE_INDEX]).toBe('中断してウィンドウを閉じる')
    })

    it('CG37 閉じるときの確認が出ている間に、画面の異常の「終了」（印を捨てる）→ 終わる。確認は増えず、黙って止まらない', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      expect(k.dialogs).toHaveLength(1)
      expect(k.closeGuard.isAsking()).toBe(true)
      const blocks = k.quitGuard.blockCount()
      k.crashQuit({ forget: true })
      await settle()
      expect(k.state.quitted).toBe(true)
      expect(k.dialogs).toHaveLength(1)
      expect(k.closeGuard.isAsking()).toBe(false)
      expect(k.quitGuard.blockCount()).toBe(blocks)
    })

    it('CG38 同じ流れで、main の例外の「終了」（印を捨てない）→ 古いシートは終わり、「…して終了」の確認が1つ出る。古い答えのあとも asking は真。「保存せずに終了」で終わる', async () => {
      const k = simulateKoto({ emit })
      k.marks.hasUnsavedChanges = true
      k.pressClose()
      await settle()
      k.crashQuit({ forget: false })
      await settle()
      expect(k.dialogs).toHaveLength(2)
      expect(k.dialogs[0].answered).toBe(true)
      expect(k.buttonsOfLatest()).toStrictEqual([QUIT.save, QUIT.discard, 'キャンセル'])
      expect(k.closeGuard.isAsking()).toBe(true)
      expect(k.state.quitted).toBe(false)
      k.answer(QUIT.discard)
      await settle()
      expect(k.state.quitted).toBe(true)
      expect(k.dialogs).toHaveLength(2)
    })
  })

  it('CG29 onClose が戻った時点で、止める close の event は defaultPrevented が真（答えを待つ前に止める）', () => {
    const unsaved = countingDeps()
    const g1 = createCloseGuard(unsaved.deps)
    const e1 = evOf()
    g1.onClose(e1)
    expect(e1.defaultPrevented).toBe(true)
    const busy = countingDeps({ marks: () => ({ ...NONE, closeBlockingBusy: true }) })
    const g2 = createCloseGuard(busy.deps)
    const e2 = evOf()
    g2.onClose(e2)
    expect(e2.defaultPrevented).toBe(true)
  })

  it('CG30a ask が同期に投げる → キャンセルと同じ。次に閉じるとまた聞く（asking が残らない）', async () => {
    for (const r of ['quit', 'close'] as const) {
      const k = simulateKoto({ emit: 'sync' })
      k.marks.hasUnsavedChanges = true
      k.failNext.ask = true
      route[r](k)
      await settle()
      expect(k.dialogs).toHaveLength(0)
      expect(k.win.open).toBe(true)
      expect(k.state.quitted).toBe(false)
      expect(k.calls).toStrictEqual({ closeWindow: 0, quit: 0 })
      expect(k.closeGuard.isAsking()).toBe(false)
      route[r](k)
      await settle()
      expect(k.dialogs).toHaveLength(1)
      expect(k.buttonsOfLatest()).toStrictEqual([UNSAVED_LABELS[r].save, UNSAVED_LABELS[r].discard, 'キャンセル'])
    }
  })

  it('CG30b 「保存せずにウィンドウを閉じる」の closeWindow が閉じずに投げる → 開いたまま。閉じると未保存の確認がまた出る（pass が残らない）', async () => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.hasUnsavedChanges = true
    k.pressClose()
    await settle()
    k.failNext.closeWindow = 'before'
    k.answer(CLOSE.discard)
    await settle()
    expect(k.win.open).toBe(true)
    k.pressClose()
    await settle()
    expect(k.win.open).toBe(true)
    expect(k.dialogs).toHaveLength(2)
    expect(k.buttonsOfLatest()).toStrictEqual([CLOSE.save, CLOSE.discard, 'キャンセル'])
  })

  it('CG30c 「中断してウィンドウを閉じる」の closeWindow が閉じずに投げる → 開いたまま。閉じると処理中の確認がまた出る（busyAck が残らない）', async () => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.closeBlockingBusy = true
    k.pressClose()
    await settle()
    k.failNext.closeWindow = 'before'
    k.answer('中断してウィンドウを閉じる')
    await settle()
    expect(k.win.open).toBe(true)
    k.pressClose()
    await settle()
    expect(k.win.open).toBe(true)
    expect(k.dialogs).toHaveLength(2)
    expect(k.buttonsOfLatest()[BUSY_CLOSE_INDEX]).toBe('中断してウィンドウを閉じる')
  })

  it('CG30d［同期］ closeWindow が close を起こしてから投げた → その close の新しい確認の asking は残る。確認は重ならず、あとの閉じるで処理中の確認が出る', async () => {
    const k = simulateKoto({ emit: 'sync' })
    k.marks.closeBlockingBusy = true
    k.marks.hasUnsavedChanges = true
    k.pressClose()
    await settle()
    k.failNext.closeWindow = 'after'
    k.answer('中断してウィンドウを閉じる')
    await settle()
    expect(k.dialogs).toHaveLength(2)
    expect(k.buttonsOfLatest()).toStrictEqual([CLOSE.save, CLOSE.discard, 'キャンセル'])
    expect(k.closeGuard.isAsking()).toBe(true)
    k.pressClose()
    expect(k.dialogs).toHaveLength(2)
    await settle()
    expect(k.dialogs).toHaveLength(2)
    expect(k.dialogs[1].answered).toBe(true)
    expect(k.win.open).toBe(true)
    expect(k.calls.closeWindow).toBe(1)
    expect(k.saveAll).toStrictEqual([])
    k.pressClose()
    await settle()
    expect(k.dialogs).toHaveLength(3)
    expect(k.buttonsOfLatest()[BUSY_CLOSE_INDEX]).toBe('中断してウィンドウを閉じる')
  })

  it('CG30e 形の違う答え（ask が undefined で決着）→ キャンセルと同じ。次に閉じるとまた聞く（asking が残らない）', async () => {
    for (const r of ['quit', 'close'] as const) {
      const k = simulateKoto({ emit: 'sync' })
      k.marks.hasUnsavedChanges = true
      route[r](k)
      await settle()
      k.dialogs[0].settle(undefined as never)
      await settle()
      expect(k.closeGuard.isAsking()).toBe(false)
      expect(k.calls).toStrictEqual({ closeWindow: 0, quit: 0 })
      expect(k.saveAll).toStrictEqual([])
      route[r](k)
      await settle()
      expect(k.dialogs).toHaveLength(2)
    }
  })

  it('CG30f 終了のやり直しが投げる（答えの扱い・afterSaveAll の両方）→ 投げず開いたまま。次の ⌘Q でまた聞く', async () => {
    const a = simulateKoto({ emit: 'sync' })
    a.marks.hasUnsavedChanges = true
    a.pressCmdQ()
    await settle()
    a.failNext.quit = true
    a.answer(QUIT.discard)
    await settle()
    expect(a.win.open).toBe(true)
    expect(a.state.quitted).toBe(false)
    a.pressCmdQ()
    await settle()
    expect(a.dialogs).toHaveLength(2)
    const b = simulateKoto({ emit: 'sync' })
    b.marks.hasUnsavedChanges = true
    b.pressCmdQ()
    await settle()
    b.answer(QUIT.save)
    await settle()
    expect(b.saveAll).toStrictEqual(['quit'])
    b.failNext.quit = true
    expect(() => b.rendererSaved()).not.toThrow()
    await settle()
    expect(b.win.open).toBe(true)
    expect(b.state.quitted).toBe(false)
  })

  it('CG31 onClosed は終了の印を戻し、画面の印を下ろす（1回ずつ）', () => {
    const { n, deps } = countingDeps()
    const g = createCloseGuard(deps)
    g.onClosed()
    expect(n.cancelQuit).toBe(1)
    expect(n.forget).toBe(1)
  })
})
