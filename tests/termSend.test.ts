import { describe, it, expect } from 'vitest'
import { sendExecWhenIdle, cdWhenIdle, cdLineFor, execLineFor, createSerialQueue, nextAfterExec, nextAfterCd, shellIsInside, inputDropsServer, UNSAFE_PATH_TEXT, RENTAL_PUBLISH_UNSAFE_PATH, rentalPublishRefusalText, RENTAL_PUBLISH_BUSY, RENTAL_PUBLISH_EXITED, RENTAL_PUBLISH_NOT_RUN, EXEC_IDLE_WAIT_MS, EXEC_IDLE_POLL_MS, IDLE_CONFIRM_MS, STOP_SETTLE_MS } from '../src/renderer/termSend'

function rig(answers: Array<boolean | null | 'exited' | 'throw'>, opts: { cur?: () => boolean } = {}) {
  const writes: string[] = []
  const sleeps: number[] = []
  let calls = 0
  let clock = 0 // 偽の時計。sleep が進める
  return {
    writes, sleeps,
    get clock() { return clock },
    get calls() { return calls },
    base: {
      isIdle: async () => {
        const a = answers[Math.min(calls, answers.length - 1)]
        calls++
        if (a === 'throw') throw new Error('x')
        return a
      },
      write: (d: string) => { writes.push(d) },
      sleep: async (ms: number) => { sleeps.push(ms); clock += ms },
      now: () => clock,
      stillCurrent: opts.cur ?? (() => true),
    },
  }
}

describe('sendExecWhenIdle', () => {
  it('すぐ true なら送る', async () => {
    const r = rig([true])
    expect(await sendExecWhenIdle({ cmd: 'npm run dev', ...r.base })).toBe('sent')
    expect(r.writes).toEqual(['\x15npm run dev\r'])
    expect(r.calls).toBe(2)
    expect(r.sleeps).toEqual([IDLE_CONFIRM_MS])
  })
  it('false,false,true で待って送る', async () => {
    const r = rig([false, false, true, true])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('sent')
    expect(r.calls).toBe(4)
    expect(r.sleeps).toEqual([100, 100, IDLE_CONFIRM_MS])
  })
  it('ずっと false なら busy', async () => {
    const r = rig([false])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('busy')
    expect(r.writes).toEqual([])
    const n = Math.floor(3000 / 100) + 1
    expect(r.calls).toBe(n)
    expect(r.sleeps.length).toBe(n - 1)
    expect(r.sleeps.every(s => s === 100)).toBe(true)
  })
  it('ずっと null なら unknown（実行中とは言わない）', async () => {
    const r = rig([null])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('unknown')
    expect(r.writes).toEqual([])
  })
  it('isIdle が投げても書かず、unknown', async () => {
    const r = rig(['throw'])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('unknown')
    expect(r.writes).toEqual([])
  })
  it('Ctrl+C は問い合わせずに送る', async () => {
    const r = rig([false])
    expect(await sendExecWhenIdle({ cmd: '\x03', ...r.base })).toBe('sent')
    expect(r.calls).toBe(0)
    expect(r.writes).toEqual(['\x03'])
  })
  it('2回目の問い合わせの前に替わったら superseded', async () => {
    let cur = true
    const r = rig([false], { cur: () => cur })
    r.base.sleep = async (ms: number) => { r.sleeps.push(ms); cur = false }
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('superseded')
    expect(r.writes).toEqual([])
    expect(r.calls).toBe(1)
  })
  it('true を返した直後に替わったら書かない', async () => {
    let cur = true
    const r = rig([true], { cur: () => cur })
    const orig = r.base.isIdle
    r.base.isIdle = async () => { const v = await orig(); cur = false; return v }
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('superseded')
    expect(r.writes).toEqual([])
  })
  it('waitMs・pollMs を渡すとその回数', async () => {
    const r = rig([false])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base, waitMs: 50, pollMs: 10 })).toBe('busy')
    expect(r.calls).toBe(6)
    expect(r.sleeps).toEqual([10, 10, 10, 10, 10])
  })
})

