// scripts/measure-models の列の流れ（待ち・止め方・数・測れなかった側）。小さな要求の表と偽の口で流し、通信しない。
import { describe, it, expect } from 'vitest'
import { runLanes, KEY_TEXT } from '../scripts/lib/measure/run.mjs'
import { isMeasured } from '../scripts/lib/measure/resume.mjs'
import { createSender, rawRequest, retryWaitSeconds, sleep, timingsOf, checkNet } from '../scripts/lib/measure/send.mjs'

const timings = timingsOf({ MEASURE_SECOND_MS: '1', MEASURE_GAP_MS: '0', MEASURE_NET_RETRY_MS: '0' }, true)
const job = (model: string, n = 1, extra: object = {}) => ({ id: `length/${model}/stream/${n}`, question: 'length', model, variant: 'stream', n, when: null, ...extra })
const fns = {
  questionLabel: (q: string) => q, modelLabel: (m: string) => m, estimateTokens: () => 1, retryWaitSeconds,
  isContextLimitError: () => false, safeMaxTokens: () => null,
}

type Answer = { status?: number; headers?: Record<string, string>; code?: string; syscall?: string; delay?: number }
/** 送る口の代わり。answer はモデルと何回目かで返事を決める。 */
function fakeRequest(answer: (model: string, n: number) => Answer) {
  const calls: { model: string; at: number }[] = []
  const request = async (_url: string, o: any) => {
    const model = JSON.parse(o.body).model
    calls.push({ model, at: performance.now() })
    const a = answer(model, calls.filter((c) => c.model === model).length)
    if (a.delay) await sleep(a.delay)
    const failure = a.code ? { name: 'Error', code: a.code, syscall: a.syscall ?? null, codes: [a.code], message: a.code } : null
    return { status: a.code ? null : a.status ?? 200, headers: a.headers ?? {}, raw: '{"choices":[{"message":{"content":"a"}}]}', failure }
  }
  return { calls, request }
}

async function run(jobs: ReturnType<typeof job>[], answer: (model: string, n: number) => Answer, o: { time?: object; reconnect?: any } = {}) {
  const fake = fakeRequest(answer)
  const t = { ...timings, ...o.time }
  const caps = { length: jobs.length, context: jobs.length }
  const sender = createSender({ base: 'http://127.0.0.1:9/v1', key: 'fake-key', caps, total: jobs.length + 60, timings: t, request: fake.request as any })
  const meta: any = { skipped: [] }
  const said: string[] = []
  const records: any[] = []
  const prepared = new Map(jobs.map((j) => [j.id, { body: { model: j.model }, changes: { max_tokens: { koto: 1, sent: 1 } } }]))
  const started = performance.now()
  const result = await runLanes({
    jobs, prepared, fns, sender, meta, timings: t, say: (s: string) => said.push(s), reconnect: o.reconnect,
    writer: { add: (r: any) => records.push(r), meta() {} },
  } as any)
  const count = (m: string) => fake.calls.filter((c) => c.model === m).length
  return { result, meta, said, records, calls: fake.calls, count, sender, ms: performance.now() - started }
}

/** 1秒を1秒のままにする（待ちを切り上げなければ、時間切れになる長さ）。 */
const slow = { secondMs: 1000 }

describe('429 の待ち', () => {
  it('Retry-After が短くても、その回の待ちは縮めない。長ければ 120 まで従う', () => {
    expect([1, 2, 3, 4].map((n) => retryWaitSeconds('1', n))).toEqual([20, 60, 120, 120])
    expect([retryWaitSeconds('90', 1), retryWaitSeconds('999', 1), retryWaitSeconds(undefined, 2), retryWaitSeconds('1', Infinity)]).toEqual([90, 120, 60, 120])
  })

  it('列の最後に回した要求は 120 秒以上あけ、枠を1つ使う', async () => {
    const left: number[] = []
    const at: number[] = []
    const jobs = [job('m', 1), job('m', 2)]
    await runLanes({
      jobs, fns, timings: { ...timings, secondMs: 2 }, say() {}, meta: { skipped: [] } as any, writer: { add() {}, meta() {} },
      prepared: new Map(jobs.map((j) => [j.id, { body: {}, changes: { max_tokens: { koto: 1, sent: 1 } } }])),
      sender: {
        sent: () => ({}), total: () => 0,
        send: async (_q: any, _p: any, _b: any, _a: any, o: any) => {
          left.push(o.budget.left)
          at.push(performance.now())
          return left.length === 1 ? { status: 429, headers: { 'retry-after': '1' }, next: 'defer', attempt: 5 } : { status: 200, seconds: 1 }
        },
      },
    } as any)
    expect(left).toEqual([10, 10, 9])
    expect(at[2] - at[0]).toBeGreaterThanOrEqual(230) // 120秒 × 2ミリ秒
  })

  it('枠を使い切った列は、送った要求を「送らなかった」に入れず、測れなかった側に入れる', async () => {
    const jobs = [1, 2, 3, 4].map((n) => job('m', n))
    const r = await run(jobs, () => ({ status: 429 }))
    expect(r.count('m')).toBe(5 + 5 + 3)
    expect(r.meta.skipped.map((s: any) => s.n)).toEqual([4])
    expect(r.result).toMatchObject({ stop: null, lost: 4, crowded: true })
    expect(r.said.some((s) => s.startsWith('混雑のため待っています（20秒）'))).toBe(true)
  })

  it('後ろに回した要求を待つ間も「混雑のため待っています」と出す', async () => {
    const r = await run([job('m', 1)], (_m, n) => ({ status: n <= 5 ? 429 : 200 }))
    expect(r.said).toContain('混雑のため待っています・length・m')
    expect(r.result).toMatchObject({ stop: null, lost: 0 })
  })
})

