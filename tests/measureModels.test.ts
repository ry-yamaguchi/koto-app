// scripts/measure-models の純粋な部分（指定の表・回数・条件・照合・読み取り・記録）。
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  EFFORT, effortFor, buildJobs, lanesOf, questionCaps, totalCap, decide, speedOf,
  cutAtFive, dependsOn, KIMI, GLM, DEEPSEEK, GPTOSS, QWEN, GEMMA, PHI, LLMJP,
} from '../scripts/lib/measure/plan.mjs'
import { resolveBase, timingsOf, retryWaitSeconds, createSseReader, createSender, reasoningFieldOf, marksOf, REAL_BASE } from '../scripts/lib/measure/send.mjs'
import { overOf, scrub, createRunDir, stampOf, lostFacts } from '../scripts/lib/measure/report.mjs'
import { SAMPLE_FACTS } from '../scripts/lib/measure/samples.mjs'
import { visionModelIds, readFixedNames, fixedNamesReport, basicCost, runBasic } from '../scripts/lib/measure/basic.mjs'
import { parseArgs } from '../scripts/measure-models.mjs'
import { startFake, streamReply, data, tmpDir, removeTmpDirs, FAKE_KEY, ROOT } from './measureModelsFake'

afterAll(removeTmpDirs)

const count = (jobs: any[], q: string, f: (j: any) => boolean = () => true) => jobs.filter((j) => j.question === q && f(j)).length

describe('指定の表と回数', () => {
  it('Kimi には指定が無い・gpt-oss に none が無い・表の外のモデルには何も付かない', () => {
    expect(effortFor(KIMI)).toEqual({})
    expect(effortFor(GPTOSS)).toEqual({ reasoning_effort: 'low' })
    expect(effortFor(QWEN)).toEqual({ reasoning_effort: 'none' })
    expect(effortFor(DEEPSEEK)).toEqual({ reasoning_effort: 'none' })
    expect(effortFor(GLM)).toEqual({ reasoning_effort: 'low' })
    for (const m of [GEMMA, PHI, LLMJP, 'toString', 'unknown']) expect(effortFor(m)).toEqual({})
    expect(Object.keys(EFFORT).sort()).toEqual([DEEPSEEK, GLM, GPTOSS, QWEN].sort())
    expect(buildJobs().filter((j) => j.model === KIMI && j.variant === 'effort')).toEqual([])
  })

  it('問いごとの最大の回数と全体の上限', () => {
    const jobs = buildJobs()
    expect(questionCaps(jobs)).toEqual({ greet: 18, summary: 11, length: 6, cutoff: 3, context: 4, resend: 16 })
    expect(jobs.filter((j) => j.exclusive).map((j) => [j.model, j.variant, j.n])).toEqual([[GEMMA, 'nonstream', 1], [GEMMA, 'nonstream', 2], [KIMI, 'none', 1]])
    expect(totalCap(jobs)).toBe(58 + 8 * 10) // 8つの列がそれぞれ 429 の枠を持つ
    expect(count(jobs, 'greet', (j) => j.variant === 'none')).toBe(10)
    expect(count(jobs, 'summary', (j) => j.variant === 'effort')).toBe(4)
  })

  it('モデルごとの列の順は resend・length・greet・summary で、Kimi の打ち切りは最後', () => {
    const kimi = lanesOf(buildJobs()).find((l) => l[0].model === KIMI)!
    expect([...new Set(kimi.map((j) => j.question))]).toEqual(['resend', 'length', 'greet', 'summary', 'cutoff'])
    const gpt = lanesOf(buildJobs()).find((l) => l[0].model === GPTOSS)!
    expect(gpt.filter((j) => j.question === 'greet').map((j) => j.variant)).toEqual(['none', 'effort', 'none', 'effort'])
    expect(buildJobs(['length']).every((j) => j.question === 'length')).toBe(true)
  })
})

