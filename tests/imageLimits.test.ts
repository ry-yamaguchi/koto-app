import { describe, it, expect, vi } from 'vitest'
import { imageCountStopOf } from '../src/shared/imageLimits'

// 文が表の maxImages から作られることを固定するため、表の数を差し替えられるようにする。
const override = vi.hoisted(() => ({ maxImages: undefined as number | undefined }))
vi.mock('../src/shared/modelSpecs', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../src/shared/modelSpecs')>()
  return {
    ...orig,
    modelSpecOf: (id: string) => {
      const s = orig.modelSpecOf(id)
      return s && override.maxImages !== undefined ? { ...s, maxImages: override.maxImages } : s
    },
  }
})

const QWEN_VL = 'preview/Qwen3-VL-30B-A3B-Instruct'
const STOP = '画像は1回に3枚まで送れます。3枚以下にして再度送信してください。'

describe('imageCountStopOf', () => {
  it('Qwen3-VL へ0〜3枚は null', () => {
    for (const n of [0, 1, 2, 3]) expect(imageCountStopOf(QWEN_VL, n)).toBeNull()
  })
  it('Qwen3-VL へ4枚は案内の文と完全一致', () => {
    expect(imageCountStopOf(QWEN_VL, 4)).toBe(STOP)
  })
  it('Qwen3-VL へ10枚でも同じ文', () => {
    expect(imageCountStopOf(QWEN_VL, 10)).toBe(STOP)
  })
  it.each(['preview/Qwen3.6-35B-A3B', 'preview/gemma-4-31B-it', 'gpt-oss-120b'])(
    '上限の無い %s は何枚でも null', (id) => {
      expect(imageCountStopOf(id, 4)).toBeNull()
      expect(imageCountStopOf(id, 100)).toBeNull()
    })
  it('表に無い id は何枚でも null', () => {
    expect(imageCountStopOf('unknown-model', 100)).toBeNull()
    expect(imageCountStopOf('', 100)).toBeNull()
  })
  it.each([QWEN_VL + 'x', QWEN_VL.toLowerCase(), 'Qwen3-VL-30B-A3B-Instruct', QWEN_VL + '-2'])(
    'Qwen3-VL に似た名前 %s は null', (id) => {
      expect(imageCountStopOf(id, 4)).toBeNull()
    })
})

describe('imageCountStopOf: 文は表の maxImages の数から作られる', () => {
  it('表の maxImages が 5 なら 5枚は null・6枚で「5枚まで」の文', () => {
    override.maxImages = 5
    try {
      expect(imageCountStopOf(QWEN_VL, 5)).toBeNull()
      expect(imageCountStopOf(QWEN_VL, 6)).toBe('画像は1回に5枚まで送れます。5枚以下にして再度送信してください。')
    } finally {
      override.maxImages = undefined
    }
  })
})
