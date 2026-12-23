import { describe, it, expect } from 'vitest'
import { createConfirmSlot, type ShownConfirm } from '../src/renderer/confirmSlot'

// confirmSlot は React を使わない。onChange に渡る列と、待ち手の解決を見る（P-251）。
type O = { t: string }
type X = Record<string, boolean>
function make(isSame?: (a: O, b: O) => boolean) {
  const changes: Array<ShownConfirm<O> | null> = []
  const slot = createConfirmSlot<O, X>(s => { changes.push(s) }, isSame)
  const track = (p: Promise<unknown>) => {
    const box: { done: boolean; value?: unknown } = { done: false }
    p.then(v => { box.done = true; box.value = v })
    return box
  }
  return { slot, changes, track }
}
const tick = () => new Promise(r => setTimeout(r, 0))

describe('createConfirmSlot（確認の置き場・差し替え）', () => {
  it('★★★ C1 出ていないときの ask は出す。answer で解決し、onChange の最後は null', async () => {
    const { slot, changes, track } = make()
    const a = track(slot.ask({ t: 'A' }))
    expect(changes).toEqual([{ id: 1, options: { t: 'A' } }])
    expect(slot.answer(1, 'confirm')).toBe(true)
    await tick()
    expect(a.value).toEqual({ choice: 'confirm', extra: undefined })
    expect((a.value as any).choice).toBe('confirm')
    expect(changes[changes.length - 1]).toBeNull()
  })

  it('★★★ C2 出ている間の ask は次を出し（間に null 無し）、前は extra なしの cancel で解決。後は自分の答えで解決', async () => {
    const { slot, changes, track } = make()
    const a = track(slot.ask({ t: 'A' }))
    const b = track(slot.ask({ t: 'B' }))
    expect(changes).toEqual([{ id: 1, options: { t: 'A' } }, { id: 2, options: { t: 'B' } }])
    await tick()
    expect(a.done).toBe(true)
    expect(a.value).toEqual({ choice: 'cancel' })
    expect('extra' in (a.value as object)).toBe(false)
    expect(b.done).toBe(false)
    slot.answer(2, 'confirm', { x: true })
    await tick()
    expect(b.value).toEqual({ choice: 'confirm', extra: { x: true } })
  })

  it('★★★ C3 古い番号の answer は false で、何も変えない', async () => {
    const { slot, changes, track } = make()
    slot.ask({ t: 'A' })
    const b = track(slot.ask({ t: 'B' }))
    const before = changes.length
    expect(slot.answer(1, 'confirm')).toBe(false)
    await tick()
    expect(changes).toHaveLength(before)
    expect(slot.current()).toEqual({ id: 2, options: { t: 'B' } })
    expect(b.done).toBe(false)
  })

  it('★★ C4 同じ番号の二度目の answer は false。答えは1回目のまま', async () => {
    const { slot, track } = make()
    const a = track(slot.ask({ t: 'A' }))
    expect(slot.answer(1, 'cancel')).toBe(true)
    expect(slot.answer(1, 'confirm')).toBe(false)
    await tick()
    expect((a.value as any).choice).toBe('cancel')
  })

  it('★★ C4b 外してから onChange(null) を呼ぶ。その中からの二度押しは false（解決は1回だけ）', () => {
    const results: boolean[] = []
    const slot: ReturnType<typeof createConfirmSlot<O, X>> = createConfirmSlot<O, X>(s => {
      if (s === null) results.push(slot.answer(1, 'confirm'))
    })
    slot.ask({ t: 'A' })
    expect(slot.answer(1, 'cancel')).toBe(true)
    expect(results).toEqual([false])
  })

  it('★★ C5 3つ続けて ask すると、1と2はキャンセル、3が答えを受ける。番号は 1・2・3', async () => {
    const { slot, changes, track } = make()
    const a = track(slot.ask({ t: 'A' }))
    const b = track(slot.ask({ t: 'B' }))
    const c = track(slot.ask({ t: 'C' }))
    expect(changes.map(s => s?.id)).toEqual([1, 2, 3])
    slot.answer(3, 'confirm')
    await tick()
    expect((a.value as any).choice).toBe('cancel')
    expect((b.value as any).choice).toBe('cancel')
    expect((c.value as any).choice).toBe('confirm')
  })

  it('★★★ C6 isSame が真なら待ち手を足すだけ。onChange は1回・番号は同じで、両方に同じ答え', async () => {
    const { slot, changes, track } = make((a, b) => a.t === b.t)
    const a = track(slot.ask({ t: 'same' }))
    const b = track(slot.ask({ t: 'same' }))
    expect(changes).toHaveLength(1)
    expect(slot.current()?.id).toBe(1)
    slot.answer(1, 'confirm', { k: true })
    await tick()
    expect(a.value).toEqual({ choice: 'confirm', extra: { k: true } })
    expect(b.value).toEqual({ choice: 'confirm', extra: { k: true } })
  })

  it('★★ C7 isSame が偽・無いときは合わせない（C2 と同じ）', async () => {
    for (const same of [undefined, () => false] as const) {
      const { slot, changes, track } = make(same)
      const a = track(slot.ask({ t: 'same' }))
      slot.ask({ t: 'same' })
      expect(changes.map(s => s?.id)).toEqual([1, 2])
      await tick()
      expect(a.value).toEqual({ choice: 'cancel' })
    }
  })

  it('★ C8 current() は出ているものの番号と中身。答えたら null', () => {
    const { slot } = make()
    expect(slot.current()).toBeNull()
    slot.ask({ t: 'A' })
    expect(slot.current()).toEqual({ id: 1, options: { t: 'A' } })
    slot.answer(1, 'cancel')
    expect(slot.current()).toBeNull()
  })
})