describe('送るかどうか', () => {
  const fns = {
    isContextLimitError: (m: string) => m.includes('maximum context length'),
    safeMaxTokens: (m: string) => (m.includes('maximum context length') ? 1647 : null),
  }
  const job = (id: string) => buildJobs().find((j) => j.id === id)!
  const res = (entries: Record<string, any>) => new Map(Object.entries(entries))

  it('あいさつの指定ありが2回とも 200 でないモデルは、まとめの指定ありを送らない（絞りで外した回は送る）', () => {
    const j = job(`summary/${GLM}/effort/1`)
    const ids = [`greet/${GLM}/effort/1`, `greet/${GLM}/effort/2`]
    expect(decide(j, res({ [ids[0]]: { status: 400 }, [ids[1]]: { status: 400 } }), fns).skip).toBeTruthy()
    expect(decide(j, res({ [ids[0]]: { status: 400 }, [ids[1]]: { status: 200 } }), fns).skip).toBeNull()
    expect(decide(j, res({}), fns).skip).toBeNull()
  })

  it('打ち切りの2回目は、5分より前に stop で終わったときだけ', () => {
    const j = job(`cutoff/${GEMMA}/none/2`)
    const first = (r: any) => res({ [`cutoff/${GEMMA}/none/1`]: r })
    expect(decide(j, first({ status: 200, finish_reason: 'stop', seconds: 120 }), fns).skip).toBeNull()
    expect(decide(j, first({ status: 200, finish_reason: 'stop', seconds: 301 }), fns).skip).toBeTruthy()
    expect(decide(j, first({ status: 200, finish_reason: 'length', seconds: 120 }), fns).skip).toBeTruthy()
    expect(decide(j, first({ status: 200, finish_reason: null, seconds: 120 }), fns).skip).toBeTruthy()
  })

  it('Kimi の打ち切りは、速さが 16384 に5分で届かないときだけ（速さが取れなければ送らない）', () => {
    const j = job(`cutoff/${KIMI}/none/1`)
    const one = (tokens: number, seconds: number) => res({ a: { model: KIMI, status: 200, usage: { completion_tokens: tokens }, firstCharSeconds: 1, seconds: 1 + seconds } })
    expect(decide(j, one(1000, 50), fns).skip).toBeNull() // 20 トークン/秒 → 6000
    expect(decide(j, one(1000, 10), fns).skip).toBeTruthy() // 100 トークン/秒 → 30000
    expect(decide(j, res({}), fns).skip).toContain('速さが取れなかった')
    // 別のモデルの速さは使わない
    expect(decide(j, res({ a: { model: GLM, status: 200, usage: { completion_tokens: 1000 }, firstCharSeconds: 1, seconds: 51 } }), fns).skip).toContain('取れなかった')
    // 短すぎる返事は速さにしない
    expect(speedOf({ status: 200, usage: { completion_tokens: 16 }, firstCharSeconds: 1, seconds: 1.001 })).toBeNull()
  })

  it('約5分の打ち切りは、240〜400秒で、上限以外の終わり方', () => {
    const at = (seconds: number, finish_reason: string | null = null) => cutAtFive({ seconds, finish_reason })
    expect([at(239), at(240), at(300, 'abort'), at(400), at(401)]).toEqual([false, true, true, true, false])
    expect([at(300, 'length'), cutAtFive(undefined)]).toEqual([false, false])
  })

  it('5分の手前で自分から書き終えた回は、打ち切りと読まず、別の依頼でもう1回送る', () => {
    const end = (seconds: number, extra: object = {}) => ({ status: 200, seconds, finish_reason: 'stop', done: true, ...extra })
    expect([cutAtFive(end(250)), cutAtFive(end(289)), cutAtFive(end(300)), cutAtFive(end(250, { done: false })), cutAtFive(end(250, { streamError: 'x' }))])
      .toEqual([false, false, true, true, true])
    const by = (when: string, n: number, one: object) =>
      decide(buildJobs().find((j: any) => j.when === when && j.n === n)!, res({ [`cutoff/${GEMMA}/none/1`]: one }), fns).skip === null
    expect([by('cutoffRetry', 2, end(250)), by('gemmaNonstream', 1, end(250))]).toEqual([true, false])
    expect([by('cutoffRetry', 2, end(295)), by('gemmaNonstream', 1, end(295))]).toEqual([false, true])
  })

  it('非ストリームは、切られたストリームと同じ依頼で1回だけ。そのとき Kimi は送らない', () => {
    const slow = { model: KIMI, status: 200, usage: { completion_tokens: 1000 }, firstCharSeconds: 1, seconds: 51 }
    const run = (one: any, two?: any) => {
      const r = res({ a: slow, [`cutoff/${GEMMA}/none/1`]: one, ...(two ? { [`cutoff/${GEMMA}/none/2`]: two } : {}) })
      return [`cutoff/${GEMMA}/nonstream/1`, `cutoff/${GEMMA}/nonstream/2`, `cutoff/${KIMI}/none/1`].map((id) => !decide(job(id), r, fns).skip)
    }
    const cut = { status: 200, finish_reason: null, seconds: 301 }
    const early = { status: 200, finish_reason: 'stop', seconds: 100 }
    expect(run(cut)).toEqual([true, false, false])
    expect(run(early, cut)).toEqual([false, true, false])
    expect(run({ ...early, seconds: 295 }, cut)).toEqual([true, false, false])
    expect(run({ ...early, seconds: 260 }, cut)).toEqual([false, true, false])
    expect(run(early, early)).toEqual([false, false, true])
    expect(run({ status: 200, finish_reason: 'length', seconds: 301 })).toEqual([false, false, true])
  })

  it('打ち切りの順番: Kimi は gemma の2回が決まってから。非ストリームは同じ列のストリームのあと', () => {
    expect(job(`cutoff/${KIMI}/none/1`).after).toEqual([`cutoff/${GEMMA}/none/1`, `cutoff/${GEMMA}/none/2`])
    const ns = job(`cutoff/${GEMMA}/nonstream/1`)
    expect([1, 2].map((n) => dependsOn(ns, job(`cutoff/${GEMMA}/none/${n}`)))).toEqual([true, true])
    expect(dependsOn(job(`cutoff/${GEMMA}/none/2`), job(`cutoff/${GEMMA}/nonstream/1`))).toBe(false)
  })

  it('最初の文字の時刻が無い回は、全体の秒で速さを出す', () => {
    expect(speedOf({ status: 200, usage: { completion_tokens: 2400 }, firstCharSeconds: null, seconds: 80 })).toBe(30)
  })

  it('context の送り直しは、400 で安全な値が出たときだけ、その値で', () => {
    const j = job(`context/${PHI}/retry/1`)
    const first = (r: any) => res({ [`context/${PHI}/first/1`]: r })
    expect(decide(j, first({ status: 400, errorMessage: 'maximum context length is 4096' }), fns)).toEqual({ skip: null, maxTokens: 1647 })
    expect(decide(j, first({ status: 400, errorMessage: 'ほかの理由' }), fns).skip).toBeTruthy()
    expect(decide(j, first({ status: 200, errorMessage: null }), fns).skip).toBeTruthy()
    expect(decide(j, first({ status: 500, errorMessage: 'maximum context length is 4096' }), fns).skip).toBeTruthy()
  })

  it('reasoning だけの回は、両方の欄の回が 400 のときだけ', () => {
    const j = job(`resend/${GLM}/reasoningOnly/1`)
    expect(decide(j, res({ [`resend/${GLM}/both/1`]: { status: 400 } }), fns).skip).toBeNull()
    expect(decide(j, res({ [`resend/${GLM}/both/1`]: { status: 200 } }), fns).skip).toBeTruthy()
  })

  it('reasoning_content だけの回は、reasoning だけの回も 400 のときだけ', () => {
    const j = job(`resend/${GLM}/contentOnly/1`)
    const only = (r?: any) => decide(j, res(r ? { [`resend/${GLM}/reasoningOnly/1`]: r } : {}), fns).skip
    expect(only({ status: 400 })).toBeNull()
    expect([only({ status: 200 }), only()].every(Boolean)).toBe(true)
    expect(dependsOn(j, job(`resend/${GLM}/reasoningOnly/1`))).toBe(true)
  })
})

