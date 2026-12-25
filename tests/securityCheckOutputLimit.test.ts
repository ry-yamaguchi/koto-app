import { describe, it, expect, beforeEach, vi } from 'vitest'
import { splitFailureDetail } from '../src/shared/failureDetail'

// 🛡 AI の確認: 返事が出力の上限（finish_reason: length）で止まった回は、問題なしと扱わない。
// 偽の fs と偽の sakura.chat に実際に流す。返事の見本は tests/securityCheck.test.ts・securityCheckRepair.test.ts と同じ形。
// 文字列の期待値は、実装の定数を import せずリテラルで書く。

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

const LIMIT_TEXT = 'AI の返事が出力の上限で止まりました。再度実行するか、別のモデルを選んでください。'
const OK_JSON = '{"findings":[]}'
const FINDING_JSON = JSON.stringify({ findings: [{ file: 'p0.html', line: 1, kind: 'input-to-html', quote: 'a'.repeat(10), note: '入力をそのまま出しています' }] })

/** 8ページ（各5,000文字）→ かたまり（24,000文字）は4・4ファイルの2回になる。 */
const PAGES = Array.from({ length: 8 }, (_, i) => `p${i}.html`)

/** 送った引数（回の順）。 */
let sent: Record<string, unknown>[] = []
type Reply = { content: string; usage?: { prompt_tokens: number; completion_tokens: number }; finishReason?: string | null }
let calls = 0

function setup(chat: (call: number) => Reply) {
  calls = 0
  sent = []
  const files: Record<string, string> = {}
  for (const p of PAGES) files[p] = `<!-- ${p} -->\n` + 'a'.repeat(5000)
  g.window = {
    dispatchEvent: () => true,
    electronAPI: {
      fs: {
        exists: async () => false,
        projectFilesInfo: async () => ({ files: Object.keys(files), truncated: false }),
        readForAiCheck: async (dir: string, rel: string) => {
          try { return { state: 'text', content: await g.window.electronAPI.fs.readFile(`${dir}/${rel}`) } } catch { return { state: 'unreadable' } }
        },
        readFile: async (p: string) => {
          const rel = p.replace(/^\/proj\//, '')
          if (rel === 'package.json') throw new Error('無い')
          if (!(rel in files)) throw new Error('無い')
          return files[rel]
        },
      },
      sakura: { chat: async (args: Record<string, unknown>) => { sent.push(args); return chat(calls++) } },
    },
  }
}

async function run() {
  const { runSecurityCheck } = await import('../src/renderer/securityCheck')
  return runSecurityCheck('/proj', 'key-1')
}

const U = { prompt_tokens: 11, completion_tokens: 7 }

beforeEach(() => { store.clear(); mocks.usage = [] })

describe('🛡 送る回の出力の上限', () => {
  it('どの回も 8,192 トークンで送り、考える量を減らす指定は付けない', async () => {
    setup(() => ({ content: OK_JSON, usage: U, finishReason: 'stop' }))
    await run()
    expect(sent).toHaveLength(2)
    expect(sent.map(a => a.maxTokens)).toEqual([8192, 8192])
    for (const a of sent) {
      expect(a).not.toHaveProperty('lightThinking')
      expect(a).not.toHaveProperty('reasoning_effort')
    }
  })
})

describe('🛡 返事が出力の上限で止まった回', () => {
  it('★ 「問題なし」の返事でも length なら ok にならず、report は上限の文。詳細に finish_reason: length', async () => {
    setup(() => ({ content: OK_JSON, usage: U, finishReason: 'length' }))
    const r = await run()
    expect(calls).toBe(2)
    expect(r.verdict).toBe('skip')
    expect(r.verdict).not.toBe('ok')
    const { text, detail } = splitFailureDetail(r.report)
    expect(text).toBe(LIMIT_TEXT)
    expect(detail).toBe('finish_reason: length')
  })

  it('返事に指摘が見えても読まない（findings に入れない）', async () => {
    setup(() => ({ content: FINDING_JSON, usage: U, finishReason: 'length' }))
    const r = await run()
    expect(r.verdict).toBe('skip')
    expect(r.findings ?? []).toEqual([])
    expect(splitFailureDetail(r.report).text).toBe(LIMIT_TEXT)
  })

  it('★ 2回のうち1回だけ length なら warn で「2回中1回」。上限の文は全部失敗のときの文なので出ない', async () => {
    setup((call) => (call === 0 ? { content: OK_JSON, usage: U, finishReason: 'length' } : { content: OK_JSON, usage: U, finishReason: 'stop' }))
    const r = await run()
    expect(r.verdict).toBe('warn')
    expect(r.report).toContain('※ 2回中1回、AIが確認できませんでした。再度実行してください。')
    expect(r.report).not.toContain(LIMIT_TEXT)
  })

  it('★ どの回も利用量を記録する（length の回も）', async () => {
    setup(() => ({ content: OK_JSON, usage: U, finishReason: 'length' }))
    await run()
    expect(mocks.usage).toHaveLength(2)
    for (const a of mocks.usage) expect(a.slice(2)).toEqual([11, 7])
  })

  it('対照: finishReason が無い・stop なら今のまま ok', async () => {
    setup(() => ({ content: OK_JSON, usage: U }))
    expect((await run()).verdict).toBe('ok')
    setup(() => ({ content: OK_JSON, usage: U, finishReason: 'stop' }))
    expect((await run()).verdict).toBe('ok')
    setup(() => ({ content: OK_JSON, usage: U, finishReason: null }))
    expect((await run()).verdict).toBe('ok')
  })
})
