import { describe, it, expect, vi, afterEach } from 'vitest'
import http from 'node:http'
import { runSakuraChat, runSakuraStream, safeMaxTokens } from '../src/main/sakura/engine'
import { readContextLimit } from '../src/shared/contextLimit'
import { formatChatError } from '../src/shared/aiToolsCore'
import { estimateTokens } from '../src/shared/modelInfo'
import { splitFailureDetail } from '../src/shared/failureDetail'

// 読める長さが小さいモデルは、上限が大きいままだと 400 になる。返事の文から上限を読んで縮めて送り直す。
// Phi-4 mini と llm-jp の文は、サーバーが返した形を写す。ほかは読み取りと分かれ目を確かめるために作った文。

const PHI = 'preview/Phi-4-mini-instruct-cpu'
const LLMJP = 'llm-jp-3.1-8x13b-instruct4'
const phiError = (max: number) =>
  `max_tokens=${max} cannot be greater than max_model_len=max_total_tokens=4096. Please request fewer output tokens. (parameter=max_tokens, value=${max})`
const llmjpError = (max: number, input = 3368) =>
  `'max_tokens' or 'max_completion_tokens' is too large: ${max}. This model's maximum context length is 4096 tokens and your request has ${input} input tokens (${max} > 4096 - ${input}). None`

let server: http.Server | null = null
let baseURL = ''
afterEach(() => { server?.closeAllConnections(); server?.close(); server = null })

/** 偽のサーバー。reply が文を返せば 400、null なら 200。届いた本文を seen に貯める。 */
async function fake(reply: (body: any, n: number) => string | null): Promise<any[]> {
  const seen: any[] = []
  server = http.createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (d) => parts.push(d))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(parts).toString('utf-8'))
      seen.push(body)
      // 送り直しが止まらない壊れ方でも、試験が終わるように 10 回で打ち切る
      const message = seen.length > 10 ? null : reply(body, seen.length)
      if (message === HANG) return
      if (message) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message } }))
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
  baseURL = `http://127.0.0.1:${(server!.address() as { port: number }).port}/v1`
  return seen
}

/** Phi-4 mini の偽物。出力が 4096 を超えれば上の文、入力＋出力が収まれば 200。 */
const phiServer = (realInput: number) => fake((b) =>
  b.max_tokens > 4096 || realInput + b.max_tokens > 4096 ? phiError(b.max_tokens) : null)

/** vLLM の別の版の文（入力だけで上限を超える形）。さくらの AI Engine では未確認。 */
const onlyError = (input: number, max: number) =>
  `You passed ${input} input tokens and requested ${max} output tokens. However, the model's context length is only 4096 tokens, resulting in a maximum input length of ${4096 - max} tokens. Please reduce the length of the input prompt. (parameter=input_tokens, value=${input})`
/** 偽のサーバーが返事をしない印。 */
const HANG = 'hang'

const noop = { onDelta() {}, onReasoning() {}, onAbortReady() {} }
type Send = (model: string, messages: any[], tools?: any[]) => Promise<unknown>
const chat: Send = (model, messages) => runSakuraChat({ apiKey: 'test-key', model, messages, maxTokens: 16384, baseURL })
const stream: Send = (model, messages, tools) => runSakuraStream({ apiKey: 'test-key', model, messages, tools, maxTokens: 16384, baseURL }, noop)
const BOTH = [['非ストリーミング', chat], ['ストリーミング', stream]] as const
const sizes = (seen: any[]) => seen.map((b) => b.max_tokens)
/** 見積りが n トークンになる発言。 */
const msgs = (n: number) => [{ role: 'user', content: 'あ'.repeat(n) }]

describe('readContextLimit', () => {
  it('読める長さと入力の長さを、文の形ごとに読む', () => {
    expect(readContextLimit(phiError(16384))).toEqual({ limit: 4096, input: null })
    expect(readContextLimit(llmjpError(16384))).toEqual({ limit: 4096, input: 3368 })
    expect(readContextLimit('max_model_len=8000')).toEqual({ limit: 8000, input: null })
    expect(readContextLimit("maximum context length is 4096 tokens. However, you requested 5000 tokens (1000 in the messages, 4000 in the completion)"))
      .toEqual({ limit: 4096, input: 1000 })
    expect(readContextLimit('This model is not available')).toBeNull()
    expect(readContextLimit('')).toBeNull()
  })
})

