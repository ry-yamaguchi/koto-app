// tests/claudeDefaultModel.test.ts — Claude の既定のモデル（Opus 5.5）・予備の表・注記・落とし先・短い名前（P-198・U1）。
import { describe, it, expect, beforeEach, vi } from 'vitest'

function stubBrowser(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial))
  const setKeys: string[] = []
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { setKeys.push(k); store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
    get length() { return store.size },
    key: (i: number) => [...store.keys()][i] ?? null,
  })
  vi.stubGlobal('window', { dispatchEvent: vi.fn(() => true) })
  return { store, setKeys }
}

import { DEFAULT_CLAUDE_MODEL as SHARED_DEFAULT } from '../src/shared/claudeModelDefault'
import {
  DEFAULT_CLAUDE_MODEL, CLAUDE_MODELS, mergeClaudeModels, pickClaudeFallback, getClaudeModel,
  syncStoredClaudeDefaultWithOffered, claudeModelShortLabel, claudeCostFooter,
} from '../src/renderer/claudeMode'
import { resolveAiChoice, currentAiChoice, rememberProjectAi } from '../src/renderer/projectAi'

beforeEach(() => { stubBrowser() })

describe('T1: 既定の1か所', () => {
  it('shared と claudeMode.ts の既定が同じで claude-opus-5-5', () => {
    expect(SHARED_DEFAULT).toBe('claude-opus-5-5')
    expect(DEFAULT_CLAUDE_MODEL).toBe(SHARED_DEFAULT)
    expect(DEFAULT_CLAUDE_MODEL).toBe('claude-opus-5-5')
  })
})

