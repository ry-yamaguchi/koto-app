import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  quitGuardDecision, createQuitGuard, quitGuardDialogOptions, createQuitAsk,
  type QuitDialogOptions,
  QUIT_GUARD_MESSAGE, QUIT_GUARD_CANCEL_LABEL, QUIT_GUARD_QUIT_LABEL, QUIT_GUARD_QUIT_INDEX,
} from '../src/main/quitGuard'
import { closeGuardDecision, type CloseMarks, BUSY_CLOSE_INDEX, UNSAVED_LABELS } from '../src/main/closeGuard'
import type { CloseRoute } from '../src/shared/closeRoute'
import { listRunningOps, getOps, resetProjectOpsForTests, type RunningOpInfo } from '../src/main/projectOps'
import { withProjectLock } from '../src/main/projectLock'

// ── 終了の歯止め（2026-10-10・0.6.21-rc.1 の実機で見つかった欠陥）──────────────────────────
// 専有型の削除の途中で ⌘Q →「ウィンドウを閉じる（処理は続きます）」→ Dock から開き直す → ところが
// そのあと警告が出ないまま Koto が終了し、削除が途中で止まった。終了の警告は mainWindow の 'close' だけにあり、
// 材料は画面が win:busy で登録した印だった（ウィンドウを閉じると外れ・開き直しても誰も登録せず・
// ウィンドウが無いときの ⌘Q は 'close' が起きない）。main の記録（projectOps）を直接読んで、
// app の 'before-quit' で必ず聞く。
//
// ここで固定するもの:
//   1. 判断（quitGuardDecision・純関数）  2. main の記録を読む listRunningOps（本物の withProjectLock）
//   3. 流れ（createQuitGuard）を本物の記録に流して、聞く・キャンセル・終了する・二重に聞かない
//   3b. ダイアログへ渡す設定と、押されたボタンの扱い（偽のダイアログに流す。Enter・Esc・各ボタン）
//   3c. macOS で Return（青）と Escape が付くボタン（Electron の原本の写し。「キャンセル」が青くなる形）
//   4. main.ts の配線（ソースの呼び出しの形。コメントを除く）  5. 自動更新との関係

