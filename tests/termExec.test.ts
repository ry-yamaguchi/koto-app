import { describe, it, expect } from 'vitest'
import { issueTermExec, markTermExecHandled, shouldHandleTermExec, createTermExecWaiters, execDropsServer, type TermExec } from '../src/renderer/termExec'

// App と TerminalPanel の付け外しをまねる。ターミナルを付け直すと last は 0 に戻る。
function sim(busy = false) {
  let exec: TermExec | null = null
  const counter = { current: 0 }
  let last = 0
  let shown = false
  const sent: string[] = []
  const tick = () => {
    if (shown && shouldHandleTermExec(exec, last)) {
      const e = exec!
      if (!busy) sent.push(e.cmd)
      last = e.seq
      exec = markTermExecHandled(exec, e.seq)
    }
  }
  return {
    sent,
    get exec() { return exec },
    run(cmd: string) { exec = issueTermExec(counter, cmd, null); shown = true; tick() },
    hide() { shown = false },
    show() { shown = true; last = 0; tick() },
    setExecOnly(cmd: string) { exec = issueTermExec(counter, cmd, null) },
    attach() { shown = true; last = 0; tick() },
  }
}

describe('termExec の cdTo', () => {
  it('issueTermExec は行き先を持ち、handled の印をつけても残る', () => {
    const c = { current: 0 }
    const e = issueTermExec(c, 'npm start', '/p/public')
    expect(e).toEqual({ cmd: 'npm start', seq: 1, cdTo: '/p/public' })
    expect(markTermExecHandled(e, 1)).toEqual({ cmd: 'npm start', seq: 1, cdTo: '/p/public', handled: true })
    expect(issueTermExec(c, '\x03', null).cdTo).toBeNull()
  })
  it('waiters は exited も返す', async () => {
    const w = createTermExecWaiters()
    const p = w.wait(1)
    w.settle(1, 'exited')
    expect(await p).toBe('exited')
  })
})

describe('termExec', () => {
  it('隠れているときの run は、付けたあと1回だけ送り、出し直しても送らない', () => {
    const s = sim()
    s.setExecOnly('rsync')
    expect(s.sent).toEqual([])
    s.attach()
    expect(s.sent).toEqual(['rsync'])
    s.hide(); s.show()
    s.hide(); s.show()
    expect(s.sent).toEqual(['rsync'])
  })
  it('表示中に続けて run すると、それぞれ1回ずつ送る', () => {
    const s = sim()
    s.attach()
    s.run('a'); s.run('b')
    expect(s.sent).toEqual(['a', 'b'])
  })
  it('送ったあとの run は seq が増え続け、送る', () => {
    const s = sim()
    s.attach()
    s.run('a')
    const before = s.exec!.seq
    s.hide(); s.show()
    s.run('b')
    expect(s.exec!.seq).toBeGreaterThan(before)
    expect(s.sent).toEqual(['a', 'b'])
  })
  it('停止（Ctrl+C）も1回だけで、出し直しで送らない', () => {
    const s = sim()
    s.attach()
    s.run('\x03')
    s.hide(); s.show()
    expect(s.sent).toEqual(['\x03'])
  })
  it('断った（busy）回も handled になり、出し直しで送り直さない', () => {
    const s = sim(true)
    s.attach()
    s.run('rsync')
    expect(s.exec!.handled).toBe(true)
    s.hide(); s.show()
    expect(shouldHandleTermExec(s.exec, 0)).toBe(false)
  })
  it('markTermExecHandled: seq が違えば同じ参照を返し、null は null', () => {
    const prev = issueTermExec({ current: 0 }, 'x', null)
    expect(markTermExecHandled(prev, 99)).toBe(prev)
    expect(markTermExecHandled(null, 1)).toBeNull()
    expect(markTermExecHandled(prev, prev.seq)).toEqual({ ...prev, handled: true })
  })
  it('処理する前に新しいコマンドに替わったら新しい方を処理し、遅れた印で handled にならない', () => {
    const c = { current: 0 }
    const e1 = issueTermExec(c, 'one', null)
    const e2 = issueTermExec(c, 'two', null)
    expect(shouldHandleTermExec(e2, 0)).toBe(true)
    const after = markTermExecHandled(e2, e1.seq)
    expect(after).toBe(e2)
    expect(shouldHandleTermExec(after, 0)).toBe(true)
  })
  it('issueTermExec は同じ counter で 1,2,3 と増え続ける', () => {
    const c = { current: 0 }
    expect([issueTermExec(c, 'a', null).seq, issueTermExec(c, 'b', null).seq, issueTermExec(c, 'c', null).seq]).toEqual([1, 2, 3])
  })
})

