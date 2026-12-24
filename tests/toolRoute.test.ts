import { describe, it, expect } from 'vitest'
import { pickToolRoute } from '../src/shared/toolRoute'
import { isKnownToolCapable, shouldSendTools, type LearnStore } from '../src/shared/modelLearning'
import { pickBestModel } from '../src/renderer/usage'

// 偽の一覧と偽の学習結果に、本物の modelLearning・本物の pickBestModel を流す。
const MED = 'preview/Weblab-MedLLM-gpt-oss-120b'
const GPT = 'gpt-oss-120b'
const KIMI = 'preview/Kimi-K2.7-Code'
const PHI = 'preview/Phi-4-mini-instruct-cpu'
const QWEN06 = 'preview/Qwen3-0.6B-cpu'
const QWEN36 = 'preview/Qwen3.6-35B-A3B'
const LLMJP = 'llm-jp-3.1-8x13b-instruct4'

const now = Date.now()
function route(ids: string[], learned: Record<string, boolean> = {}, current = LLMJP) {
  const store: LearnStore = {}
  for (const [id, supported] of Object.entries(learned)) store[id] = { supported, at: now }
  const support = {
    isKnownToolCapable: (m: string) => isKnownToolCapable(store, m, now),
    shouldSendTools: (m: string) => shouldSendTools(store, m, now),
  }
  return pickToolRoute(ids, current, support, pickBestModel)
}

describe('pickToolRoute（ツールの崩れで替える先）', () => {
  it('[MedLLM, gpt-oss-120b, Kimi]・何も覚えていない → gpt-oss-120b', async () => {
    expect(await route([MED, GPT, KIMI])).toBe(GPT)
  })
  it('同じ一覧で MedLLM を覚えた true でも MedLLM は選ばない', async () => {
    expect(await route([MED, GPT, KIMI], { [MED]: true })).toBe(GPT)
  })
  it('Kimi を覚えた true → Kimi', async () => {
    expect(await route([MED, GPT, KIMI], { [KIMI]: true })).toBe(KIMI)
  })
  it('いまのモデルは、覚えた true でも選ばない', async () => {
    expect(await route([LLMJP, GPT], { [LLMJP]: true, [GPT]: false }, LLMJP)).toBeNull()
    expect(await route([GPT, KIMI], { [GPT]: true }, GPT)).toBe(KIMI)
  })
  it('[Phi-4 mini, Qwen3.6, Kimi]・何も覚えていない → Qwen3.6（Phi-4 mini と Qwen3 0.6B は飛ばす）', async () => {
    expect(await route([PHI, QWEN06, QWEN36, KIMI])).toBe(QWEN36)
  })
  it('[MedLLM, 表に無いモデル, Phi-4 mini, いまのモデル] → null', async () => {
    expect(await route([MED, 'plamo-3.0-prime', PHI, LLMJP])).toBeNull()
  })
  it('[Kimi, MedLLM]・いまのモデル Kimi・Kimi を覚えた true → null（pickBestModel([]) の Kimi を返さない）', async () => {
    expect(await route([KIMI, MED], { [KIMI]: true }, KIMI)).toBeNull()
  })
  it('空の一覧 → null', async () => {
    expect(await route([])).toBeNull()
  })
  it('覚えた false の候補は 3 では選ばない', async () => {
    expect(await route([GPT, KIMI], { [GPT]: false })).toBe(KIMI)
  })
  it('非同期の support でも同じ選び方になる', async () => {
    const support = {
      isKnownToolCapable: async (m: string) => m === KIMI,
      shouldSendTools: async () => true,
    }
    expect(await pickToolRoute([GPT, KIMI], LLMJP, support, pickBestModel)).toBe(KIMI)
  })
  it('[Kimi, gpt-oss-120b]・いまのモデル Kimi・Kimi を覚えた true → gpt-oss-120b', async () => {
    expect(await route([KIMI, GPT], { [KIMI]: true }, KIMI)).toBe(GPT)
  })

  // ── pickBest の返事は、候補の中の id だけを通す ──────────────────────
  const allCapable = { isKnownToolCapable: () => true, shouldSendTools: () => true }
  it('pickBest が候補の外の id（MedLLM・いまのモデル・表に無いモデル）を返し、それが既知で使えると答えられても選ばない', async () => {
    expect(await pickToolRoute([GPT, MED], LLMJP, allCapable, () => MED)).toBe(GPT)
    expect(await pickToolRoute([KIMI, GPT], KIMI, allCapable, () => KIMI)).toBe(GPT)
    expect(await pickToolRoute([GPT, 'plamo-3.0-prime'], LLMJP, allCapable, () => 'plamo-3.0-prime')).toBe(GPT)
    // 候補が1つも無ければ null（外の id を返す偽でも選ばない）
    expect(await pickToolRoute([MED], LLMJP, allCapable, () => MED)).toBeNull()
  })
  it('pickBest には絞った候補を渡す（元の一覧を渡さない）', async () => {
    // 引数の最後を返す偽。元の一覧なら末尾の MedLLM（候補の外）になり、1 では決まらず 2 の先頭の GPT になる
    const last = (xs: string[]) => xs[xs.length - 1]
    expect(await pickToolRoute([GPT, KIMI, MED], LLMJP, allCapable, last)).toBe(KIMI)
  })

  // ── 2（既知で使える最初）は 3（使えないと分かっていない最初）より先 ─────
  it('候補の先頭が未確認・後ろが既知で使える並び: pickBest が未確認の方を返しても、2 で後ろの既知の方を選ぶ', async () => {
    const support = { isKnownToolCapable: (m: string) => m === KIMI, shouldSendTools: () => true }
    expect(await pickToolRoute([GPT, KIMI], LLMJP, support, () => GPT)).toBe(KIMI)
  })
})