describe('sendExecWhenIdle: 2回の確かめ', () => {
  it('true → true で送る（待ちは IDLE_CONFIRM_MS）', async () => {
    expect(IDLE_CONFIRM_MS).toBe(150)
    const r = rig([true, true])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('sent')
    expect(r.sleeps).toEqual([150])
    expect(r.writes).toEqual(['\x15a\r'])
  })
  it('true → false は送らずに続け、次の回で true → true なら送る', async () => {
    const r = rig([true, false, true, true])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('sent')
    expect(r.calls).toBe(4)
    expect(r.sleeps).toEqual([150, 100, 150])
    expect(r.writes).toEqual(['\x15a\r'])
  })
  it('true → false をずっと繰り返せば busy（1度も書かない）', async () => {
    let n = 0
    const r = rig([true])
    r.base.isIdle = async () => (n++ % 2 === 0)
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base, waitMs: 20, pollMs: 10 })).toBe('busy')
    expect(r.writes).toEqual([])
  })
  it('最後の回は2回目の答えで言い分ける（busy・unknown・exited）', async () => {
    for (const [second, want] of [[false, 'busy'], [null, 'unknown'], ['exited', 'exited']] as const) {
      const r = rig([true, second])
      expect(await sendExecWhenIdle({ cmd: 'a', ...r.base, waitMs: 0, pollMs: 10 })).toBe(want)
      expect(r.writes).toEqual([])
      expect(r.calls).toBe(2)
    }
  })
  it('2回目の問い合わせの前に替わったら superseded（書かない）', async () => {
    let cur = true
    const r = rig([true], { cur: () => cur })
    r.base.sleep = async (ms: number) => { r.sleeps.push(ms); cur = false }
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('superseded')
    expect(r.calls).toBe(1)
    expect(r.writes).toEqual([])
  })
  it('2回目の問い合わせのあとで替わったら書かない', async () => {
    let cur = true
    const r = rig([true], { cur: () => cur })
    const orig = r.base.isIdle
    r.base.isIdle = async () => { const v = await orig(); if (r.calls === 2) cur = false; return v }
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('superseded')
    expect(r.writes).toEqual([])
  })
  it('exited は待たずに返す（書かない・待たない）', async () => {
    const r = rig(['exited'])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('exited')
    expect(r.calls).toBe(1)
    expect(r.sleeps).toEqual([])
    expect(r.writes).toEqual([])
  })
  it('Ctrl+C は終了していても問い合わせずに書く', async () => {
    const r = rig(['exited'])
    expect(await sendExecWhenIdle({ cmd: '\x03', ...r.base })).toBe('sent')
    expect(r.calls).toBe(0)
  })
})

describe('sendExecWhenIdle: 待ち切れなかったときの言い分け', () => {
  it('途中は false でも、最後が null なら unknown', async () => {
    const answers: Array<boolean | null> = Array.from({ length: 31 }, (_, i) => (i === 30 ? null : false))
    const r = rig(answers)
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('unknown')
    expect(r.writes).toEqual([])
  })
  it('途中は null でも、最後が false なら busy', async () => {
    const answers: Array<boolean | null> = Array.from({ length: 31 }, (_, i) => (i === 30 ? false : null))
    const r = rig(answers)
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('busy')
    expect(r.writes).toEqual([])
  })
})

