import { describe, it, expect } from 'vitest'
import { modelSpecOf, isRouteCandidate, MODEL_SPEC_IDS } from '../src/shared/modelSpecs'
import { MODELS, VISION_MODELS } from '../src/shared/modelInfo'
import { PRICING } from '../src/shared/usageBudget'

const MEDLLM = 'preview/Weblab-MedLLM-gpt-oss-120b'

describe('modelSpecs: 表の id の集合', () => {
  it('MODELS＋VISION_MODELS の id と同じ', () => {
    const shown = [...MODELS, ...VISION_MODELS].map((m) => m.id).sort()
    expect([...MODEL_SPEC_IDS].sort()).toEqual(shown)
  })
  it('PRICING のキーと同じ', () => {
    expect([...MODEL_SPEC_IDS].sort()).toEqual(Object.keys(PRICING).sort())
  })
  it('11行で重複が無い', () => {
    expect(MODEL_SPEC_IDS).toHaveLength(11)
    expect(new Set(MODEL_SPEC_IDS).size).toBe(11)
  })
})

describe('modelSpecOf: 完全一致だけ', () => {
  it('MedLLM の id は MedLLM の行', () => {
    expect(modelSpecOf(MEDLLM)?.id).toBe(MEDLLM)
  })
  it.each(['GPT-OSS-120B', 'gpt-oss-120b-x', 'preview/gpt-oss-120b', '__proto__', 'constructor', 'toString', ''])(
    '%s は null', (id) => {
      expect(modelSpecOf(id)).toBeNull()
    })
})

describe('isRouteCandidate', () => {
  it('gpt-oss-120b と Kimi は真', () => {
    expect(isRouteCandidate('gpt-oss-120b')).toBe(true)
    expect(isRouteCandidate('preview/Kimi-K2.7-Code')).toBe(true)
  })
  it('MedLLM（利用枠の対象外）・Phi-4 mini（ツール no）・表に無いモデルは偽', () => {
    expect(isRouteCandidate(MEDLLM)).toBe(false)
    expect(isRouteCandidate('preview/Phi-4-mini-instruct-cpu')).toBe(false)
    expect(isRouteCandidate('plamo-3.0-prime')).toBe(false)
    expect(isRouteCandidate('unknown-model')).toBe(false)
    expect(isRouteCandidate('__proto__')).toBe(false)
  })
})

describe('原本の値の見本', () => {
  it('gpt-oss-120b の vision は ignored', () => {
    expect(modelSpecOf('gpt-oss-120b')?.vision).toBe('ignored')
  })
  it('Qwen3-VL の maxImages は 3', () => {
    expect(modelSpecOf('preview/Qwen3-VL-30B-A3B-Instruct')?.maxImages).toBe(3)
  })
  it('llm-jp の context は 4096', () => {
    expect(modelSpecOf('llm-jp-3.1-8x13b-instruct4')?.context).toBe(4096)
  })
  it('MedLLM は quota が excluded で tools が null', () => {
    const s = modelSpecOf(MEDLLM)
    expect(s?.quota).toBe('excluded')
    expect(s?.tools).toBeNull()
  })
})

// 11行すべてを行ごとに書き下して固定する（定数から回さない）。
describe('11行の seed・quota・tools・isRouteCandidate を行ごとに固定', () => {
  it('gpt-oss-120b', () => {
    const s = modelSpecOf('gpt-oss-120b')
    expect(s?.seed).toEqual({ tools: true })
    expect(s?.quota).toBe('included')
    expect(s?.tools).toBe('yes')
    expect(isRouteCandidate('gpt-oss-120b')).toBe(true)
  })
  it('preview/gemma-4-31B-it', () => {
    const s = modelSpecOf('preview/gemma-4-31B-it')
    expect(s?.seed).toEqual({})
    expect(s?.quota).toBe('included')
    expect(s?.tools).toBe('yes')
    expect(isRouteCandidate('preview/gemma-4-31B-it')).toBe(true)
  })
  it('llm-jp-3.1-8x13b-instruct4', () => {
    const s = modelSpecOf('llm-jp-3.1-8x13b-instruct4')
    expect(s?.seed).toEqual({ tools: false })
    expect(s?.quota).toBe('included')
    expect(s?.tools).toBe('no')
    expect(isRouteCandidate('llm-jp-3.1-8x13b-instruct4')).toBe(false)
  })
  it('preview/Phi-4-mini-instruct-cpu', () => {
    const s = modelSpecOf('preview/Phi-4-mini-instruct-cpu')
    expect(s?.seed).toEqual({ tools: false })
    expect(s?.quota).toBe('included')
    expect(s?.tools).toBe('no')
    expect(isRouteCandidate('preview/Phi-4-mini-instruct-cpu')).toBe(false)
  })
  it('preview/Qwen3-0.6B-cpu', () => {
    const s = modelSpecOf('preview/Qwen3-0.6B-cpu')
    expect(s?.seed).toEqual({ tools: false })
    expect(s?.quota).toBe('included')
    expect(s?.tools).toBe('no')
    expect(isRouteCandidate('preview/Qwen3-0.6B-cpu')).toBe(false)
  })
  it('preview/Qwen3-VL-30B-A3B-Instruct', () => {
    const s = modelSpecOf('preview/Qwen3-VL-30B-A3B-Instruct')
    expect(s?.seed).toEqual({ tools: false, vision: true })
    expect(s?.quota).toBe('included')
    expect(s?.tools).toBe('no')
    expect(isRouteCandidate('preview/Qwen3-VL-30B-A3B-Instruct')).toBe(false)
  })
  it('preview/Qwen3.6-35B-A3B', () => {
    const s = modelSpecOf('preview/Qwen3.6-35B-A3B')
    expect(s?.seed).toEqual({})
    expect(s?.quota).toBe('included')
    expect(s?.tools).toBe('yes')
    expect(isRouteCandidate('preview/Qwen3.6-35B-A3B')).toBe(true)
  })
  it('preview/Kimi-K2.7-Code（ツールの種なし）', () => {
    const s = modelSpecOf('preview/Kimi-K2.7-Code')
    expect(s?.seed).toEqual({})
    expect(s?.quota).toBe('included')
    expect(s?.tools).toBe('yes')
    expect(isRouteCandidate('preview/Kimi-K2.7-Code')).toBe(true)
  })
  it('preview/GLM-5.3-Flash', () => {
    const s = modelSpecOf('preview/GLM-5.3-Flash')
    expect(s?.seed).toEqual({ vision: true })
    expect(s?.quota).toBe('included')
    expect(s?.tools).toBe('yes')
    expect(isRouteCandidate('preview/GLM-5.3-Flash')).toBe(true)
  })
  it('preview/DeepSeek-V4.1-Flash-1017', () => {
    const s = modelSpecOf('preview/DeepSeek-V4.1-Flash-1017')
    expect(s?.seed).toEqual({ vision: true })
    expect(s?.quota).toBe('included')
    expect(s?.tools).toBe('yes')
    expect(isRouteCandidate('preview/DeepSeek-V4.1-Flash-1017')).toBe(true)
  })
  it('preview/Weblab-MedLLM-gpt-oss-120b', () => {
    const s = modelSpecOf('preview/Weblab-MedLLM-gpt-oss-120b')
    expect(s?.seed).toEqual({})
    expect(s?.quota).toBe('excluded')
    expect(s?.tools).toBeNull()
    expect(isRouteCandidate('preview/Weblab-MedLLM-gpt-oss-120b')).toBe(false)
  })
})
