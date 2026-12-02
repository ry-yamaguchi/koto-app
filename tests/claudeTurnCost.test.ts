// tests/claudeTurnCost.test.ts — Claude の「その回の費用」。SDK の total_cost_usd は会話の合計なので、覚えた合計との差を取る。
//
// 実測の列（2026-12-01・SDK 0.3.308・1回の往復は $0.0015。道具は costprobe.mjs）をそのまま流す。
// 1 新しい会話 / 2 resume / 3 resume・API が 400 / 4 resume・接続を切られる / 5 resume・回復 /
// 6 resume・途中で abort（result は画面へ届かない）/ 7 resume / 8 resume・届かない先 / 9 resume /
// 10 保存された記録から費用の行が消えて resume（合計が始めからになる）/ 11 resume
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { claudeTurnCost, takeClaudeTurnCost, forgetClaudeTurnCost } from '../src/renderer/claudeTurnCost'
import { recordClaudeCost, getClaudeCostThisMonth } from '../src/renderer/claudeMode'
import { getClaudeSessionId, setClaudeSessionId } from '../src/renderer/claudeSession'

const P = '/work/p'
const Q = '/work/q'
const S = 'sess-S'
let store: Map<string, string>
let storageThrows: boolean

type Ev = { totalCostUsd: number; isError: boolean; resumedFrom: string | null; sessionId: string | null }
const ev = (total: number, resumedFrom: string | null, o: Partial<Ev> = {}): Ev => ({ totalCostUsd: total, isError: false, resumedFrom, sessionId: S, ...o })
const near = (a: number | null, b: number) => { expect(a).not.toBeNull(); expect(a!).toBeCloseTo(b, 8) }