describe('cdWhenIdle', () => {
  it('true なら引用つきで送る', async () => {
    const r = rig([true])
    expect(await cdWhenIdle({ dir: '/Users/a b/c', ...r.base })).toBe('sent')
    expect(r.writes).toEqual(["\x15cd '/Users/a b/c'\r"])
  })
  for (const [a, want] of [[false, 'busy'], [null, 'unknown'], ['throw', 'unknown']] as const) {
    it(`${String(a)} なら ${want} で1回だけ問い合わせる`, async () => {
      const r = rig([a])
      expect(await cdWhenIdle({ dir: '/x', ...r.base })).toBe(want)
      expect(r.writes).toEqual([])
      expect(r.calls).toBe(1)
    })
  }
  it('制御文字・空は unsafe で問い合わせない', async () => {
    for (const d of ['a\nb', 'a\x1bb', 'a\x7fb', '']) {
      const r = rig([true])
      expect(await cdWhenIdle({ dir: d, ...r.base })).toBe('unsafe')
      expect(r.calls).toBe(0)
      expect(r.writes).toEqual([])
    }
  })
  it('isIdle のあとで替わったら superseded', async () => {
    let cur = true
    const r = rig([true], { cur: () => cur })
    const orig = r.base.isIdle
    r.base.isIdle = async () => { const v = await orig(); cur = false; return v }
    expect(await cdWhenIdle({ dir: '/x', ...r.base })).toBe('superseded')
    expect(r.writes).toEqual([])
  })
})

describe('cdWhenIdle: 2回の確かめ', () => {
  it('true → true で送る（待ちは IDLE_CONFIRM_MS・問い合わせは2回）', async () => {
    const r = rig([true, true])
    expect(await cdWhenIdle({ dir: '/x', ...r.base })).toBe('sent')
    expect(r.calls).toBe(2)
    expect(r.sleeps).toEqual([IDLE_CONFIRM_MS])
  })
  for (const [second, want] of [[false, 'busy'], [null, 'unknown'], ['exited', 'exited']] as const) {
    it(`true → ${String(second)} は送らず ${want}`, async () => {
      const r = rig([true, second])
      expect(await cdWhenIdle({ dir: '/x', ...r.base })).toBe(want)
      expect(r.writes).toEqual([])
      expect(r.calls).toBe(2)
    })
  }
  it('exited は待たずに返す', async () => {
    const r = rig(['exited'])
    expect(await cdWhenIdle({ dir: '/x', ...r.base })).toBe('exited')
    expect(r.calls).toBe(1)
    expect(r.sleeps).toEqual([])
  })
  it('待っている間に替わったら superseded', async () => {
    let cur = true
    const r = rig([true], { cur: () => cur })
    r.base.sleep = async () => { cur = false }
    expect(await cdWhenIdle({ dir: '/x', ...r.base })).toBe('superseded')
    expect(r.writes).toEqual([])
  })
})

describe('createSerialQueue', () => {
  it('前の仕事が終わるまで次を始めない・順番どおり', async () => {
    const q = createSerialQueue()
    const log: string[] = []
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const a = q.run(async () => { log.push('a-start'); await gate; log.push('a-end'); return 1 })
    const b = q.run(async () => { log.push('b-start'); return 2 })
    await Promise.resolve(); await Promise.resolve()
    expect(log).toEqual(['a-start'])
    release()
    expect(await a).toBe(1)
    expect(await b).toBe(2)
    expect(log).toEqual(['a-start', 'a-end', 'b-start'])
  })
  it('前が投げても次は走る（投げた側には届く）', async () => {
    const q = createSerialQueue()
    const a = q.run(async () => { throw new Error('boom') })
    const b = q.run(async () => 'ok')
    await expect(a).rejects.toThrow('boom')
    expect(await b).toBe('ok')
  })
})