describe('safeMaxTokens', () => {
  it('入力の長さが文にあれば、見積りより先にそれを使う', () => {
    expect(safeMaxTokens(llmjpError(16384), 16384)).toBe(696)
    expect(safeMaxTokens(llmjpError(16384), 16384, 100)).toBe(696)
  })
  it('無ければ見積りで計算する。足りなければ 0.6 倍にして 256 まで', () => {
    expect(safeMaxTokens(phiError(16384), 16384, 3000)).toBe(1032 + 32)
    expect(safeMaxTokens(phiError(16384), 16384, 3808)).toBe(256) // 余りがちょうど 256
    expect(safeMaxTokens(phiError(16384), 16384, 3809)).toBe(256) // 余り 255 は 0.6 倍の側
    expect(safeMaxTokens(phiError(16384), 16384, 6600)).toBe(104) // 4096 - 3960 - 32
    expect(safeMaxTokens(phiError(16384), 16384, 6667)).toBeNull() // 4096 - 4001 - 32 = 63
  })
  it('どちらも無ければ入力を 0 とみなす（委譲の呼び出し）', () => {
    expect(safeMaxTokens(phiError(16384), 16384)).toBe(4064)
  })
  it('返す値はいつも requested 未満', () => {
    expect(safeMaxTokens(phiError(1064), 1064, 3000)).toBeNull()
    expect(safeMaxTokens(phiError(256), 256, 4500)).toBeNull()
    expect(safeMaxTokens(phiError(4064), 4064)).toBeNull()
  })
})

