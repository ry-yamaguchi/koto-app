import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8')

describe('termExec の結線', () => {
  it('App.tsx は issueTermExec と待ちを使い、cdTo を必須で渡し、付け直しと片づけの effect を持つ', () => {
    const s = read('src/renderer/App.tsx')
    expect(s).toContain('const runInTerminal = useCallback((cmd: string, cdTo: string | null, opts?: { server?: boolean; publish?: boolean }): Promise<TermExecOutcome> => {')
    expect(s).toContain('const exec = issueTermExec(execSeqRef, cmd, cdTo, opts)')
    expect(s).toContain('return execWaiters.wait(exec.seq)')
    expect(s).toContain("void runInTerminal('\\x03', null)")
    expect(s).toContain('const markExecHandled = useCallback((seq: number, outcome: TermExecOutcome) => {')
    expect(s).toContain('setTermExec(prev => markTermExecHandled(prev, seq))')
    expect(s).toContain('execWaiters.settle(seq, outcome)')
    expect(s).toContain('<TerminalPanel key={termGen} theme={theme} cwd={termDir ?? currentDir} exec={termExec} onExecHandled={markExecHandled} onRestart={restartTerminal} onStop={stopInTerminal} onServerLost={onServerLost} />')
    expect(s).toContain('const restartTerminal = useCallback(() => setTermGen(g => g + 1), [])')
    expect(s).toContain('terminalShown={showTerminal}')
    expect(s).not.toContain('nextTermExec(')
    expect(s).not.toContain('onExecSent')
    expect(s).not.toContain('markTermExecSent')
    // 隠した・IDE の画面でないときの片づけ（IDE で出ている普段の流れでは片づけない）
    const from = s.indexOf('useEffect(() => {\n    if (!termExec || termExec.handled) return')
    expect(from).toBeGreaterThan(0)
    const end = s.indexOf('}, [showTerminal, mode, termExec, markExecHandled])', from)
    expect(end).toBeGreaterThan(from)
    expect(s.slice(from, end)).toBe(
      "useEffect(() => {\n    if (!termExec || termExec.handled) return\n    if (showTerminal && mode === 'ide') return\n    markExecHandled(termExec.seq, 'superseded')\n  ")
  })
  it('TerminalPanel.tsx の exec の effect は、判定 → 準備 → 番号 → 処理中の印 → 列に通して送る → 反映 → 知らせる の順', () => {
    const s = read('src/renderer/components/TerminalPanel.tsx')
    const from = s.indexOf('const lastExecSeq = useRef(0)')
    const to = s.indexOf('}, [exec, isReady, onExecHandled, idleProbe])')
    expect(from).toBeGreaterThan(0)
    expect(to).toBeGreaterThan(from)
    const body = s.slice(from, to)
    const order = [
      'if (!exec || !shouldHandleTermExec(exec, lastExecSeq.current)) return',
      'if (!isReady || termIdRef.current === null) return',
      'lastExecSeq.current = exec.seq',
      'inflightSeqRef.current = seq',
      'pendingExecRef.current = seq',
      'const send = () => sendExecWhenIdle({',
      'const cdTo = exec.cdTo',
      "void (exec.cmd === '\\x03' ? send() : queueRef.current.run(send)).then(outcome => {",
      'const next = nextAfterExec(outcome, cdTo, cwdRef.current, shellCwdRef.current, exec.publish === true)',
      'shellCwdRef.current = next.shellCwd',
      'if (next.clearCdHeld) setCdHeld(null)',
      'if (next.execNotice !== undefined) { setExecNotice(next.execNotice); setExecForPublish(next.execForPublish) }',
      'if (execDropsServer(exec, outcome)) onServerLostRef.current?.()',
      '      onExecHandled?.(seq, outcome)\n    })',
    ]
    let at = -1
    for (const needle of order) {
      const i = body.indexOf(needle)
      expect(i, needle).toBeGreaterThan(at)
      at = i
    }
    // 断った回（busy・unknown・exited）でも onExecHandled は条件なしで呼ぶ
    expect(body).toContain('      }\n      // 外れたパネルからでも App の state を増やすのは無害なので、mountedRef に関わらず知らせる\n      if (execDropsServer(exec, outcome)) onServerLostRef.current?.()\n      onExecHandled?.(seq, outcome)\n    })')
    expect(body.split('onExecHandled?.(').length - 1).toBe(1)
    expect(s).not.toContain('onExecSent')
  })
  it('TerminalPanel.tsx の exec: 書く口と「まだ今の回か」の形・外れたら送っていないと知らせる・exited の問い合わせ', () => {
    const s = read('src/renderer/components/TerminalPanel.tsx')
    expect(s).toContain('stillCurrent: () => mountedRef.current && inflightSeqRef.current === seq && termIdRef.current === id && cwdRef.current === cwdAtSend,')
    expect(s).toContain('isIdle: idleProbe(id),')
    expect(s).toContain("(exitedRef.current ? 'exited' as const : await window.electronAPI.term.shellIdle(id))")
    expect(s).toContain('if (pendingExecRef.current === seq) pendingExecRef.current = null')
    expect(s).toContain("if (p !== null) { pendingExecRef.current = null; onExecHandledRef.current?.(p, 'superseded') }")
    expect(s).toContain('term.onKey(() => setExecNotice(null))')
    expect(s).toContain('exitedRef.current = true\n        setExited(true)')
  })
  it('TerminalPanel.tsx の cd: 切り替えの effect は moveShellTo だけ・moveShellTo は列を通し、結果を nextAfterCd で反映する', () => {
    const s = read('src/renderer/components/TerminalPanel.tsx')
    const end = s.indexOf('}, [cwd, isReady, moveShellTo])')
    expect(end).toBeGreaterThan(0)
    const block = s.slice(s.lastIndexOf('useEffect(() => {', end), end)
    expect(block).toBe(
      "useEffect(() => {\n    if (!isReady || termIdRef.current === null) return\n    if (!cwd) return\n    if (shellIsInside(cwd, shellCwdRef.current)) { setCdHeld(null); return }\n    void moveShellTo(cwd)\n  ")
    const m0 = s.indexOf('const moveShellTo = useCallback(')
    const m1 = s.indexOf('}), [idleProbe])', m0)
    const move = s.slice(m0, m1)
    expect(move).toContain('(dir: string): Promise<void> => queueRef.current.run(async () => {')
    expect(move).toContain('const next = nextAfterCd(outcome, dir, shellCwdRef.current)')
    expect(move).toContain('shellCwdRef.current = next.shellCwd')
    expect(move).toContain('if (next.cdHeld !== undefined) setCdHeld(next.cdHeld)')
    expect(move).toContain('sleep: ms => new Promise(r => setTimeout(r, ms)),')
    // pty へ書くのは3か所だけ: exec の write・cd の write・利用者の入力
    const writes = s.split('window.electronAPI.term.write(').length - 1
    expect(writes).toBe(3)
    expect(s).toContain('write: data => { void window.electronAPI.term.write(id, data) },')
    expect(s).toContain('write: d => { void window.electronAPI.term.write(id, d) },')
    expect(s).toContain('term.onData(data => {\n        if (inputDropsServer(data)) onServerLostRef.current?.()\n        window.electronAPI.term.write(id, data)\n      })')
    expect(s).not.toContain('window.electronAPI.term.write(termIdRef.current, data)')
  })
  it('TerminalPanel.tsx の帯は terminalNoticeOf の答えだけを描き、ボタンは action どおりに動く', () => {
    const s = read('src/renderer/components/TerminalPanel.tsx')
    expect(s).toContain('const notice = terminalNoticeOf({ exited, cd: cdHeld?.why ?? null, exec: execNotice, execForPublish })')
    expect(s).toContain('<span className="flex-1">{notice.text}</span>')
    expect(s).toContain('>{TERMINAL_ACTION_LABEL[notice.action]}</button>')
    expect(s).toContain('disabled={moving}')
    const a = s.indexOf('const onNoticeAction = async')
    const b = s.indexOf('return (\n    <div className="flex flex-col h-full bg-base">')
    expect(b).toBeGreaterThan(a)
    const fn = s.slice(a, b)
    expect(fn).toContain("case 'restart':\n        onRestart?.()\n        return")
    expect(fn).toContain("case 'stop':\n        onServerLostRef.current?.()\n        onStop?.()\n        setExecNotice(null)\n        return")
    expect(fn).toContain("case 'stopAndMove':\n      case 'move': {")
    expect(fn).toContain("if (action === 'stopAndMove') {\n            onServerLostRef.current?.()\n            onStop?.()\n            setExecNotice(null)\n            await new Promise(r => setTimeout(r, STOP_SETTLE_MS))\n          }")
    expect(fn).toContain('const d = cwdRef.current\n          if (d && mountedRef.current) await moveShellTo(d)')
    expect(fn).toContain('setMoving(true)')
    expect(fn).toContain('if (mountedRef.current) setMoving(false)')
    expect(fn.indexOf('setMoving(true)')).toBeLessThan(fn.indexOf('await moveShellTo(d)'))
    // 旧い帯の文・ボタンは無い
    expect(s).not.toContain('TERM_CD_')
    expect(s).not.toContain('TERM_EXEC_')
  })
  it('旧い帯の文は termSend.ts に残っていない（公開の文は残す）', () => {
    const t = read('src/renderer/termSend.ts')
    for (const n of ['TERM_CD_HELD', 'TERM_CD_UNKNOWN', 'TERM_EXEC_BUSY', 'TERM_EXEC_UNKNOWN', 'TERM_CD_BUTTON']) expect(t).not.toContain(n)
    expect(t).toContain('export const RENTAL_PUBLISH_BUSY')
    expect(t).toContain('export const RENTAL_PUBLISH_NOT_RUN')
  })
  it('main の term:destroy は終了済みの id でも投げない', () => {
    expect(read('src/main/ipc/term.ts')).toContain("ipcMain.handle('term:destroy', (_, id: number) => {\n    terminals.get(id)?.kill()\n    terminals.delete(id)\n  })")
  })
  it('WorkflowBar.tsx は送れたあとだけポートを見に行き、断られたら停止ボタンを戻す', () => {
    const s = read('src/renderer/components/WorkflowBar.tsx')
    const a = s.indexOf("if (outcome !== 'sent') { setServerRunning(false); return }")
    expect(a).toBeGreaterThan(0)
    expect(s.indexOf('if (openUrl) void waitForPortThenOpen(openUrl)')).toBeGreaterThan(a)
    expect(s).toContain('useEffect(() => { setServerRunning(false); setRunPending(false); runSeqRef.current++ }, [projectDir])')
    expect(s).toContain('useEffect(() => { if (!terminalShown) setServerRunning(false) }, [terminalShown])')
    expect(s).not.toContain('onRunCmd(cmd)\n    setServerRunning(true)')
  })
  it('PublishModal.tsx は断られたら文を出して running を戻す', () => {
    const s = read('src/renderer/components/PublishModal.tsx')
    // 断られた枝は、待ちを消す → running を戻す → 文を出す、の3行が続く（running を戻し忘れると窓が「公開中」のまま固まる）
    expect(s).toContain("if (o === 'sent') { armed?.commit(); return }\n      armed?.cancel()\n      setRunning(false)\n      setError(rentalPublishRefusalText(o))")
    expect(s).not.toContain("o === 'busy' ? RENTAL_PUBLISH_BUSY")
    const n = read('src/renderer/terminalNotice.ts')
    expect(n).not.toContain('PUBLISH_BUSY_BOTH')
    expect(n).not.toContain('PUBLISH_UNKNOWN_BOTH')
    expect(n).toContain('rentalPublishRefusalText(exec)')
  })
  it('main・preload・global.d.ts の3点が揃っている', () => {
    expect(read('src/main/ipc/term.ts')).toContain("ipcMain.handle('term:shellIdle', (_, id: number) => {\n    const t = terminals.get(id)\n    return t ? shellIsForeground(t.pid) : null\n  })")
    expect(read('src/main/preload.ts')).toContain("shellIdle: (id: number) => ipcRenderer.invoke('term:shellIdle', id),")
    expect(read('src/renderer/global.d.ts')).toContain('shellIdle(id: number): Promise<boolean | null>')
  })
})

