import { describe, it, expect, vi, afterEach } from 'vitest'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

// まとめと最初のあいさつは、考えるだけで出力の上限に届くことがある。上限を上げ、考える量を減らす指定
// （reasoning_effort）を、確かめたモデルにだけ付ける。偽のサーバーへ実物を流し、届いた本文で固定する。

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  baseURL: '',
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: any[]) => any) => { h.handlers.set(channel, fn) } },
}))

// IPC の口は宛先を渡さないので、engine の実物に偽のサーバーの宛先だけを足す（ほかの引数はそのまま）。
vi.mock('../src/main/sakura/engine', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/main/sakura/engine')>()
  return {
    ...real,
    runSakuraChat: (args: any, cbs?: any) => real.runSakuraChat({ baseURL: h.baseURL, ...args }, cbs),
    runSakuraStream: (args: any, cbs: any) => real.runSakuraStream({ baseURL: h.baseURL, ...args }, cbs),
  }
})

import { runSakuraChat, runSakuraStream } from '../src/main/sakura/engine'
import { registerSakuraHandlers } from '../src/main/ipc/sakura'
import { compactCall, COMPACT_MAX_TOKENS } from '../src/shared/chatCompact'
import { runGreeting, GREETING_MAX_TOKENS } from '../src/renderer/greeting'
import { lightEffortOf, MODEL_SPEC_IDS } from '../src/shared/modelSpecs'

registerSakuraHandlers({} as any)

const QWEN = 'preview/Qwen3.6-35B-A3B'
const DEEPSEEK = 'preview/DeepSeek-V4.1-Flash-1017'
const GLM = 'preview/GLM-5.3-Flash'
const KIMI = 'preview/Kimi-K2.7-Code'
const GPTOSS = 'gpt-oss-120b'
const GEMMA = 'preview/gemma-4-31B-it'

/** モデルと、まとめ・あいさつの本文に載る値（null はキーごと無い）。 */
const TABLE: Array<[string, string | null]> = [
  [QWEN, 'none'], [DEEPSEEK, 'none'], [GLM, 'low'],
  [KIMI, null], [GPTOSS, null], [GEMMA, null], ['unknown-model', null], ['__proto__', null],
]

interface Failure { status: number; message: string }
let server: http.Server | null = null
afterEach(() => { server?.closeAllConnections(); server?.close(); server = null })

/** 偽のサーバー。reply が失敗を返せばその状態番号、null なら 200。届いた本文を seen に貯める。 */
async function fake(reply: (body: any, n: number) => Failure | null = () => null): Promise<any[]> {
  const seen: any[] = []
  server = http.createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (d) => parts.push(d))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(parts).toString('utf-8'))
      seen.push(body)
      // 送り直しが止まらない壊れ方でも、試験が終わるように 10 回で打ち切る
      const failure = seen.length > 10 ? null : reply(body, seen.length)
      if (failure) {
        // SDK 自身の再試行は止める（数えるのは Koto の送り直しだけ）
        res.writeHead(failure.status, { 'content-type': 'application/json', 'x-should-retry': 'false' })
        res.end(JSON.stringify({ error: { message: failure.message } }))
      } else if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.end('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
      } else {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }))
      }
    })
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  h.baseURL = `http://127.0.0.1:${(server!.address() as { port: number }).port}/v1`
  return seen
}

const MSGS = [{ role: 'user', content: 'こんにちは' }]
const noop = { onDelta() {}, onReasoning() {}, onAbortReady() {} }
const chat = (model: string, extra: Record<string, unknown> = {}) =>
  runSakuraChat({ apiKey: 'test-key', model, messages: MSGS, baseURL: h.baseURL, ...extra })
const stream = (model: string, extra: Record<string, unknown> = {}) =>
  runSakuraStream({ apiKey: 'test-key', model, messages: MSGS, baseURL: h.baseURL, ...extra }, noop)
const BOTH = [['非ストリーミング', chat], ['ストリーミング', stream]] as const

const effortIn = (body: any) => ('reasoning_effort' in body ? body.reasoning_effort : null)

