import { describe, it, expect } from 'vitest'
import {
  isOutputLimit, OUTPUT_LIMIT_CHAT_TEXT, outputLimitCompactText, OUTPUT_LIMIT_SECURITY_TEXT,
} from '../src/shared/outputLimit'

describe('isOutputLimit', () => {
  it("'length' だけ真", () => {
    expect(isOutputLimit('length')).toBe(true)
  })
  it.each(['stop', null, undefined, 'LENGTH', '', 'content_filter', 'tool_calls', 0, true])('%s は偽', (v) => {
    expect(isOutputLimit(v)).toBe(false)
  })
})

describe('出力の上限の画面の文（仕様の文と一字一句同じ）', () => {
  it('チャット', () => {
    expect(OUTPUT_LIMIT_CHAT_TEXT).toBe('AIの返事が出力の上限で止まりました。再度送るか、別のモデルを選んでください。')
  })
  it('まとめ', () => {
    expect(outputLimitCompactText('X')).toBe('「X」の返事が出力の上限で止まり、まとめを作れませんでした。別のモデルでお試しください。')
  })
  it('AI の確認', () => {
    expect(OUTPUT_LIMIT_SECURITY_TEXT).toBe('AI の返事が出力の上限で止まりました。再度実行するか、別のモデルを選んでください。')
  })
})
