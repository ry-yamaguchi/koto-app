// send.mjs — 要求を送る・ストリームを読む・守り（宛先・回数の上限・429・キーの点検）。
// fetch を使わず node:http で送る: fetch は応答まで5分で切れる（打ち切りの確かめに当たる）うえ、
// HTTP 421 を数えずに送り直す。ここは転送を追わない（3xx は失敗）。
import http from 'node:http'
import https from 'node:https'

export const REAL_BASE = 'https://api.ai.sakura.ad.jp/v1'

/** 宛先を決める。MEASURE_BASE は http://127.0.0.1:<port>/v1 の形だけ。違えば null。 */
export function resolveBase(env) {
  const raw = env.MEASURE_BASE
  if (raw === undefined) return { base: REAL_BASE, test: false }
  const m = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/v1$/.exec(raw)
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 65535) return null
  return { base: raw, test: true }
}

/** 時間と間隔。差し替えは試し（MEASURE_BASE）のときだけ。 */
export function timingsOf(env, test) {
  const num = (name, fallback) => {
    const v = test ? Number(env[name] ?? NaN) : NaN
    return Number.isFinite(v) && v >= 0 ? v : fallback
  }
  return {
    timeoutMs: num('MEASURE_TIMEOUT_MS', 420_000), // 打ち切り（約5分）より長くする
    secondMs: num('MEASURE_SECOND_MS', 1000) || 1000, // 「1秒」の長さ
    gapMs: num('MEASURE_GAP_MS', 2000),
    netWaitMs: num('MEASURE_NET_WAIT_MS', 60_000),
    netRetryMs: num('MEASURE_NET_RETRY_MS', 2000),
    netResumeMs: num('MEASURE_NET_RESUME_MS', 180_000), // 途中で切れた回線が戻るのを待つ長さ
  }
}

/** つなぐ段で出たら、さくらに届いていないと分かる errno。 */
const NOT_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'ETIMEDOUT'])
const CONNECTING = new Set(['connect', 'getaddrinfo'])
const failureCodes = (e) => [e, ...(e?.errors ?? [])].map((x) => x?.code).filter(Boolean)

/** 届いていないと言えるのは、つなぐ段の失敗だけ。つながったあと（read・write）の同じ errno は含めない。 */
function isNotSent(failure) {
  const list = failure?.errors?.length ? failure.errors : failure ? [failure] : []
  return list.length > 0 && list.every((x) => CONNECTING.has(x.syscall) && NOT_SENT.has(x.code))
}

/** 429 のあと続けて送り直すときの待ち（秒）。混雑は数分続くので、だんだん長くする。 */
export const RETRY_WAITS = [20, 60, 120, 120]

/** n 回目の送り直しの前に待つ秒数。Retry-After（秒・120 まで）が長ければそちら。短くても縮めない。 */
export function retryWaitSeconds(header, n = 1) {
  const v = typeof header === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(header) ? Number(header) : 0
  return Math.max(RETRY_WAITS[Math.min(n, RETRY_WAITS.length) - 1], Math.min(v, 120))
}

/** 届いていないと分かる失敗のあと、同じ要求を送り直す回数の上限。 */
const RECONNECTS = 3

export class StopError extends Error {
  constructor(reason) { super(reason); this.reason = reason } // 'key' | 'limit'
}

/** 待つ。signal が止まれば、そこで切り上げる。 */
export const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) return resolve()
  const end = () => { clearTimeout(timer); signal?.removeEventListener('abort', end); resolve() }
  const timer = setTimeout(end, ms)
  signal?.addEventListener('abort', end)
})