describe('TerminalPanel の守り（検分2巡目）', () => {
  const s = read('src/renderer/components/TerminalPanel.tsx')
  it('exec: 送り始めたときのプロジェクトのままかを見る', () => {
    expect(s).toContain('const cwdAtSend = cwdRef.current')
    expect(s).toContain('termIdRef.current === id && cwdRef.current === cwdAtSend,')
  })
  it('moveShellTo: 今のプロジェクトのままか・走る直前のシェルの場所を読み直して渡す', () => {
    expect(s).toContain('stillCurrent: () => mountedRef.current && cwdRef.current === dir && termIdRef.current === id,\n      shellCwd: () => shellCwdRef.current,')
    expect(s).toContain('if (next.execNotice !== undefined) setExecNotice(next.execNotice)')
    expect(s).not.toContain('console.warn')
  })
  it('cwd の effect は shellIsInside を使う', () => {
    expect(s).toContain('if (shellIsInside(cwd, shellCwdRef.current)) { setCdHeld(null); return }')
    expect(s).not.toContain('if (cwd === shellCwdRef.current)')
  })
  it('帯のボタンの二重押しは ref で止める', () => {
    const a = s.indexOf('const onNoticeAction = async')
    expect(a).toBeGreaterThan(0)
    expect(s.slice(a, a + 200)).toContain("=> {\n    if (movingRef.current) return\n")
    expect(s).not.toContain('if (moving) return')
    expect(s).toContain('movingRef.current = true\n        setMoving(true)')
    expect(s).toContain('movingRef.current = false\n          if (mountedRef.current) setMoving(false)')
    expect(s).toContain('disabled={moving}')
  })
  it('作る effect: 取り消されたら、できた pty を壊す', () => {
    expect(s).toContain('let cancelled = false')
    expect(s).toContain('cancelled = true\n      resizeObserver.disconnect()')
    expect(s).toContain('if (cancelled) { void window.electronAPI.term.destroy(id); return }\n      termIdRef.current = id')
  })
})