describe('引数・宛先・待ち・上限の超え方', () => {
  it('引数', () => {
    expect(parseArgs(['limits', '--only', 'greet,length'])).toEqual({ group: 'limits', only: ['greet', 'length'], resume: null, cost: false, net: false })
    expect(parseArgs(['basic', '--cost'])?.group).toBe('basic')
    for (const bad of [[], ['--cost'], ['other'], ['limits', '--x'], ['limits', '--only'], ['limits', '--only', 'zzz'], ['basic', '--only', 'greet'], ['limits', 'basic']]) {
      expect(parseArgs(bad)).toBeNull()
    }
  })

  it('MEASURE_BASE は 127.0.0.1 の形だけ。時間の差し替えは試しのときだけ', () => {
    expect(resolveBase({})).toEqual({ base: REAL_BASE, test: false })
    expect(resolveBase({ MEASURE_BASE: 'http://127.0.0.1:1234/v1' })).toEqual({ base: 'http://127.0.0.1:1234/v1', test: true })
    for (const bad of ['', 'http://localhost:1/v1', 'https://127.0.0.1:1/v1', 'http://127.0.0.1:1/v2', 'http://127.0.0.1.example:1/v1', 'http://127.0.0.1:1@example/v1', 'http://127.0.0.1:99999/v1']) {
      expect(resolveBase({ MEASURE_BASE: bad })).toBeNull()
    }
    const env = { MEASURE_TIMEOUT_MS: '5', MEASURE_GAP_MS: '0', MEASURE_SECOND_MS: '1' }
    expect(timingsOf(env, false)).toMatchObject({ timeoutMs: 420_000, gapMs: 2000, secondMs: 1000 })
    expect(timingsOf(env, true)).toMatchObject({ timeoutMs: 5, gapMs: 0, secondMs: 1 })
  })

  it('429 の待ちは 20→60→120→120。Retry-After（120 まで）が長ければそちら', () => {
    expect([retryWaitSeconds('3'), retryWaitSeconds('90'), retryWaitSeconds('500', 1), retryWaitSeconds(undefined), retryWaitSeconds('later', 2)]).toEqual([20, 90, 120, 20, 60])
    expect([1, 2, 3, 4, 5].map((n) => retryWaitSeconds(undefined, n))).toEqual([20, 60, 120, 120, 120])
  })

  it('700 と 4096 を超えたか', () => {
    const r = (completion: number, finish = 'stop', sent = 4096) => ({ usage: { completion_tokens: completion }, finish_reason: finish, changes: { max_tokens: { sent } } })
    expect([overOf(r(700), 700), overOf(r(701), 700), overOf(r(4096, 'length'), 4096)]).toEqual(['超えない', '超えた', '4096 で打ち切り'])
    expect(overOf(r(5000, 'stop', 8192), 4096)).toBe('超えた')
    expect(overOf({ usage: null, changes: {} }, 700)).toBeNull()
  })

  it('手元のパスを <home> にする・結果のフォルダは既存を使わない', () => {
    expect(scrub('/h/someone/a と /h/someone/b', '/h/someone')).toBe('<home>/a と <home>/b')
    const out = tmpDir()
    const now = new Date(2026, 0, 2, 3, 4)
    expect(stampOf(now)).toBe('2026-01-02-0304')
    const first = createRunDir(out, 'limits', undefined, now)
    const second = createRunDir(out, 'limits', undefined, now)
    expect([path.basename(first), path.basename(second)]).toEqual(['2026-01-02-0304-limits', '2026-01-02-0304-limits-2'])
    expect(() => createRunDir(out, 'limits', first)).toThrow()
    expect(() => createRunDir(out, 'limits', path.join(out, 'a', 'b'))).toThrow()
    expect(() => createRunDir(out, 'limits', path.join(out, '..', 'x'))).toThrow()
    fs.rmSync(out, { recursive: true, force: true })
  })
})

