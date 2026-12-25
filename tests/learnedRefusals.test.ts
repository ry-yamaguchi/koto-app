import { describe, it, expect } from 'vitest'
import {
  learnedRefusals, TOOL_SUPPORT_TTL_MS, VISION_SUPPORT_TTL_MS, type LearnStore,
} from '../src/shared/modelLearning'

const NOW = 1_800_000_000_000
// 表に無いモデル（種が無い）。消すと「未確認」に戻る
const M = 'example/unlisted-model'
const no = (at = NOW - 1000) => ({ supported: false, at })
const keys = (tool: LearnStore, vision: LearnStore) =>
  learnedRefusals(tool, vision, NOW).map(r => `${r.kind}:${r.model}`)

describe('learnedRefusals: 条件1（記録が使えない）', () => {
  it('使えないの記録は出る（ツール・画像の両方）', () => {
    expect(learnedRefusals({ [M]: no(NOW - 5) }, {}, NOW)).toEqual([{ kind: 'tool', model: M, at: NOW - 5 }])
    expect(learnedRefusals({}, { [M]: no(NOW - 7) }, NOW)).toEqual([{ kind: 'vision', model: M, at: NOW - 7 }])
  })
  it('使えるの記録は出ない', () => {
    const yes = { supported: true, at: NOW - 1 }
    expect(keys({ [M]: yes }, { [M]: yes })).toEqual([])
  })
})

describe('learnedRefusals: 条件2（期限の内）', () => {
  it('期限の直前は出て、期限ちょうどと過ぎた記録は出ない', () => {
    expect(keys({ [M]: no(NOW - TOOL_SUPPORT_TTL_MS + 1) }, {})).toEqual([`tool:${M}`])
    expect(keys({}, { [M]: no(NOW - VISION_SUPPORT_TTL_MS + 1) })).toEqual([`vision:${M}`])
    expect(keys({ [M]: no(NOW - TOOL_SUPPORT_TTL_MS) }, { [M]: no(NOW - VISION_SUPPORT_TTL_MS - 1) })).toEqual([])
  })
})

describe('learnedRefusals: 条件3（消すと判定が変わる）', () => {
  it('種が使えないのモデルは出ない', () => {
    for (const model of ['llm-jp-3.1-8x13b-instruct4', 'preview/Phi-4-mini-instruct-cpu', 'preview/Qwen3-0.6B-cpu', 'preview/Qwen3-VL-30B-A3B-Instruct']) {
      expect(keys({ [model]: no() }, {}), model).toEqual([])
    }
  })
  it('画像を捨てるモデル（GPT-OSS）の画像は出ないが、ツールの記録は出る', () => {
    expect(keys({ 'gpt-oss-120b': no() }, { 'gpt-oss-120b': no() })).toEqual(['tool:gpt-oss-120b'])
  })
  it('種が使えるのモデルは、使えないの記録があれば出る', () => {
    expect(keys({ 'preview/Kimi-K2.7-Code': no() }, {})).toEqual(['tool:preview/Kimi-K2.7-Code'])
  })
  it('名前が空の行は出ない', () => {
    expect(keys({ '': no() }, { '': no() })).toEqual([])
  })
})

describe('learnedRefusals: 並び順', () => {
  it('ツールと画像を混ぜて新しい順', () => {
    expect(keys(
      { a: no(NOW - 30), b: no(NOW - 10) },
      { a: no(NOW - 20), c: no(NOW - 1) },
    )).toEqual(['vision:c', 'tool:b', 'vision:a', 'tool:a'])
  })
})
