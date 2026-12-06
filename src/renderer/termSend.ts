// ターミナルへ打ち込む前に、シェルが入力待ちか（別のコマンドが前面で動いていないか）を確かめて送る。
// パスワード入力や dev サーバーの標準入力へ cd やコマンドを流さないための純粋な部分（依存は注入）。
import { quotePathForShell } from '../shared/shellQuote'
import type { TermExecOutcome } from './termExec'

export const EXEC_IDLE_WAIT_MS = 3000
export const EXEC_IDLE_POLL_MS = 100
// 入力待ちと分かったら、この間を置いてもう一度確かめ、どちらも入力待ちのときだけ書く（一瞬だけ前面が戻った隙に打ち込まない）
export const IDLE_CONFIRM_MS = 150
// 止める（Ctrl+C）を送ってから、次の文字を送るまでの待ち（WorkflowBar の「止めてから送り直す」と同じ値）
export const STOP_SETTLE_MS = 500

// 利用者の入力に Return・Ctrl+J（\n）・Ctrl+O（\x0f。zsh・bash で行を実行する）・Ctrl+C・Ctrl+D のどれかがあれば、【試す】のサーバーはもう前面にいないかもしれない（貼り付けの複数行も含む）
export function inputDropsServer(data: string): boolean {
  return /[\r\n\x03\x04\x0f]/.test(data)
}

export const RENTAL_PUBLISH_BUSY = '別のコマンドが実行中のため、公開していません。ターミナルで止めてから、再度「🚀 公開する」を押してください。'
export const RENTAL_PUBLISH_EXITED = 'ターミナルが終了しているため、公開していません。ターミナルを開き直してから、再度「🚀 公開する」を押してください。'
export const UNSAFE_PATH_TEXT = 'フォルダの名前に改行などの見えない文字が入っているため、実行していません。フォルダの名前を変えてから、再度「試す」を押してください。'
export const RENTAL_PUBLISH_UNSAFE_PATH = 'フォルダの名前に改行などの見えない文字が入っているため、公開していません。フォルダの名前を変えてから、再度「🚀 公開する」を押してください。'
export const RENTAL_PUBLISH_FAILED = '公開できませんでした。ターミナルの表示を確認してから、再度「🚀 公開する」を押してください。'
export const RENTAL_PUBLISH_UNKNOWN = 'ターミナルの状態を確認できなかったため、公開していません。再度「🚀 公開する」を押してください。'
export const RENTAL_PUBLISH_NOT_RUN = '公開のコマンドを実行できませんでした。再度「🚀 公開する」を押してください。'

// 公開を断った回の文を決める唯一の口（P-185）。窓（PublishModal）も帯（terminalNotice）もここから取る
export function rentalPublishRefusalText(o: Exclude<TermExecOutcome, 'sent'>): string {
  if (o === 'busy') return RENTAL_PUBLISH_BUSY
  if (o === 'exited') return RENTAL_PUBLISH_EXITED
  if (o === 'unknown') return RENTAL_PUBLISH_UNKNOWN
  return RENTAL_PUBLISH_NOT_RUN
}

export function execLineFor(cmd: string): string {
  return cmd === '\x03' ? '\x03' : `\x15${cmd}\r`
}

export function cdLineFor(dir: string): string | null {
  const q = quotePathForShell(dir)
  return q === null ? null : `\x15cd ${q}\r`
}

// シェルがもう dir（またはその下）にいるか。dir の末尾の / は無視する。null・undefined・空は false。
export function shellIsInside(dir: string, shellCwd: string | null | undefined): boolean {
  if (!dir || !shellCwd) return false
  if (shellCwd === dir) return true
  const base = dir.endsWith('/') ? dir : dir + '/'
  return shellCwd.startsWith(base)
}

export type IdleAnswer = boolean | null | 'exited'
export type IdleProbe = () => Promise<IdleAnswer>

async function probe(isIdle: IdleProbe): Promise<IdleAnswer> {
  try { return await isIdle() } catch { return null }
}

// 問い合わせを2回して答えを決める。true を返すのは、150ms あけた2回とも true のときだけ。
// そうでなければ、最後に聞いた答え（false・null・exited）。途中で今の回でなくなったら 'superseded'。
async function confirmIdle(a: {
  isIdle: IdleProbe
  sleep: (ms: number) => Promise<void>
  stillCurrent: () => boolean
}): Promise<IdleAnswer | 'superseded'> {
  const first = await probe(a.isIdle)
  if (!a.stillCurrent()) return 'superseded'
  if (first !== true) return first
  await a.sleep(IDLE_CONFIRM_MS)
  if (!a.stillCurrent()) return 'superseded'
  const second = await probe(a.isIdle)
  if (!a.stillCurrent()) return 'superseded'
  return second
}