describe('ストリームの読み', () => {
  const read = (chunks: string[]) => {
    const reader = createSseReader()
    for (const c of chunks) reader.push(c)
    return reader.end()
  }

  it('行の途中で切れたかけら・reasoning_content と reasoning・usage だけの最後のかけら', () => {
    const text = data({ choices: [{ delta: { reasoning_content: 'あ' } }] })
      + data({ choices: [{ delta: { reasoning: 'い' } }] })
      + data({ choices: [{ delta: { content: 'こん' } }] })
      + data({ choices: [{ delta: { content: 'にちは' }, finish_reason: 'stop' }] })
      + data({ choices: [], usage: { completion_tokens: 3 } })
      + 'data: [DONE]\n\n'
    const pieces = text.match(/[\s\S]{1,7}/g)!
    const s = read(pieces)
    expect(s).toMatchObject({ content: 'こんにちは', reasoningContent: 'あ', reasoningPlain: 'い', finish_reason: 'stop', done: true, usage: { completion_tokens: 3 } })
    expect(s.deltaShapes).toEqual({ reasoning_content: 1, reasoning: 1, content: 2, usageのみ: 1 })
    expect(reasoningFieldOf(s.reasoningContent, s.reasoningPlain)).toBe('both')
    expect([reasoningFieldOf('a', ''), reasoningFieldOf('', 'b'), reasoningFieldOf('', '')]).toEqual(['reasoning_content', 'reasoning', 'none'])
  })

  it('途中の error・[DONE] なしの終わり・改行の無い最後の行', () => {
    const s = read([data({ choices: [{ delta: { content: 'a' } }] }), `data: ${JSON.stringify({ error: { type: 'Timeout', code: 504, message: '長すぎ' } })}`])
    expect(s).toMatchObject({ content: 'a', done: false, finish_reason: null, streamError: { name: 'Timeout', code: 504 } })
  })

  it('混ざりの印', () => {
    expect(marksOf('a<think>bassistantfinal')).toEqual(['<think>', 'assistantfinal'])
    expect(marksOf('ふつうの文')).toEqual([])
  })
})

