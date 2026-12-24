import { describe, it, expect, afterEach } from 'vitest'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import type { Server } from 'node:http'
import { runSakuraStream, runSakuraChat } from '../src/main/sakura/engine'

// 2026-08-28 発見の不具合: main の runSakuraStream は「⏹ 停止＝例外」を前提にしていたが、
// openai SDK 4.104.0 はストリーミング中に stream.controller.abort() を呼んでも
// **for-await が例外を投げず静かに終わる**（このファイルの1件目のテストで実証）。
// catch に入らないので aborted の付かない普通の完了が返り、「（⏹ 停止しました）」が出ない。
//
// ここでは**本物の http サーバ**（vitest は node 環境なので、外部依存なしに listen(0) できる）を
// 使い、実際の SSE ストリームに対して実物の runSakuraStream を呼ぶ。fetch や openai SDK を
// モックしない——モックすると「モックした通りに動く」ことしか確かめられず、まさに今回の
// 不具合（SDKの実際の挙動）を見逃す。

let server: Server | null = null

afterEach(() => {
  if (server) {
    server.close()
    server = null
  }
})

/** ローカルに http サーバを立てて空きポートで listen し、ポート番号を返す。 */
function listen(handler: http.RequestListener): Promise<number> {
  return new Promise((resolve, reject) => {
    server = http.createServer(handler)
    server.listen(0, () => {
      const addr = server?.address()
      if (addr && typeof addr === 'object') resolve(addr.port)
      else reject(new Error('サーバのポートを取得できませんでした'))
    })
  })
}

function sseChunk(obj: unknown): string {
  return `data: ${JSON.stringify(obj)}\n\n`
}

describe('runSakuraStream: ⏹ 停止しても「停止しました」が出ない不具合の修理', () => {
  it('途中で onAbortReady の中断関数を呼ぶと { aborted: true } で resolve する（修理の本丸）', async () => {
    const port = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
      let i = 0
      const timer = setInterval(() => {
        i++
        res.write(sseChunk({
          id: 'x', object: 'chat.completion.chunk', created: 0, model: 'test',
          choices: [{ index: 0, delta: { content: `chunk${i} ` }, finish_reason: null }],
        }))
      }, 15)
      // クライアント側の abort でソケットが閉じたら、送り続けているタイマーを止める
      _req.on('close', () => clearInterval(timer))
      res.on('close', () => clearInterval(timer))
    })

    let abortFn: (() => void) | null = null
    const deltas: string[] = []
    const result = await runSakuraStream(
      {
        apiKey: 'test-key',
        model: 'test-model',
        messages: [{ role: 'user', content: 'hi' }],
        baseURL: `http://127.0.0.1:${port}/v1`,
      },
      {
        onDelta: d => {
          deltas.push(d)
          // 2つ目のデルタを受け取った時点（＝ストリーミングの途中）で止める
          if (deltas.length === 2 && abortFn) abortFn()
        },
        onReasoning: () => {},
        onAbortReady: fn => { abortFn = fn },
      },
    )

    expect(result).toEqual({ usage: null, aborted: true })
  })

  it('最後まで流すと aborted は付かず、toolCalls / usage が返る', async () => {
    const port = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
      const send = (obj: unknown) => res.write(sseChunk(obj))
      send({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'test',
        choices: [{ index: 0, delta: { content: 'hello ' }, finish_reason: null }] })
      send({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'test',
        choices: [{ index: 0, delta: { content: 'world' }, finish_reason: null }] })
      send({
        id: 'x', object: 'chat.completion.chunk', created: 0, model: 'test',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
      })
      res.write('data: [DONE]\n\n')
      res.end()
    })

    const deltas: string[] = []
    let abortReadyCalled = false
    const result = await runSakuraStream(
      {
        apiKey: 'test-key',
        model: 'test-model',
        messages: [{ role: 'user', content: 'hi' }],
        baseURL: `http://127.0.0.1:${port}/v1`,
      },
      {
        onDelta: d => deltas.push(d),
        onReasoning: () => {},
        onAbortReady: () => { abortReadyCalled = true }, // 中断関数を受け取るだけで、呼ばない
      },
    )

    expect(abortReadyCalled).toBe(true)
    expect(result.aborted).toBeUndefined()
    expect(deltas.join('')).toBe('hello world')
    expect(result.usage).toEqual({ prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 })
    expect(result.toolCalls).toBeNull()
  })
})

