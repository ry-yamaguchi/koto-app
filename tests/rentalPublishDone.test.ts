import { describe, it, expect, beforeEach, vi } from 'vitest'
import { armRentalPublishDone, handleKotoOsc, clearRentalPendingForTest, rentalWatcherCountForTest } from '../src/renderer/rentalPublish'
import { rentalPublishPatch } from '../src/renderer/projectMeta'

const tokenOf = (a: { snippet: string }): string => {
  const snip = a.snippet
  const m = /koto-rental-done;([0-9a-f]{32})/.exec(snip)
  if (!m) throw new Error('合言葉が見つからない: ' + snip)
  return m[1]
}
const P = { projectDir: '/p/a', account: 'acc', host: 'acc.sakura.ne.jp', publishedAt: '2026-12-03T00:00:00.000Z' }
const mk = () => ({ merge: vi.fn(async () => ({})), notify: vi.fn() })

describe('送り終えた合図（M1）', () => {
  beforeEach(() => clearRentalPendingForTest())

  it('一致 → 記録を1回書き、通知して true', async () => {
    const io = mk()
    const t = tokenOf(armRentalPublishDone(P))
    expect(await handleKotoOsc(`koto-rental-done;${t}`, io)).toBe(true)
    expect(io.merge).toHaveBeenCalledTimes(1)
    expect(io.merge).toHaveBeenCalledWith(P.projectDir, rentalPublishPatch({ account: P.account, host: P.host, publishedAt: P.publishedAt }))
    expect(io.notify).toHaveBeenCalledTimes(1)
  })

  it('同じ合言葉の2回目は何もしない', async () => {
    const io = mk()
    const t = tokenOf(armRentalPublishDone(P))
    await handleKotoOsc(`koto-rental-done;${t}`, io)
    expect(await handleKotoOsc(`koto-rental-done;${t}`, io)).toBe(false)
    expect(io.merge).toHaveBeenCalledTimes(1)
  })

  it('知らない合言葉・形の違う data は何もしない', async () => {
    const io = mk()
    const t = tokenOf(armRentalPublishDone(P))
    const bad = [
      `koto-rental-done;${'0'.repeat(32)}`,
      `koto-rental-done;${t.toUpperCase()}`,
      `koto-rental-done;${t}0`,
      `koto-rental-done;${t.slice(1)}`,
      ` koto-rental-done;${t}`,
      `koto-rental-done;${t} `,
      `koto-other;${t}`,
      '',
    ]
    for (const d of bad) expect(await handleKotoOsc(d, io), d).toBe(false)
    expect(io.merge).not.toHaveBeenCalled()
    expect(io.notify).not.toHaveBeenCalled()
  })

  it('登録の時点では古い待ちを消さない。commit すると同じ projectDir のほかの待ちが消え、別の projectDir は残る', async () => {
    const io = mk()
    const old = armRentalPublishDone(P)
    const other = armRentalPublishDone({ ...P, projectDir: '/p/b' })
    const fresh = armRentalPublishDone({ ...P, publishedAt: '2026-12-03T01:00:00.000Z' })
    fresh.commit()
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(old)}`, io)).toBe(false)
    expect(io.merge).not.toHaveBeenCalled()
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(fresh)}`, io)).toBe(true)
    expect(io.merge).toHaveBeenCalledWith('/p/a', rentalPublishPatch({ account: P.account, host: P.host, publishedAt: '2026-12-03T01:00:00.000Z' }))
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(other)}`, io)).toBe(true)
    expect(io.merge).toHaveBeenCalledTimes(2)
  })

  it('前の公開が走っている間に断られた回（cancel）でも、前の公開の合図が届けば記録が書かれる', async () => {
    const io = mk()
    const running = armRentalPublishDone(P)
    running.commit() // 前の公開は送れた
    const refused = armRentalPublishDone({ ...P, publishedAt: '2026-12-03T02:00:00.000Z' })
    refused.cancel() // 次の公開は断られた
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(refused)}`, io)).toBe(false)
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(running)}`, io)).toBe(true)
    expect(io.merge).toHaveBeenCalledTimes(1)
    expect(io.merge).toHaveBeenCalledWith(P.projectDir, rentalPublishPatch({ account: P.account, host: P.host, publishedAt: P.publishedAt }))
  })

  it('cancel はこの合言葉だけを消す（同じ projectDir のほかの待ちは残る）', async () => {
    const io = mk()
    const a = armRentalPublishDone(P)
    const b = armRentalPublishDone({ ...P, publishedAt: '2026-12-03T03:00:00.000Z' })
    b.cancel()
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(a)}`, io)).toBe(true)
  })

  it('断られた回の cancel のあとに commit しても、ほかの待ちを消さない', async () => {
    const io = mk()
    const a = armRentalPublishDone(P)
    const b = armRentalPublishDone({ ...P, publishedAt: '2026-12-03T03:00:00.000Z' })
    b.cancel()
    b.commit()
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(a)}`, io)).toBe(true)
  })

  it('merge が投げても握りつぶさず（警告を出し）、例外は外へ出ない', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const io = { merge: vi.fn(async () => { throw new Error('boom') }), notify: vi.fn() }
    const t = tokenOf(armRentalPublishDone(P))
    expect(await handleKotoOsc(`koto-rental-done;${t}`, io)).toBe(false)
    expect(warn).toHaveBeenCalled()
    expect(io.notify).not.toHaveBeenCalled()
    // 待ちは書く前に消えている（同じ合図をもう一度受けても書かない）
    const io2 = mk()
    expect(await handleKotoOsc(`koto-rental-done;${t}`, io2)).toBe(false)
    expect(io2.merge).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('同じ合図が続けて届き、1回目の書き込みが終わる前に2回目が来ても、書くのは1回（待ちは書く前に消す）', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>(r => { release = r })
    const io = { merge: vi.fn(async () => { await gate; return {} }), notify: vi.fn() }
    const t = tokenOf(armRentalPublishDone(P))
    const both = Promise.all([handleKotoOsc(`koto-rental-done;${t}`, io), handleKotoOsc(`koto-rental-done;${t}`, io)])
    release()
    const rs = await both
    expect(rs.filter(Boolean)).toHaveLength(1)
    expect(io.merge).toHaveBeenCalledTimes(1)
  })

  it('断片に生の ESC・BEL は入らず、合言葉は32桁の16進', () => {
    const s = armRentalPublishDone(P).snippet
    expect(s).not.toContain('\x1b')
    expect(s).not.toContain('\x07')
    expect(tokenOf({ snippet: s })).toMatch(/^[0-9a-f]{32}$/)
  })
})

describe('失敗の合図と購読（P-177）', () => {
  beforeEach(() => clearRentalPendingForTest())
  const failTokenOf = (a: { failSnippet: string }): string => {
    const m = /koto-rental-failed;([0-9a-f]{32})/.exec(a.failSnippet)
    if (!m) throw new Error('合言葉が見つからない: ' + a.failSnippet)
    return m[1]
  }

  it('failed: 待ちにあるときだけ true・記録を書かず通知もせず、購読に failed', async () => {
    const io = mk()
    const a = armRentalPublishDone(P)
    const cb = vi.fn()
    a.watch(cb)
    expect(failTokenOf(a)).toBe(tokenOf(a))
    expect(await handleKotoOsc(`koto-rental-failed;${tokenOf(a)}`, io)).toBe(true)
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb).toHaveBeenCalledWith('failed')
    expect(io.merge).not.toHaveBeenCalled()
    expect(io.notify).not.toHaveBeenCalled()
    // 2回目と、そのあとの done は無視される
    expect(await handleKotoOsc(`koto-rental-failed;${tokenOf(a)}`, io)).toBe(false)
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(a)}`, io)).toBe(false)
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('failed: 合言葉違い・形違いは false で何も起きない', async () => {
    const io = mk()
    const a = armRentalPublishDone(P)
    const cb = vi.fn()
    a.watch(cb)
    for (const d of [`koto-rental-failed;${'0'.repeat(32)}`, `koto-rental-failed;${tokenOf(a)}0`, `koto-rental-failed;${tokenOf(a).toUpperCase()}`, 'koto-rental-failed']) {
      expect(await handleKotoOsc(d, io), d).toBe(false)
    }
    expect(cb).not.toHaveBeenCalled()
  })

  it('done の合図: 購読に done（記録の書き込みが失敗しても）', async () => {
    const a = armRentalPublishDone(P)
    const cb = vi.fn()
    a.watch(cb)
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(a)}`, mk())).toBe(true)
    expect(cb).toHaveBeenCalledWith('done')

    const b = armRentalPublishDone(P)
    const cb2 = vi.fn()
    b.watch(cb2)
    const io = { merge: vi.fn(async () => { throw new Error('x') }), notify: vi.fn() }
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(b)}`, io)).toBe(false)
    expect(cb2).toHaveBeenCalledWith('done')
    expect(io.notify).not.toHaveBeenCalled()
  })

  it('cancel・commit・解除で外れた購読には届かない', async () => {
    const io = mk()
    const c = armRentalPublishDone(P)
    const cbC = vi.fn(); c.watch(cbC); c.cancel()
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(c)}`, io)).toBe(false)

    const old = armRentalPublishDone(P)
    const cbOld = vi.fn(); old.watch(cbOld)
    const fresh = armRentalPublishDone(P)
    fresh.commit()
    expect(await handleKotoOsc(`koto-rental-failed;${tokenOf(old)}`, io)).toBe(false)

    const u = armRentalPublishDone(P)
    const cbU = vi.fn(); const off = u.watch(cbU); off()
    expect(await handleKotoOsc(`koto-rental-done;${tokenOf(u)}`, io)).toBe(true) // 記録は書く
    expect(cbC).not.toHaveBeenCalled()
    expect(cbOld).not.toHaveBeenCalled()
    expect(cbU).not.toHaveBeenCalled()
  })

  it('購読の数: cancel・commit（ほかの待ちを消す）・解除・通知のあとに減る', async () => {
    const io = mk()
    expect(rentalWatcherCountForTest()).toBe(0)
    const c = armRentalPublishDone(P); c.watch(vi.fn())
    expect(rentalWatcherCountForTest()).toBe(1)
    c.cancel()
    expect(rentalWatcherCountForTest()).toBe(0)

    const old = armRentalPublishDone(P); old.watch(vi.fn())
    const fresh = armRentalPublishDone(P)
    expect(rentalWatcherCountForTest()).toBe(1)
    fresh.commit()
    expect(rentalWatcherCountForTest()).toBe(0)

    const u = armRentalPublishDone(P); const off = u.watch(vi.fn())
    expect(rentalWatcherCountForTest()).toBe(1)
    off()
    expect(rentalWatcherCountForTest()).toBe(0)

    const n = armRentalPublishDone(P); n.watch(vi.fn())
    expect(rentalWatcherCountForTest()).toBe(1)
    await handleKotoOsc(`koto-rental-done;${tokenOf(n)}`, io) // 1回きり
    expect(rentalWatcherCountForTest()).toBe(0)
  })
})