describe('縮めて送り直す', () => {
  it.each(BOTH)('%s: Phi-4 mini は見積りで縮める', async (_name, send) => {
    const seen = await phiServer(2100)
    await send(PHI, msgs(3000))
    expect(sizes(seen)).toEqual([16384, 1064])
  })

  it.each(BOTH)('%s: 見積りで足りなければ 256 を頼む', async (_name, send) => {
    const seen = await phiServer(3000)
    await send(PHI, msgs(4500))
    expect(sizes(seen)).toEqual([16384, 256])
  })

  it.each(BOTH)('%s: 見積りでも入らなければ、送り直さずに投げる', async (_name, send) => {
    const seen = await phiServer(5000)
    await expect(send(PHI, msgs(7000))).rejects.toThrow('max_model_len')
    expect(sizes(seen)).toEqual([16384])
  })

  it.each(BOTH)('%s: llm-jp は文の入力の長さで縮める', async (_name, send) => {
    const seen = await fake((b) => (b.max_tokens > 4096 - 3368 ? llmjpError(b.max_tokens) : null))
    await send(LLMJP, msgs(10))
    expect(sizes(seen)).toEqual([16384, 696])
  })

  it.each(BOTH)('%s: 縮めても 400 が続くときは、全部で3回で終わる', async (_name, send) => {
    const seen = await fake((b, n) => llmjpError(b.max_tokens, 100 * n))
    await expect(send(LLMJP, msgs(10))).rejects.toThrow('maximum context length')
    expect(sizes(seen)).toEqual([16384, 3964, 3764 + 100])
  })

  it.each(BOTH)('%s: 入力の長さを読まない形の文でも、上限の超過として縮める', async (_name, send) => {
    // 上限が 4096 以下の要求（あいさつなど）は、この文が最初に返る
    const seen = await fake((b) => (2100 + b.max_tokens > 4096 ? onlyError(2100, b.max_tokens) : null))
    await send(PHI, msgs(3000))
    expect(sizes(seen)).toEqual([16384, 1064])
  })

  it('⏹ は、送り直した要求にも効く（非ストリーミング）', async () => {
    const seen = await fake((b, n) => (n === 1 ? llmjpError(b.max_tokens) : HANG))
    let abort = () => {}
    const done = runSakuraChat({ apiKey: 'test-key', model: LLMJP, messages: msgs(10), maxTokens: 16384, baseURL }, { onAbortReady: (a) => { abort = a } })
    const failed = expect(done).rejects.toThrow(/abort/i)
    await vi.waitFor(() => expect(seen).toHaveLength(2))
    abort()
    await failed
  })

  it('⏹ は、送り直した要求にも効く（ストリーミング）', async () => {
    const seen = await fake((b, n) => (n === 1 ? llmjpError(b.max_tokens) : HANG))
    let abort = () => {}
    const done = runSakuraStream({ apiKey: 'test-key', model: LLMJP, messages: msgs(10), maxTokens: 16384, baseURL }, { ...noop, onAbortReady: (a: () => void) => { abort = a } })
    await vi.waitFor(() => expect(seen).toHaveLength(2))
    abort()
    await expect(done).resolves.toEqual({ usage: null, aborted: true })
  })

  it('見積りには、配列の発言の text の部分と、道具の定義を数える（画像は数えない）', async () => {
    const tools = [{ type: 'function', function: { name: 'read_file', description: 'ファイルを読む'.repeat(50), parameters: { type: 'object', properties: {} } } }]
    const messages = [{ role: 'user', content: [
      { type: 'text', text: 'あ'.repeat(1000) },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${'A'.repeat(40000)}` } },
    ] }]
    const est = estimateTokens(['あ'.repeat(1000), JSON.stringify(tools)].join('\n'))
    const seen = await phiServer(100)
    await stream(PHI, messages, tools)
    expect(sizes(seen)).toEqual([16384, 4096 - est - 32])
  })
})

describe('画面の文', () => {
  const SMALL = '選んだモデルは、一度に読める量が足りません。モデルを選び直して再度送信してください。'
  const LONG = '会話が長くなりすぎました。🗑 で会話をクリアして、続きを頼んでください。'
  const COMPACT = 'まとめる量が多すぎて、まとめを作れませんでした。別のモデルでお試しください。'
  const big = "400 This model's maximum context length is 262144 tokens and your request has 270000 input tokens"
  const at = (n: number) => `400 maximum context length is ${n} tokens`

  it.each([['Phi-4 mini', `400 ${phiError(16384)}`], ['llm-jp', `400 ${llmjpError(16384)}`]])('%s: モデルの選び直しを案内し、原文は詳細に残す', (_name, raw) => {
    const { text, detail } = splitFailureDetail(formatChatError(raw))
    expect(text).toBe(SMALL)
    expect(detail).toContain('16384')
    expect(text).not.toContain('APIキー')
  })

  it.each([['最初の上限', `400 ${onlyError(2100, 4096)}`], ['縮めたあと', `400 ${onlyError(4097, 256)}`]])('入力の長さを読まない形の文（%s）も、モデルの選び直しを案内する', (_name, raw) => {
    expect(splitFailureDetail(formatChatError(raw)).text).toBe(SMALL)
  })

  it.each([401, 429])('入力の長さがたまたま %i でも、長さの文にする', (n) => {
    expect(splitFailureDetail(formatChatError(`400 ${llmjpError(16384, n)}`)).text).toBe(SMALL)
  })

  it('大きいモデルは今までの文', () => {
    expect(splitFailureDetail(formatChatError(big)).text).toBe(LONG)
  })

  it('境目は 8192', () => {
    expect(splitFailureDetail(formatChatError(at(8192))).text).toBe(SMALL)
    expect(splitFailureDetail(formatChatError(at(8193))).text).toBe(LONG)
  })

  it('長さが読めないときは今までの文', () => {
    expect(splitFailureDetail(formatChatError('400 context_length_exceeded')).text).toBe(LONG)
  })

  it('まとめの失敗は、小さいモデルでもまとめの文', () => {
    for (const raw of [`400 ${phiError(8192)}`, `400 ${llmjpError(8192)}`, big]) {
      expect(splitFailureDetail(formatChatError(raw, 'sakura', undefined, 'compact')).text).toBe(COMPACT)
    }
  })
})