describe('考える量を減らす指定の表', () => {
  it('付けるのは Qwen3.6・DeepSeek（none）と GLM（low）だけ', () => {
    const set = MODEL_SPEC_IDS.map((id) => [id, lightEffortOf(id)]).filter(([, v]) => v !== null)
    expect(set.sort()).toEqual([[DEEPSEEK, 'none'], [GLM, 'low'], [QWEN, 'none']].sort())
    expect(lightEffortOf(KIMI)).toBeNull()
    expect(lightEffortOf('unknown-model')).toBeNull()
  })

  it.each([
    'preview/Qwen3.6-35B-A3B-v2', 'preview/qwen3.6-35b-a3b', 'Qwen3.6-35B-A3B', ' preview/Qwen3.6-35B-A3B ',
    'preview/GLM-5.3', 'preview/DeepSeek-V4.1-Flash-1018',
  ])('名前の似た別の id には付けない（完全一致）: %s', (id) => {
    expect(lightEffortOf(id)).toBeNull()
  })
})

describe('まとめ（compactCall）の本文', () => {
  async function compact(model: string) {
    const seen = await fake()
    const ports: any = {
      h: { acceptSummary: (s: string) => s, modelLabel: (m: string) => m, formatChatError: (m: string) => m },
      usage: { record() {}, estimate: () => 1 },
      chatOnce: (req: any) => runSakuraChat({ ...req, baseURL: h.baseURL }),
    }
    await compactCall({ apiKey: 'test-key', model }, ports, { to: 1, mark: 'x' } as any, { system: 's', user: 'u' })
    return seen
  }

  it.each(TABLE)('%s: 上限は 8192、指定は %s', async (model, effort) => {
    const seen = await compact(model)
    expect(COMPACT_MAX_TOKENS).toBe(8192)
    expect(seen).toHaveLength(1)
    expect(seen[0].max_tokens).toBe(8192)
    expect(effortIn(seen[0])).toBe(effort)
    expect('reasoning_effort' in seen[0]).toBe(effort !== null)
  })
})

describe('最初のあいさつ（runGreeting）の本文', () => {
  async function greet(model: string) {
    const seen = await fake()
    await runGreeting({ apiKey: 'test-key', model, projectContext: '', dir: '/proj' }, {
      checkBeforeRequest: () => ({ allowed: true }),
      chatStream: (req, onDelta, onAbortReady) =>
        runSakuraStream({ ...req, baseURL: h.baseURL }, { onDelta, onReasoning() {}, onAbortReady }),
      recordUsage() {}, estimateTokens: () => 1, applyOpToDir() {}, setLoading() {}, setAbort() {}, warn() {},
    })
    return seen
  }

  it.each(TABLE)('%s: 上限は 4096、指定は %s', async (model, effort) => {
    const seen = await greet(model)
    expect(GREETING_MAX_TOKENS).toBe(4096)
    expect(seen).toHaveLength(1)
    expect(seen[0].max_tokens).toBe(4096)
    expect(effortIn(seen[0])).toBe(effort)
    expect('reasoning_effort' in seen[0]).toBe(effort !== null)
  })
})

describe('印の無い要求（本体・🛡）には付かない', () => {
  it.each(TABLE.map(([m]) => m))('%s', async (model) => {
    const seen = await fake()
    await chat(model, { maxTokens: 4096 })
    await stream(model, { maxTokens: 16384, lightThinking: false })
    expect(seen).toHaveLength(2)
    for (const body of seen) {
      expect('reasoning_effort' in body).toBe(false)
      expect('lightThinking' in body).toBe(false)
    }
  })
})

describe('IPC を通しても印が届く', () => {
  const sender = () => {
    const sent: Array<[string, unknown]> = []
    return { sent, event: { sender: { send: (c: string, v: unknown) => { sent.push([c, v]) } } } }
  }
  const args = { id: 't1', apiKey: 'test-key', model: GLM, messages: MSGS, maxTokens: 4096 }

  it.each(['sakura:chat-stream', 'sakura:chat'])('%s: 印があれば付き、無ければ付かない', async (channel) => {
    const seen = await fake()
    const { sent, event } = sender()
    await h.handlers.get(channel)!(event, { ...args, lightThinking: true })
    await h.handlers.get(channel)!(event, args)
    expect(sent.filter(([c]) => c.startsWith('sakura:chat-error'))).toEqual([])
    expect(seen.map(effortIn)).toEqual(['low', null])
  })
})