describe('nextAfterExec（exec の結果から次の状態）', () => {
  const cases: Array<[string, Parameters<typeof nextAfterExec>, ReturnType<typeof nextAfterExec>]> = [
    ['sent・cdTo が今の cwd → 覚えてフォルダの帯も下ろす', ['sent', '/new', '/new', '/old'], { shellCwd: '/new', clearCdHeld: true, execNotice: null, execForPublish: false }],
    ['sent・cdTo が cwd と無関係 → 覚えるが帯は下ろさない', ['sent', '/other', '/new', '/old'], { shellCwd: '/other', clearCdHeld: false, execNotice: null, execForPublish: false }],
    ['sent・cdTo なし（Ctrl+C など）→ そのまま', ['sent', null, '/new', '/old'], { shellCwd: '/old', clearCdHeld: false, execNotice: null, execForPublish: false }],
    ['busy → 帯だけ', ['busy', '/new', '/new', '/old'], { shellCwd: '/old', clearCdHeld: false, execNotice: 'busy', execForPublish: false }],
    ['unknown → 帯だけ', ['unknown', '/new', '/new', '/old'], { shellCwd: '/old', clearCdHeld: false, execNotice: 'unknown', execForPublish: false }],
    ['exited → 終了の帯に実行していない旨を添える', ['exited', '/new', '/new', '/old'], { shellCwd: '/old', clearCdHeld: false, execNotice: 'exited', execForPublish: false }],
    ['sent・cdTo が cwd の下（public/）でもフォルダの帯を下ろす', ['sent', '/new/public', '/new', '/old'], { shellCwd: '/new/public', clearCdHeld: true, execNotice: null, execForPublish: false }],
    ['sent・cwd が null なら下ろさない', ['sent', '/new', null, '/old'], { shellCwd: '/new', clearCdHeld: false, execNotice: null, execForPublish: false }],
    ['superseded → 変えない', ['superseded', '/new', '/new', '/old'], { shellCwd: '/old', clearCdHeld: false, execNotice: undefined, execForPublish: false }],
    ['publish の busy → 断りに公開の印を運ぶ', ['busy', '/new', '/new', '/old', true], { shellCwd: '/old', clearCdHeld: false, execNotice: 'busy', execForPublish: true }],
    ['publish の unknown → 印を運ぶ', ['unknown', '/new', '/new', '/old', true], { shellCwd: '/old', clearCdHeld: false, execNotice: 'unknown', execForPublish: true }],
    ['publish の exited → 印を運ぶ', ['exited', '/new', '/new', '/old', true], { shellCwd: '/old', clearCdHeld: false, execNotice: 'exited', execForPublish: true }],
    ['publish の sent → 断りが無いので印は false', ['sent', '/new', '/new', '/old', true], { shellCwd: '/new', clearCdHeld: true, execNotice: null, execForPublish: false }],
    ['publish の superseded → 変えない', ['superseded', '/new', '/new', '/old', true], { shellCwd: '/old', clearCdHeld: false, execNotice: undefined, execForPublish: false }],
  ]
  for (const [name, args, want] of cases) it(name, () => expect(nextAfterExec(...args)).toEqual(want))
})

describe('nextAfterCd（cd の結果から次の状態）', () => {
  const cases: Array<[string, Parameters<typeof nextAfterCd>, ReturnType<typeof nextAfterCd>]> = [
    ['sent → 進めて両方の帯を下ろす', ['sent', '/n', '/o'], { shellCwd: '/n', cdHeld: null, execNotice: null }],
    ['already → シェルの場所はそのまま・フォルダの帯だけ下ろす', ['already', '/n', '/n/public'], { shellCwd: '/n/public', cdHeld: null, execNotice: undefined }],
    ['busy → 進めず帯を出す', ['busy', '/n', '/o'], { shellCwd: '/o', cdHeld: { dir: '/n', why: 'busy' }, execNotice: undefined }],
    ['unknown → 進めず帯を出す', ['unknown', '/n', '/o'], { shellCwd: '/o', cdHeld: { dir: '/n', why: 'unknown' }, execNotice: undefined }],
    ['unsafe → 帯を出す', ['unsafe', '/n', '/o'], { shellCwd: '/o', cdHeld: { dir: '/n', why: 'unsafe' }, execNotice: undefined }],
    ['exited → 変えない', ['exited', '/n', '/o'], { shellCwd: '/o', cdHeld: undefined, execNotice: undefined }],
    ['superseded → 変えない', ['superseded', '/n', '/o'], { shellCwd: '/o', cdHeld: undefined, execNotice: undefined }],
  ]
  for (const [name, args, want] of cases) it(name, () => expect(nextAfterCd(...args)).toEqual(want))
})