describe('全部を止める・1列だけ終える', () => {
  it('401 なら、429 を待つ列はすぐ切り上げて、もう送らない。文はその場で1回', async () => {
    const r = await run([job('busy'), job('busy', 2), job('bad')], (m) => (m === 'bad' ? { status: 401, delay: 30 } : { status: 429 }), { time: slow })
    expect(r.ms).toBeLessThan(5000)
    expect(r.count('busy')).toBe(1)
    expect(r.said.filter((s) => s === KEY_TEXT)).toHaveLength(1)
    expect(r.meta.skipped.map((s: any) => [s.model, s.n])).toEqual([['busy', 2]])
    expect(r.result).toMatchObject({ stop: 'auth', lost: 2 })
  })

  it('間隔の待ちと、後ろに回した要求の待ちも切り上げる', async () => {
    const gap = await run([job('a'), job('a', 2), job('bad')], (m) => (m === 'bad' ? { status: 401, delay: 30 } : {}), { time: { gapMs: 20_000 } })
    expect([gap.count('a'), gap.ms < 5000]).toEqual([1, true])
    // 1回目で後ろに回る形（列の枠はあるが、送り直さない口）
    const jobs = [job('a'), job('bad')]
    const sent: string[] = []
    const started = performance.now()
    await runLanes({
      jobs, fns, timings: { ...timings, ...slow }, say() {}, meta: { skipped: [] } as any, writer: { add() {}, meta() {} },
      prepared: new Map(jobs.map((j) => [j.id, { body: { model: j.model }, changes: { max_tokens: { koto: 1, sent: 1 } } }])),
      sender: {
        sent: () => ({}), total: () => 0,
        send: async (_q: any, _p: any, body: any) => {
          sent.push(body.model)
          if (body.model === 'bad') { await sleep(30); return { status: 401 } }
          return { status: 429, headers: {}, next: 'defer', attempt: 5 }
        },
      },
    } as any)
    expect(sent).toEqual(['a', 'bad'])
    expect(performance.now() - started).toBeLessThan(5000)
  })

  it('403 はそのモデルの列だけを終える', async () => {
    const r = await run([job('no'), job('no', 2), job('ok'), job('ok', 2)], (m) => ({ status: m === 'no' ? 403 : 200 }))
    expect([r.count('no'), r.count('ok')]).toEqual([1, 2])
    expect(r.meta.skipped.map((s: any) => [s.model, s.reason])).toEqual([['no', 'このモデルは 403']])
    expect(r.result).toMatchObject({ stop: null, lost: 1 })
  })

  it('403 のあと、送らないと決まっている要求は測れなかった側に入れない。前提が測れていなければ入れる', async () => {
    const first = { ...job('p'), id: 'context/p/first/1', question: 'context', variant: 'first' }
    const retry = { ...job('p'), id: 'context/p/retry/1', question: 'context', variant: 'retry', when: 'contextRetry' }
    const denied = await run([first, retry] as any, () => ({ status: 403 }))
    expect(denied.result).toMatchObject({ stop: null, lost: 0 })
    expect(denied.meta.skipped.map((s: any) => s.reason)).toEqual(['1回目が縮めて送り直せる 400 ではなかった'])
    const both = await run([job('p'), first, retry] as any, () => ({ status: 403 }))
    expect(both.result.lost).toBe(2)
    expect(both.meta.skipped.map((s: any) => s.reason)).toEqual(['このモデルは 403', 'このモデルは 403'])
  })
})

