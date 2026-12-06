// ターミナルの上の帯に出す文とボタンを、1つの純粋な関数で決める（TerminalPanel は答えをそのまま描く）。
// exited が先。cd（プロジェクトの切り替え）と exec（コマンド）が両方とも断られたときは1つの文にまとめる。

import { rentalPublishRefusalText } from './termSend'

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
  // 断られた exec が公開のコマンドか。真のときだけ、公開の文を出す（偽のときの文は【試す】・Homebrew の導入・Ctrl+C のもの）
  execForPublish?: boolean
}): { text: string; action: TerminalNoticeAction | null } | null {
  const pub = a.execForPublish === true
  if (a.exited || a.exec === 'exited') {
    if (a.exec !== null) {
      if (pub) return { text: rentalPublishRefusalText('exited'), action: 'restart' }
      return { text: 'ターミナルが終了しているため、実行していません。ターミナルを開き直してから、再度実行してください。', action: 'restart' }
    }
    return { text: 'ターミナルが終了しています。', action: 'restart' }
  }
  if (!a.cd && !a.exec) return null
  // ここから exec は busy / unknown / null
  const exec = a.exec as TerminalRefusal
  if (a.cd === 'unsafe') {
    if (exec === null) return { text: 'フォルダの名前に改行などの見えない文字が入っているため、ターミナルは前のプロジェクトのフォルダのままです。', action: null }
    return execOnly(exec, pub)
  }
  const cd = a.cd
  const busy = cd === 'busy' || exec === 'busy'
  if (cd && exec && pub) {
    // 文は窓と同じ（rentalPublishRefusalText）。公開のコマンドは自分で cd するので、移すだけのボタンは出さない。
    // busy は止める必要があるので「止めてフォルダを移す」（止めたあとに cd だけの帯を残さない）。unknown は何も選ばなくてよい
    return { text: rentalPublishRefusalText(exec), action: exec === 'busy' ? 'stopAndMove' : null }
  }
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
  return execOnly(exec, pub)
}

function execOnly(exec: TerminalRefusal, pub: boolean): { text: string; action: TerminalNoticeAction | null } | null {
  // 公開の文の決め方はここの1か所（P-178）。文の定数は termSend.ts にある
  if (pub) {
    if (exec === 'busy') return { text: rentalPublishRefusalText('busy'), action: 'stop' }
    if (exec === 'unknown') return { text: rentalPublishRefusalText('unknown'), action: null }
    return null
  }
  if (exec === 'busy') return { text: '別のコマンドが実行中のため、実行していません。止めてから、再度実行してください。', action: 'stop' }
  if (exec === 'unknown') return { text: 'ターミナルの状態を確認できなかったため、実行していません。再度実行してください。', action: null }
  return null
}
