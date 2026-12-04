import { describe, it, expect, vi, beforeEach } from 'vitest'

// G-6: 保存場所が無いと確かめられたとき、止めるか続けるかの判断は missingBucketVerdict の1か所（掟10）。
const h = vi.hoisted(() => ({ scan: { usedBy: [] as string[], truncated: false } as { usedBy: string[]; truncated: boolean } | 'throw' }))

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', getAppPath: () => process.cwd() } }))
vi.mock('../src/main/dataLayer', () => ({
  scanDataUsage: () => { if (h.scan === 'throw') throw new Error('走査できません（テスト）'); return h.scan },
}))
vi.mock('../src/main/publishRootFs', () => ({ resolvePublishRoot: (d: string) => d }))

import { missingBucketVerdict } from '../src/main/cloud/missingBucket'

beforeEach(() => { h.scan = { usedBy: [], truncated: false } })

describe('missingBucketVerdict', () => {
  it('koto-data を使っている → stop', () => {
    h.scan = { usedBy: ['server.js'], truncated: false }
    expect(missingBucketVerdict('/p')).toBe('stop')
  })
  it('使っていない・全部見られた → continue', () => {
    expect(missingBucketVerdict('/p')).toBe('continue')
  })
  it('使っていないように見えても、打ち切られていれば stop（調べきれない）', () => {
    h.scan = { usedBy: [], truncated: true }
    expect(missingBucketVerdict('/p')).toBe('stop')
  })
  it('走査が投げた → stop', () => {
    h.scan = 'throw'
    expect(missingBucketVerdict('/p')).toBe('stop')
  })
})