describe('送る口の守り', () => {
  const timings = timingsOf({ MEASURE_SECOND_MS: '1' }, true)

  it('問いごとの上限と全体の上限を超えたら送らない', async () => {
    const fake = await startFake(() => streamReply())
    const sender = createSender({ base: fake.base, key: FAKE_KEY, caps: { a: 1, b: 5 }, total: 2, timings })
    await sender.send('a', '/chat/completions', { stream: true })
    await expect(sender.send('a', '/chat/completions', { stream: true })).rejects.toMatchObject({ reason: 'limit' })
    expect(fake.seen.length).toBe(1)
    await sender.send('b', '/chat/completions', { stream: true })
    await expect(sender.send('b', '/chat/completions', { stream: true })).rejects.toMatchObject({ reason: 'limit' })
    expect(fake.seen.length).toBe(2)
    await fake.close()
  })

  it('429 は4回まで送り直して後ろに回し、送り直しは全体の回数と列の枠に数える', async () => {
    const fake = await startFake(() => ({ status: 429, headers: { 'x-ratelimit-remaining': '0' }, json: {} }))
    const waits: number[] = []
    const sender = createSender({ base: fake.base, key: FAKE_KEY, caps: { a: 1, b: 1 }, total: 7, timings, wait: async (ms: number) => { waits.push(ms) } })
    const budget = { left: 5 }
    const last = await sender.send('a', '/chat/completions', { stream: true }, () => {}, { budget })
    expect(waits).toEqual([20, 60, 120, 120])
    expect(last).toMatchObject({ status: 429, gaveUp: true, attempt: 5, next: 'defer', rateHeaders: { 'x-ratelimit-remaining': '0' } })
    expect([budget.left, sender.sent()]).toEqual([1, { a: 5 }])
    // 後ろに回した分は1回だけ
    budget.left--
    const again = await sender.send('a', '/chat/completions', { stream: true }, () => {}, { budget, from: 5 })
    expect(again).toMatchObject({ attempt: 6, next: 'exhausted' })
    expect(fake.seen.length).toBe(6)
    await sender.send('b', '/chat/completions', { stream: true }, () => {}, { budget })
    expect(fake.seen.length).toBe(7)
    await expect(sender.send('b', '/chat/completions', { stream: true })).rejects.toMatchObject({ reason: 'limit' })
    await fake.close()
  })

  it('かけらに分かれて届いたキーも見つける', async () => {
    const half = FAKE_KEY.slice(0, 8)
    const fake = await startFake(() => ({ sse: [data({ choices: [{ delta: { content: half } }] }), data({ choices: [{ delta: { content: FAKE_KEY.slice(8) } }] }), 'data: [DONE]\n\n', '', ''] }))
    const sender = createSender({ base: fake.base, key: FAKE_KEY, caps: { a: 1 }, total: 1, timings })
    await expect(sender.send('a', '/chat/completions', { stream: true })).rejects.toMatchObject({ reason: 'key' })
    await fake.close()
  })

  it('途中で切れた返事は、そこまでと失敗を残す', async () => {
    const fake = await startFake(() => ({ ...streamReply({ content: 'とちゅう' }), cut: true }))
    const sender = createSender({ base: fake.base, key: FAKE_KEY, caps: { a: 1 }, total: 1, timings })
    const r = await sender.send('a', '/chat/completions', { stream: true })
    expect(r).toMatchObject({ status: 200, content: 'とちゅう', done: false, notSent: false })
    expect(r.failure?.name).toBeTruthy()
    await fake.close()
  })
})