/** 1本の HTTP 要求。届いた分は onData へ。返り値は必ず resolve する（失敗は failure に入る）。 */
export function rawRequest(url, { method = 'GET', headers = {}, body, timeoutMs, onData, signal }) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https:') ? https : http
    const out = { status: null, headers: {}, raw: '', failure: null }
    const decoder = new TextDecoder()
    let done = false
    let req = null
    const finish = (failure) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (failure) out.failure = failure
      const tail = decoder.decode()
      if (tail) { out.raw += tail; onData?.(tail) }
      resolve(out)
    }
    const partOf = (e) => ({ code: e?.code ?? null, syscall: e?.syscall ?? null })
    const fail = (e) => finish({
      name: e?.name ?? 'Error', ...partOf(e), codes: failureCodes(e), errors: e?.errors?.map(partOf), message: String(e?.message ?? e),
    })
    const abort = () => { finish({ name: 'AbortError', code: null, codes: [], message: '中止' }); req?.destroy() }
    const timer = setTimeout(() => { finish({ name: 'TimeoutError', code: null, codes: [], message: '時間切れ' }); req?.destroy() }, timeoutMs)
    signal?.addEventListener('abort', abort)
    try {
      // node:http は User-Agent を付けない。無い要求を断る入口があるので、fetch と同じ値を付ける
      req = lib.request(url, { method, headers: { Accept: '*/*', 'User-Agent': 'node', ...headers }, agent: false }, (res) => {
        out.status = res.statusCode
        out.headers = res.headers
        res.on('data', (d) => {
          const s = decoder.decode(d, { stream: true })
          out.raw += s
          onData?.(s)
        })
        res.on('end', () => finish(res.statusCode >= 300 && res.statusCode < 400 ? { name: 'RedirectError', code: null, codes: [], message: '転送は追わない' } : null))
        res.on('error', fail)
        res.on('aborted', () => fail({ name: 'AbortedError', code: 'ECONNRESET', message: '返事の途中で接続が切れた' }))
      })
      req.on('error', fail)
      req.end(body)
    } catch (e) {
      fail(e)
    }
  })
}

const MARKS = ['<think>', '</think>', 'assistantfinal', '<|channel|>', '<|message|>', '<|start|>', '<|end|>', '<|tool_calls', 'functions.']
export const marksOf = (text) => MARKS.filter((m) => String(text ?? '').includes(m))

/** SSE を読む。push はかけらを受け取る（行の途中で切れていてよい）。 */
export function createSseReader(onFirst = {}) {
  let buf = ''
  const s = {
    content: '', reasoningContent: '', reasoningPlain: '', toolName: '', toolArgs: '', finish_reason: null, stop_reason: null,
    usage: null, done: false, streamError: null, deltaShapes: {}, sawContentKey: false, sawNullContent: false, lines: [],
    textChunks: 0, // 本文か考えの文が入っていたかけらの数
  }
  const line = (text) => {
    const t = text.replace(/\r$/, '')
    if (!t.trim()) return
    onFirst.chunk?.()
    s.lines.push(t)
    if (!t.startsWith('data:')) return
    const data = t.slice(5).trim()
    if (data === '[DONE]') { s.done = true; return }
    let j
    try { j = JSON.parse(data) } catch { s.deltaShapes['読めない行'] = (s.deltaShapes['読めない行'] ?? 0) + 1; return }
    if (j.error) s.streamError = { name: j.error.type ?? j.error.name ?? null, code: j.error.code ?? null, message: String(j.error.message ?? '') }
    if (j.usage) s.usage = j.usage
    const c = j.choices?.[0]
    const shape = c ? Object.keys(c.delta ?? {}).sort().join('+') || '空' : j.error ? 'error' : j.usage ? 'usageのみ' : 'choicesなし'
    s.deltaShapes[shape] = (s.deltaShapes[shape] ?? 0) + 1
    if (!c) return
    if (c.finish_reason) s.finish_reason = c.finish_reason
    const stop = c.stop_reason ?? j.stop_reason
    if (stop !== undefined && stop !== null) s.stop_reason = stop
    const d = c.delta ?? {}
    if ('content' in d) { s.sawContentKey = true; if (d.content === null) s.sawNullContent = true }
    if ([d.content, d.reasoning_content, d.reasoning].some((v) => typeof v === 'string' && v)) s.textChunks++
    if (typeof d.content === 'string' && d.content) { s.content += d.content; onFirst.char?.() }
    for (const [key, to] of [['reasoning_content', 'reasoningContent'], ['reasoning', 'reasoningPlain']]) {
      if (typeof d[key] === 'string' && d[key]) { s[to] += d[key]; onFirst.char?.() }
    }
    for (const tc of d.tool_calls ?? []) {
      s.toolName += tc?.function?.name ?? ''
      s.toolArgs += tc?.function?.arguments ?? ''
    }
  }
  return {
    push(chunk) {
      buf += chunk
      let i
      while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1) }
    },
    end() { if (buf) { line(buf); buf = '' } return s },
  }
}

export const reasoningFieldOf = (rc, plain) => (rc && plain ? 'both' : rc ? 'reasoning_content' : plain ? 'reasoning' : 'none')
export const contentStateOf = (has, value) => (!has ? '欄なし' : value === null ? 'null' : value === '' ? '空文字' : '本文あり')

