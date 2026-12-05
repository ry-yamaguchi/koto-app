import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Terminal, ITheme } from 'xterm'
import { FitAddon } from 'xterm-addon-fit'
import { WebLinksAddon } from 'xterm-addon-web-links'
import 'xterm/css/xterm.css'
import type { Theme } from '../App'
import { KOTO_OSC, handleKotoOsc } from '../rentalPublish'
import { shouldHandleTermExec, execDropsServer, type TermExec, type TermExecOutcome } from '../termExec'
import { sendExecWhenIdle, cdWhenIdle, createSerialQueue, nextAfterExec, nextAfterCd, shellIsInside, inputDropsServer, STOP_SETTLE_MS } from '../termSend'
import { terminalNoticeOf, TERMINAL_ACTION_LABEL } from '../terminalNotice'

const DARK_TERM: ITheme = {
  background: '#0c0c11',
  foreground: '#f2f2f7',
  cursor: '#ff5577',
  cursorAccent: '#0c0c11',
  selectionBackground: '#ff557744',
  black: '#33333f',
  red: '#ff5c7a',
  green: '#3ddc97',
  yellow: '#ffc857',
  blue: '#7799dd',
  magenta: '#ff5577',
  cyan: '#00c8c8',
  white: '#c8c8d4',
  brightBlack: '#5f5f72',
  brightRed: '#ff7a92',
  brightGreen: '#5fe8b0',
  brightYellow: '#ffd47a',
  brightBlue: '#9ab4e8',
  brightMagenta: '#ff8da3',
  brightCyan: '#6fdce8',
  brightWhite: '#f2f2f7',
}

const LIGHT_TERM: ITheme = {
  background: '#ffffff',
  foreground: '#404044',
  cursor: '#ff5577',
  cursorAccent: '#ffffff',
  selectionBackground: '#ff557733',
  black: '#404044',
  red: '#e0245e',
  green: '#1a9c6e',
  yellow: '#c77700',
  blue: '#4068c0',
  magenta: '#e0245e',
  cyan: '#008a8a',
  white: '#7e7e86',
  brightBlack: '#7e7e86',
  brightRed: '#ff5577',
  brightGreen: '#22b37e',
  brightYellow: '#d98a00',
  brightBlue: '#5a82d6',
  brightMagenta: '#ff5577',
  brightCyan: '#00a8a8',
  brightWhite: '#404044',
}

