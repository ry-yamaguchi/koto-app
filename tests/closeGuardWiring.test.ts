import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// ── main.ts と closeGuard のつなぎ（ソースの呼び出しの形。コメントを除く・P-229）──────────────────────
// 閉じるときの確認の判断と流れは closeGuard.ts（偽の道具で tests/closeGuard.test.ts が振る舞いを固定する）。
// ここは main.ts が closeGuard に何を渡し、どの出来事をどこへつなぐかを、行の完全一致で見る。
// 部分一致にしないのは、行を条件の中へ入れたり、ブロックコメントで挟んだりしても通ってしまうため。

const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf-8')
const codeOnly = (src: string) => src.split('\n').filter(l => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*')).join('\n')
// ブロックコメント（/* */）も外す。src/main 全部を読む所には使わない（web.ts の文字列 '*/*;q=0.5' を始まりと読むため）
const codeLinesOf = (rel: string) => codeOnly(read(rel).replace(/\/\*[\s\S]*?\*\//g, ''))

const RAW = read('src/main/main.ts')
const MAIN = codeLinesOf('src/main/main.ts')
const MAIN_LINES = MAIN.split('\n')
const count = (lines: string[], line: string) => lines.filter(l => l === line).length
const countText = (text: string, needle: string) => text.split(needle).length - 1
// `start` から、次の `\n})\n`（行頭の閉じ）までのブロック
const blockFrom = (text: string, start: string): string => {
  const at = text.indexOf(start)
  expect(at, `${start} が無い`).toBeGreaterThanOrEqual(0)
  const end = text.indexOf('\n})\n', at)
  expect(end, `${start} の閉じが無い`).toBeGreaterThan(at)
  return text.slice(at, end + 3)
}
const CLOSE_START = 'const closeGuard = createCloseGuard({'
const QUIT_START = 'const quitGuard = createQuitGuard({'
const CRASH_START = 'const crashGuard = createCrashGuard({'
const closeBlock = () => blockFrom(MAIN, CLOSE_START)
const closeLines = () => closeBlock().split('\n')

describe('main.ts のつなぎ: 閉じるときの確認は closeGuard（P-229）', () => {
  it('QW1 closeGuard を import し、定義は1回で、quitGuard の定義より後・createWindow より前', () => {
    expect(count(MAIN_LINES, "import { createCloseGuard } from './closeGuard'")).toBe(1)
    expect(countText(MAIN, CLOSE_START)).toBe(1)
    const at = MAIN.indexOf(CLOSE_START)
    expect(at).toBeGreaterThan(MAIN.indexOf(QUIT_START))
    expect(at).toBeLessThan(MAIN.indexOf('function createWindow()'))
  })

  it('QW2 close の受け口は closeGuard.onClose の1行だけ。旧い受け口・旧い文・forceQuit（コメントも）が main.ts に無い', () => {
    expect(count(MAIN_LINES, "  mainWindow.on('close', (e) => closeGuard.onClose(e))")).toBe(1)
    expect(countText(MAIN, "mainWindow.on('close'")).toBe(1)
    expect(MAIN).not.toContain("mainWindow.on('close', async (e) => {")
    expect(MAIN).not.toContain('保存して終了')
    expect(MAIN).not.toContain('保存せずに')
    expect(MAIN).not.toContain('showMessageBox(mainWindow!')
    // コメントも含めた全文で見る（言葉だけ残して直した気にならない）
    expect(RAW).not.toContain('forceQuit')
    // 手前に条件つきの return が無い（配布した版でないときに受け口が付かない、を許さない）
    const cwAt = MAIN.indexOf('function createWindow() {')
    expect(cwAt).toBeGreaterThanOrEqual(0)
    const cw = MAIN.slice(cwAt, MAIN.indexOf('\n}\n', cwAt) + 3).split('\n')
    expect(count(cw, "  mainWindow.on('close', (e) => closeGuard.onClose(e))")).toBe(1)
    expect(count(cw, "  mainWindow.on('closed', () => { mainWindow = null; closeGuard.onClosed() })")).toBe(1)
    expect(cw.filter(l => /\breturn\b/.test(l))).toEqual([])
  })

  it('QW3 closed の行は closeGuard.onClosed。旧い行が無く、quitGuard.reset() は cancelQuit の中の1回だけ', () => {
    expect(count(MAIN_LINES, "  mainWindow.on('closed', () => { mainWindow = null; closeGuard.onClosed() })")).toBe(1)
    expect(MAIN).not.toContain("mainWindow.on('closed', () => { mainWindow = null; quitGuard.reset() })")
    expect(countText(MAIN, 'closeGuard.onClosed()')).toBe(1)
    expect(countText(MAIN, 'quitGuard.reset()')).toBe(1)
    expect(closeLines()).toContain('  cancelQuit: () => quitGuard.reset(),')
  })

  it('QW4 closeGuard に渡す口が、決めた形のまま並んでいる（isBusy を渡さない）', () => {
    const lines = closeLines()
    for (const l of [
      '  marks: () => ({ hasUnsavedChanges, closeBlockingBusy, closeBlockingLabel, closeBlockingDetail, closeBlockingConfirm, quitConfirmed: quitGuard.isQuitConfirmed() }),',
      '  quitting: () => quitGuard.isQuitting(),',
      '  quitBlocks: () => quitGuard.blockCount(),',
      '  cancelQuit: () => quitGuard.reset(),',
      '  closeWindow: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close() },',
      '  quit: (keepConfirmed) => quitGuard.quitAgain(keepConfirmed),',
      '  markSaved: () => { hasUnsavedChanges = false },',
    ]) expect(count(lines, l), l).toBe(1)
    expect(closeBlock()).not.toContain('isBusy')
  })

  it('QW5 設定と文は closeGuard.ts の1か所。main.ts のブロックにボタンの設定・文・答えの読みが無い', () => {
    const block = closeBlock()
    for (const w of ['defaultId', 'cancelId', 'buttons', 'response', 'detail:', 'message', '保存して', '保存せずに', "'キャンセル'"]) {
      expect(block, `main.ts の closeGuard の定義に ${w} を書いている`).not.toContain(w)
    }
    const sends = closeLines().filter(l => l.startsWith('  requestSaveAll:'))
    expect(sends).toHaveLength(1)
    // 2つ目は、画面へ道（route）を渡す形（P-229 の画面の側の単位が入れる形）
    expect([
      "  requestSaveAll: () => sendToWindow(mainWindow, 'app:save-all'),",
      "  requestSaveAll: (route) => sendToWindow(mainWindow, 'app:save-all', route),",
    ]).toContain(sends[0])
  })

  it('QW6 requestQuitAfterSave は closeGuard.afterSaveAll に渡すだけ。前の本体（印を下ろして閉じる）が無い', () => {
    expect(count(MAIN_LINES, '  requestQuitAfterSave: () => closeGuard.afterSaveAll(),')).toBe(1)
    expect(MAIN).not.toContain('hasUnsavedChanges = false\n    mainWindow?.close()')
    // 画面の「全部保存できた」を main へ渡す口（ipc/window.ts）が、その1行を呼ぶ
    const win = codeLinesOf('src/main/ipc/window.ts').split('\n')
    const h = win.indexOf("  ipcMain.handle('win:quit-after-save', () => {")
    expect(h).toBeGreaterThanOrEqual(0)
    expect(win[h + 1]).toBe('    deps.requestQuitAfterSave()')
    expect(win[h + 2]).toBe('  })')
    expect(count(win, '    deps.requestQuitAfterSave()')).toBe(1)
  })

  it('QW7 閉じたウィンドウの画面の印（未保存・処理中）だけを下ろす。isBusy・busyLabel（自動更新の門）には触れない', () => {
    expect(count(closeLines(), '  forgetWindowMarks: () => { hasUnsavedChanges = false; closeBlockingBusy = false },')).toBe(1)
  })

  it('QW8 closeGuard.ts は before-quit を迂回する終了を呼ばない。quitGuard.ts は画面の処理中の印を受け取らない', () => {
    const guard = codeLinesOf('src/main/closeGuard.ts')
    expect(guard).not.toMatch(/\bapp\.exit\(|\bprocess\.exit\(/)
    expect(guard).not.toContain('app.relaunch(')
    expect(codeLinesOf('src/main/quitGuard.ts')).not.toContain('closeBlocking')
  })

  it('QW9 確認はウィンドウがあればそのシートとして出し、無ければ親なしで出す', () => {
    expect(count(closeLines(), '  ask: (opts) => (mainWindow && !mainWindow.isDestroyed() ? dialog.showMessageBox(mainWindow, opts) : dialog.showMessageBox(opts)),')).toBe(1)
  })

  it('QW10 before-quit は quitGuard へ1つだけ。window-all-closed はそのまま', () => {
    expect(count(MAIN_LINES, "app.on('before-quit', (e) => quitGuard.onBeforeQuit(e))")).toBe(1)
    expect(countText(MAIN, "app.on('before-quit'")).toBe(1)
    expect(count(MAIN_LINES, "app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })")).toBe(1)
  })

  it('QW11 確認が出ている間の終了の頼みは quitGuard が止める（closeAsking）。closeGuard の定義は before-quit を付ける行より前', () => {
    expect(count(blockFrom(MAIN, QUIT_START).split('\n'), '  closeAsking: () => closeGuard.isAsking(),')).toBe(1)
    expect(MAIN.indexOf(CLOSE_START)).toBeGreaterThan(-1)
    expect(MAIN.indexOf(CLOSE_START)).toBeLessThan(MAIN.indexOf("app.on('before-quit'"))
  })

  it('QW12 画面の異常・main の例外の「終了」は、先に closeGuard.abandonAsk() で確認の答えを捨ててから終える', () => {
    const lines = blockFrom(MAIN, CRASH_START).split('\n')
    const from = lines.indexOf('  quit: (family) => {')
    expect(from).toBeGreaterThanOrEqual(0)
    const to = lines.indexOf('  },', from)
    expect(to).toBeGreaterThan(from)
    const body = lines.slice(from, to)
    expect(body.filter(l => /\breturn\b/.test(l))).toEqual([])
    expect(count(body, '    closeGuard.abandonAsk()')).toBe(1)
    const abandon = body.indexOf('    closeGuard.abandonAsk()')
    const forget = body.indexOf("    if (family === 'renderer') forgetRendererMarks()")
    const quit = body.indexOf('    app.quit()')
    expect(forget).toBeGreaterThan(-1)
    expect(quit).toBeGreaterThan(-1)
    expect(abandon).toBeLessThan(forget)
    expect(abandon).toBeLessThan(quit)
    expect(countText(MAIN, 'closeGuard.abandonAsk()')).toBe(1)
  })
  it('QW13 未保存の印は、画面の setDirty → preload の win:dirty → ipc/window.ts → main.ts の代入の1本の道で届く', () => {
    // closeGuard の未保存の確認は hasUnsavedChanges を材料にする。道のどこかが切れると、未保存があっても確認が出ずに閉じる
    expect(count(MAIN_LINES, '  setHasUnsavedChanges: (dirty: boolean) => { hasUnsavedChanges = dirty },')).toBe(1)
    const win = codeLinesOf('src/main/ipc/window.ts').split('\n')
    expect(count(win, "  ipcMain.on('win:dirty', (_, dirty: boolean) => { deps.setHasUnsavedChanges(dirty) })")).toBe(1)
    expect(countText(codeLinesOf('src/main/ipc/window.ts'), "'win:dirty'")).toBe(1)
    expect(count(codeLinesOf('src/main/preload.ts').split('\n'), "    setDirty: (dirty: boolean) => ipcRenderer.send('win:dirty', dirty),")).toBe(1)
    const app = codeLinesOf('src/renderer/App.tsx').split('\n')
    const at = app.indexOf('    window.electronAPI.win.setDirty(anyDirty)')
    expect(at).toBeGreaterThan(0)
    expect(app[at - 1]).toBe('  useEffect(() => {')
    expect(app[at + 1]).toBe('  }, [anyDirty])')
    expect(count(app, '    window.electronAPI.win.setDirty(anyDirty)')).toBe(1)
  })
})