describe('shellIsInside', () => {
  it('同じ・下は真', () => {
    expect(shellIsInside('/p', '/p')).toBe(true)
    expect(shellIsInside('/p', '/p/public')).toBe(true)
    expect(shellIsInside('/p/', '/p/public')).toBe(true)
    expect(shellIsInside('/p/', '/p')).toBe(false)
  })
  it('前方一致だけは偽', () => {
    expect(shellIsInside('/p', '/pq')).toBe(false)
    expect(shellIsInside('/p/public', '/p')).toBe(false)
  })
  it('null・undefined・空は偽', () => {
    expect(shellIsInside('/p', null)).toBe(false)
    expect(shellIsInside('/p', undefined)).toBe(false)
    expect(shellIsInside('/p', '')).toBe(false)
    expect(shellIsInside('', '/p')).toBe(false)
  })
})

describe('cdWhenIdle: already', () => {
  it('シェルが dir の下なら、問い合わせも書き込みもしない', async () => {
    const r = rig([true])
    expect(await cdWhenIdle({ dir: '/p', ...r.base, shellCwd: () => '/p/public' })).toBe('already')
    expect(r.calls).toBe(0)
    expect(r.writes).toEqual([])
  })
  it('unsafe な dir でも shellCwd が同じなら already（unsafe より先）', async () => {
    const r = rig([true])
    expect(await cdWhenIdle({ dir: '/p\nq', ...r.base, shellCwd: () => '/p\nq' })).toBe('already')
    expect(r.calls).toBe(0)
  })
  it('shellCwd が別なら通常どおり送る', async () => {
    const r = rig([true, true])
    expect(await cdWhenIdle({ dir: '/p', ...r.base, shellCwd: () => '/pq' })).toBe('sent')
    expect(r.writes).toEqual(["\x15cd '/p'\r"])
  })
})

describe('最初の問い合わせの間に替わったら書かない', () => {
  it('cdWhenIdle: isIdle が false を返す間に替わったら superseded', async () => {
    let cur = true
    const r = rig([false], { cur: () => cur })
    const orig = r.base.isIdle
    r.base.isIdle = async () => { const v = await orig(); cur = false; return v }
    expect(await cdWhenIdle({ dir: '/x', ...r.base })).toBe('superseded')
    expect(r.writes).toEqual([])
  })
  it('sendExecWhenIdle: waitMs 0 でも、最初の問い合わせの間に替わったら superseded', async () => {
    let cur = true
    const r = rig([false], { cur: () => cur })
    const orig = r.base.isIdle
    r.base.isIdle = async () => { const v = await orig(); cur = false; return v }
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base, waitMs: 0 })).toBe('superseded')
    expect(r.writes).toEqual([])
  })
})

describe('sendExecWhenIdle: 待ちの上限は経過時間', () => {
  const LIMIT = EXEC_IDLE_WAIT_MS + IDLE_CONFIRM_MS + EXEC_IDLE_POLL_MS
  it('ずっと busy なら、偽の経過が上限を超えず busy', async () => {
    const r = rig([false])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('busy')
    expect(r.clock).toBeLessThanOrEqual(LIMIT)
    expect(r.clock).toBeGreaterThanOrEqual(EXEC_IDLE_WAIT_MS)
  })
  it('true のあと false が続く（確認で落ちる）形でも、上限を超えず busy', async () => {
    const r = rig([true, false])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('busy')
    expect(r.clock).toBeLessThanOrEqual(LIMIT)
    expect(r.writes).toEqual([])
  })
  it('ずっと null なら unknown', async () => {
    const r = rig([null])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base })).toBe('unknown')
    expect(r.clock).toBeLessThanOrEqual(LIMIT)
  })
  it('waitMs 0 でも問い合わせは1回以上', async () => {
    const r = rig([false])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r.base, waitMs: 0 })).toBe('busy')
    expect(r.calls).toBe(1)
    const r2 = rig([null])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r2.base, waitMs: 0 })).toBe('unknown')
    const r3 = rig([true, true])
    expect(await sendExecWhenIdle({ cmd: 'a', ...r3.base, waitMs: 0 })).toBe('sent')
  })
})

