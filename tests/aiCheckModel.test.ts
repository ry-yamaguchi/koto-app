import { describe, it, expect, beforeEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { estimateViewOf } from '../src/renderer/aiCheckEstimate'

// 🛡 AI の確認で使うモデル: 送る口・利用量の記録・見積りの名前が、同じ aiCheckModel()（設定の IDE の既定）を読む。
// 偽の localStorage と偽の sakura.chat に実際に流す。文字列の期待値はリテラルで書く。

const mocks = vi.hoisted(() => ({ usage: [] as unknown[][] }))
vi.mock('../src/renderer/usage', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/renderer/usage')>()
  return {
    ...real,
    checkBeforeRequest: () => ({ allowed: true }),
    recordUsage: (...args: unknown[]) => { mocks.usage.push(args) },
  }
})

const store = new Map<string, string>()
const g = globalThis as any
g.localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
}

const IDE_MODEL = 'preview/Kimi-K2.7-Code'
const CHAT_MODEL = 'Qwen3-Coder-480B-A35B-Instruct'
const sent: string[] = []

beforeEach(() => {
  store.clear(); mocks.usage = []; sent.length = 0
  store.set('sakura_model_ide', IDE_MODEL)
  store.set('sakura_model_chat', CHAT_MODEL)
  g.window = {
    dispatchEvent: () => true,
    electronAPI: {
      fs: {
        exists: async () => false,
        projectFilesInfo: async () => ({ files: ['index.html'], truncated: false }),
        readForAiCheck: async () => ({ state: 'text', content: '<p>hi</p>' }),
        readFile: async (p: string) => { if (p.endsWith('index.html')) return '<p>hi</p>'; throw new Error('無い') },
      },
      sakura: { chat: async (a: { model: string }) => { sent.push(a.model); return { content: '{"findings":[]}', usage: { prompt_tokens: 3, completion_tokens: 2 }, finishReason: 'stop' } } },
    },
  }
})

describe('aiCheckModel', () => {
  it('IDE の既定を返す（チャットの既定とは別）', async () => {
    const { aiCheckModel } = await import('../src/renderer/securityCheck')
    expect(aiCheckModel()).toBe(IDE_MODEL)
    store.set('sakura_model_ide', 'gpt-oss-120b')
    expect(aiCheckModel()).toBe('gpt-oss-120b')
  })

  it('送る口と利用量の記録は、aiCheckModel() と同じ IDE の既定。見積りの1行目にその名前が出る', async () => {
    const { aiCheckModel, runSecurityCheck } = await import('../src/renderer/securityCheck')
    await runSecurityCheck('/proj', 'key-1')
    expect(sent).toEqual([IDE_MODEL])
    expect(sent[0]).toBe(aiCheckModel())
    expect(mocks.usage[0][1]).toBe(aiCheckModel())
    const est = { state: 'made', plan: { files: 1, promptChars: 345, requests: 1, skipped: [], partial: [], nothing: false }, budget: { allowed: true } } as const
    expect(estimateViewOf(est, aiCheckModel()).lines[0].text).toBe('1個のファイル・約345文字を、「Kimi K2.7 Code（プレビュー）」へ送ります。')
  })
})

describe('配線', () => {
  const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
  const count = (s: string, t: string) => s.split(t).length - 1
  it('SecurityCheckSection は購読を1回置き、model={aiCheckModel()} を渡す。直す前の形は無い', () => {
    const s = read('src/renderer/components/SecurityCheckSection.tsx')
    expect(count(s, 'useSyncExternalStore(subscribeAiChoice, getAiChoiceVersion, getAiChoiceVersion)')).toBe(1)
    expect(count(s, 'model={aiCheckModel()}')).toBe(1)
    expect(s).not.toContain('<AiCheckEstimateBox estimate={estimate} running=')
  })
  it('送れるかの判断は名前を受けない canSendOf を通る', () => {
    expect(count(read('src/renderer/securityCheckFlow.ts'), '!canSendOf(a.estimate)')).toBe(1)
  })
})