describe('指定を付けた要求が 400 のとき', () => {
  const refuse: Failure = { status: 400, message: 'reasoning_effort is not supported' }

  it.each(BOTH)('%s: 指定を外して1回だけ送り直す', async (_name, send) => {
    const seen = await fake((body) => ('reasoning_effort' in body ? refuse : null))
    await send(QWEN, { lightThinking: true, maxTokens: 4096 })
    expect(seen.map(effortIn)).toEqual(['none', null])
    expect(seen.map((b) => b.max_tokens)).toEqual([4096, 4096])
  })

  it.each(BOTH)('%s: 外しても 400 なら投げる（要求は2回）', async (_name, send) => {
    const seen = await fake(() => refuse)
    await expect(send(QWEN, { lightThinking: true })).rejects.toThrow('reasoning_effort is not supported')
    expect(seen.map(effortIn)).toEqual(['none', null])
  })

  it.each(BOTH)('%s: 断る文が送った本文を写して max_tokens を含んでも、指定を外して送り直す', async (_name, send) => {
    const echoed: Failure = { status: 400, message: "1 validation error: {'msg': \"Value error, reasoning_effort='none' is not supported\", 'input': {'max_tokens': 8192, 'reasoning_effort': 'none'}}" }
    const seen = await fake((body) => ('reasoning_effort' in body ? echoed : null))
    await send(QWEN, { lightThinking: true, maxTokens: 8192 })
    expect(seen.map(effortIn)).toEqual(['none', null])
    expect(seen.map((b) => b.max_tokens)).toEqual([8192, 8192])
  })

  it.each(BOTH)('%s: 使えないモデルの 400 では送り直さない', async (_name, send) => {
    const seen = await fake(() => ({ status: 400, message: 'This model is not available' }))
    await expect(send(QWEN, { lightThinking: true })).rejects.toThrow('not available')
    expect(seen).toHaveLength(1)
  })

  it.each(BOTH)('%s: 401・429・500 では送り直さない', async (_name, send) => {
    for (const status of [401, 429, 500]) {
      const seen = await fake(() => ({ status, message: `status ${status}` }))
      await expect(send(QWEN, { lightThinking: true })).rejects.toThrow(`status ${status}`)
      expect(seen.map(effortIn), String(status)).toEqual(['none'])
      server!.close()
    }
  })

  it.each(BOTH)('%s: 指定を付けていない要求の 400 は送り直さない', async (_name, send) => {
    const seen = await fake(() => refuse)
    await expect(send(KIMI, { lightThinking: true })).rejects.toThrow()
    expect(seen).toHaveLength(1)
  })

  it.each(BOTH)('%s: 読める長さの超過は、指定を付けたまま上限を縮める', async (_name, send) => {
    const seen = await fake((body) => (body.max_tokens > 4000
      ? { status: 400, message: "This model's maximum context length is 4096 tokens and your request has 100 input tokens" }
      : null))
    await expect(send(GLM, { lightThinking: true, maxTokens: 8192 })).resolves.toBeTruthy()
    expect(seen.map(effortIn).every((v) => v === 'low')).toBe(true)
  })
})

describe('配線（印を渡すだけで、値は main の engine が決める）', () => {
  const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')

  it('まとめの chatOnce とあいさつの chatStream は、要求をそのまま渡す', () => {
    expect(read('src/main/chat/turnRunner.ts')).toContain('chatOnce: (req) => runSakuraChat(req, ')
    expect(read('src/renderer/hooks/useAiChat.ts')).toContain('chatOnce: (req) => window.electronAPI.sakura.chat(req, ')
    expect(read('src/renderer/components/ChatPanel.tsx')).toContain('chatStream: (req, onDelta, onAbort) => window.electronAPI.sakura.chatStream(req, onDelta, onAbort),')
  })

  it('preload は引数を丸ごと渡す', () => {
    const preload = read('src/main/preload.ts')
    expect(preload).toContain("ipcRenderer.invoke('sakura:chat', { id, ...args })")
    expect(preload).toContain("ipcRenderer.invoke('sakura:chat-stream', { id, ...args })")
  })

  it('🛡 の要求は印を付けない', () => {
    expect(read('src/renderer/securityCheck.ts')).not.toContain('lightThinking')
  })
})