beforeEach(() => {
  store = new Map()
  storageThrows = false
  forgetClaudeTurnCost(P)
  forgetClaudeTurnCost(Q)
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => { if (storageThrows) throw new Error('blocked'); return store.has(k) ? store.get(k)! : null },
    setItem: (k: string, v: string) => { if (storageThrows) throw new Error('blocked'); store.set(k, String(v)) },
    removeItem: (k: string) => { if (storageThrows) throw new Error('blocked'); store.delete(k) },
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('claudeTurnCost（純関数）', () => {
  const known = { sessionId: S, totalUsd: 0.003 }
  it('合計が非有限・負なら分からない・覚えない', () => {
    expect(claudeTurnCost({ totalCostUsd: NaN, isError: false, resumedFrom: null }, null)).toEqual({ costUsd: null, remember: false })
    expect(claudeTurnCost({ totalCostUsd: -1, isError: false, resumedFrom: S }, known)).toEqual({ costUsd: null, remember: false })
    expect(claudeTurnCost({ totalCostUsd: Infinity, isError: false, resumedFrom: S }, known)).toEqual({ costUsd: null, remember: false })
  })
  it('新しい会話は合計がそのまま、覚える', () => {
    expect(claudeTurnCost({ totalCostUsd: 0.0015, isError: false, resumedFrom: null }, known)).toEqual({ costUsd: 0.0015, remember: true })
  })
  it('番号が合う known は差（誤差は丸め、負や -0 にしない）', () => {
    const r = claudeTurnCost({ totalCostUsd: 0.0045, isError: false, resumedFrom: S }, known)
    expect(r.remember).toBe(true)
    expect(r.costUsd).toBeCloseTo(0.0015, 10)
    const z = claudeTurnCost({ totalCostUsd: 0.003, isError: true, resumedFrom: S }, known)
    expect(Object.is(z.costUsd, 0)).toBe(true)
    expect(claudeTurnCost({ totalCostUsd: 0.1 + 0.2, isError: false, resumedFrom: S }, { sessionId: S, totalUsd: 0.3 }).costUsd).toBe(0)
  })
  it('起動の失敗（isError・0）は 0 で、覚えを書き換えない', () => {
    expect(claudeTurnCost({ totalCostUsd: 0, isError: true, resumedFrom: S }, known)).toEqual({ costUsd: 0, remember: false })
  })
  it('合計が覚えより小さい（始めからになった）ときは合計がその回の分', () => {
    expect(claudeTurnCost({ totalCostUsd: 0.0015, isError: false, resumedFrom: S }, known)).toEqual({ costUsd: 0.0015, remember: true })
  })
  it('known が無い・番号が違う resume は分からない。起動の失敗は覚えない', () => {
    expect(claudeTurnCost({ totalCostUsd: 0.0045, isError: false, resumedFrom: S }, null)).toEqual({ costUsd: null, remember: true })
    expect(claudeTurnCost({ totalCostUsd: 0.0045, isError: false, resumedFrom: S }, { sessionId: 'other', totalUsd: 0.001 })).toEqual({ costUsd: null, remember: true })
    expect(claudeTurnCost({ totalCostUsd: 0, isError: true, resumedFrom: S }, null)).toEqual({ costUsd: null, remember: false })
  })
})

describe('takeClaudeTurnCost（実測の列）', () => {
  it('1〜11 の各回の額と合計', () => {
    const got: (number | null)[] = []
    const step = (e: Ev) => { const c = takeClaudeTurnCost(P, e); got.push(c); recordClaudeCost(c ?? 0) }
    step(ev(0.0015, null))                                   // 1
    step(ev(0.0030, S))                                      // 2
    step(ev(0.0030, S, { isError: true }))                   // 3 400
    step(ev(0.0030, S, { isError: true }))                   // 4 接続切れ
    step(ev(0.0045, S))                                      // 5 回復
    // 6 は ⏹ で止めた回（result は画面へ届かない）→ 呼ばない
    step(ev(0.0075, S))                                      // 7（止めた回の分 0.0015 を含む）
    step(ev(0.0075, S, { isError: true }))                   // 8
    step(ev(0.0090, S))                                      // 9
    step(ev(0.0015, S))                                      // 10 合計が始めからになった
    step(ev(0.0030, S))                                      // 11
    const want = [0.0015, 0.0015, 0, 0, 0.0015, 0.0030, 0, 0.0015, 0.0015, 0.0015]
    expect(got).toHaveLength(want.length)
    want.forEach((w, i) => near(got[i], w))
    expect(getClaudeCostThisMonth()).toBeCloseTo(0.0090 + 0.0030, 4)
  })

  it('実機の列 0.0045 → 失敗 0.0045 → 0.0061 で 0.0045・0・0.0016、月の累計 0.0061', () => {
    const step = (e: Ev) => { const c = takeClaudeTurnCost(P, e); recordClaudeCost(c ?? 0); return c }
    // この会話の最初の回（新しい会話）が 0.0045 だったものとして始める
    near(step(ev(0.0045, null)), 0.0045)
    near(step(ev(0.0045, S, { isError: true })), 0)
    near(step(ev(0.0061, S)), 0.0016)
    expect(getClaudeCostThisMonth()).toBeCloseTo(0.0061, 4)
  })

  it('覚えが無い resume は分からない（null・0 を足す）。次の回から正しい', () => {
    expect(takeClaudeTurnCost(P, ev(0.0045, S))).toBeNull()
    near(takeClaudeTurnCost(P, ev(0.0061, S)), 0.0016)
  })

  it('起動の失敗（isError・0）で覚えを書き換えない', () => {
    takeClaudeTurnCost(P, ev(0.0030, null))
    expect(takeClaudeTurnCost(P, ev(0, S, { isError: true, sessionId: null }))).toBe(0)
    near(takeClaudeTurnCost(P, ev(0.0045, S)), 0.0015)
  })

  it('番号が違う覚えは使わない', () => {
    takeClaudeTurnCost(P, ev(0.0030, null, { sessionId: 'old' }))
    expect(takeClaudeTurnCost(P, ev(0.0075, S))).toBeNull()
  })

  it('プロジェクトが違えば混ざらない', () => {
    takeClaudeTurnCost(P, ev(0.0030, null))
    expect(takeClaudeTurnCost(Q, ev(0.0045, S))).toBeNull()
    near(takeClaudeTurnCost(P, ev(0.0045, S)), 0.0015)
  })

  it('resumedFrom も sessionId も無い回は保存しない', () => {
    takeClaudeTurnCost(P, ev(0.0030, null, { sessionId: null }))
    expect(store.size).toBe(0)
  })

  it('localStorage が投げても、同じ起動の間は正しい', () => {
    storageThrows = true
    takeClaudeTurnCost(P, ev(0.0030, null))
    near(takeClaudeTurnCost(P, ev(0.0045, S)), 0.0015)
  })

  it('壊れた記録は無いものとして扱う（メモリには落ちない）', () => {
    store.set(`sakura_claude_session_cost:${P}`, '{壊れ')
    expect(takeClaudeTurnCost(P, ev(0.0045, S))).toBeNull()
  })

  it('会話をクリアしたら記録が消える', () => {
    takeClaudeTurnCost(P, ev(0.0030, null))
    expect(store.has(`sakura_claude_session_cost:${P}`)).toBe(true)
    setClaudeSessionId(P, S)
    setClaudeSessionId(P, null)
    expect(getClaudeSessionId(P)).toBeNull()
    expect(store.has(`sakura_claude_session_cost:${P}`)).toBe(false)
    expect(takeClaudeTurnCost(P, ev(0.0045, S))).toBeNull() // メモリの写しも消えている
  })

  it('番号を保存しても記録は消えない', () => {
    takeClaudeTurnCost(P, ev(0.0030, null))
    setClaudeSessionId(P, S)
    near(takeClaudeTurnCost(P, ev(0.0045, S)), 0.0015)
  })
})

describe('点検の指摘（保存だけ失敗・合計 0 の成功）', () => {
  it('localStorage の保存だけが失敗して古い値が残っても、メモリの新しい合計との差になる', () => {
    near(takeClaudeTurnCost(P, ev(0.0015, null)), 0.0015)
    // 以降は setItem だけ投げる（getItem は古い 0.0015 を返し続ける）
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: () => { throw new Error('quota') },
      removeItem: (k: string) => { store.delete(k) },
    })
    near(takeClaudeTurnCost(P, ev(0.0030, S)), 0.0015)
    near(takeClaudeTurnCost(P, ev(0.0045, S)), 0.0015)
  })
  it('成功でも合計 0 の resume は覚えを書き換えない（次の回で会話全部の額にならない）', () => {
    takeClaudeTurnCost(P, ev(0.0045, null))
    expect(takeClaudeTurnCost(P, ev(0, S))).toBe(0)
    near(takeClaudeTurnCost(P, ev(0.0060, S)), 0.0015)
  })
})