describe('終わりの理由（finish_reason）を運ぶ', () => {
  const streamArgs = (port: number) => ({ apiKey: 'test-key', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], baseURL: `http://127.0.0.1:${port}/v1` })
  const cbs = { onDelta: () => {}, onReasoning: () => {}, onAbortReady: () => {} }
  const sse = (frames: unknown[]) => async (_req: http.IncomingMessage, res: http.ServerResponse) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
    for (const f of frames) res.write(sseChunk(f))
    res.write('data: [DONE]\n\n')
    res.end()
  }
  const frame = (delta: object, finish: string | null) => ({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'test', choices: [{ index: 0, delta, finish_reason: finish }] })

  it('考えだけを送って length で終えると、runSakuraStream は finishReason length と reasoningText を返す', async () => {
    const port = await listen(sse([frame({ reasoning_content: '考え中' }, null), frame({}, 'length')]))
    const r = await runSakuraStream(streamArgs(port), cbs)
    expect(r.finishReason).toBe('length')
    expect(r.reasoningText).toBe('考え中')
  })

  it('finish_reason を送らなければ null', async () => {
    const port = await listen(sse([frame({ content: 'a' }, null)]))
    const r = await runSakuraStream(streamArgs(port), cbs)
    expect(r.finishReason).toBeNull()
  })

  it('非ストリームの length は runSakuraChat の finishReason になる', async () => {
    const port = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: 'x', object: 'chat.completion', created: 0, model: 'test',
        choices: [{ index: 0, message: { role: 'assistant', content: '途中' }, finish_reason: 'length' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }))
    })
    const r = await runSakuraChat({ apiKey: 'test-key', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], baseURL: `http://127.0.0.1:${port}/v1` })
    expect(r.finishReason).toBe('length')
  })

  it.each([
    ['finish_reason が無い', undefined],
    ['finish_reason が null', null],
    ['finish_reason が文字列でない（数）', 1],
    ['finish_reason が文字列でない（真偽）', true],
  ])('非ストリームで %s なら runSakuraChat の finishReason は null', async (_label, fr) => {
    const choice: Record<string, unknown> = { index: 0, message: { role: 'assistant', content: '本文' } }
    if (fr !== undefined) choice.finish_reason = fr
    const port = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: 'x', object: 'chat.completion', created: 0, model: 'test',
        choices: [choice],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }))
    })
    const r = await runSakuraChat({ apiKey: 'test-key', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], baseURL: `http://127.0.0.1:${port}/v1` })
    expect(r.finishReason).toBeNull()
  })

  it('⏹（aborted）で返すときは finishReason を持たない', async () => {
    const port = await listen((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
      let i = 0
      const timer = setInterval(() => { i++; res.write(sseChunk(frame({ content: `c${i} ` }, null))) }, 15)
      req.on('close', () => clearInterval(timer))
      res.on('close', () => clearInterval(timer))
    })
    let abortFn: (() => void) | null = null
    let n = 0
    const r = await runSakuraStream(streamArgs(port), {
      onDelta: () => { n++; if (n === 2 && abortFn) abortFn() },
      onReasoning: () => {},
      onAbortReady: fn => { abortFn = fn },
    })
    expect(r.aborted).toBe(true)
    expect('finishReason' in r).toBe(false)
  })

  it('時間切れ（timedOut）で返すときは finishReason を持たない', async () => {
    const port = await listen((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
      res.write(sseChunk(frame({ content: 'a' }, null)))
      // 以後は黙る（無音の時間切れ）
      req.on('close', () => res.end())
    })
    const r = await runSakuraStream({ ...streamArgs(port), idleMs: 60 }, cbs)
    expect(r.timedOut).toBe('idle')
    expect('finishReason' in r).toBe(false)
  })
})

