import { describe, it, expect } from 'vitest'
import { terminalNoticeOf, TERMINAL_ACTION_LABEL } from '../src/renderer/terminalNotice'

type Cd = 'busy' | 'unknown' | 'unsafe' | null
type Ex = 'busy' | 'unknown' | 'exited' | null
const BUSY = '別のコマンドが実行中のため、'
const UNK = 'ターミナルの状態を確認できなかったため、'
const EXITED_EXEC = 'ターミナルが終了しているため、実行していません。ターミナルを開き直してから、再度実行してください。'

describe('terminalNoticeOf', () => {
  it('ボタンの名前', () => {
    expect(TERMINAL_ACTION_LABEL).toEqual({
      restart: 'ターミナルを開き直す', stop: '止める', stopAndMove: '止めてフォルダを移す', move: 'フォルダを移す',
    })
  })
  it('exited が真で exec が無ければ、終了の文（cd が何でも）', () => {
    for (const cd of ['busy', 'unknown', 'unsafe', null] as Cd[]) {
      expect(terminalNoticeOf({ exited: true, cd, exec: null })).toEqual({ text: 'ターミナルが終了しています。', action: 'restart' })
    }
  })
  it('exited が真で exec があれば、実行していない旨つきの文', () => {
    for (const cd of ['busy', 'unknown', 'unsafe', null] as Cd[]) for (const exec of ['busy', 'unknown', 'exited'] as Ex[]) {
      expect(terminalNoticeOf({ exited: true, cd, exec })).toEqual({ text: EXITED_EXEC, action: 'restart' })
    }
  })
  it('exec が exited なら、exited が偽でも同じ文', () => {
    for (const cd of ['busy', 'unknown', 'unsafe', null] as Cd[]) {
      expect(terminalNoticeOf({ exited: false, cd, exec: 'exited' })).toEqual({ text: EXITED_EXEC, action: 'restart' })
    }
  })
  it('何も無ければ null', () => {
    expect(terminalNoticeOf({ exited: false, cd: null, exec: null })).toBeNull()
  })
  const table: Array<[Cd, Ex, string, string | null]> = [
    // cd と exec の両方
    ['busy', 'busy', '別のコマンドが実行中のため、実行もフォルダの移動もしていません。止めてフォルダを移してから、再度実行してください。', 'stopAndMove'],
    ['busy', 'unknown', '別のコマンドが実行中のため、実行もフォルダの移動もしていません。止めてフォルダを移してから、再度実行してください。', 'stopAndMove'],
    ['unknown', 'busy', '別のコマンドが実行中のため、実行もフォルダの移動もしていません。止めてフォルダを移してから、再度実行してください。', 'stopAndMove'],
    ['unknown', 'unknown', 'ターミナルの状態を確認できなかったため、実行もフォルダの移動もしていません。フォルダを移してから、再度実行してください。', 'move'],
    // cd だけ
    ['busy', null, `${BUSY}ターミナルは前のプロジェクトのフォルダのままです。`, 'stopAndMove'],
    ['unknown', null, `${UNK}前のプロジェクトのフォルダのままです。`, 'move'],
    ['unsafe', null, 'フォルダの名前に改行などの見えない文字が入っているため、ターミナルは前のプロジェクトのフォルダのままです。', null],
    // unsafe と exec（フォルダを移すボタンは出さない）
    ['unsafe', 'busy', '別のコマンドが実行中のため、実行していません。止めてから、再度実行してください。', 'stop'],
    ['unsafe', 'unknown', 'ターミナルの状態を確認できなかったため、実行していません。再度実行してください。', null],
    // exec だけ
    [null, 'busy', '別のコマンドが実行中のため、実行していません。止めてから、再度実行してください。', 'stop'],
    [null, 'unknown', 'ターミナルの状態を確認できなかったため、実行していません。再度実行してください。', null],
  ]
  for (const [cd, exec, text, action] of table) {
    it(`cd=${cd} exec=${exec}`, () => {
      expect(terminalNoticeOf({ exited: false, cd, exec })).toEqual({ text, action })
    })
  }
})
