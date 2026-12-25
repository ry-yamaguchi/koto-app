// bodies.mjs — 送る本文を、Koto の実物のコードを走らせて作る。
// 実物の runSakuraChat / runSakuraStream が 127.0.0.1 の受け口へ送った JSON を受け取って本文にする。
// 受け口の宛先は必ず渡す（省くと実物の既定＝本物の宛先になる）。
import { createRequire } from 'node:module'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { SAMPLE_DIR, SAMPLE_FILES, SAMPLE_OLD, SAMPLE_SUMMARY_REPLY, SAMPLE_HISTORY, SAMPLE_REQUEST } from './samples.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DUMMY_KEY = 'dummy-key-for-body'

/** src の実物を束ねて読み込む。束ねの出力は一時フォルダに置き、読み込んだら消す。 */
export async function loadSource(entry = path.join(HERE, 'entry.ts')) {
  const esbuild = createRequire(import.meta.url)('esbuild')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-measure-build-'))
  try {
    const outfile = path.join(tmp, 'bundle.mjs')
    await esbuild.build({
      entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent',
      banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    })
    return await import(pathToFileURL(outfile).href)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

/** 受け口を立てて run を走らせ、届いた本文（最後の1件）を返す。 */
async function capture(run) {
  let got = null
  const server = http.createServer((req, res) => {
    const parts = []
    req.on('data', (d) => parts.push(d))
    req.on('end', () => {
      got = JSON.parse(Buffer.concat(parts).toString('utf-8'))
      if (got.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.end('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }))
      }
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    await run(`http://127.0.0.1:${server.address().port}/v1`)
  } finally {
    server.closeAllConnections()
    server.close()
  }
  if (!got) throw new Error('本文を受け取れませんでした')
  return got
}

const streamTo = (src, req) => capture((baseURL) => src.runSakuraStream(
  { apiKey: DUMMY_KEY, model: req.model, messages: req.messages, maxTokens: req.maxTokens, tools: req.tools, lightThinking: req.lightThinking, baseURL },
  { onDelta() {}, onReasoning() {}, onAbortReady() {} },
))

/**
 * 実物が付けた考える量の指定（reasoning_effort）は、本文から外して koto の側に控える。
 * 「指定なし」の回に混ざらないようにするため。指定を付ける回は requests.mjs が測りの表の値を付ける。
 */
function separateEffort(body, maxTokens) {
  const { reasoning_effort, ...plain } = body
  return { body: plain, koto: { max_tokens: maxTokens, ...(reasoning_effort ? { reasoning_effort } : {}) } }
}

/** buildProjectContext は画面の口でファイルを読むので、見本を返す口を一時的に置く。 */
async function projectContext(src) {
  const before = globalThis.window
  const rel = (p) => String(p).slice(SAMPLE_DIR.length + 1)
  globalThis.window = { electronAPI: { fs: {
    readFile: async (p) => { const t = SAMPLE_FILES[rel(p)]; if (t == null) throw new Error('ENOENT'); return t },
    projectFiles: async () => Object.keys(SAMPLE_FILES).filter((f) => !f.startsWith('.')),
    exists: async () => false,
  } } }
  try {
    return await src.buildProjectContext(SAMPLE_DIR)
  } finally {
    if (before === undefined) delete globalThis.window
    else globalThis.window = before
  }
}

/** あいさつ: 実物の runGreeting が chatStream へ渡した要求を、実物の runSakuraStream で送る。 */
async function greetBody(src, model, ctx) {
  let req = null
  await src.runGreeting(
    { apiKey: DUMMY_KEY, model, projectContext: ctx, dir: SAMPLE_DIR },
    {
      checkBeforeRequest: () => ({ allowed: true }),
      chatStream: async (r, onDelta) => { req = r; onDelta('こんにちは'); return { usage: null } },
      recordUsage() {}, estimateTokens: src.estimateTokens, applyOpToDir() {}, setLoading() {}, setAbort() {}, warn() {},
    },
  )
  return separateEffort(await streamTo(src, req), req.maxTokens)
}

/** 1回まとめたあとの会話（覆われた発言・Koto が残すまとめ・その後のやり取り）。 */
export function sampleConversation(src) {
  const summary = { upTo: SAMPLE_OLD.length, mark: src.markOf(SAMPLE_OLD.at(-1)) }
  return [...SAMPLE_OLD, { role: 'assistant', content: src.acceptSummary(SAMPLE_SUMMARY_REPLY), summary }, ...SAMPLE_HISTORY]
}

/** まとめ（手動の【まとめる】）: 実物の planManualCompact → compactMessagesOf → compactCall → runSakuraChat。 */
async function summaryBody(src, model) {
  const history = sampleConversation(src)
  const plan = src.planManualCompact(history)
  if (!plan) throw new Error('見本の会話がまとめの対象になりません')
  let req = null
  const ports = {
    h: src.helpers,
    usage: { check: () => ({ allowed: true }), record() {}, estimate: src.estimateTokens },
    chatOnce: async (r) => { req = r; return { content: '', usage: null } },
  }
  const spec = { apiKey: DUMMY_KEY, model }
  if (await src.compactRefusal(spec, ports)) throw new Error('まとめを断られました')
  await src.compactCall(spec, ports, plan, src.compactMessagesOf(ports, history, plan))
  return separateEffort(await capture((baseURL) => src.runSakuraChat({ ...req, baseURL })), req.maxTokens)
}

/** IDE の1周: 実物の runEngineTurn を偽の ports で走らせ、chatStream へ渡った要求を返す。 */
async function engineRequests(src, model, ctx, now, replies) {
  const requests = []
  const ports = {
    h: src.helpers,
    emit() {},
    chatStream: async (req, onDelta) => {
      requests.push({ ...req, messages: structuredClone(req.messages) })
      const reply = replies[requests.length - 1] ?? { text: 'わかりました。' }
      if (reply.text) onDelta(reply.text)
      return { usage: null, toolCalls: reply.toolCalls ?? null }
    },
    chatOnce: async () => ({ content: '', usage: null }),
    getHistory: () => [],
    // ChatPanel の buildSystemPrompt と同じ並び（開いているファイル・標準指示は無し）
    buildSystemPrompt: () => src.nowContext(now) + '\n\n' + src.IDE_CONTEXT + (ctx ? '\n\n' + ctx : '') + src.ragStatusContext(false),
    // 結果の形（先頭の「ファイル: <名前>」の行）も実物のまま。読む中身だけが見本
    executeTool: (name, argsJson) => src.executeToolCore(name, argsJson, { writeRoot: SAMPLE_DIR }, { readFileInProject: async (_root, rel) => SAMPLE_FILES[rel] }),
    getSearchConfig: async () => null,
    fetchPagesBlock: async () => '',
    autoSearchBlock: async () => '',
    notifyActivity() {},
    setAbort() {},
    usage: { check: () => ({ allowed: true }), record() {}, estimate: src.estimateTokens },
    toolSupport: {
      shouldSendTools: (m) => src.shouldSendTools({}, m),
      isKnownToolCapable: () => false,
      record() {},
    },
    vision: { shouldTryDirect: () => true, record() {}, defaultModel: () => model },
    compactWarnOnce: () => false,
    compactFailures: { blocked: () => false, failed() {} },
    writeWatch: { finish: async () => null },
  }
  await src.runEngineTurn({
    rawText: SAMPLE_REQUEST, images: [], assetBlock: '', apiKey: DUMMY_KEY, model, models: [{ id: model }],
    maxRounds: 25, toolsProjectDir: SAMPLE_DIR, convDir: SAMPLE_DIR, errorPrefix: '', twoStageVision: true,
    routedModel: null, hasRag: false, turnOpts: {}, snapshotId: 'measure', snapshotLabel: SAMPLE_REQUEST,
  }, ports)
  return requests
}

/** 本文を作る口。呼ぶたびに { body, koto } を返す。 */
export async function createBodies(src, now = new Date()) {
  const ctx = await projectContext(src)
  return {
    greet: (model) => greetBody(src, model, ctx),
    summary: (model) => summaryBody(src, model),
    /** IDE の1通目（ツールを送らないモデル向け） */
    ide: async (model) => {
      const [req] = await engineRequests(src, model, ctx, now, [])
      if (req.tools) throw new Error(`${model} にツールが付きました`)
      return { body: await streamTo(src, req), koto: { max_tokens: req.maxTokens } }
    },
    /** ツールの2周目（1周目は偽の返事で read_file を呼ばせる。実際には送らない） */
    toolRound: async (model) => {
      const call = { id: 'call_measure_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"index.html"}' } }
      const requests = await engineRequests(src, model, ctx, now, [{ toolCalls: [call] }])
      if (requests.length !== 2) throw new Error(`ツールの2周目を作れません（要求 ${requests.length} 回）`)
      return { body: await streamTo(src, requests[1]), koto: { max_tokens: requests[1].maxTokens } }
    },
    /** 打ち切りの確かめ用の短い依頼（送る形は実物の runSakuraStream） */
    plain: async (model, prompt, maxTokens) => ({
      body: await streamTo(src, { model, messages: [{ role: 'user', content: prompt }], maxTokens }),
      koto: { max_tokens: null },
    }),
    /** 同じ依頼の非ストリーム（実物の runSakuraChat） */
    plainChat: async (model, prompt, maxTokens) => ({
      body: await capture((baseURL) => src.runSakuraChat({ apiKey: DUMMY_KEY, model, messages: [{ role: 'user', content: prompt }], maxTokens, baseURL })),
      koto: { max_tokens: null },
    }),
  }
}

/** 見積りに使う文字列（本文の発言とツールの定義）。 */
export function textOfBody(body) {
  return body.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')) + (m.tool_calls ? JSON.stringify(m.tool_calls) : '')).join('\n')
    + (body.tools ? JSON.stringify(body.tools) : '')
}