describe('フォルダの名前の文', () => {
  it('次の操作を含む', () => {
    expect(UNSAFE_PATH_TEXT).toBe('フォルダの名前に改行などの見えない文字が入っているため、実行していません。フォルダの名前を変えてから、再度「試す」を押してください。')
    expect(RENTAL_PUBLISH_UNSAFE_PATH).toBe('フォルダの名前に改行などの見えない文字が入っているため、公開していません。フォルダの名前を変えてから、再度「🚀 公開する」を押してください。')
  })
})

describe('STOP_SETTLE_MS', () => {
  it('止めてから送り直すまでの待ちは 500ms', () => expect(STOP_SETTLE_MS).toBe(500))
})

describe('行の形', () => {
  it('cdLineFor', () => {
    expect(cdLineFor('/a"b$(x)')).toBe("\x15cd '/a\"b$(x)'\r")
    expect(cdLineFor("/it's")).toBe("\x15cd '/it'\\''s'\r")
  })
  it('execLineFor', () => {
    expect(execLineFor('ls')).toBe('\x15ls\r')
    expect(execLineFor('\x03')).toBe('\x03')
  })
})

describe('inputDropsServer', () => {
  it('Return・Ctrl+C・Ctrl+D・貼り付けの複数行は真', () => {
    expect(inputDropsServer('\r')).toBe(true)
    expect(inputDropsServer('\x03')).toBe(true)
    expect(inputDropsServer('\x04')).toBe(true)
    expect(inputDropsServer('ls\rpwd\r')).toBe(true)
    expect(inputDropsServer('sleep 30\n')).toBe(true)
    expect(inputDropsServer('\n')).toBe(true)
    expect(inputDropsServer('\x0f')).toBe(true)
  })
  it('普通の文字・矢印・端末の問い合わせの応答は偽', () => {
    expect(inputDropsServer('a')).toBe(false)
    expect(inputDropsServer('ls -la')).toBe(false)
    expect(inputDropsServer('\x1b[A')).toBe(false)
    expect(inputDropsServer('\x1b[?1;2c')).toBe(false)
  })
  it('既知の限り: Esc a・Ctrl+Z は偽、Esc Return は真', () => {
    expect(inputDropsServer('\x1ba')).toBe(false)
    expect(inputDropsServer('\x1a')).toBe(false)
    expect(inputDropsServer('\x1b\r')).toBe(true)
  })
})

import { RENTAL_PUBLISH_FAILED, RENTAL_PUBLISH_UNKNOWN } from '../src/renderer/termSend'
describe('公開の文（P-177）', () => {
  it('失敗・確認できなかったの文は「再度「🚀 公開する」を押してください。」で終わる', () => {
    expect(RENTAL_PUBLISH_FAILED).toBe('公開できませんでした。ターミナルの表示を確認してから、再度「🚀 公開する」を押してください。')
    expect(RENTAL_PUBLISH_UNKNOWN).toBe('ターミナルの状態を確認できなかったため、公開していません。再度「🚀 公開する」を押してください。')
  })
})

describe('rentalPublishRefusalText（P-185）', () => {
  it('結果ごとに文が決まる（busy と unknown を取り違えない）', () => {
    expect(rentalPublishRefusalText('busy')).toBe(RENTAL_PUBLISH_BUSY)
    expect(rentalPublishRefusalText('exited')).toBe(RENTAL_PUBLISH_EXITED)
    expect(rentalPublishRefusalText('unknown')).toBe(RENTAL_PUBLISH_UNKNOWN)
    expect(rentalPublishRefusalText('superseded')).toBe(RENTAL_PUBLISH_NOT_RUN)
    expect(new Set([RENTAL_PUBLISH_BUSY, RENTAL_PUBLISH_EXITED, RENTAL_PUBLISH_UNKNOWN, RENTAL_PUBLISH_NOT_RUN]).size).toBe(4)
  })
})