describe('公開の印（publish・P-178）', () => {
  it('PublishModal は公開のコマンドを publish の印つきで送る・App は opts をそのまま issueTermExec へ渡す', () => {
    expect(read('src/renderer/components/PublishModal.tsx')).toContain('const outcome = onRun(cmd, cdTo, { publish: true })')
    const app = read('src/renderer/App.tsx')
    expect(app).toContain('opts?: { server?: boolean; publish?: boolean }): Promise<TermExecOutcome>')
    expect(app).toContain('const exec = issueTermExec(execSeqRef, cmd, cdTo, opts)')
  })
  it('TerminalPanel は exec の印を nextAfterExec へ運び、断りの帯の文へ渡す', () => {
    const s = read('src/renderer/components/TerminalPanel.tsx')
    expect(s).toContain('nextAfterExec(outcome, cdTo, cwdRef.current, shellCwdRef.current, exec.publish === true)')
    expect(s).toContain('terminalNoticeOf({ exited, cd: cdHeld?.why ?? null, exec: execNotice, execForPublish })')
  })
  it('WorkflowBar の【試す】・Homebrew の導入には publish の印を付けない', () => {
    const s = read('src/renderer/components/WorkflowBar.tsx')
    expect(s).not.toContain('publish: true')
    expect(s).toContain('onRunCmd(cmd, root, { server: true })')
    expect(s).toContain("onRunCmd('brew install ' + runtimeBrewPkg[missingRuntime.runtime], null)")
  })
})
