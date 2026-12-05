// ターミナルへ流すコマンド（公開・【試す】など）の「処理した」（送った・断った）を、TerminalPanel の外（App の state）で持つための純粋な関数。
// ターミナルを隠す・チャットの画面へ切り替えると TerminalPanel ごと外れ、useRef の lastExecSeq が 0 に戻る。
// 出し直したときに残っている exec を押していないのに送り直す作りだった（2026-12-03 にコードを読んで見つけた）。
// 送ったときも、別のコマンドが動いていて断ったときも handled を立てる（断った回を付け直したときに送り直さない）。
// seq は増え続ける（1 へ戻すと、前に処理した番号と取り違える）。
// createTermExecWaiters は、押した側（【試す】・公開）へ結果（sent / busy / unknown / exited / superseded）を返す待ち。
// cdTo は、このコマンドが走る先のフォルダ（コマンドの頭の cd の行き先）。送れたら、シェルがそこにいると覚える。Ctrl+C などは null。

export type TermExecOutcome = 'sent' | 'busy' | 'unknown' | 'exited' | 'superseded'

export interface TermExec { cmd: string; seq: number; cdTo: string | null; handled?: true; server?: true; publish?: true }

// opts.server が真のときだけ、【試す】のサーバーのコマンドとして印（server: true）を付ける。
// opts.publish が真のときだけ、公開のコマンドとして印（publish: true）を付ける（断られたときの帯の文を公開のものにする・P-178）
export function issueTermExec(counter: { current: number }, cmd: string, cdTo: string | null, opts?: { server?: boolean; publish?: boolean }): TermExec {
  counter.current += 1
  const exec: TermExec = { cmd, seq: counter.current, cdTo }
  if (opts?.server) exec.server = true
  if (opts?.publish) exec.publish = true
  return exec
}

// 「⏹ サーバー停止」の印を下ろすべきか: 【試す】のサーバーでも Ctrl+C でもない別のコマンドが送れた
export function execDropsServer(exec: TermExec, outcome: TermExecOutcome): boolean {
  return outcome === 'sent' && exec.cmd !== '\x03' && !exec.server
}

export function markTermExecHandled(prev: TermExec | null, seq: number): TermExec | null {
  if (prev && prev.seq === seq) return { ...prev, handled: true }
  return prev
}

export function shouldHandleTermExec(exec: TermExec | null | undefined, lastHandledSeq: number): boolean {
  return !!exec && !exec.handled && exec.seq !== lastHandledSeq
}

export function createTermExecWaiters(): {
  wait(seq: number): Promise<TermExecOutcome>
  settle(seq: number, outcome: TermExecOutcome): void
  pendingCount(): number
} {
  const pending = new Map<number, (o: TermExecOutcome) => void>()
  return {
    wait(seq) {
      return new Promise<TermExecOutcome>(resolve => { pending.set(seq, resolve) })
    },
    settle(seq, outcome) {
      for (const [s, resolve] of [...pending]) {
        if (s < seq) { pending.delete(s); resolve('superseded') }
      }
      const r = pending.get(seq)
      if (r) { pending.delete(seq); r(outcome) }
    },
    pendingCount() { return pending.size },
  }
}
