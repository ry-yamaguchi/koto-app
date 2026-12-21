import { describe, it, expect } from 'vitest'
import {
  isDraftKey, isDraftImageUrl, isIdeKeyUnder, sanitizeComposerDraft, sanitizeMirrorOp,
} from '../src/shared/composerDraftShape'

const img = (n: string) => ({ url: `data:image/png;base64,${n}`, name: `${n}.png` })
const d = { text: 'a', images: [], assetChoice: null }

describe('sanitizeComposerDraft', () => {
  it('G1 正しい形は同じ中身の新しいオブジェクトで返る', () => {
    const cases = [
      { text: 'a', images: [], assetChoice: null },
      { text: '', images: [img('x')], assetChoice: 'app' },
      { text: 'a', images: [img('x')], assetChoice: 'material' },
      { text: 'a'.repeat(200_000), images: Array.from({ length: 50 }, (_, i) => img(String(i))), assetChoice: 'app' },
    ]
    for (const c of cases) {
      const r = sanitizeComposerDraft(c)
      expect(r).toEqual(c)
      expect(r).not.toBe(c)
    }
  })
  it('G1 余分な鍵は落ちる', () => {
    expect(sanitizeComposerDraft({ ...d, extra: 1 })).toEqual(d)
    const r = sanitizeComposerDraft({ text: '', images: [{ ...img('x'), w: 1 }], assetChoice: null })
    expect(r).toEqual({ text: '', images: [img('x')], assetChoice: null })
  })
  it('G1 形が違えば null', () => {
    const bad: unknown[] = [
      null, 'x',
      { text: 'a', images: [] },
      { text: 'a', images: [img('x')], assetChoice: undefined },
      { text: 1, images: [], assetChoice: null },
      { text: 'a', images: 'x', assetChoice: null },
      { text: 'a', images: [{ url: 'http://x/a.png', name: 'a' }], assetChoice: null },
      { text: 'a', images: [{ url: 'data:text/html,x', name: 'a' }], assetChoice: null },
      { text: 'a', images: [{ url: img('x').url, name: 1 }], assetChoice: null },
      { text: 'a', images: [img('x'), 'y'], assetChoice: null },
      { text: 'a', images: [img('x')], assetChoice: 'evil' },
      { text: 'a', images: [], assetChoice: 'app' },
      { text: '', images: [], assetChoice: null },
    ]
    for (const b of bad) expect(sanitizeComposerDraft(b)).toBeNull()
  })
})

describe('isDraftKey', () => {
  it('G2 chat: と ide: で始まる文字列だけ真', () => {
    for (const k of ['chat:s1', 'chat:', 'ide:', 'ide:/p/a', 'chat:' + 'a'.repeat(100_000)]) expect(isDraftKey(k)).toBe(true)
    for (const k of ['x:1', '', 'Chat:1', 'ide', 'chat', 'chatx:1', 1, null, undefined]) expect(isDraftKey(k)).toBe(false)
  })
})

describe('isIdeKeyUnder', () => {
  it('G3 そのプロジェクトとその下だけ真', () => {
    for (const k of ['ide:/p/a', 'ide:/p/a/x', 'ide:/p/a/x/y']) expect(isIdeKeyUnder(k, '/p/a')).toBe(true)
    for (const k of ['ide:/p/ab', 'ide:/p', 'chat:/p/a', 'ide:']) expect(isIdeKeyUnder(k, '/p/a')).toBe(false)
  })
  it('G3 base が空なら偽', () => {
    expect(isIdeKeyUnder('ide:/p/a', '')).toBe(false)
    expect(isIdeKeyUnder('ide:', '')).toBe(false)
    expect(isIdeKeyUnder('ide:/', '')).toBe(false)
  })
})

describe('sanitizeMirrorOp', () => {
  const dImg = { text: 'a', images: [img('1')], assetChoice: 'app' }
  it('G4 4種の正しい形は同じ中身で返り、余分な鍵は落ちる', () => {
    const ops = [
      { kind: 'put', key: 'chat:s1', draft: dImg },
      { kind: 'text', key: 'chat:s1', text: 'a', assetChoice: null },
      { kind: 'text', key: 'ide:/p/a', text: 'a', assetChoice: 'app' },
      { kind: 'text', key: 'ide:/p/a', text: 'a', assetChoice: 'material' },
      { kind: 'delete', key: 'ide:/p/a' },
      { kind: 'forgetUnder', base: '/p/a' },
    ]
    for (const o of ops) {
      const r = sanitizeMirrorOp({ ...o, extra: 1 })
      expect(r).toEqual(o)
      expect(r).not.toBe(o)
    }
  })
  it('G4 put の下書きの余分な鍵も落ちる', () => {
    const raw = { ...dImg, extra: 1, images: [{ ...img('1'), w: 1 }] }
    const r = sanitizeMirrorOp({ kind: 'put', key: 'chat:s1', draft: raw })
    expect(r).toEqual({ kind: 'put', key: 'chat:s1', draft: dImg })
    expect((r as { draft: unknown }).draft).not.toBe(raw)
  })
  it('G4 形が違えば null', () => {
    const bad: unknown[] = [
      null, {},
      { kind: 'text', key: 'chat:a', text: 'a' }, { kind: 'evil', key: 'chat:a' },
      { kind: 'put', key: 'x:1', draft: d },
      { kind: 'put', key: 'chat:a', draft: { text: '', images: [], assetChoice: null } },
      { kind: 'text', key: 'chat:a', text: 1, assetChoice: null },
      { kind: 'text', key: 'chat:a', text: 'a', assetChoice: 'evil' },
      { kind: 'delete', key: 1 },
      { kind: 'forgetUnder', base: '' },
      { kind: 'forgetUnder', base: 1 },
    ]
    for (const b of bad) expect(sanitizeMirrorOp(b)).toBeNull()
  })
})

describe('isDraftImageUrl', () => {
  it('G5 data:image/ で始まる文字列だけ真', () => {
    expect(isDraftImageUrl('data:image/png;base64,x')).toBe(true)
    expect(isDraftImageUrl('data:image/')).toBe(true)
    for (const v of ['data:', 'data:text/html,x', 'http://x/a.png', 'DATA:image/png;base64,x', 'data:image', 'data:imagex,1', '', 1, null, undefined, {}]) {
      expect(isDraftImageUrl(v)).toBe(false)
    }
  })
})