const clipLine = (l) => (l.length > 500 ? l.slice(0, 500) + '…' : l)

/** 非ストリーミングの返事を読む。 */
function readJson(raw) {
  let j
  try { j = JSON.parse(raw) } catch { return null }
  const choice = j.choices?.[0]
  const m = choice?.message ?? {}
  const rc = typeof m.reasoning_content === 'string' ? m.reasoning_content : ''
  const plain = typeof m.reasoning === 'string' ? m.reasoning : ''
  return {
    message: m,
    content: typeof m.content === 'string' ? m.content : '',
    contentState: contentStateOf('content' in m, m.content ?? null),
    reasoningContent: rc, reasoningPlain: plain,
    finish_reason: choice?.finish_reason ?? null,
    stop_reason: choice?.stop_reason ?? j.stop_reason ?? null,
    usage: j.usage ?? null,
    responseShape: { top: Object.keys(j), choice: Object.keys(choice ?? {}), message: Object.keys(m) },
  }
}

/**
 * 送る口。要求はすべてここを通り、問いごとの上限と全体の上限の両方で数える。
 * 問いごとの上限は予定の要求、全体の上限は 429 の送り直しも含めて数える。
 */
export function createSender({ base, key, caps, total, timings, wait = sleep, request = rawRequest }) {
  const inflight = new Set()
  const planned = {}
  const sent = {}
  let count = 0
  const holdsKey = (...texts) => texts.some((t) => String(t ?? '').includes(key))
  const guard = (...texts) => { if (holdsKey(...texts)) throw new StopError('key') }

  function take(question, resend) {
    if (count >= total) throw new StopError('limit')
    if (!resend) {
      if ((planned[question] ?? 0) >= (caps[question] ?? 0)) throw new StopError('limit')
      planned[question] = (planned[question] ?? 0) + 1
    }
    sent[question] = (sent[question] ?? 0) + 1
    count++
  }

  async function attempt(question, pathname, body, resend, tag) {
    take(question, resend)
    const startedAt = new Date().toISOString()
    const t0 = performance.now()
    const since = () => Math.round(((performance.now() - t0) / timings.secondMs) * 1000) / 1000
    const marks = { firstChunkSeconds: null, firstCharSeconds: null }
    const reader = createSseReader({
      chunk: () => { marks.firstChunkSeconds ??= since() },
      char: () => { marks.firstCharSeconds ??= since() },
    })
    const stream = body?.stream === true
    const payload = body ? JSON.stringify(body) : undefined
    const mark = { tag }
    inflight.add(mark)
    const res = await request(`${base}${pathname}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${key}`,
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
      },
      body: payload,
      timeoutMs: timings.timeoutMs,
      onData: stream ? (s) => reader.push(s) : undefined,
    }).finally(() => inflight.delete(mark))
    const seconds = since()
    guard(JSON.stringify(res.headers), res.raw, res.failure?.message)
    const r = {
      startedAt, status: res.status, headers: res.headers, seconds, ...marks, raw: res.raw,
      requestId: res.headers['x-request-id'] ?? null,
      failure: res.failure ? { name: res.failure.name, code: res.failure.code, syscall: res.failure.syscall ?? null, message: res.failure.message } : null,
      notSent: res.status == null && isNotSent(res.failure),
      errorBody: null, errorMessage: null, finish_reason: null, stop_reason: null, usage: null,
      content: '', reasoning: '', reasoningField: 'none', contentState: '欄なし', marks: [],
    }
    if (res.status !== 200) {
      r.errorBody = res.raw.slice(0, 2000)
      let msg = null
      try { msg = JSON.parse(res.raw)?.error?.message } catch { /* JSON でない本文はそのまま */ }
      r.errorMessage = typeof msg === 'string' ? msg : res.raw.slice(0, 2000)
      guard(r.errorMessage)
      return r
    }
    if (stream) {
      const s = reader.end()
      Object.assign(r, {
        finish_reason: s.finish_reason, stop_reason: s.stop_reason, usage: s.usage, content: s.content,
        contentState: s.content ? '本文あり' : s.sawNullContent ? 'null' : s.sawContentKey ? '空文字' : '欄なし',
        reasoning: s.reasoningContent || s.reasoningPlain,
        reasoningField: reasoningFieldOf(s.reasoningContent, s.reasoningPlain),
        reasoningPlainText: s.reasoningContent && s.reasoningPlain ? s.reasoningPlain : undefined,
        deltaShapes: s.deltaShapes, textChunks: s.textChunks, done: s.done, streamError: s.streamError, toolName: s.toolName, toolArgs: s.toolArgs,
        head: s.lines.slice(0, 3).map(clipLine), tail: s.lines.slice(-8).map(clipLine),
      })
      // かけらに分かれて届いたキーは、組み立てたあとの文で見る
      guard(s.content, s.reasoningContent, s.reasoningPlain, s.toolName, s.toolArgs, s.streamError?.message)
    } else {
      const j = readJson(res.raw)
      if (!j) {
        // 切断や時間切れが先に分かっていれば、その原因を残す。届いた分も残す
        r.failure ??= { name: 'SyntaxError', code: null, message: '返事が JSON でない' }
        r.errorBody = res.raw.slice(0, 2000)
      }
      else {
        const { message, reasoningContent, reasoningPlain, ...rest } = j
        Object.assign(r, rest, { message, reasoning: reasoningContent || reasoningPlain, reasoningField: reasoningFieldOf(reasoningContent, reasoningPlain) })
        guard(JSON.stringify(j))
      }
    }
    r.marks = marksOf(r.content)
    return r
  }

  /** 届いていないと分かった1回を、数から戻す。 */
  function untake(question, resend) {
    if (!resend) planned[question]--
    if (--sent[question] === 0) delete sent[question]
    count--
  }

  return {
    guard,
    sent: () => ({ ...sent }),
    total: () => count,
    /** いま返事を待っている要求の tag。 */
    pending: () => [...inflight].map((m) => m.tag),
    /**
     * 1件の要求を送る。自動のやり直しは、429 と、届いていないと分かる失敗（reconnect が真を返したとき）だけ。
     * budget はモデルの列が持つ 429 の送り直しの枠。from は前に試した回数（列の最後に回した要求は1回だけ送る）。
     * onAttempt は試みごとに呼ぶ（記録用）。返り値は最後の試みで、429 で終えるときは next が
     * 'defer'（列の最後でもう1回）・'exhausted'（列の枠が無い）・null（測れなかった）。
     * signal が止まれば待ちを切り上げてもう送らない。1回も送らなかったら null。
     */
    async send(question, pathname, body, onAttempt = () => {}, { budget = { left: Infinity }, from = 0, onWait = () => {}, reconnect = null, signal, tag } = {}) {
      let resend = from > 0
      let retries = 0
      let reconnects = 0
      let last = null
      for (let n = from + 1; ; n++) {
        if (signal?.aborted) return last
        const r = await attempt(question, pathname, body, resend, tag)
        r.attempt = n
        last = r
        if (r.notSent) {
          // 届いていないので、記録を書く前に数から戻す
          untake(question, resend)
          onAttempt(r)
          if (!reconnect || reconnects >= RECONNECTS || signal?.aborted || !(await reconnect())) return r
          reconnects++
          continue
        }
        if (r.status !== 429) { onAttempt(r); return r }
        r.rateHeaders = Object.fromEntries(Object.entries(r.headers).filter(([k]) => k === 'retry-after' || k.includes('ratelimit')))
        const again = from === 0 && retries < RETRY_WAITS.length && budget.left > 0
        r.waitSeconds = again ? retryWaitSeconds(r.headers['retry-after'], retries + 1) : null
        r.gaveUp = !again
        r.next = again ? undefined : budget.left <= 0 ? 'exhausted' : from === 0 ? 'defer' : null
        onAttempt(r)
        if (!again || signal?.aborted) return r
        budget.left--
        retries++
        resend = true
        onWait(r.waitSeconds)
        await wait(r.waitSeconds * timings.secondMs, signal)
      }
    },
  }
}

/** 回線の確かめ（キーを送らずに入口へ HEAD）。つながれば null、だめなら理由。 */
export async function checkNet(base, timings, say = () => {}, signal) {
  const url = new URL('/', base).href
  const end = performance.now() + timings.netWaitMs
  for (let told = false; ;) {
    const r = await rawRequest(url, { method: 'HEAD', timeoutMs: 10_000, signal })
    if (signal?.aborted) return '中止'
    if (r.status != null) return null
    if (performance.now() >= end) return r.failure?.codes?.[0] ?? r.failure?.name ?? '不明'
    if (!told) { say('さくらにつながるのを待っています（最長1分）…'); told = true }
    await sleep(timings.netRetryMs, signal)
  }
}