const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf-8')
const codeOnly = (src: string) => src.split('\n').filter(l => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*')).join('\n')

// ブロックコメント（/* */）も外して、コードの行だけにする（行を /* と */ で挟んで無効にしても通さない）
const codeLinesOf = (rel: string) => codeOnly(read(rel).replace(/\/\*[\s\S]*?\*\//g, ''))
const MARKS: CloseMarks = {
  hasUnsavedChanges: false, closeBlockingBusy: false, closeBlockingLabel: '', closeBlockingDetail: '', closeBlockingConfirm: '', quitConfirmed: false,
}
const MARKS_FOR_BUSY: CloseMarks = { ...MARKS, closeBlockingBusy: true }
const guardSrc = () => codeLinesOf('src/main/closeGuard.ts')

const META = { target: 'sakura-apprun-dedicated' as const, handler: 'apprunDedicated:teardown' }

/** 決まった間だけ止まる小道具（処理が「走っている」状態を作る）。 */
function gate() {
  let open!: () => void
  const wait = new Promise<void>(r => { open = r })
  return { wait, open }
}
const flush = () => new Promise<void>(r => setImmediate(r))

beforeEach(() => resetProjectOpsForTests())

// ── 1. 判断（純関数）──────────────────────────────────────────────────────

describe('quitGuardDecision: 走っている操作があるときだけ止める', () => {
  it('走っていなければ止めない', () => {
    expect(quitGuardDecision([])).toEqual({ block: false })
  })

  it('1件: 見出し・プロジェクト名と操作・「終了すると途中で止まる」・2つのボタン', () => {
    const d = quitGuardDecision([{ projectDir: '/Users/a/Projects/newname', op: '削除' }])
    expect(d).toEqual({
      block: true,
      message: '処理を実行中です',
      detail: '「newname」の削除が進行中です。終了すると途中で止まります。',
      buttons: ['キャンセル', '終了する（処理は途中で止まります）'],
      defaultId: 0,
      cancelId: 2,
    })
  })

  it('既定（Return）は「キャンセル」。「終了する」の番号は定数と一致する', () => {
    const d = quitGuardDecision([{ projectDir: '/p/a', op: '公開' }])
    if (!d.block) throw new Error('block のはず')
    expect(d.buttons[d.defaultId]).toBe(QUIT_GUARD_CANCEL_LABEL)
    expect(d.buttons[QUIT_GUARD_QUIT_INDEX]).toBe(QUIT_GUARD_QUIT_LABEL)
    expect(d.message).toBe(QUIT_GUARD_MESSAGE)
  })

  // 0.6.22（2026-10-12・0.6.21-rc.2 の実際の画面で、どちらのボタンも青くならなかった）。
  // defaultId と cancelId が同じボタンだと、macOS では Return が Escape に上書きされて青いボタンが無くなる。
  // cancelId を省くと Electron が「終了する」に Escape を付ける。だから cancelId は**ボタンの数以上**にする。
  it('★★ cancelId は、defaultId と別の値で、ボタンの数以上（範囲外には Escape が付かない）。省かない', () => {
    const d = quitGuardDecision([{ projectDir: '/p/a', op: '公開' }])
    if (!d.block) throw new Error('block のはず')
    expect(d.defaultId).toBe(0)
    expect(d.cancelId).toBe(2)
    expect(d.cancelId).not.toBe(d.defaultId)
    expect(d.cancelId).toBeGreaterThanOrEqual(d.buttons.length)
    // 渡す設定でも省かない（省くと Electron が cancelId=1＝「終了する」を当てる）
    const opts = quitGuardDialogOptions(d)
    expect('cancelId' in opts).toBe(true)
    expect(typeof opts.cancelId).toBe('number')
    expect(opts.cancelId).toBe(d.cancelId)
    expect(opts.defaultId).toBe(d.defaultId)
  })

  it('複数: すべてのプロジェクト名と操作を並べる（フォルダの道筋は出さない）', () => {
    const d = quitGuardDecision([
      { projectDir: '/Users/a/Projects/newname', op: '削除' },
      { projectDir: '/Users/a/Projects/Tsukaisute', op: '公開' },
      { projectDir: '/Users/a/Projects/landingTEST', op: '作成' },
    ])
    if (!d.block) throw new Error('block のはず')
    expect(d.detail).toBe('「newname」の削除、「Tsukaisute」の公開、「landingTEST」の作成が進行中です。終了すると途中で止まります。')
    expect(d.detail).not.toContain('/Users/a')
  })

  it('名前が取れないとき（ルート）は、projectDir そのものを出す', () => {
    const d = quitGuardDecision([{ projectDir: '/', op: '公開' }])
    if (!d.block) throw new Error('block のはず')
    expect(d.detail).toContain('「/」の公開が進行中です')
  })

  it('文が短い（掟5）: 見出し・ボタン・1件の詳細。丸数字・念押しの言い回しを使わない', () => {
    const d = quitGuardDecision([{ projectDir: '/Users/a/Projects/newname', op: '削除' }])
    if (!d.block) throw new Error('block のはず')
    expect(d.message.length).toBeLessThanOrEqual(12)
    expect(d.detail.length).toBeLessThanOrEqual(60)
    for (const b of d.buttons) expect(b.length).toBeLessThanOrEqual(20)
    const all = [d.message, d.detail, ...d.buttons].join('\n')
    expect(all).not.toMatch(/[①-⑳⓪❶-❿㉑-㊿]/)
    for (const w of ['念のため', '大丈夫', '実機', '窓', '鍵']) expect(all).not.toContain(w)
    // 括弧は1文に1つまで・入れ子にしない
    expect(d.buttons[1].match(/（/g)?.length).toBe(1)
  })
})

// ── 2. 走っている操作の一覧（main の記録を読むだけ）────────────────────────────

describe('listRunningOps: withProjectLock の中だけ載り、終われば消える', () => {
  it('何も走っていなければ空', () => {
    expect(listRunningOps()).toEqual([])
  })

  it('★ 鍵の中では載り（projectDir・操作・公開先）、終われば消える', async () => {
    const g = gate()
    const seen: RunningOpInfo[][] = []
    const p = withProjectLock('/p/a/', '削除', async () => {
      seen.push(listRunningOps())
      await g.wait
      return 'done'
    }, META)
    await flush()
    // 末尾の `/` は同じプロジェクトとして正規化される
    expect(listRunningOps()).toEqual([{ projectDir: '/p/a', op: '削除', target: 'sakura-apprun-dedicated' }])
    g.open()
    await p
    expect(seen).toHaveLength(1)
    expect(listRunningOps()).toEqual([])
  })

  it('★ 処理が例外で終わっても消える（残ると「走っている」と言い続ける）', async () => {
    await expect(withProjectLock('/p/b', '公開', async () => { throw new Error('boom') }, META)).rejects.toThrow('boom')
    expect(listRunningOps()).toEqual([])
  })

  it('別のプロジェクトは開始順に並び、終わったものから消える', async () => {
    const g1 = gate(); const g2 = gate()
    const p1 = withProjectLock('/p/one', '作成', async () => { await g1.wait }, META)
    const p2 = withProjectLock('/p/two', '公開', async () => { await g2.wait }, META)
    await flush()
    expect(listRunningOps().map(r => [r.projectDir, r.op])).toEqual([['/p/one', '作成'], ['/p/two', '公開']])
    g1.open(); await p1
    expect(listRunningOps().map(r => r.projectDir)).toEqual(['/p/two'])
    g2.open(); await p2
    expect(listRunningOps()).toEqual([])
  })

  it('断られた側（同じプロジェクトの2本目）は載らない', async () => {
    const g = gate()
    const p = withProjectLock('/p/c', '削除', async () => { await g.wait }, META)
    await flush()
    const refused = await withProjectLock('/p/c', '公開', async () => 'x', META)
    expect(refused).toEqual({ busy: true, running: '削除', runningTarget: 'sakura-apprun-dedicated' })
    expect(listRunningOps()).toHaveLength(1)
    g.open(); await p
  })

  it('読むだけで何も書かない（画面が読む記録は変わらない）。返す配列を触っても記録は変わらない', async () => {
    const g = gate()
    const p = withProjectLock('/p/d', '削除', async () => { await g.wait }, META)
    await flush()
    const before = JSON.stringify(getOps('/p/d'))
    const list = listRunningOps()
    list.pop()
    list.length = 0
    expect(JSON.stringify(getOps('/p/d'))).toBe(before)
    expect(listRunningOps()).toHaveLength(1)
    g.open(); await p
  })
})

// ── 3. 流れ（本物の記録に流す）──────────────────────────────────────────────

describe('createQuitGuard: 走っている処理があれば、聞いてから終了する', () => {
  function setup(failToAsk = false) {
    const log = { prevented: 0, asked: [] as string[], quit: 0 }
    let release: ((n: number) => void) | null = null
    const guard = createQuitGuard({
      listRunning: listRunningOps,
      ask: (d) => {
        log.asked.push(d.detail)
        if (failToAsk) return Promise.reject(new Error('dialog failed'))
        // 答えを手動で返す（聞いている間の動きを試すため）
        return new Promise<number>(r => { release = r })
      },
      quit: () => { log.quit++ },
    })
    const beforeQuit = () => guard.onBeforeQuit({ preventDefault: () => { log.prevented++ } })
    return { guard, log, beforeQuit, answer: (n: number) => release?.(n) }
  }

  it('★ 走っていなければ、止めず・聞かない', async () => {
    const t = setup()
    t.beforeQuit()
    await flush()
    expect(t.log).toEqual({ prevented: 0, asked: [], quit: 0 })
  })

  it('★ 走っていれば、終了を止めて聞く（文にプロジェクト名と操作が入る）。まだ終了しない', async () => {
    const g = gate()
    const p = withProjectLock('/Users/a/Projects/newname', '削除', async () => { await g.wait }, META)
    await flush()
    const t = setup()
    t.beforeQuit()
    await flush()
    expect(t.log.prevented).toBe(1)
    expect(t.log.asked).toEqual(['「newname」の削除が進行中です。終了すると途中で止まります。'])
    expect(t.log.quit).toBe(0)
    g.open(); await p
  })

  it('★ 「キャンセル」: 終了しない・印も立てない・次の終了でまた聞く', async () => {
    const g = gate()
    const p = withProjectLock('/p/a', '削除', async () => { await g.wait }, META)
    await flush()
    const t = setup()
    t.beforeQuit(); await flush()
    t.answer(0); await flush()
    expect(t.log.quit).toBe(0)
    expect(t.guard.isQuitConfirmed()).toBe(false)
    t.beforeQuit(); await flush()
    expect(t.log.asked).toHaveLength(2)
    expect(t.log.prevented).toBe(2)
    g.open(); await p
  })

  it('★★ 「終了する」: 印を立てて quit() をやり直す。やり直しの before-quit では止めず・聞かない', async () => {
    const g = gate()
    const p = withProjectLock('/p/a', '削除', async () => { await g.wait }, META)
    await flush()
    const t = setup()
    t.beforeQuit(); await flush()
    t.answer(QUIT_GUARD_QUIT_INDEX); await flush()
    expect(t.log.quit).toBe(1)
    expect(t.guard.isQuitConfirmed()).toBe(true)
    // app.quit() がもう一度 before-quit を出す。処理はまだ走っているが、聞かない
    t.beforeQuit(); await flush()
    expect(t.log.prevented).toBe(1)
    expect(t.log.asked).toHaveLength(1)
    expect(t.log.quit).toBe(1)
    g.open(); await p
  })

  it('★ 聞いている間に ⌘Q を続けて押しても、ダイアログは重ならない（終了は止めたまま）', async () => {
    const g = gate()
    const p = withProjectLock('/p/a', '公開', async () => { await g.wait }, META)
    await flush()
    const t = setup()
    t.beforeQuit(); t.beforeQuit(); t.beforeQuit()
    await flush()
    expect(t.log.asked).toHaveLength(1)
    expect(t.log.prevented).toBe(3)
    t.answer(QUIT_GUARD_QUIT_INDEX); await flush()
    expect(t.log.quit).toBe(1)
    g.open(); await p
  })

  it('★ ダイアログが出せなかったとき（失敗）は、終了しない。あとでまた聞ける', async () => {
    const g = gate()
    const p = withProjectLock('/p/a', '作成', async () => { await g.wait }, META)
    await flush()
    const t = setup(true)
    t.beforeQuit(); await flush()
    expect(t.log.quit).toBe(0)
    expect(t.guard.isQuitConfirmed()).toBe(false)
    t.beforeQuit(); await flush()
    expect(t.log.asked).toHaveLength(2)
    g.open(); await p
  })

  it('★ reset: 終了が中断されたら印を戻し、次の終了でまた聞く', async () => {
    const g = gate()
    const p = withProjectLock('/p/a', '削除', async () => { await g.wait }, META)
    await flush()
    const t = setup()
    t.beforeQuit(); await flush()
    t.answer(QUIT_GUARD_QUIT_INDEX); await flush()
    expect(t.guard.isQuitConfirmed()).toBe(true)
    t.guard.reset()
    expect(t.guard.isQuitConfirmed()).toBe(false)
    t.beforeQuit(); await flush()
    expect(t.log.asked).toHaveLength(2)
    g.open(); await p
  })

  it('処理が終わったあとは、聞かずに終了できる', async () => {
    const g = gate()
    const p = withProjectLock('/p/a', '削除', async () => { await g.wait }, META)
    await flush()
    g.open(); await p
    const t = setup()
    t.beforeQuit(); await flush()
    expect(t.log).toEqual({ prevented: 0, asked: [], quit: 0 })
  })

  it('★ ウィンドウの有無・画面の登録に関係なく聞く: createQuitGuard は画面の印（closeBlockingBusy）を一切受け取らない', () => {
    // 材料は main の記録（listRunning）だけ。画面の登録を当てにした欠陥に戻らないよう、受け取る口が無いことを固定する
    const src = codeOnly(read('src/main/quitGuard.ts'))
    expect(src).not.toContain('closeBlocking')
    expect(src).not.toContain('win:busy')
    expect(src).not.toContain("from 'electron'")
  })
})

// ── 3b. ダイアログへ渡す設定と、押されたボタンの扱い（偽のダイアログに流す）──────────────────────
// main.ts は electron の dialog につなぐだけ。設定の作り方（Enter・Esc の番号）と、答えをそのまま返すことは、ここで固定する。
// 変異（rc.2 の検分）: cancelId を 1 に（Esc で終了）／defaultId を 1 に（Enter で終了）／返す答えを 1 に固定（どのボタンでも終了）／
// ボタンの並びを逆に（「キャンセル」を押すと終了）——いずれも、下のテストのどれかが落ちる。

describe('ダイアログへ渡す設定と、押されたボタンの扱い', () => {
  const blocked = () => {
    const d = quitGuardDecision([{ projectDir: '/Users/a/Projects/newname', op: '削除' }])
    if (!d.block) throw new Error('block のはず')
    return d
  }

  /** 偽のダイアログ。渡された設定を覚え、`press` が決めた番号を答える。 */
  function fakeDialog(press: (o: QuitDialogOptions) => number) {
    const calls: { opts: QuitDialogOptions; args: number }[] = []
    const showMessageBox = (opts: QuitDialogOptions, ...rest: unknown[]) => {
      calls.push({ opts, args: 1 + rest.length })
      return Promise.resolve({ response: press(opts) })
    }
    return { calls, showMessageBox }
  }

  it('★ 設定: 警告の種類・見出し・詳細・ボタン、既定（Return）は「キャンセル」の番号 0・取消の番号はボタンの数（2）', () => {
    expect(quitGuardDialogOptions(blocked())).toEqual({
      type: 'warning',
      message: '処理を実行中です',
      detail: '「newname」の削除が進行中です。終了すると途中で止まります。',
      buttons: ['キャンセル', '終了する（処理は途中で止まります）'],
      defaultId: 0,
      cancelId: 2,
    })
  })

  it('★ ask は、決定から作った設定をそのままダイアログへ渡す', async () => {
    const dlg = fakeDialog(() => 0)
    await createQuitAsk({ getParent: () => null, showMessageBox: dlg.showMessageBox })(blocked())
    expect(dlg.calls).toHaveLength(1)
    expect(dlg.calls[0].opts).toEqual(quitGuardDialogOptions(blocked()))
  })

  it('★ ask は、押されたボタンの番号を加工せずに返す（0 は 0・1 は 1）', async () => {
    for (const n of [0, 1]) {
      const dlg = fakeDialog(() => n)
      const answer = await createQuitAsk({ getParent: () => null, showMessageBox: dlg.showMessageBox })(blocked())
      expect(answer).toBe(n)
    }
  })

  it('ウィンドウがあれば親にして渡し、無ければ親なし（引数1つ）で渡す', async () => {
    const parent = { id: 'win' }
    const seenParents: unknown[] = []
    await createQuitAsk({
      getParent: () => parent,
      showMessageBox: (_opts, p) => { seenParents.push(p); return Promise.resolve({ response: 0 }) },
    })(blocked())
    expect(seenParents).toEqual([parent])
    const dlg = fakeDialog(() => 0)
    await createQuitAsk({ getParent: () => null, showMessageBox: dlg.showMessageBox })(blocked())
    expect(dlg.calls.map(c => c.args)).toEqual([1])
  })

  /** 本物の記録（withProjectLock）・本物の createQuitGuard・本物の ask に、偽のダイアログをつなぐ。 */
  async function runWith(press: (o: QuitDialogOptions) => number) {
    const g = gate()
    const p = withProjectLock('/p/a', '削除', async () => { await g.wait }, META)
    await flush()
    const dlg = fakeDialog(press)
    let quit = 0
    let prevented = 0
    const guard = createQuitGuard({
      listRunning: listRunningOps,
      ask: createQuitAsk({ getParent: () => null, showMessageBox: dlg.showMessageBox }),
      quit: () => { quit++ },
    })
    guard.onBeforeQuit({ preventDefault: () => { prevented++ } })
    await flush()
    g.open(); await p
    return { quit, prevented, confirmed: guard.isQuitConfirmed(), dlg }
  }

  it('★★ Esc（取消の番号）を押しても終了しない', async () => {
    const r = await runWith(o => o.cancelId)
    expect(r).toMatchObject({ quit: 0, prevented: 1, confirmed: false })
  })

  it('★★ Enter（既定の番号）を押しても終了しない', async () => {
    const r = await runWith(o => o.defaultId)
    expect(r).toMatchObject({ quit: 0, prevented: 1, confirmed: false })
  })

  it('★★ 「キャンセル」と書かれたボタンを押しても終了しない（ボタンの並びが逆でも、名前で押す）', async () => {
    const r = await runWith(o => o.buttons.indexOf(QUIT_GUARD_CANCEL_LABEL))
    expect(r).toMatchObject({ quit: 0, prevented: 1, confirmed: false })
  })

  it('★★ 「終了する（処理は途中で止まります）」と書かれたボタンを押したときだけ、終了する', async () => {
    const r = await runWith(o => o.buttons.indexOf(QUIT_GUARD_QUIT_LABEL))
    expect(r).toMatchObject({ quit: 1, prevented: 1, confirmed: true })
  })
})

// ── 3c. macOS で、どのボタンに Return（青）と Escape が付くか（Electron の原本の写し）────────────────
// 0.6.21-rc.2 の実際の画面: 0 番目のボタン（当時の名前は「終了しない」。0.6.23 で「キャンセル」に改名）が青くならなかった（defaultId=0・cancelId=0 で、どちらのボタンも灰色）。
// 原本（Electron 44.11.1）:
//   shell/browser/ui/message_box_mac.mm 71〜76 行（Return）・78〜88 行（Escape）— defaultId のボタンに Return（\r）を付け、cancelId のボタンに Escape（\e）を付ける。
//     1つのボタンはキーを1つしか持てないので、同じボタンだと Return が Escape に上書きされる＝青いボタンが無くなる。
//     cancelId がボタンの数以上なら、Escape はどのボタンにも付かない。
//   lib/browser/api/dialog.ts 206〜217 行 — cancelId を省く（null）と、defaultId=0 のとき cancelId=1 を当てる（「終了する」に Escape が付く）。
// 以下はその規則の写し。ダイアログの設定が、この規則の上で「キャンセル」に Return・「終了する」にはキーなし、となることを固定する。
// ※ 実際の見た目（青く描かれるか）は、署名した版の実機でしか確かめられない。実機で未確認。

/** dialog.ts 206〜217 行の写し（text が cancel / no のボタンを探す処理は省く。このテストのボタンには無い）。 */
function resolveCancelId(o: { buttons: string[]; defaultId: number; cancelId?: number | null }): number {
  if (o.cancelId != null) return o.cancelId
  return o.defaultId === 0 && o.buttons.length > 1 ? 1 : 0
}

/** message_box_mac.mm 71〜88 行の写し。Return が付くボタンの番号と、Escape が付くボタンの番号（無ければ null）。 */
function macKeys(o: { buttons: string[]; defaultId: number; cancelId?: number | null }): { returnTo: number | null; escapeTo: number | null } {
  const count = o.buttons.length
  const cancelId = resolveCancelId(o)
  // 1つ目に足したボタンが、初めは Return を持つ
  const keys: ('\r' | '\e' | '')[] = o.buttons.map((_, i) => (i === 0 ? '\r' : ''))
  if (o.defaultId >= 0 && o.defaultId < count) {
    keys[0] = ''
    keys[o.defaultId] = '\r'
  }
  if (count > 1 && cancelId >= 0 && cancelId < count) keys[cancelId] = '\e' // 同じボタンなら Return を上書きする
  const idx = (k: string) => { const i = keys.indexOf(k as never); return i < 0 ? null : i }
  return { returnTo: idx('\r'), escapeTo: idx('\e') }
}

describe('macOS のキーの付き方（Electron の原本の写し）: 「キャンセル」に Return・Escape は何もしない', () => {
  const blockedOpts = () => {
    const d = quitGuardDecision([{ projectDir: '/Users/a/Projects/newname', op: '削除' }])
    if (!d.block) throw new Error('block のはず')
    return quitGuardDialogOptions(d)
  }

  it('★★ 終了の確認: Return は「キャンセル」（青くなる）。Escape はどのボタンにも付かない', () => {
    const k = macKeys(blockedOpts())
    expect(k.returnTo).toBe(0)
    expect(blockedOpts().buttons[k.returnTo!]).toBe(QUIT_GUARD_CANCEL_LABEL)
    expect(k.escapeTo).toBeNull()
  })

  it('★★ 終了の確認: 「終了する」には Return も Escape も付かない（キーを押しただけでは終了しない）', () => {
    const k = macKeys(blockedOpts())
    expect(k.returnTo).not.toBe(QUIT_GUARD_QUIT_INDEX)
    expect(k.escapeTo).not.toBe(QUIT_GUARD_QUIT_INDEX)
  })

  it('写しの確かめ: 前の設定（cancelId=0）は青いボタンが無い／cancelId を省くと「終了する」に Escape が付く', () => {
    // どちらも直す前の欠陥の形。写しがこの2つを再現できることで、上のテストが意味を持つ
    expect(macKeys({ ...blockedOpts(), cancelId: 0 })).toEqual({ returnTo: null, escapeTo: 0 })
    expect(macKeys({ ...blockedOpts(), cancelId: undefined })).toEqual({ returnTo: 0, escapeTo: QUIT_GUARD_QUIT_INDEX })
    expect(macKeys({ ...blockedOpts(), cancelId: null })).toEqual({ returnTo: 0, escapeTo: QUIT_GUARD_QUIT_INDEX })
  })

  it('ウィンドウを閉じる確認（closeGuard.ts の処理中の確認）: Return は「キャンセル」（青くなる）。Escape は何もしない', () => {
    // 差し替えなしと、差し替えあり（公開処理のボタン名）の2通り
    for (const confirm of ['', 'ウィンドウを閉じる（処理は続きます）']) {
      const d = closeGuardDecision({ ...MARKS, closeBlockingBusy: true, closeBlockingConfirm: confirm, route: 'close', busyAcknowledged: false })
      if (d.kind !== 'busy') throw new Error('busy のはず')
      const o = d.dialog
      expect(o.defaultId).toBe(1)
      // cancelId は省かず、ボタンの数以上（範囲外）にする
      expect(o.cancelId).toBeGreaterThanOrEqual(o.buttons.length)
      const k = macKeys(o)
      expect(o.buttons[k.returnTo!]).toBe('キャンセル')
      expect(k.escapeTo).toBeNull()
      // 閉じる側（0 番）は差し替えがあればその名前、なければ「中断してウィンドウを閉じる」
      expect(o.buttons[BUSY_CLOSE_INDEX]).toBe(confirm || '中断してウィンドウを閉じる')
    }
    // 「閉じる側」に進めるのは 0 を押したときだけ。キャンセル（1）も想定外の値も閉じない
    const code = guardSrc().split('\n')
    expect(code).toContain('export const BUSY_CLOSE_INDEX = 0')
    expect(code).toContain('            if (answer !== BUSY_CLOSE_INDEX) return')
    expect(code).not.toContain('            if (answer === 1) return')
  })

  it('未保存の確認（closeGuard.ts）は、どちらの道でも「保存して…」に Return・「キャンセル」に Escape（別のボタンなので青くなる）', () => {
    for (const route of ['quit', 'close'] as CloseRoute[]) {
      const d = closeGuardDecision({ ...MARKS, hasUnsavedChanges: true, route, busyAcknowledged: false })
      if (d.kind !== 'unsaved') throw new Error('unsaved のはず')
      const o = d.dialog
      expect(o.buttons).toStrictEqual([UNSAVED_LABELS[route].save, UNSAVED_LABELS[route].discard, 'キャンセル'])
      expect(macKeys(o)).toStrictEqual({ returnTo: 0, escapeTo: 2 })
    }
  })
})

// ── 4. main.ts の配線（コメントを除いた実物の呼び出しの形）───────────────────────────────

describe('main.ts の配線: before-quit は quitGuard、close は closeGuard につなぐ', () => {
  const main = codeLinesOf('src/main/main.ts')
  const mainLines = main.split('\n')
  const guardLines = guardSrc().split('\n')
  const count = (hay: string, needle: string) => hay.split(needle).length - 1

  it('main の記録（listRunningOps）を材料にして、quitGuard を作っている。画面の印を材料にしない', () => {
    expect(main).toContain("import { listRunningOps } from './projectOps'")
    expect(main).toContain("import { createQuitGuard, createQuitAsk } from './quitGuard'")
    expect(main).toContain('const quitGuard = createQuitGuard({')
    expect(main).toContain('listRunning: listRunningOps,')
    expect(main).toContain('quit: () => app.quit(),')
  })

  it('★ app.on(before-quit) が1つだけあり、quitGuard.onBeforeQuit を呼ぶ（門が外れていない）', () => {
    expect(count(main, "app.on('before-quit'")).toBe(1)
    expect(main).toContain("app.on('before-quit', (e) => quitGuard.onBeforeQuit(e))")
  })

  it('★ ダイアログは quitGuard.ts の createQuitAsk につなぐだけ。設定（既定・取消の番号）と答えの扱いを main.ts で自前に組まない', () => {
    const at = main.indexOf('const quitGuard = createQuitGuard({')
    const block = main.slice(at, main.indexOf('\n})\n', at))
    expect(block).toContain('ask: createQuitAsk<BrowserWindow>({')
    // ウィンドウがあればそれを親にし、無ければ親なしで出す
    expect(block).toContain('getParent: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),')
    expect(block).toContain('showMessageBox: (opts, parent) => (parent ? dialog.showMessageBox(parent, opts) : dialog.showMessageBox(opts)),')
    // 設定や答えを main.ts で組むと、偽のダイアログのテスト（3b）を通らない道ができる
    for (const w of ['defaultId', 'cancelId', 'buttons', 'response', 'detail', 'message']) {
      expect(block, `main.ts の quitGuard の定義に ${w} を書いている`).not.toContain(w)
    }
  })

  it('★★ 処理中の確認は「終了する」の印を見て飛ばす（印は main の closeGuard の材料から、判断は closeGuard.ts）。振る舞いは CG5・CG24', () => {
    expect(mainLines).toContain('  marks: () => ({ hasUnsavedChanges, closeBlockingBusy, closeBlockingLabel, closeBlockingDetail, closeBlockingConfirm, quitConfirmed: quitGuard.isQuitConfirmed() }),')
    expect(guardLines).toContain('  if (input.closeBlockingBusy && !input.quitConfirmed && !input.busyAcknowledged) {')
    // 直す前の形（印を見ない）に戻っていない
    expect(mainLines).not.toContain('    if (closeBlockingBusy) {')
    expect(guardLines).not.toContain('  if (input.closeBlockingBusy) {')
  })

  it('★★ 未保存の確認は、「終了する」の印では飛ばさない。forceQuit は無い。close の行は closeGuard に渡すだけ。振る舞いは CG5', () => {
    expect(read('src/main/main.ts')).not.toContain('forceQuit')
    expect(mainLines.filter(l => l === "  mainWindow.on('close', (e) => closeGuard.onClose(e))")).toHaveLength(1)
    expect(count(main, "mainWindow.on('close'")).toBe(1)
    // 印を見るのは closeGuard の材料の1か所だけ
    expect(count(main, 'isQuitConfirmed')).toBe(1)
  })

  it('「終了する」の経路（quitGuard の定義の中）で forceQuit を立てない', () => {
    const at = main.indexOf('const quitGuard = createQuitGuard({')
    const block = main.slice(at, main.indexOf('\n})\n', at))
    expect(block).not.toContain('forceQuit')
  })

  it('終了が中断されたら印を戻す: ウィンドウが閉じたときは closeGuard.onClosed、確認が出たときは closeGuard の cancelQuit。振る舞いは CG12・CG15・CG31', () => {
    expect(mainLines.filter(l => l === "  mainWindow.on('closed', () => { mainWindow = null; closeGuard.onClosed() })")).toHaveLength(1)
    expect(mainLines.filter(l => l === '  cancelQuit: () => quitGuard.reset(),')).toHaveLength(1)
    expect(count(main, 'quitGuard.reset()')).toBe(1)
    // 旧い closed の行（印を戻すだけ）に戻っていない
    expect(main).not.toContain("mainWindow.on('closed', () => { mainWindow = null; quitGuard.reset() })")
  })

  it('ウィンドウを閉じるだけ（赤いボタン・⌘W）の処理中の確認は今のまま（ボタン名・文の組み立ては CG4）。承諾したら閉じ直すだけ', () => {
    const d = closeGuardDecision({ ...MARKS_FOR_BUSY, route: 'close', busyAcknowledged: false })
    expect(d).toStrictEqual({
      kind: 'busy',
      dialog: { type: 'warning', buttons: ['中断してウィンドウを閉じる', 'キャンセル'], defaultId: 1, cancelId: 2, message: '処理を実行中です', detail: '処理が進行中です。いま閉じると中断されます。' },
    })
    expect(guardSrc()).toContain('busyAck = true\n            deps.closeWindow()')
  })
})

// ── 5. 自動更新（再起動して更新する）との関係 ─────────────────────────────────────────────

describe('自動更新: 走っている処理を、聞かずに止めない', () => {
  it('★ 今の門（canApplyNow に isBusy を渡す）は、そのまま残っている', () => {
    const upd = codeOnly(read('src/main/ipc/update.ts'))
    expect(upd).toContain('isBusy: deps.isBusy(),')
    expect(upd).toContain('if (!decision.ok) return decision')
    expect(upd).toContain('quitAndInstallNow()')
  })

  it('★ 再起動は autoUpdater.quitAndInstall() を通る（Electron が窓を閉じたあと app の終了＝before-quit を出す）。before-quit を迂回する終了を呼んでいない', () => {
    const updater = codeOnly(read('src/main/updater.ts'))
    expect(updater).toContain('autoUpdater.quitAndInstall()')
    // app.exit() / process.exit() は before-quit を出さずに終了する。main のどこにも無いこと
    for (const rel of ['src/main/updater.ts', 'src/main/main.ts', 'src/main/ipc/update.ts', 'src/main/ipc/window.ts']) {
      const src = codeOnly(read(rel))
      expect(src, `${rel} が before-quit を迂回する終了を呼んでいる`).not.toMatch(/\bapp\.exit\(|\bprocess\.exit\(/)
    }
  })
})

// ── 6. CHANGELOG ─────────────────────────────────────────────────────────────────

describe('CHANGELOG: 0.6.21 の節に、この修理の項目がある', () => {
  const changelog = read('CHANGELOG.md')
  // 0.6.21 を出したので、未リリースの節は 0.6.21 の節になった（2026-10-15）
  // 公開の木では見出しの角括弧が外れる（`## [0.6.21]` → `## 0.6.21`。反映の変換）。**どちらの形でも節を取る**
  // （2026-10-26、角括弧つきの文字列で探していたため、公開リポジトリの CI だけが落ちていた）
  const unreleased = changelog.slice(
    changelog.search(/^## (?:\[0\.6\.21\]|0\.6\.21(?![\w.-]))/m),
    changelog.search(/\n## (?:\[0\.6\.20\]|0\.6\.20(?![\w.-]))/),
  )

  it('終了の歯止めの項目で、直したことと、確かめた範囲を書く（「実機」と書かない）', () => {
    const item = unreleased.split('\n').find(l => l.startsWith('- **') && l.includes('⌘Q') && l.includes('警告なしに'))
    expect(item, '終了の歯止めの項目が見つからない').toBeTruthy()
    expect(item).toContain('終了の前に必ず聞く')
    // 0.6.21-rc.2 の実際の画面で確かめた（2026-10-15 作者）。確かめたことを、まだのまま残さない
    expect(item).toContain('0.6.21-rc.2 の実際の画面で確かめました')
    expect(item).not.toContain('まだ確かめていません')
    expect(item).not.toContain('実機')
  })

  it('★ 「知らせが届かない」のは、閉じたあと・開き直して**その処理を映す画面を開くまで**。開き直したあと一律に届かない、とは書かない', () => {
    const item = unreleased.split('\n').find(l => l.startsWith('- **') && l.includes('⌘Q') && l.includes('警告なしに'))
    expect(item).toContain('その処理を映す画面を開くまでは届きません')
    expect(item).not.toContain('その知らせが届いていませんでした')
  })

  it('★ rc.1 で答えが出たこと（2回目の警告）を、「まだ分かっていません」のまま残さない', () => {
    expect(unreleased).not.toContain('警告が出るかも、まだ分かっていません')
    const btn = unreleased.split('\n').find(l => l.startsWith('- **') && l.includes('「ウィンドウを閉じる（処理は続きます）」に直しました'))
    expect(btn, 'ボタン名の項目が見つからない').toBeTruthy()
    expect(btn).toContain('2回目の警告は、0.6.21-rc.1 の実際の画面で確かめました')
  })
})

// ── QG: 終了の道の印と、終了のやり直し（closeGuard が使う）────────────────────────────

describe('QG: 終了の道の印と、終了のやり直し（closeGuard が使う）', () => {
  const RUNNING: readonly RunningOpInfo[] = [{ projectDir: '/p/d', op: '削除', target: 'sakura-apprun-dedicated' } as unknown as RunningOpInfo]

  function qgSetup(opts: { running?: boolean; closeAsking?: () => boolean } = {}) {
    const log = { prevented: 0, asked: 0, quit: 0 }
    let release: ((n: number) => void) | null = null
    let running = opts.running ?? false
    const guard = createQuitGuard({
      listRunning: () => (running ? RUNNING : []),
      ask: () => { log.asked++; return new Promise<number>(r => { release = r }) },
      quit: () => { log.quit++ },
      ...(opts.closeAsking ? { closeAsking: opts.closeAsking } : {}),
    })
    const beforeQuit = (defaultPrevented?: boolean) => guard.onBeforeQuit(
      defaultPrevented === undefined
        ? { preventDefault: () => { log.prevented++ } }
        : { preventDefault: () => { log.prevented++ }, defaultPrevented },
    )
    return { guard, log, beforeQuit, setRunning: (v: boolean) => { running = v }, answer: (n: number) => release?.(n) }
  }

  it('QG1 走っていない before-quit を通したら isQuitting() が真。reset() で偽。初めは偽', () => {
    const t = qgSetup()
    expect(t.guard.isQuitting()).toBe(false)
    t.beforeQuit()
    expect(t.log.prevented).toBe(0)
    expect(t.guard.isQuitting()).toBe(true)
    t.guard.reset()
    expect(t.guard.isQuitting()).toBe(false)
  })

  it('QG2 走っているので止めた before-quit は isQuitting() 偽・blockCount() が +1。聞いている間の連打も止めて +1・偽', async () => {
    const t = qgSetup({ running: true })
    expect(t.guard.blockCount()).toBe(0)
    t.beforeQuit()
    expect(t.log.prevented).toBe(1)
    expect(t.guard.isQuitting()).toBe(false)
    expect(t.guard.blockCount()).toBe(1)
    t.beforeQuit()
    expect(t.log.prevented).toBe(2)
    expect(t.guard.isQuitting()).toBe(false)
    expect(t.guard.blockCount()).toBe(2)
    await flush()
    expect(t.log.asked).toBe(1)
    t.answer(0)
    await flush()
  })

  it('QG3 「終了する」を選んだあとの2回目の before-quit（confirmed の枝）で isQuitting() 真', async () => {
    const t = qgSetup({ running: true })
    t.beforeQuit()
    await flush()
    t.answer(QUIT_GUARD_QUIT_INDEX)
    await flush()
    expect(t.guard.isQuitConfirmed()).toBe(true)
    expect(t.log.quit).toBe(1)
    t.beforeQuit()
    expect(t.log.prevented).toBe(1)
    expect(t.guard.isQuitting()).toBe(true)
  })

  it('QG4 defaultPrevented が真の before-quit は、走っていないときも confirmed の枝でも isQuitting() 偽・blockCount() は増えない。持たない event は通す扱い', async () => {
    const t = qgSetup()
    t.beforeQuit(true)
    expect(t.guard.isQuitting()).toBe(false)
    expect(t.guard.blockCount()).toBe(0)
    t.beforeQuit(false)
    expect(t.guard.isQuitting()).toBe(true)
    t.beforeQuit()
    expect(t.guard.isQuitting()).toBe(true)
    // confirmed の枝
    t.guard.quitAgain(true)
    t.beforeQuit(true)
    expect(t.guard.isQuitting()).toBe(false)
    expect(t.guard.blockCount()).toBe(0)
    t.beforeQuit()
    expect(t.guard.isQuitting()).toBe(true)
    expect(t.log.prevented).toBe(0)
  })

  it('QG5 quitAgain(true) は isQuitConfirmed() 真・quit 1回で、続く before-quit は走っていても聞かない。quitAgain(false) は偽のまま・quit 1回', async () => {
    const t = qgSetup({ running: true })
    t.guard.quitAgain(true)
    expect(t.guard.isQuitConfirmed()).toBe(true)
    expect(t.log.quit).toBe(1)
    t.beforeQuit()
    expect(t.log.asked).toBe(0)
    expect(t.log.prevented).toBe(0)
    expect(t.guard.isQuitting()).toBe(true)
    const u = qgSetup({ running: true })
    u.guard.quitAgain(false)
    expect(u.guard.isQuitConfirmed()).toBe(false)
    expect(u.log.quit).toBe(1)
    // Electron の形（app.quit() の中で before-quit が同期に出る）でも、印を立ててから quit するので聞かない
    const ev = { prevented: 0, asked: 0 }
    let g!: ReturnType<typeof createQuitGuard>
    g = createQuitGuard({
      listRunning: () => RUNNING,
      ask: () => { ev.asked++; return new Promise<number>(() => {}) },
      quit: () => { g.onBeforeQuit({ preventDefault: () => { ev.prevented++ } }) },
    })
    g.quitAgain(true)
    await flush()
    expect(ev.prevented).toBe(0)
    expect(ev.asked).toBe(0)
    expect(g.blockCount()).toBe(0)
    expect(g.isQuitting()).toBe(true)
  })

  it('QG6 reset() は confirmed と quitting を戻し、blockCount() は戻さない', () => {
    const t = qgSetup({ running: true })
    t.beforeQuit()
    expect(t.guard.blockCount()).toBe(1)
    t.guard.quitAgain(true)
    t.beforeQuit()
    expect(t.guard.isQuitConfirmed()).toBe(true)
    expect(t.guard.isQuitting()).toBe(true)
    t.guard.reset()
    expect(t.guard.isQuitConfirmed()).toBe(false)
    expect(t.guard.isQuitting()).toBe(false)
    expect(t.guard.blockCount()).toBe(1)
  })

  it('QG7 通した（真）あとに、止める before-quit が来たら偽（頭で戻す）', () => {
    const t = qgSetup()
    t.beforeQuit()
    expect(t.guard.isQuitting()).toBe(true)
    t.setRunning(true)
    t.beforeQuit()
    expect(t.guard.isQuitting()).toBe(false)
    expect(t.log.prevented).toBe(1)
  })

  it('QG8 closeAsking が真なら、走っていないときも confirmed の枝でも before-quit を止める。偽に戻すともとの振る舞い。渡さなければ今のまま', () => {
    let flag = true
    const t = qgSetup({ closeAsking: () => flag })
    t.beforeQuit()
    expect(t.log.prevented).toBe(1)
    expect(t.guard.blockCount()).toBe(1)
    expect(t.guard.isQuitting()).toBe(false)
    expect(t.log.asked).toBe(0)
    // confirmed の枝（quitAgain(true) のあと）でも止める
    t.guard.quitAgain(true)
    expect(t.log.quit).toBe(1)
    t.beforeQuit()
    expect(t.log.prevented).toBe(2)
    expect(t.guard.blockCount()).toBe(2)
    expect(t.guard.isQuitting()).toBe(false)
    expect(t.log.asked).toBe(0)
    expect(t.log.quit).toBe(1)
    // 偽に戻すと、もとの振る舞い
    flag = false
    t.beforeQuit()
    expect(t.log.prevented).toBe(2)
    expect(t.guard.isQuitting()).toBe(true)
    // 通した（真）あとに closeAsking が止めたら偽（頭で戻す）
    flag = true
    t.beforeQuit()
    expect(t.log.prevented).toBe(3)
    expect(t.guard.isQuitting()).toBe(false)
    // 渡さない形
    const u = qgSetup()
    u.beforeQuit()
    expect(u.log.prevented).toBe(0)
    expect(u.guard.isQuitting()).toBe(true)
  })
})
