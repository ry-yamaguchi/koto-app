import { describe, it, expect } from 'vitest'
import { addSavedImages, isSavedImage, type SavedImages } from '../src/renderer/savedImages'

describe('savedImages（プロジェクトごとの、入れ終えた画像）', () => {
  it('V1 入れたプロジェクトでだけ入れ済みと言い、別のプロジェクト・プロジェクトなしでは言わない', () => {
    const empty: SavedImages = new Map()
    const m = addSavedImages(empty, '/p/a', ['u1'])
    expect(isSavedImage(m, '/p/a', 'u1')).toBe(true)
    expect(isSavedImage(m, '/p/b', 'u1')).toBe(false)
    expect(isSavedImage(m, '/p/a/', 'u1')).toBe(true)
    expect(isSavedImage(m, null, 'u1')).toBe(false)
    expect(isSavedImage(m, undefined, 'u1')).toBe(false)
    expect(isSavedImage(m, '/p/a', 'u2')).toBe(false)
    // 元の Map は変わらない
    expect(empty.size).toBe(0)
  })
  it('V1b 2回目の足しで、前の画像も残る。別のプロジェクトの分も残る', () => {
    const m1 = addSavedImages(new Map(), '/p/a', ['u1'])
    const m2 = addSavedImages(m1, '/p/a/', ['u2'])
    const m3 = addSavedImages(m2, '/p/b', ['u3'])
    expect(isSavedImage(m3, '/p/a', 'u1')).toBe(true)
    expect(isSavedImage(m3, '/p/a', 'u2')).toBe(true)
    expect(isSavedImage(m3, '/p/b', 'u3')).toBe(true)
    expect(isSavedImage(m3, '/p/b', 'u1')).toBe(false)
    expect(isSavedImage(m1, '/p/a', 'u2')).toBe(false)
  })
})