// 0.3.50・roadmap「次の改善2件」その1: 🗂 まとめ作り中（非ストリーミングの runSakuraChat）は
// これまで abort の配線が無く、⏹ を押しても何も起きなかった（実機で発見）。
// runSakuraStream と違い、非ストリーミングは abort すると SDK が例外をそのまま投げる設計
// （engine.ts のコメント参照）。ここも本物の http サーバで実証する（モックしない）。
describe('runSakuraChat: 🗂 まとめ作り中に ⏹ が効かない不具合の修理', () => {
  it('応答を遅らせている間に onAbortReady の中断関数を呼ぶと、abort による例外が投げられる（catch せずそのまま投げる）', async () => {
    const port = await listen((_req, res) => {
      // わざと応答を遅らせる（この「待っている間」に abort する）
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          id: 'x', object: 'chat.completion', created: 0, model: 'test',
          choices: [{ index: 0, message: { role: 'assistant', content: 'こんにちは' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }))
      }, 200)
    })

    let abortFn: (() => void) | null = null
    const p = runSakuraChat(
      { apiKey: 'test-key', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], baseURL: `http://127.0.0.1:${port}/v1` },
      { onAbortReady: fn => { abortFn = fn } },
    )
    // サーバが応答を返す（200ms後）より前に止める
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(abortFn).not.toBeNull()
    abortFn!()

    let caught: any = null
    try {
      await p
    } catch (e) {
      caught = e
    }
    expect(caught).not.toBeNull()
    expect(caught?.name === 'APIUserAbortError' || /abort/i.test(caught?.message ?? '')).toBe(true)
  })

  it('最後まで応答が返れば、abort しなくても普通に content / usage が返る（副作用が無いことの対照）', async () => {
    const port = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: 'x', object: 'chat.completion', created: 0, model: 'test',
        choices: [{ index: 0, message: { role: 'assistant', content: 'こんにちは' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }))
    })

    let abortReadyCalled = false
    const result = await runSakuraChat(
      { apiKey: 'test-key', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], baseURL: `http://127.0.0.1:${port}/v1` },
      { onAbortReady: () => { abortReadyCalled = true } }, // 中断関数を受け取るだけで、呼ばない
    )
    expect(abortReadyCalled).toBe(true)
    expect(result).toEqual({ content: 'こんにちは', usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, finishReason: 'stop' })
  })

  // ⚠️ 2026-09-25 検分（指摘V9）: ここは括弧内が「main の sakura:chat 経路は cbs 無しで呼んでいる」
  //    のままだった。**いまは渡している**（src/main/ipc/sakura.ts の sakura:chat と
  //    src/main/chat/turnRunner.ts の chatOnce。本番の呼び出し元はこの2つだけで、両方 cbs 付き）。
  //    古い説明を残すと、次に読む人が「sakura:chat は中断できない側」と信じ、
  //    ipc/sakura.ts:72-86 の戒めが繰り返すなと言っている「片方だけ直す」罠へ戻る。
  //    このテストが守っているのは**省いて呼べること（引数が任意のままであること）**であって、
  //    「本番が省いている」ことではない。
  it('cbs を渡さなくても従来どおり動く（本番の呼び出し元は2つとも cbs 付き。省いて呼ばれても壊れないことの対照）', async () => {
    const port = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: 'x', object: 'chat.completion', created: 0, model: 'test',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }))
    })
    const result = await runSakuraChat({ apiKey: 'test-key', model: 'test-model', messages: [{ role: 'user', content: 'hi' }], baseURL: `http://127.0.0.1:${port}/v1` })
    expect(result.content).toBe('ok')
  })
})

// ── roadmap #21: system が捨てられるモデルへの畳み込み（2026-09-04 実測で確定）──────────
// llm-jp はサービス側テンプレートが system の本文を捨てる（「にゃテスト」＋対の user ロール検証）。
// 送信の一元の通り道（runSakuraChat / runSakuraStream）で、サーバへ**実際に届く** messages が
// 畳み込まれていることを、本物の http サーバが受け取った body で確かめる。
describe('runSakuraChat: system が捨てられるモデルでは user へ畳み込んで送る（#21）', () => {
  const okResponse = JSON.stringify({
    id: 'x', object: 'chat.completion', created: 0, model: 'test',
    choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  })
  const capture = (received: any[]) => (req: http.IncomingMessage, res: http.ServerResponse) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      try { received.push(JSON.parse(body)) } catch { /* 検証側の expect で気づける */ }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(okResponse)
    })
  }

  it('llm-jp: サーバに届く messages に system が無く、先頭が「user（指示）→ assistant（了解）」になる', async () => {
    const received: any[] = []
    const port = await listen(capture(received))
    await runSakuraChat({
      apiKey: 'test-key', model: 'llm-jp-3.1-8x13b-instruct4', baseURL: `http://127.0.0.1:${port}/v1`,
      messages: [{ role: 'system', content: '境界ガードの指示' }, { role: 'user', content: 'こんにちは' }],
    })
    const msgs = received[0]?.messages
    expect(msgs.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(msgs[0].content).toContain('境界ガードの指示')
    expect(msgs[0].content).toContain('Koto からの実行指示')
    expect(msgs[2].content).toBe('こんにちは')
  })

  it('対照: 他のモデルでは messages がそのまま届く（system が残る）', async () => {
    const received: any[] = []
    const port = await listen(capture(received))
    await runSakuraChat({
      apiKey: 'test-key', model: 'gpt-oss-120b', baseURL: `http://127.0.0.1:${port}/v1`,
      messages: [{ role: 'system', content: '境界ガードの指示' }, { role: 'user', content: 'こんにちは' }],
    })
    const msgs = received[0]?.messages
    expect(msgs.map((m: any) => m.role)).toEqual(['system', 'user'])
    expect(msgs[0].content).toBe('境界ガードの指示')
  })
})

