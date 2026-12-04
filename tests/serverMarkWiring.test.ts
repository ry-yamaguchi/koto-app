import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// 「⏹ サーバー停止」の印・新しいターミナルの大きさ・帯が消えたあとの一番下（2026-12-03 回U の実機）の配線。
const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8')
const count = (s: string, needle: string) => s.split(needle).length - 1

describe('WorkflowBar: 印は【試す】のサーバーを送れたあとだけ・下ろす入口', () => {
  const s = read('src/renderer/components/WorkflowBar.tsx')
  it('【試す】だけが server: true を付ける（brew・Homebrew は付けない）', () => {
    expect(s).toContain('void onRunCmd(cmd, root, { server: true }).then(outcome => {')
    expect(count(s, 'server: true')).toBe(1)
    expect(s).toContain("await onRunCmd('brew install ' + runtimeBrewPkg[missingRuntime.runtime], null)")
    expect(s).toContain("await onRunCmd('/bin/bash -c \"$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)\"', null)")
    expect(s).toContain('onRunCmd: (cmd: string, cdTo: string | null, opts?: { server?: boolean }) => Promise<TermExecOutcome>')
  })
  it('serverLostGen が変わったら印を下ろす effect（ref は setter が書く）', () => {
    expect(s).toContain('serverLostGen?: number')
    expect(s).toContain('useEffect(() => { setServerRunning(false) }, [serverLostGen])')
    expect(s).toContain('onOpenServer, serverLostGen }: Props)')
  })
  it('印は ref と state を一緒に書く setter で持つ（描画の中で ref を書かない）', () => {
    expect(s).toContain('const setServerRunning = useCallback((v: boolean) => { serverRunningRef.current = v; setServerRunningState(v) }, [])')
    expect(s).toContain('const [serverRunning, setServerRunningState] = useState(false)')
    expect(count(s, 'setServerRunningState')).toBe(2)
    expect(s).not.toContain('serverRunningRef.current = serverRunning')
    expect(s).not.toContain('if (serverRunning) {')
    expect(s).toContain("import { useCallback, useEffect, useRef, useState } from 'react'")
  })
  it('再起動は、Ctrl+C を送る前に印を下ろす', () => {
    const line = 'if (serverRunningRef.current) { setServerRunning(false); onStopCmd(); await new Promise(r => setTimeout(r, STOP_SETTLE_MS)) }'
    expect(count(s, line)).toBe(1)
    expect(s).not.toContain('if (serverRunning) { onStopCmd();')
  })
  it('再起動の判定は await api.shell.which のあとで、最新の値（ref）を見る（前へ動かすと押したときの値に戻る）', () => {
    const f = s.indexOf('async function ensureRuntimeThenRun')
    const body = s.slice(f, s.indexOf('async function handleRun', f))
    expect(f).toBeGreaterThan(0)
    expect(body.length).toBeGreaterThan(0)
    expect(count(body, 'if (serverRunningRef.current) {')).toBe(1)
    expect(count(s, 'if (serverRunningRef.current) {')).toBe(1)
    const w = body.indexOf('const found = await api.shell.which(runtime)')
    const r = body.indexOf('if (serverRunningRef.current) {')
    expect(w).toBeGreaterThan(0)
    expect(r).toBeGreaterThan(w)
  })
  it('⏹ は印が真のときだけ出て、押したら Ctrl+C のあと印を下ろす', () => {
    expect(s).toContain('onClick={() => { onStopCmd(); setServerRunning(false) }}')
  })
})

