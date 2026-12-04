// ターミナルの上の帯に出す文とボタンを、1つの純粋な関数で決める（TerminalPanel は答えをそのまま描く）。
// exited が先。cd（プロジェクトの切り替え）と exec（コマンド）が両方とも断られたときは1つの文にまとめる。

export type TerminalNoticeAction = 'restart' | 'stop' | 'stopAndMove' | 'move'
export type TerminalRefusal = 'busy' | 'unknown' | null
export type TerminalCdRefusal = 'busy' | 'unknown' | 'unsafe' | null
export type TerminalExecRefusal = 'busy' | 'unknown' | 'exited' | null

export const TERMINAL_ACTION_LABEL: Record<TerminalNoticeAction, string> = {
  restart: 'ターミナルを開き直す',
  stop: '止める',
  stopAndMove: '止めてフォルダを移す',
  move: 'フォルダを移す',
}

export function terminalNoticeOf(a: {
  exited: boolean
  cd: TerminalCdRefusal
  exec: TerminalExecRefusal
}): { text: string; action: TerminalNoticeAction | null } | null {
  if (a.exited || a.exec === 'exited') {
    if (a.exec !== null) return { text: 'ターミナルが終了しているため、実行していません。ターミナルを開き直してから、再度実行してください。', action: 'restart' }
    return { text: 'ターミナルが終了しています。', action: 'restart' }
  }
  if (!a.cd && !a.exec) return null
  // ここから exec は busy / unknown / null
  const exec = a.exec as TerminalRefusal
  if (a.cd === 'unsafe') {
    if (exec === null) return { text: 'フォルダの名前に改行などの見えない文字が入っているため、ターミナルは前のプロジェクトのフォルダのままです。', action: null }
    return execOnly(exec)
  }
  const cd = a.cd
  const busy = cd === 'busy' || exec === 'busy'
  if (cd && exec) {
    return busy
      ? { text: '別のコマンドが実行中のため、実行もフォルダの移動もしていません。止めてフォルダを移してから、再度実行してください。', action: 'stopAndMove' }
      : { text: 'ターミナルの状態を確認できなかったため、実行もフォルダの移動もしていません。フォルダを移してから、再度実行してください。', action: 'move' }
  }
  if (cd) {
    return busy
      ? { text: '別のコマンドが実行中のため、ターミナルは前のプロジェクトのフォルダのままです。', action: 'stopAndMove' }
      : { text: 'ターミナルの状態を確認できなかったため、前のプロジェクトのフォルダのままです。', action: 'move' }
  }
  return execOnly(exec)
}

function execOnly(exec: TerminalRefusal): { text: string; action: TerminalNoticeAction | null } | null {
  if (exec === 'busy') return { text: '別のコマンドが実行中のため、実行していません。止めてから、再度実行してください。', action: 'stop' }
  if (exec === 'unknown') return { text: 'ターミナルの状態を確認できなかったため、実行していません。再度実行してください。', action: null }
  return null
}
