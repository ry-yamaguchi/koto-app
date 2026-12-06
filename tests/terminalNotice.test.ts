import { describe, it, expect } from 'vitest'
import { terminalNoticeOf, TERMINAL_ACTION_LABEL } from '../src/renderer/terminalNotice'
import { rentalPublishRefusalText } from '../src/renderer/termSend'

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

describe('terminalNoticeOf: 公開のコマンド（execForPublish・P-178）', () => {
  const PUB_BUSY = '別のコマンドが実行中のため、公開していません。ターミナルで止めてから、再度「🚀 公開する」を押してください。'
  const PUB_EXITED = 'ターミナルが終了しているため、公開していません。ターミナルを開き直してから、再度「🚀 公開する」を押してください。'
  const PUB_UNK = 'ターミナルの状態を確認できなかったため、公開していません。再度「🚀 公開する」を押してください。'
  const pub = (cd: Cd, exec: Ex, exited = false) => terminalNoticeOf({ exited, cd, exec, execForPublish: true })

  it('終了していて exec が断られた', () => {
    expect(pub(null, 'exited')).toEqual({ text: PUB_EXITED, action: 'restart' })
    expect(pub('busy', 'busy', true)).toEqual({ text: PUB_EXITED, action: 'restart' })
  })
  it('exec だけ busy／unknown', () => {
    expect(pub(null, 'busy')).toEqual({ text: PUB_BUSY, action: 'stop' })
    expect(pub(null, 'unknown')).toEqual({ text: PUB_UNK, action: null })
  })
  it('公開の断りの文は rentalPublishRefusalText と同じ（固定の文字列でも確かめる）', () => {
    expect(rentalPublishRefusalText('busy')).toBe(PUB_BUSY)
    expect(rentalPublishRefusalText('unknown')).toBe(PUB_UNK)
    expect(rentalPublishRefusalText('exited')).toBe(PUB_EXITED)
  })
  // cd × exec の全組。文は常に rentalPublishRefusalText(exec)（窓と同じ）。
  const cds: Cd[] = ['busy', 'unknown', 'unsafe', null]
  for (const cd of cds) for (const exec of ['busy', 'unknown', 'exited'] as Ex[]) {
    for (const exited of [false, true]) {
      it(`公開 cd=${cd} exec=${exec} exited=${exited}`, () => {
        const r = pub(cd, exec, exited)
        expect(r?.text).toBe(rentalPublishRefusalText(exited ? 'exited' : (exec as 'busy' | 'unknown' | 'exited')))
        let action: string | null
        if (exited || exec === 'exited') action = 'restart'
        else if (cd === 'busy' || cd === 'unknown') action = exec === 'busy' ? 'stopAndMove' : null // 両方断られた回
        else action = exec === 'busy' ? 'stop' : null // exec だけ（cd が unsafe・null）
        expect(r?.action).toBe(action)
      })
    }
  }
  it('cd=busy exec=unknown は「確認できなかった」の文で、止めるボタンは出さない', () => {
    expect(pub('busy', 'unknown')).toEqual({ text: PUB_UNK, action: null })
  })
  it('cd=unknown exec=busy は busy の文で stopAndMove', () => {
    expect(pub('unknown', 'busy')).toEqual({ text: PUB_BUSY, action: 'stopAndMove' })
  })
  it('公開の文に「フォルダの移動」は出ない（公開のコマンドは自分で cd する）', () => {
    for (const cd of cds) for (const exec of ['busy', 'unknown', 'exited'] as Ex[]) {
      expect(pub(cd, exec)?.text).not.toContain('フォルダの移動')
    }
  })
  it('cd が unsafe で exec が断られた → exec だけのときと同じ', () => {
    expect(pub('unsafe', 'busy')).toEqual(pub(null, 'busy'))
    expect(pub('unsafe', 'unknown')).toEqual(pub(null, 'unknown'))
  })
  it('cd だけ・断りなしは公開の印があっても今までどおり', () => {
    expect(pub('busy', null)).toEqual(terminalNoticeOf({ exited: false, cd: 'busy', exec: null }))
    expect(pub(null, null)).toBeNull()
  })
  it('公開でないとき（false・省略）の文は今と同じ', () => {
    for (const cd of ['busy', 'unknown', 'unsafe', null] as Cd[]) for (const exec of ['busy', 'unknown', 'exited', null] as Ex[]) {
      expect(terminalNoticeOf({ exited: false, cd, exec, execForPublish: false })).toEqual(terminalNoticeOf({ exited: false, cd, exec }))
    }
    expect(terminalNoticeOf({ exited: false, cd: null, exec: 'busy' })?.text).toBe('別のコマンドが実行中のため、実行していません。止めてから、再度実行してください。')
  })
})