describe('付けたままのターミナルの保険（lastExecSeq）', () => {
  it('処理した直後、App が handled を当てる前に判定し直しても、同じ番号は処理しない', () => {
    const e = issueTermExec({ current: 0 }, 'rsync', null)
    expect(shouldHandleTermExec(e, 0)).toBe(true)
    expect(shouldHandleTermExec(e, e.seq)).toBe(false)
  })
})

describe('createTermExecWaiters', () => {
  it('settle で待ちが解決する', async () => {
    const w = createTermExecWaiters()
    const p = w.wait(1)
    w.settle(1, 'busy')
    expect(await p).toBe('busy')
    expect(w.pendingCount()).toBe(0)
  })
  it('小さい seq は superseded、大きい seq は未解決のまま', async () => {
    const w = createTermExecWaiters()
    const p1 = w.wait(1), p2 = w.wait(2), p3 = w.wait(3)
    w.settle(2, 'sent')
    expect(await p1).toBe('superseded')
    expect(await p2).toBe('sent')
    expect(w.pendingCount()).toBe(1)
    w.settle(3, 'busy')
    expect(await p3).toBe('busy')
  })
  it('同じ seq の2回目の settle は無視', async () => {
    const w = createTermExecWaiters()
    const p = w.wait(1)
    w.settle(1, 'sent')
    w.settle(1, 'busy')
    expect(await p).toBe('sent')
  })
  it('wait されていない seq の settle は落ちない', () => {
    const w = createTermExecWaiters()
    expect(() => w.settle(5, 'sent')).not.toThrow()
  })
})

describe('issueTermExec の publish', () => {
  it('publish が真のときだけ印が付き、server とは独立', () => {
    const c = { current: 0 }
    expect(issueTermExec(c, 'rsync', '/p', { publish: true }).publish).toBe(true)
    expect('publish' in issueTermExec(c, 'x', '/p', { publish: false })).toBe(false)
    expect('publish' in issueTermExec(c, 'x', '/p')).toBe(false)
    const both = issueTermExec(c, 'x', '/p', { server: true, publish: true })
    expect(both.server).toBe(true); expect(both.publish).toBe(true)
  })
})

describe('issueTermExec の server と execDropsServer', () => {
  it('server は真のときだけ付く（偽・省略では付かない）', () => {
    const c = { current: 0 }
    expect(issueTermExec(c, 'npm start', '/p', { server: true }).server).toBe(true)
    expect('server' in issueTermExec(c, 'npm start', '/p', { server: false })).toBe(false)
    expect('server' in issueTermExec(c, 'npm start', '/p')).toBe(false)
  })
  it('sent かつ Ctrl+C でなく server でない回だけ真', () => {
    const c = { current: 0 }
    const other = issueTermExec(c, 'brew install php', null)
    const server = issueTermExec(c, 'npm start', '/p', { server: true })
    const stop = issueTermExec(c, '\x03', null)
    expect(execDropsServer(other, 'sent')).toBe(true)
    for (const o of ['busy', 'unknown', 'exited', 'superseded'] as const) expect(execDropsServer(other, o)).toBe(false)
    expect(execDropsServer(stop, 'sent')).toBe(false)
    expect(execDropsServer(server, 'sent')).toBe(false)
  })
})