describe('T2: 予備の表と注記', () => {
  it('予備の表は3つで、先頭が既定。Fable・Mythos を含まない', () => {
    expect(CLAUDE_MODELS.map(m => m.id)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
    expect(CLAUDE_MODELS[0].id).toBe(DEFAULT_CLAUDE_MODEL)
    for (const m of CLAUDE_MODELS) { expect(m.id).not.toMatch(/fable|mythos/) }
  })
  it('取得した一覧: Fable・Mythos に高価の注記、Opus 5 と知らない ID には付けない。順は変えない', () => {
    const merged = mergeClaudeModels([
      { id: 'claude-fable-5-2', displayName: 'Claude Fable 5.2' },
      { id: 'claude-mythos-5-2', displayName: 'Claude Mythos 5.2' },
      { id: 'claude-fable-5-1', displayName: 'Claude Fable 5.1' },
      { id: 'claude-mythos-5-1', displayName: 'Claude Mythos 5.1' },
      { id: 'claude-fable-5', displayName: 'Claude Fable 5' },
      { id: 'claude-mythos-5', displayName: 'Claude Mythos 5' },
      { id: 'claude-opus-5', displayName: 'Claude Opus 5' },
      { id: 'claude-fable-9', displayName: 'Claude Fable 9' },
    ])
    expect(merged.map(m => m.label)).toEqual([
      'Claude Fable 5.2（最高性能・高価）',
      'Claude Mythos 5.2（最高性能・高価）',
      'Claude Fable 5.1（高価）',
      'Claude Mythos 5.1（高価）',
      'Claude Fable 5（高価）',
      'Claude Mythos 5（高価）',
      'Claude Opus 5',
      'Claude Fable 9',
    ])
    expect(merged.map(m => m.id)[0]).toBe('claude-fable-5-2')
  })
  it('取得が空なら表をそのまま返す', () => {
    expect(mergeClaudeModels([])).toBe(CLAUDE_MODELS)
  })
})

describe('T3: 落とし先（3つの入口を全部通す）', () => {
  it('pickClaudeFallback: 既定 → 表の順 → 先頭。空なら既定', () => {
    expect(pickClaudeFallback(['claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5'])).toBe('claude-sonnet-5-5')
    expect(pickClaudeFallback(['claude-fable-5-2', 'claude-opus-5-5'])).toBe('claude-opus-5-5')
    expect(pickClaudeFallback(['claude-new-1', 'claude-new-2'])).toBe('claude-new-1')
    expect(pickClaudeFallback([])).toBe('claude-opus-5-5')
  })
  it('入口1 getClaudeModel: 保存なし・一覧に既定が無い → 表の Sonnet 5.5（先頭の Fable ではない）', () => {
    expect(getClaudeModel([{ id: 'claude-fable-5-2' }, { id: 'claude-sonnet-5-5' }])).toBe('claude-sonnet-5-5')
  })
  it('入口2 syncStoredClaudeDefaultWithOffered: live のときだけ書き直し、落とし先は表の順', () => {
    const { store } = stubBrowser({ sakura_claude_model: 'claude-gone' })
    expect(syncStoredClaudeDefaultWithOffered(['claude-fable-5-2', 'claude-haiku-5-5'], false)).toBeNull()
    expect(store.get('sakura_claude_model')).toBe('claude-gone')
    expect(syncStoredClaudeDefaultWithOffered(['claude-fable-5-2', 'claude-haiku-5-5'], true)).toBe('claude-haiku-5-5')
    expect(store.get('sakura_claude_model')).toBe('claude-haiku-5-5')
  })
  it('入口3 resolveAiChoice: 一覧に既定が無いと表の順で落とす', () => {
    const c = resolveAiChoice({
      memory: {}, defaults: { brain: 'claude', sakuraModel: 'm', claudeModel: null },
      hasClaudeKey: true, hasEngineKey: true, sakuraModelIds: [],
      claudeModelIds: ['claude-fable-5-2', 'claude-sonnet-5-5'],
    })
    expect(c.claudeModel).toBe('claude-sonnet-5-5')
  })
})

describe('T4: 短い名前', () => {
  it('一覧を渡さない（キャッシュなし＝予備の表）ときも、ID の形から名前を作る', () => {
    expect(claudeModelShortLabel('claude-opus-5')).toBe('Opus 5')
    expect(claudeModelShortLabel('claude-haiku-4-5')).toBe('Haiku 4.5')
    expect(claudeModelShortLabel('claude-fable-5-2')).toBe('Fable 5.2')
    expect(claudeModelShortLabel('claude-mythos-5-2')).toBe('Mythos 5.2')
    expect(claudeModelShortLabel('claude-opus-5-5')).toBe('Opus 5.5')
    expect(claudeModelShortLabel('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5-20251001')
    expect(claudeModelShortLabel('claude-unknown')).toBe('claude-unknown')
  })
  it('足の文に名前が出る', () => {
    expect(claudeCostFooter(0.1234, 'claude-opus-5')).toBe('Powered by Claude (Opus 5)・今回の利用額 約19円（$0.1234）')
    expect(claudeCostFooter(0.1234, 'claude-opus-5-5')).toBe('Powered by Claude (Opus 5.5)・今回の利用額 約19円（$0.1234）')
  })
})

describe('T7: 選んだ Opus 5 は、一覧にあれば変わらない', () => {
  const ids = ['claude-fable-5-2', 'claude-opus-5-5', 'claude-opus-5']
  const defaults = { brain: 'claude' as const, sakuraModel: 'm', claudeModel: null as string | null }
  const base = { hasClaudeKey: true, hasEngineKey: true, sakuraModelIds: [] as string[], claudeModelIds: ids }
  it('記憶が Opus 5', () => {
    const c = resolveAiChoice({ ...base, memory: { brain: 'claude', claudeModel: 'claude-opus-5' }, defaults })
    expect(c.claudeModel).toBe('claude-opus-5')
    expect(c.retired).toEqual([])
  })
  it('設定が Opus 5・記憶なし', () => {
    const c = resolveAiChoice({ ...base, memory: {}, defaults: { ...defaults, claudeModel: 'claude-opus-5' } })
    expect(c.claudeModel).toBe('claude-opus-5')
    expect(c.retired).toEqual([])
  })
  it('キャッシュに Opus 5 があれば currentAiChoice でも同じ', () => {
    const cache = ids.map(id => ({ id, label: id }))
    stubBrowser({ sakura_claude_models_cache: JSON.stringify(cache) })
    rememberProjectAi('/ws/a', { brain: 'claude', claudeModel: 'claude-opus-5' })
    expect(currentAiChoice('/ws/a', { hasClaudeKey: true, hasEngineKey: true }).claudeModel).toBe('claude-opus-5')
  })
})