export default function TerminalPanel({ theme, cwd, exec, onExecHandled, onRestart, onStop, onServerLost }: { theme: Theme; cwd?: string | null; exec?: TermExec | null; onExecHandled?: (seq: number, outcome: TermExecOutcome) => void; onRestart?: () => void; onStop?: () => void; onServerLost?: () => void }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const termIdRef = useRef<number | null>(null)
  const [isReady, setIsReady] = useState(false)
  const cwdRef = useRef<string | null | undefined>(cwd) // 起動時の作業フォルダ
  const shellCwdRef = useRef<string | null | undefined>(cwd) // シェルがいると分かっているフォルダ
  const mountedRef = useRef(false)
  const inflightSeqRef = useRef(0)
  // 待っている最中の exec（付け直す前に App へ「送っていない」と知らせるため）
  const pendingExecRef = useRef<number | null>(null)
  const onExecHandledRef = useRef(onExecHandled)
  onExecHandledRef.current = onExecHandled
  const onServerLostRef = useRef(onServerLost)
  onServerLostRef.current = onServerLost
  const [cdHeld, setCdHeld] = useState<{ dir: string; why: 'busy' | 'unknown' | 'unsafe' } | null>(null)
  const [execNotice, setExecNotice] = useState<'busy' | 'unknown' | 'exited' | null>(null)
  // execNotice が公開のコマンドを断った結果か（帯の文を公開のものにする・P-178）
  const [execForPublish, setExecForPublish] = useState(false)
  const [exited, setExited] = useState(false)
  const exitedRef = useRef(false)
  const [moving, setMoving] = useState(false)
  const movingRef = useRef(false)
  // cd とコマンドを重ねない列（Ctrl+C だけは通さずすぐ書く）
  const queueRef = useRef(createSerialQueue())
  cwdRef.current = cwd

  // シェルが入力待ちか。終了していれば問い合わせずに 'exited'
  const idleProbe = useCallback((id: number) => async () => (exitedRef.current ? 'exited' as const : await window.electronAPI.term.shellIdle(id)), [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      // 待っている最中に外れた（ターミナルを隠した）回は、その場で「送っていない」と知らせる。
      // すぐ出し直した新しいパネルが、同じ exec をもう一度送らないように（待ちの回は次の問い合わせで止まる）
      const p = pendingExecRef.current
      if (p !== null) { pendingExecRef.current = null; onExecHandledRef.current?.(p, 'superseded') }
    }
  }, [])

  // 公開などのコマンドをIDEからシェルへ流す（進行はターミナルに表示される）
  // 処理したかは App が持つ（隠して付け直すと lastExecSeq は 0 に戻るため、二度送らないよう onExecHandled で知らせる）
  // 別のコマンドが前面で動いているときは打ち込まない（パスワード入力などへ流れるため）
  const lastExecSeq = useRef(0)
  useEffect(() => {
    if (!exec || !shouldHandleTermExec(exec, lastExecSeq.current)) return
    if (!isReady || termIdRef.current === null) return
    lastExecSeq.current = exec.seq
    const id = termIdRef.current
    const seq = exec.seq
    const cwdAtSend = cwdRef.current
    inflightSeqRef.current = seq
    pendingExecRef.current = seq
    const send = () => sendExecWhenIdle({
      cmd: exec.cmd,
      isIdle: idleProbe(id),
      write: data => { void window.electronAPI.term.write(id, data) },
      sleep: ms => new Promise(r => setTimeout(r, ms)),
      stillCurrent: () => mountedRef.current && inflightSeqRef.current === seq && termIdRef.current === id && cwdRef.current === cwdAtSend,
    })
    const cdTo = exec.cdTo
    void (exec.cmd === '\x03' ? send() : queueRef.current.run(send)).then(outcome => {
      if (pendingExecRef.current === seq) pendingExecRef.current = null
      if (mountedRef.current) {
        const next = nextAfterExec(outcome, cdTo, cwdRef.current, shellCwdRef.current, exec.publish === true)
        shellCwdRef.current = next.shellCwd
        if (next.clearCdHeld) setCdHeld(null)
        if (next.execNotice !== undefined) { setExecNotice(next.execNotice); setExecForPublish(next.execForPublish) }
      }
      // 外れたパネルからでも App の state を増やすのは無害なので、mountedRef に関わらず知らせる
      if (execDropsServer(exec, outcome)) onServerLostRef.current?.()
      onExecHandled?.(seq, outcome)
    })
  }, [exec, isReady, onExecHandled, idleProbe])

  // シェルの作業フォルダを dir へ合わせる（別のコマンドが動いていれば送らず、帯で知らせる）
  const moveShellTo = useCallback((dir: string): Promise<void> => queueRef.current.run(async () => {
    const id = termIdRef.current
    if (id === null) return
    const outcome = await cdWhenIdle({
      dir,
      isIdle: idleProbe(id),
      write: d => { void window.electronAPI.term.write(id, d) },
      sleep: ms => new Promise(r => setTimeout(r, ms)),
      stillCurrent: () => mountedRef.current && cwdRef.current === dir && termIdRef.current === id,
      shellCwd: () => shellCwdRef.current,
    })
    if (!mountedRef.current) return
    const next = nextAfterCd(outcome, dir, shellCwdRef.current)
    shellCwdRef.current = next.shellCwd
    if (next.cdHeld !== undefined) setCdHeld(next.cdHeld)
    if (next.execNotice !== undefined) setExecNotice(next.execNotice)
  }), [idleProbe])

  // プロジェクトを切り替えたら、シェルにも cd を送って作業フォルダを合わせる
  useEffect(() => {
    if (!isReady || termIdRef.current === null) return
    if (!cwd) return
    if (shellIsInside(cwd, shellCwdRef.current)) { setCdHeld(null); return }
    void moveShellTo(cwd)
  }, [cwd, isReady, moveShellTo])

  // Update palette live when theme changes
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = theme === 'light' ? LIGHT_TERM : DARK_TERM
    }
  }, [theme])

  useEffect(() => {
    if (!containerRef.current) return

    const term = new Terminal({
      theme: theme === 'light' ? LIGHT_TERM : DARK_TERM,
      fontFamily: "'JetBrains Mono', 'Fira Code', 'SF Mono', Menlo, monospace",
      fontSize: 13,
      lineHeight: 1.4,
      cursorBlink: true,
      scrollback: 2000,
    })

    const fitAddon = new FitAddon()
    const webLinksAddon = new WebLinksAddon()
    term.loadAddon(fitAddon)
    term.loadAddon(webLinksAddon)
    // レンタルサーバの公開が「送り終えた」合図（独自の OSC）。受けたときに初めて公開済みと記録する（rentalPublish.ts）。
    term.parser.registerOscHandler(KOTO_OSC, data => { void handleKotoOsc(data); return true })
    term.open(containerRef.current)
    fitAddon.fit()

    termRef.current = term
    fitRef.current = fitAddon

    shellCwdRef.current = cwdRef.current
    let cancelled = false
    window.electronAPI.term.create(cwdRef.current ?? undefined).then(id => {
      if (cancelled) { void window.electronAPI.term.destroy(id); return }
      termIdRef.current = id
      const cleanup = window.electronAPI.term.onData(id, data => {
        term.write(data)
      })

      window.electronAPI.term.onExit(id, () => {
        exitedRef.current = true
        setExited(true)
        if (!cancelled) onServerLostRef.current?.()
        term.write('\r\n\x1b[33m[プロセス終了]\x1b[0m\r\n')
      })

      term.onData(data => {
        if (inputDropsServer(data)) onServerLostRef.current?.()
        window.electronAPI.term.write(id, data)
      })
      // 利用者がキーを押したら（手で止めた・打ち始めた）、実行しなかった旨の文は下ろす。
      // onData は端末の問い合わせへの自動の応答でも来るので、キーの入力（onKey）だけを見る
      term.onKey(() => setExecNotice(null))

      // 受け口を付けたあとで fit する（fit が投げても受け口は付いていて、setIsReady へも届く。大きさは次の ResizeObserver で送る）
      // 作った pty は 80x24。作ったあとに箱の大きさが変わらないと 80 桁のまま残るので、いまの大きさを1回送る
      try {
        fitAddon.fit()
        window.electronAPI.term.resize(id, term.cols, term.rows)
      } catch { /* 送れなくても進める（大きさは次の ResizeObserver で送る） */ }

      setIsReady(true)
    })

    let rafId: number | null = null
    const resizeObserver = new ResizeObserver(() => {
      const buf = term.buffer.active
      const atBottom = buf.viewportY >= buf.baseY
      fitAddon.fit()
      // 行の数が変わるだけでは buffer の位置は一番下のまま。viewport の scroll の処理（次のフレーム）で1行上へ戻るのを、そのあとで一番下へ戻す
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null }
      if (atBottom) rafId = requestAnimationFrame(() => { rafId = null; term.scrollToBottom() })
      if (termIdRef.current !== null) {
        const { cols, rows } = term
        window.electronAPI.term.resize(termIdRef.current, cols, rows)
      }
    })
    resizeObserver.observe(containerRef.current)

    return () => {
      cancelled = true
      resizeObserver.disconnect()
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null }
      if (termIdRef.current !== null) {
        window.electronAPI.term.destroy(termIdRef.current)
      }
      term.dispose()
    }
  }, [])

  const notice = terminalNoticeOf({ exited, cd: cdHeld?.why ?? null, exec: execNotice, execForPublish })

  // 帯のボタン。何をするかは terminalNoticeOf の action で決まる
  const onNoticeAction = async (action: NonNullable<typeof notice>['action']) => {
    if (movingRef.current) return
    switch (action) {
      case 'restart':
        onRestart?.()
        return
      case 'stop':
        onServerLostRef.current?.()
        onStop?.()
        setExecNotice(null)
        return
      case 'stopAndMove':
      case 'move': {
        movingRef.current = true
        setMoving(true)
        try {
          if (action === 'stopAndMove') {
            onServerLostRef.current?.()
            onStop?.()
            setExecNotice(null)
            await new Promise(r => setTimeout(r, STOP_SETTLE_MS))
          }
          const d = cwdRef.current
          if (d && mountedRef.current) await moveShellTo(d)
        } finally {
          movingRef.current = false
          if (mountedRef.current) setMoving(false)
        }
        return
      }
      default:
        return
    }
  }

  return (
    <div className="flex flex-col h-full bg-base">
      <div className="flex items-center px-3 py-1.5 border-b border-line bg-surface flex-none">
        <span className="w-2 h-2 rounded-full bg-brand-green mr-2" />
        <span className="text-[11px] font-semibold text-ink-secondary uppercase tracking-widest">Terminal</span>
        {!isReady && <span className="ml-2 text-xs text-ink-muted">接続中...</span>}
      </div>
      {notice && (
        <div className="flex-none border-b border-line bg-surface px-3 py-1.5 text-xs text-ink-secondary select-text">
          <div className="flex items-center gap-2">
            <span className="flex-1">{notice.text}</span>
            {notice.action && (
              <button
                type="button"
                disabled={moving}
                className="flex-none rounded border border-line px-2 py-0.5 text-[11px] text-ink hover:bg-overlay disabled:opacity-50"
                onClick={() => { void onNoticeAction(notice.action!) }}
              >{TERMINAL_ACTION_LABEL[notice.action]}</button>
            )}
          </div>
        </div>
      )}
      <div ref={containerRef} className="flex-1 overflow-hidden p-2" />
    </div>
  )
}
