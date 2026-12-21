import { describe, it, expect, beforeEach } from 'vitest'
import { applyComposerDraftOps, composerDraftSnapshot, resetComposerDraftStoreForTest } from '../src/main/composerDraftStore'
import type { DraftImage } from '../src/shared/composerDraftShape'

// 操作を作る関数（IPC で写されるので、当てるときは structuredClone を通す）
const opPut = (key: string, draft: unknown) => ({ kind: 'put', key, draft })
const opText = (key: string, text: string, assetChoice: 'app' | 'material' | null) => ({ kind: 'text', key, text, assetChoice })
const opDel = (key: string) => ({ kind: 'delete', key })
const opForget = (base: string) => ({ kind: 'forgetUnder', base })
const apply = (...ops: unknown[]) => applyComposerDraftOps(structuredClone(ops))

const img = (n: string) => ({ url: `data:image/png;base64,${n}`, name: `${n}.png` })
const d = { text: 'a', images: [], assetChoice: null }
const d2 = { text: 'b', images: [img('1')], assetChoice: null }

beforeEach(resetComposerDraftStoreForTest)

describe('composerDraftStore（main の写し）', () => {
  it('N1 put で置き、2つ置けば置いた順に返る', () => {
    apply(opPut('chat:a', d))
    expect(composerDraftSnapshot()).toEqual([['chat:a', d]])
    apply(opPut('chat:b', d2))
    expect(composerDraftSnapshot()).toEqual([['chat:a', d], ['chat:b', d2]])
  })

  it('N10 同じ鍵への put は前の値を置き換える', () => {
    const second = { text: 'a', images: [img('1'), img('2')], assetChoice: 'app' }
    apply(opPut('ide:/p/a', { text: 'a', images: [img('1')], assetChoice: 'app' }))
    apply(opPut('ide:/p/a', second))
    expect(composerDraftSnapshot()).toEqual([['ide:/p/a', second]])
    apply(opPut('ide:/p/a', { text: 'a', images: [], assetChoice: null }))
    expect(composerDraftSnapshot()).toEqual([['ide:/p/a', { text: 'a', images: [], assetChoice: null }]])
  })

  it('N2 文だけの書き換えは画像を残す', () => {
    apply(opPut('ide:/p/a', { text: 'a', images: [img('x')], assetChoice: 'app' }))
    apply(opText('ide:/p/a', 'ab', 'app'))
    expect(composerDraftSnapshot()).toEqual([['ide:/p/a', { text: 'ab', images: [img('x')], assetChoice: 'app' }]])
  })

  it('N2b 文の操作で「画像を使う」の印が変わる', () => {
    apply(opPut('ide:/p/a', { text: 'a', images: [img('x')], assetChoice: 'app' }))
    apply(opText('ide:/p/a', 'ab', null))
    expect(composerDraftSnapshot()).toEqual([['ide:/p/a', { text: 'ab', images: [img('x')], assetChoice: null }]])
    apply(opText('ide:/p/a', 'ab', 'material'))
    expect(composerDraftSnapshot()).toEqual([['ide:/p/a', { text: 'ab', images: [img('x')], assetChoice: 'material' }]])
  })

  it('N3 写しに無い鍵への text は何もしない', () => {
    apply(opText('chat:a', 'a', null))
    expect(composerDraftSnapshot()).toEqual([])
  })

  it('N4 delete で外れる。無い鍵の delete は何もしない', () => {
    apply(opPut('chat:a', d))
    expect(() => apply(opDel('chat:none'))).not.toThrow()
    expect(composerDraftSnapshot()).toHaveLength(1)
    apply(opDel('chat:a'))
    expect(composerDraftSnapshot()).toEqual([])
  })

  it('N5 forgetUnder はそのプロジェクトとその下の鍵だけ外す', () => {
    apply(opPut('ide:/p/a', d), opPut('ide:/p/a/x', d), opPut('ide:/p/ab', d), opPut('chat:x', d), opPut('ide:', d))
    apply(opForget('/p/a'))
    expect(composerDraftSnapshot().map(([k]) => k)).toEqual(['ide:/p/ab', 'chat:x', 'ide:'])
  })

  it('N6 返すのは写し（書き換えても次の読みは元のまま）', () => {
    apply(opPut('chat:a', d2))
    const s = composerDraftSnapshot()
    ;(s[0][1].images as DraftImage[]).push(img('z'))
    ;(s[0][1].images[0] as { name: string }).name = 'changed'
    ;(s[0][1] as { text: string }).text = 'z'
    s.length = 0
    expect(composerDraftSnapshot()).toEqual([['chat:a', d2]])
  })

  it('N7 形の違う操作は1つずつ捨て、正しい操作は当てる。配列でない入力で投げない', () => {
    apply(opPut('ide:/p/a', d), opPut('ide:/p/b/x', d), opPut('chat:a', d))
    const before = composerDraftSnapshot()
    apply(
      { kind: 'evil' },
      { kind: 'put', key: 'x:1', draft: d },
      opForget(''),
      { kind: 'forgetUnder', base: 1 },
      { kind: 'delete', key: 1 },
      { kind: 'text', key: 'chat:a', text: 1, assetChoice: null },
    )
    expect(composerDraftSnapshot()).toEqual(before)
    apply({ kind: 'evil' }, opPut('chat:c', d), opForget(''), opPut('chat:d', d2))
    expect(composerDraftSnapshot().map(([k]) => k)).toEqual(['ide:/p/a', 'ide:/p/b/x', 'chat:a', 'chat:c', 'chat:d'])
    const mid = composerDraftSnapshot()
    for (const bad of [undefined, null, 'x', {}]) {
      expect(() => applyComposerDraftOps(structuredClone(bad))).not.toThrow()
    }
    expect(composerDraftSnapshot()).toEqual(mid)
  })

  it('N8 形の合わない結果になる text は捨てる', () => {
    apply(opPut('chat:a', { text: 'a', images: [], assetChoice: null }))
    apply(opText('chat:a', '', null))
    expect(composerDraftSnapshot()).toEqual([['chat:a', d]])
    apply(opText('chat:a', 'b', 'app'))
    expect(composerDraftSnapshot()).toEqual([['chat:a', d]])
  })

  it('N9 配列の順に当てる', () => {
    apply(opPut('chat:a', d), opDel('chat:a'))
    expect(composerDraftSnapshot()).toEqual([])
    apply(opDel('chat:a'), opPut('chat:a', d))
    expect(composerDraftSnapshot()).toEqual([['chat:a', d]])
  })
})