export async function sendExecWhenIdle(a: {
  cmd: string
  isIdle: IdleProbe
  write: (data: string) => void
  sleep: (ms: number) => Promise<void>
  stillCurrent: () => boolean
  waitMs?: number
  pollMs?: number
  now?: () => number
}): Promise<'sent' | 'busy' | 'unknown' | 'exited' | 'superseded'> {
  if (a.cmd === '\x03') {
    a.write('\x03')
    return 'sent'
  }
  const waitMs = a.waitMs ?? EXEC_IDLE_WAIT_MS
  const pollMs = a.pollMs ?? EXEC_IDLE_POLL_MS
  const now = a.now ?? Date.now
  const deadline = now() + waitMs
  for (;;) {
    if (!a.stillCurrent()) return 'superseded'
    const idle = await confirmIdle(a)
    if (idle === 'superseded') return 'superseded'
    if (idle === 'exited') return 'exited'
    if (idle === true) {
      a.write(execLineFor(a.cmd))
      return 'sent'
    }
    // 待ちの上限に来たら、最後の問い合わせの答えで決める（確かめられなかったら unknown。動いていると見たのでなければ「実行中」と言わない）
    if (now() >= deadline) return idle === null ? 'unknown' : 'busy'
    await a.sleep(pollMs)
    if (!a.stillCurrent()) return 'superseded'
  }
}

export async function cdWhenIdle(a: {
  dir: string
  isIdle: IdleProbe
  write: (data: string) => void
  sleep: (ms: number) => Promise<void>
  stillCurrent: () => boolean
  shellCwd?: () => string | null | undefined
}): Promise<'sent' | 'already' | 'busy' | 'unknown' | 'exited' | 'unsafe' | 'superseded'> {
  if (a.shellCwd && shellIsInside(a.dir, a.shellCwd())) return 'already'
  const line = cdLineFor(a.dir)
  if (line === null) return 'unsafe'
  const idle = await confirmIdle(a)
  if (idle === 'superseded') return 'superseded'
  if (idle === true) {
    a.write(line)
    return 'sent'
  }
  if (idle === 'exited') return 'exited'
  return idle === null ? 'unknown' : 'busy'
}

// 前の仕事が終わってから次を始める列（cd とコマンドが重ならないように）。前が投げても次は走る。
export function createSerialQueue(): { run<T>(fn: () => Promise<T>): Promise<T> } {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run<T>(fn: () => Promise<T>): Promise<T> {
      const p = tail.then(fn, fn)
      tail = p.catch(() => undefined)
      return p
    },
  }
}

// exec の結果から、次の「シェルがいるフォルダ」と帯の状態を決める（TerminalPanel が受けて反映する）。
// shellCwd: 送れて cdTo があれば cdTo。clearCdHeld: その cdTo が今のプロジェクトのフォルダ（cwd）かその下なら、フォルダの帯も下ろす。
// execNotice: undefined は変えない。superseded は帯を変えない。exited は終了の帯に実行していない旨を添える。
export function nextAfterExec(outcome: 'sent' | 'busy' | 'unknown' | 'exited' | 'superseded', cdTo: string | null, cwd: string | null | undefined, shellCwd: string | null | undefined, publish = false): {
  shellCwd: string | null | undefined
  clearCdHeld: boolean
  execNotice: 'busy' | 'unknown' | 'exited' | null | undefined
  // execNotice が断りのとき、それが公開のコマンドの結果か（帯の文を公開のものにする）。それ以外は false
  execForPublish: boolean
} {
  if (outcome === 'sent') {
    return {
      shellCwd: cdTo ?? shellCwd,
      clearCdHeld: cdTo !== null && cwd != null && shellIsInside(cwd, cdTo),
      execNotice: null,
      execForPublish: false,
    }
  }
  if (outcome === 'busy' || outcome === 'unknown' || outcome === 'exited') return { shellCwd, clearCdHeld: false, execNotice: outcome, execForPublish: publish }
  return { shellCwd, clearCdHeld: false, execNotice: undefined, execForPublish: false }
}

// cd の結果から、次の状態を決める。cdHeld・execNotice の undefined は変えない。
export function nextAfterCd(outcome: 'sent' | 'already' | 'busy' | 'unknown' | 'exited' | 'unsafe' | 'superseded', dir: string, shellCwd: string | null | undefined): {
  shellCwd: string | null | undefined
  cdHeld: { dir: string; why: 'busy' | 'unknown' | 'unsafe' } | null | undefined
  execNotice: 'busy' | 'unknown' | 'exited' | null | undefined
} {
  // cd が通った＝シェルは入力待ちだったので、前の「実行していません」の帯を下ろす
  if (outcome === 'sent') return { shellCwd: dir, cdHeld: null, execNotice: null }
  if (outcome === 'already') return { shellCwd, cdHeld: null, execNotice: undefined }
  if (outcome === 'busy' || outcome === 'unknown') return { shellCwd, cdHeld: { dir, why: outcome }, execNotice: undefined }
  if (outcome === 'unsafe') return { shellCwd, cdHeld: { dir, why: 'unsafe' }, execNotice: undefined }
  return { shellCwd, cdHeld: undefined, execNotice: undefined }
}
