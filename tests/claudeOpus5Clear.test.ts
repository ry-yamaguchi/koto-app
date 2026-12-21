import { describe, it, expect, beforeEach, vi } from 'vitest'

// 0.6.45 の最初の起動で1回だけ、Koto が黙って書いた Opus 5 を外す（T9）。
function stubBrowser() {
  const store = new Map<string, string>()
  const hooks: { removeThrowOnce: boolean } = { removeThrowOnce: false }
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => {
      if (hooks.removeThrowOnce) { hooks.removeThrowOnce = false; throw new Error('quota') }
      store.delete(k)
    },
    get length() { return store.size },
    key: (i: number) => [...store.keys()][i] ?? null,
  })
  vi.stubGlobal('window', { dispatchEvent: vi.fn(() => true) })
  return { store, hooks }
}

const A = '/ws/a', B = '/ws/b', C = '/ws/c', D = '/ws/d', E = '/ws/e'

describe('claudeOpus5Clear（T9）', () => {
  let env: ReturnType<typeof stubBrowser>
  let m: typeof import('../src/renderer/claudeOpus5Clear')
  let pa: typeof import('../src/renderer/projectAi')

  const seedProjects = () => {
    env.store.set(pa.projectAiKey(A), JSON.stringify({ v: 1, brain: 'claude', claudeModel: 'claude-opus-5', instruction: 's1' }))
    env.store.set(pa.projectAiKey(B), JSON.stringify({ v: 1, claudeModel: 'claude-opus-5' }))
    env.store.set(pa.projectAiKey(C), JSON.stringify({ v: 1, brain: 'claude', claudeModel: 'claude-fable-5-2' }))
    env.store.set(pa.projectAiKey(D), '{broken')
    env.store.set(pa.projectAiKey(E), JSON.stringify({ v: 2, claudeModel: 'claude-opus-5' }))
    env.store.set('sakura_newproject_model_claude', 'claude-opus-5')
    env.store.set('sakura_model_ide', 'claude-opus-5')
    env.store.set('sakura_claude_models_cache', JSON.stringify([{ id: 'claude-opus-5' }]))
  }
  const untouchedOthers = () => {
    expect(env.store.get('sakura_newproject_model_claude')).toBe('claude-opus-5')
    expect(env.store.get('sakura_model_ide')).toBe('claude-opus-5')
    expect(env.store.get('sakura_claude_models_cache')).toContain('claude-opus-5')
  }

  beforeEach(async () => {
    vi.resetModules()
    env = stubBrowser()
    m = await import('../src/renderer/claudeOpus5Clear')
    pa = await import('../src/renderer/projectAi')
  })

  it('設定が claude-opus-5 なら消え、印が書かれる', () => {
    env.store.set('sakura_claude_model', 'claude-opus-5')
    const r = m.clearSilentOpus5Once({ projects: true })
    expect(r).toEqual({ settings: true, projects: 0 })
    expect(env.store.has('sakura_claude_model')).toBe(false)
    expect(env.store.has(m.OPUS5_CLEAR_MARK_KEY)).toBe(true)
  })

  it.each(['claude-sonnet-5-5', 'claude-opus-5-5'])('設定が %s なら残る', v => {
    env.store.set('sakura_claude_model', v)
    m.clearSilentOpus5Once({ projects: true })
    expect(env.store.get('sakura_claude_model')).toBe(v)
  })

  it('設定が無いときは何もせず、印だけ書く', () => {
    const r = m.clearSilentOpus5Once({ projects: true })
    expect(r).toEqual({ settings: false, projects: 0 })
    expect([...env.store.keys()]).toEqual([m.OPUS5_CLEAR_MARK_KEY])
  })

  it('Q-A=1（projects: true）: モデルだけ外し、ほかの項目と別の鍵は残す', () => {
    seedProjects()
    const r = m.clearSilentOpus5Once({ projects: true })
    expect(r?.projects).toBe(2)
    expect(JSON.parse(env.store.get(pa.projectAiKey(A))!)).toEqual({ v: 1, brain: 'claude', instruction: 's1' })
    expect(env.store.has(pa.projectAiKey(B))).toBe(false)
    expect(JSON.parse(env.store.get(pa.projectAiKey(C))!)).toEqual({ v: 1, brain: 'claude', claudeModel: 'claude-fable-5-2' })
    expect(env.store.get(pa.projectAiKey(D))).toBe('{broken')
    expect(JSON.parse(env.store.get(pa.projectAiKey(E))!)).toEqual({ v: 2, claudeModel: 'claude-opus-5' })
    untouchedOthers()
  })

  it('続けて並ぶ2つの「モデルだけ」の記憶は、両方とも鍵ごと消える（鍵を先に集める）', () => {
    env.store.set(pa.projectAiKey('/ws/b1'), JSON.stringify({ v: 1, claudeModel: 'claude-opus-5' }))
    env.store.set(pa.projectAiKey('/ws/b2'), JSON.stringify({ v: 1, claudeModel: 'claude-opus-5' }))
    const r = m.clearSilentOpus5Once({ projects: true })
    expect(r?.projects).toBe(2)
    expect(env.store.has(pa.projectAiKey('/ws/b1'))).toBe(false)
    expect(env.store.has(pa.projectAiKey('/ws/b2'))).toBe(false)
  })

  it('標準指示だけ・さくらのモデルだけが残る記憶は、鍵を残してモデルだけ外す', () => {
    env.store.set(pa.projectAiKey('/ws/f'), JSON.stringify({ v: 1, claudeModel: 'claude-opus-5', instruction: 's2' }))
    env.store.set(pa.projectAiKey('/ws/g'), JSON.stringify({ v: 1, sakuraModel: 'gpt-oss-120b', claudeModel: 'claude-opus-5' }))
    m.clearSilentOpus5Once({ projects: true })
    expect(JSON.parse(env.store.get(pa.projectAiKey('/ws/f'))!)).toEqual({ v: 1, instruction: 's2' })
    expect(JSON.parse(env.store.get(pa.projectAiKey('/ws/g'))!)).toEqual({ v: 1, sakuraModel: 'gpt-oss-120b' })
  })

  it('記憶の claude-opus-5-5 は残る（前方一致にしない）', () => {
    const raw = JSON.stringify({ v: 1, claudeModel: 'claude-opus-5-5' })
    env.store.set(pa.projectAiKey('/ws/h'), raw)
    m.clearSilentOpus5Once({ projects: true })
    expect(env.store.get(pa.projectAiKey('/ws/h'))).toBe(raw)
  })

  it('projects: false なら、記憶はすべてそのまま（設定だけ外す）', () => {
    seedProjects()
    env.store.set('sakura_claude_model', 'claude-opus-5')
    const before = new Map(env.store)
    const r = m.clearSilentOpus5Once({ projects: false })
    expect(r).toEqual({ settings: true, projects: 0 })
    for (const k of [A, B, C, D, E]) expect(env.store.get(pa.projectAiKey(k))).toBe(before.get(pa.projectAiKey(k)))
    expect(env.store.has('sakura_claude_model')).toBe(false)
    untouchedOthers()
  })

  it('2回目は、利用者が選び直した Opus 5 を残す（null）', () => {
    env.store.set('sakura_claude_model', 'claude-opus-5')
    m.clearSilentOpus5Once({ projects: true })
    env.store.set('sakura_claude_model', 'claude-opus-5')
    env.store.set(pa.projectAiKey(A), JSON.stringify({ v: 1, claudeModel: 'claude-opus-5' }))
    expect(m.clearSilentOpus5Once({ projects: true })).toBeNull()
    expect(env.store.get('sakura_claude_model')).toBe('claude-opus-5')
    expect(env.store.has(pa.projectAiKey(A))).toBe(true)
  })

  it('保存が1回だけ投げたら null で印は書かれず、もう一度呼ぶと外れて印が書かれる', () => {
    env.store.set('sakura_claude_model', 'claude-opus-5')
    env.hooks.removeThrowOnce = true
    expect(m.clearSilentOpus5Once({ projects: true })).toBeNull()
    expect(env.store.has(m.OPUS5_CLEAR_MARK_KEY)).toBe(false)
    expect(env.store.get('sakura_claude_model')).toBe('claude-opus-5')
    const r = m.clearSilentOpus5Once({ projects: true })
    expect(r?.settings).toBe(true)
    expect(env.store.has('sakura_claude_model')).toBe(false)
    expect(env.store.has(m.OPUS5_CLEAR_MARK_KEY)).toBe(true)
  })

  it('外したあとの currentAiChoice は、一覧の Opus 5.5 を選ぶ', () => {
    env.store.set(pa.projectAiKey('/ws/a'), JSON.stringify({ v: 1, brain: 'claude', claudeModel: 'claude-opus-5' }))
    m.clearSilentOpus5Once({ projects: true })
    const keys = { hasClaudeKey: true, hasEngineKey: true }
    expect(pa.currentAiChoice('/ws/a', keys, { claudeModelIds: ['claude-opus-5-5', 'claude-opus-5'] }).claudeModel).toBe('claude-opus-5-5')
  })
})