describe('TerminalPanel: 印を下ろす合図・pty の大きさ・一番下', () => {
  const s = read('src/renderer/components/TerminalPanel.tsx')
  it('利用者の入力（onData）で inputDropsServer が真なら onServerLost。onKey は変えない', () => {
    expect(s).toContain('term.onData(data => {\n        if (inputDropsServer(data)) onServerLostRef.current?.()\n        window.electronAPI.term.write(id, data)\n      })')
    expect(count(s, 'inputDropsServer(')).toBe(1)
    expect(s).toContain('term.onKey(() => setExecNotice(null))')
  })
  it('exec の結果で execDropsServer が真なら onServerLost（mountedRef の外）', () => {
    expect(s).toContain('      }\n      // 外れたパネルからでも App の state を増やすのは無害なので、mountedRef に関わらず知らせる\n      if (execDropsServer(exec, outcome)) onServerLostRef.current?.()\n      onExecHandled?.(seq, outcome)')
    expect(count(s, 'execDropsServer(')).toBe(1)
  })
  it('onExit でも onServerLost（外れたパネルでは呼ばない）。最新の関数は ref で持つ', () => {
    expect(s).toContain('exitedRef.current = true\n        setExited(true)\n        if (!cancelled) onServerLostRef.current?.()')
    expect(s).toContain('const onServerLostRef = useRef(onServerLost)\n  onServerLostRef.current = onServerLost')
    expect(s).toContain('onStop?: () => void; onServerLost?: () => void }) {')
    expect(s.indexOf('let cancelled = false')).toBeLessThan(s.indexOf('if (!cancelled) onServerLostRef.current?.()'))
  })
  it("帯の「止める」「止めてフォルダを移す」は、Ctrl+C の前に onServerLost", () => {
    const st = s.indexOf("case 'stop':")
    const sm = s.indexOf("case 'stopAndMove':")
    const stBody = s.slice(st, sm)
    expect(stBody.indexOf('onServerLostRef.current?.()')).toBeGreaterThan(0)
    expect(stBody.indexOf('onServerLostRef.current?.()')).toBeLessThan(stBody.indexOf('onStop?.()'))
    const mv = s.slice(s.indexOf("if (action === 'stopAndMove') {"))
    expect(mv.indexOf('onServerLostRef.current?.()')).toBeGreaterThan(0)
    expect(mv.indexOf('onServerLostRef.current?.()')).toBeLessThan(mv.indexOf('onStop?.()'))
    expect(count(s, 'onServerLostRef.current?.()')).toBe(5)
  })
  it('create の then で、受け口を付けたあと・setIsReady の前に fit して resize を1回送る', () => {
    const a = s.indexOf('      termIdRef.current = id\n')
    const k = s.indexOf('term.onKey(() => setExecNotice(null))', a)
    const b = s.indexOf('try {\n        fitAddon.fit()\n        window.electronAPI.term.resize(id, term.cols, term.rows)\n      } catch { /* 送れなくても進める', a)
    const r = s.indexOf('setIsReady(true)', a)
    expect(a).toBeGreaterThan(0)
    expect(k).toBeGreaterThan(a)
    expect(b).toBeGreaterThan(k)
    expect(r).toBeGreaterThan(b)
    expect(count(s, 'window.electronAPI.term.resize(id, term.cols, term.rows)')).toBe(1)
  })
  it('ResizeObserver は fit の前に一番下かを見て、いたなら fit のあと次のフレームで scrollToBottom', () => {
    const a = s.indexOf('const resizeObserver = new ResizeObserver(() => {')
    const body = s.slice(a, s.indexOf('resizeObserver.observe(', a))
    const i1 = body.indexOf('const atBottom = buf.viewportY >= buf.baseY')
    const i2 = body.indexOf('fitAddon.fit()')
    const i3 = body.indexOf('if (atBottom) rafId = requestAnimationFrame(() => { rafId = null; term.scrollToBottom() })')
    const i0 = body.indexOf('if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null }')
    expect(i1).toBeGreaterThan(0)
    expect(i2).toBeGreaterThan(i1)
    expect(i0).toBeGreaterThan(i2)
    expect(i3).toBeGreaterThan(i0)
    expect(count(s, 'scrollToBottom()')).toBe(1)
    // 外れたあとに捨てた term に触れない
    const c = s.indexOf('cancelled = true')
    const cleanup = s.slice(c, s.indexOf('term.dispose()', c))
    expect(cleanup).toContain('if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null }')
  })
})

describe('App / PublishModal: 受け渡し', () => {
  const app = read('src/renderer/App.tsx')
  it('serverLostGen と onServerLost を作り、TerminalPanel・WorkflowBar へ渡す', () => {
    expect(app).toContain('const [serverLostGen, setServerLostGen] = useState(0)')
    expect(app).toContain('const onServerLost = useCallback(() => setServerLostGen(g => g + 1), [])')
    expect(app).toContain('serverLostGen={serverLostGen}')
    expect(app).toContain('onServerLost={onServerLost}')
  })
  it('server: true を付けるのは【試す】だけ（App・PublishModal は付けない）', () => {
    expect(count(app, 'server: true')).toBe(0)
    expect(read('src/renderer/components/PublishModal.tsx')).not.toContain('server: true')
    expect(app).toContain("void runInTerminal('\\x03', null)")
  })
})
