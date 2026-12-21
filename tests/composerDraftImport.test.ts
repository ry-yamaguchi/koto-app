import { describe, it, expect, beforeEach } from 'vitest'
import {
  chatDraftKey, getDraft, setDraftText, forgetDraft, clearDraft, importDraftImages,
  resetComposerDraftsForTest, EMPTY_DRAFT,
} from '../src/renderer/composerDrafts'

type F = { name?: string; type: string }

// 手で解決する約束を返す偽の縮小処理
function conv() {
  const pending: Array<(v: string | null) => void> = []
  let calls = 0
  const fn = (_f: F) => { calls++; return new Promise<string | null>(res => { pending.push(res) }) }
  return { fn, pending, calls: () => calls }
}
const tick = () => new Promise<void>(r => setTimeout(r, 0))

const A = chatDraftKey('a')
const B = chatDraftKey('b')

beforeEach(() => { resetComposerDraftsForTest() })

describe('importDraftImages', () => {
  it('I1 貼った会話の下書きへ入る', async () => {
    const c = conv()
    const p = importDraftImages(A, [{ name: 'f1.png', type: 'image/png' }], c.fn)
    expect(getDraft(A)).toBe(EMPTY_DRAFT)
    expect(getDraft(B)).toBe(EMPTY_DRAFT)
    setDraftText(B, '別の会話で打つ')
    c.pending[0]('data:image/png;base64,1')
    expect(await p).toBe(1)
    expect(getDraft(A).images).toHaveLength(1)
    expect(getDraft(B).images).toHaveLength(0)
  })
  it('I2 消した会話の分は捨て、残りは縮小しない', async () => {
    const c = conv()
    const p = importDraftImages(A, [{ name: 'f1.png', type: 'image/png' }, { name: 'f2.png', type: 'image/png' }], c.fn)
    forgetDraft(A)
    c.pending[0]('data:image/png;base64,1')
    await tick()
    expect(c.calls()).toBe(1)
    expect(getDraft(A)).toBe(EMPTY_DRAFT)
    for (const res of c.pending) res('data:image/png;base64,x')
    expect(await p).toBe(0)
  })
  it('I3 順番と名前', async () => {
    const c = conv()
    const p = importDraftImages(A, [{ name: 'f1.png', type: 'image/png' }, { name: '', type: 'image/png' }], c.fn)
    c.pending[0]('data:image/png;base64,1')
    await tick()
    c.pending[1]('data:image/png;base64,2')
    expect(await p).toBe(2)
    const imgs = getDraft(A).images
    expect(imgs.map(i => i.url)).toEqual(['data:image/png;base64,1', 'data:image/png;base64,2'])
    expect(imgs[0].name).toBe('f1.png')
    expect(imgs[1].name).toMatch(/^画像-\d{8}-\d{6}\.png$/)
  })
  it('I4 画像でないものは飛ばす', async () => {
    const c = conv()
    const p = importDraftImages(A, [{ name: 'x.txt', type: 'text/plain' }, { name: 'f2.png', type: 'image/png' }], c.fn)
    c.pending[0](null)
    await tick()
    c.pending[1]('data:image/png;base64,2')
    expect(await p).toBe(1)
    expect(getDraft(A).images.map(i => i.name)).toEqual(['f2.png'])
  })
  it('I5 世代は呼んだ時点で取る', async () => {
    const c = conv()
    const p = importDraftImages(A, [{ name: 'f1.png', type: 'image/png' }], c.fn)
    forgetDraft(A)
    c.pending[0]('data:image/png;base64,1')
    expect(await p).toBe(0)
    expect(getDraft(A)).toBe(EMPTY_DRAFT)
  })
  it('I6 送ったあとに終わった画像は同じ会話の入力欄に入る', async () => {
    const c = conv()
    const p = importDraftImages(A, [{ name: 'f1.png', type: 'image/png' }], c.fn)
    setDraftText(A, '送る文')
    clearDraft(A)
    c.pending[0]('data:image/png;base64,1')
    expect(await p).toBe(1)
    expect(getDraft(A).images).toHaveLength(1)
  })
})