// P-235b・R3-1: SDK の自動の再試行は最後の試みの失敗だけを投げる。1回目が届いたあとで切れ、2回目が
// 「つながらなかった」（ECONNREFUSED）で終わっても、届いたかもしれない印（mayHaveReached）が付くこと。
describe('runSakuraChat: 再試行をまたいで「届いたかもしれない」を覚える', () => {
  const req = (port: number) => ({ apiKey: 'k', model: 'm', messages: [{ role: 'user', content: 'x' }], baseURL: `http://127.0.0.1:${port}/v1`, timeoutMs: 2000 })

  it('1回目は要求を受けてから切断し、再試行は接続を断られる → 印が付く', async () => {
    const port = await listen((rq, res) => {
      rq.resume()
      rq.on('end', () => { server?.close(); rq.socket.destroy() })
      void res
    })
    const err: any = await runSakuraChat(req(port)).then(() => null, e => e)
    expect(err).toBeTruthy()
    expect(err.mayHaveReached).toBe(true)
  })

  it('1回目は届いて 500 が返り、再試行は接続を断られる → 印が付く（応答が返った試みも覚える）', async () => {
    const port = await listen((rq, res) => {
      rq.resume()
      rq.on('end', () => {
        server?.close()
        res.writeHead(500, { 'content-type': 'application/json', connection: 'close' })
        res.end(JSON.stringify({ error: { message: 'boom' } }))
      })
    })
    const err: any = await runSakuraChat(req(port)).then(() => null, e => e)
    expect(err).toBeTruthy()
    expect(err.mayHaveReached).toBe(true)
  })

  it('対照: 最初から閉じたポート（どの試みも届かない）には印が付かない', async () => {
    const port = await listen(() => {})
    server?.close(); server = null
    await new Promise(r => setTimeout(r, 50))
    const err: any = await runSakuraChat(req(port)).then(() => null, e => e)
    expect(err).toBeTruthy()
    expect(err.mayHaveReached).toBeUndefined()
  })
})

// 見直しの F1（2026-12-15）: さくらの client を作るのは sakuraClient の1か所だけ。
// runSakuraChat の包み（trackedClient）が別に new OpenAI すると、sakuraClient に足した設定（ヘッダ・時間など）が
// runSakuraChat にだけ効かない双子になる（写しで defaultHeaders を足す変異で確かめた）。
describe('さくらの client を作るのは sakuraClient の1か所', () => {
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => {
    const p = path.join(dir, d.name)
    return d.isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(d.name) ? [p] : []
  })
  it('コメントでない `new OpenAI(` は src 全体で engine.ts の sakuraClient の1行だけ', () => {
    const hits = walk(path.join(__dirname, '..', 'src')).flatMap(f => fs.readFileSync(f, 'utf8').split('\n')
      .map((line, i) => ({ f: path.relative(path.join(__dirname, '..'), f), i: i + 1, line }))
      .filter(x => x.line.includes('new OpenAI(') && !/^\s*(\/\/|\*)/.test(x.line)))
    expect(hits.map(h => h.f)).toEqual([path.join('src', 'main', 'sakura', 'engine.ts')])
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'sakura', 'engine.ts'), 'utf8')
    expect(src).toContain('export function sakuraClient(apiKey: string, baseURL: string = SAKURA_BASE_URL, opts?: { fetch?: unknown }) {\n  return new OpenAI(')
    expect(src).toContain('const client = sakuraClient(apiKey, baseURL, { fetch: wrapped })')
  })
})