describe('届いていないかの判断', () => {
  const net = (code: string, syscall: string) => async () => {
    let waits = 0
    const r = await run([job('m')], (_m, n) => (n === 1 ? { code, syscall } : {}), { reconnect: async () => { waits++; return true } })
    return { waits, calls: r.count('m'), total: r.sender.total() }
  }

  it('つなぐ段の失敗だけを待って送り直し、届かなかった回は数えない', async () => {
    for (const [code, syscall] of [['ETIMEDOUT', 'connect'], ['ENETDOWN', 'connect'], ['ENOTFOUND', 'getaddrinfo']]) {
      expect(await net(code, syscall)(), `${syscall} ${code}`).toEqual({ waits: 1, calls: 2, total: 1 })
    }
  })

  it('つながったあとの失敗は送り直さず、数に残す', async () => {
    for (const [code, syscall] of [['ENETDOWN', 'read'], ['ETIMEDOUT', 'read'], ['EHOSTUNREACH', 'write']]) {
      expect(await net(code, syscall)(), `${syscall} ${code}`).toEqual({ waits: 0, calls: 1, total: 1 })
    }
  })

  it('本物の接続拒否は syscall を残し、まとめて届く失敗は全部がつなぐ段のときだけ', async () => {
    const res = await rawRequest('http://127.0.0.1:1/v1', { timeoutMs: 5000 })
    expect(res.failure).toMatchObject({ code: 'ECONNREFUSED', syscall: 'connect' })
    for (const [second, total] of [['connect', 0], ['read', 1]] as const) {
      const failure = { name: 'AggregateError', code: 'ECONNREFUSED', codes: ['ECONNREFUSED'], errors: [{ code: 'ECONNREFUSED', syscall: 'connect' }, { code: 'ENETDOWN', syscall: second }], message: 'x' }
      const s = createSender({ base: 'x', key: 'fake-key', caps: { a: 1 }, total: 1, timings, request: (async () => ({ status: null, headers: {}, raw: '', failure })) as any })
      await s.send('a', '/x', {})
      expect(s.total(), second).toBe(total)
    }
  })

  it('戻らなかった回も、数には入れない', async () => {
    const r = await run([job('m')], () => ({ code: 'ECONNREFUSED', syscall: 'connect' }), { reconnect: async () => false })
    expect([r.result.stop, r.sender.total(), r.sender.sent(), r.meta.total, r.records.length]).toEqual(['offline', 0, {}, 0, 1])
  })
})

describe('回線の戻り待ち', () => {
  it('全部の列で1つの待ちを分け合う。待つ間は「返事を待っています」を出さない', async () => {
    let waits = 0
    const r = await run([job('a'), job('b'), job('c')], (_m, n) => (n === 1 ? { code: 'ECONNREFUSED', syscall: 'connect' } : {}), {
      reconnect: async () => { waits++; await sleep(150); return true },
    })
    expect(waits).toBe(1)
    expect(r.said.filter((s) => s.startsWith('回線が戻るのを'))).toHaveLength(1)
    expect(r.said.filter((s) => s.startsWith('返事を待っています'))).toEqual([])
  })

  it('返事を待っている件数を出す（まだ始めていない要求は数えない）', async () => {
    const r = await run([job('a'), job('a', 2), job('a', 3)], () => ({ delay: 120 }))
    expect(new Set(r.said.filter((s) => s.startsWith('返事を待って')))).toEqual(new Set(['返事を待っています（あと 1 件）']))
  })

  it('401 で止まれば、回線の確かめも切り上げる', async () => {
    const down = { ...timings, netWaitMs: 60_000, netRetryMs: 60_000 }
    const r = await run([job('lost'), job('bad')], (m) => (m === 'bad' ? { status: 401, delay: 30 } : { code: 'ECONNREFUSED', syscall: 'connect' }), {
      reconnect: async (signal: AbortSignal) => !(await checkNet('http://127.0.0.1:1/v1', down, undefined, signal)),
    })
    expect(r.ms).toBeLessThan(5000)
    expect(r.count('lost')).toBe(1)
  })
})

describe('ほかの列の結果を待つ（after）', () => {
  const after = job('b', 1, { after: ['length/a/stream/1'] })

  it('挙げた要求が決まってから送る', async () => {
    const r = await run([job('a'), after], (m) => (m === 'a' ? { delay: 80 } : {}))
    expect(r.calls.map((c) => c.model)).toEqual(['a', 'b'])
    expect(r.calls[1].at - r.calls[0].at).toBeGreaterThanOrEqual(75)
  })

  it('相手の列が終わっても、表に無くても、止まっても、待ち続けない', async () => {
    const denied = await run([job('a', 2), job('a'), after], (m) => ({ status: m === 'a' ? 403 : 200 }))
    expect(denied.count('b')).toBe(1)
    const absent = await run([after], () => ({}))
    expect(absent.count('b')).toBe(1)
    const stopped = await run([job('a'), after], () => ({ status: 401 }))
    expect([stopped.count('b'), stopped.meta.skipped.map((s: any) => s.model)]).toEqual([0, ['b']])
  })
})

describe('測れたかの判断', () => {
  it('429・届いていない・早く切れた回は測れていない。5分近くで切れた回と 4xx は測れた', () => {
    const ok = { status: 200, seconds: 3, done: true }
    const cases: [object, boolean][] = [
      [ok, true], [{ status: 400, seconds: 1 }, true], [{ status: 403, seconds: 1 }, true],
      [{ status: 429, seconds: 300 }, false], [{ ...ok, status: null, notSent: true }, false],
      [{ ...ok, done: false }, false], [{ ...ok, streamError: { code: 504 } }, false], [{ ...ok, failure: { name: 'x' } }, false],
      [{ status: null, seconds: 5 }, false], [{ status: 504, seconds: 5 }, false],
      [{ ...ok, done: false, seconds: 240 }, true], [{ status: null, seconds: 301 }, true], [{ status: 504, seconds: 300 }, true],
    ]
    for (const [r, want] of cases) expect(isMeasured(r as any), JSON.stringify(r)).toBe(want)
  })
})