describe('組 basic', () => {
  it('画像のモデルは仕様の表の yes と ignored・決め打ちの名前は src の export から', async () => {
    const ids = await visionModelIds(ROOT)
    expect(ids).toContain(GPTOSS)
    expect(ids).toContain('preview/Qwen3-VL-30B-A3B-Instruct')
    expect(ids).not.toContain(LLMJP)
    const names = await readFixedNames(ROOT)
    expect(names.map((n: any) => [n.name, !!n.value])).toEqual([
      ['DEFAULT_MODEL', true], ['DEFAULT_VISION_MODEL', true], ['DEFAULT_CHAT_MODEL', true], ['DELEGATE_MODELS', true], ['RAG_EMBED_MODEL', true],
    ])
    const report = fixedNamesReport([...names, { name: 'X', from: 'y.ts', value: null }], [KIMI])
    expect(report).toContain(`DEFAULT_MODEL: ${KIMI} … 一覧にある`)
    expect(report).toContain('一覧に無い')
    expect(report).toContain('X: 読めない')
    expect((await readFixedNames(ROOT, [{ name: 'A', from: 'none.ts' }]))[0].value).toBeNull()
    expect(basicCost(10, 6)).toContain('回')
  })

  it('一覧のあと3つの台本を順に流し、出力を残す（verify-vision はモデルごと）', async () => {
    const files: Record<string, string> = {}
    const calls: string[] = []
    const meta = {} as any
    const stop = await runBasic({
      root: ROOT, key: FAKE_KEY, meta, say() {},
      sender: { send: async () => ({ status: 200, raw: JSON.stringify({ data: [{ id: KIMI }] }), notSent: false }), sent: () => ({ models: 1 }), total: () => 1 },
      writer: { file: (n: string, t: string) => { files[n] = t }, meta() {} },
      run: async (_r: string, script: string, args: string[], key: string) => {
        calls.push([script, ...args].join(' '))
        expect(args.join(' ')).not.toContain(key)
        return { code: 0, text: `${script} の出力` }
      },
    } as any)
    expect(stop).toBeNull()
    expect(meta.note).toMatch(/子の台本の分は数えていません（目安は約\d\d回）/)
    const vision = await visionModelIds(ROOT)
    expect(calls).toEqual(['check-models.mjs', 'probe-models.mjs', ...vision.map((id: string) => `verify-vision.mjs ${id}`)])
    expect(Object.keys(files).sort()).toEqual(['check-models.txt', 'fixed-names.txt', 'models.json', 'probe-models.txt', 'verify-vision.txt'])
  })

  it('一覧が 401・403 なら、子の台本を始めない', async () => {
    for (const status of [401, 403]) {
      let ran = 0
      const stop = await runBasic({
        root: ROOT, key: FAKE_KEY, meta: {} as any, say() {},
        sender: { send: async () => ({ status, raw: '{}', notSent: false }), sent: () => ({ models: 1 }), total: () => 1 },
        writer: { file() {}, meta() {} },
        run: async () => { ran++; return { code: 0, text: '' } },
      } as any)
      expect([stop, ran]).toEqual(['auth', 0])
    }
  })
})
