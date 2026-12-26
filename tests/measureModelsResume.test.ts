// scripts/measure-models の続きから流す（--resume）と、終わり方ごとの終了コードと文。通信は 127.0.0.1 だけ。
import { describe, it, expect, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  startFake, runMeasure, runChild, childEnv, readRun, tmpDir, removeTmpDirs, normalReply, streamReply, FAKE_KEY, SH, HAS_ZSH,
} from './measureModelsFake'
import { buildJobs, KIMI, GLM, GEMMA } from '../scripts/lib/measure/plan.mjs'

afterAll(removeTmpDirs)

const fast = { MEASURE_SECOND_MS: '1' }
const LINE = /measure-models\.sh' limits --resume (\S+)$/m
const AGAIN = 'もう一度流しても測れない問いがあります。AI にそう伝えてください。'

/** 出力先の中の、名前の付いた結果を読む。 */
function runOf(out: string, name: string) {
  const read = (f: string) => fs.readFileSync(path.join(out, name, f), 'utf-8')
  return { read, meta: JSON.parse(read('meta.json')), records: read('records.jsonl').trim().split('\n').map((l) => JSON.parse(l)) }
}
const added = (out: string, before: string) => fs.readdirSync(out).find((n) => n !== before)!

/** 前の結果を作る。 */
function prior(out: string, name: string, records: object[], meta: object = {}, tail = '') {
  fs.mkdirSync(path.join(out, name))
  fs.writeFileSync(path.join(out, name, 'meta.json'), JSON.stringify({ group: 'limits', only: null, ...meta }))
  fs.writeFileSync(path.join(out, name, 'records.jsonl'), records.map((r) => JSON.stringify(r) + '\n').join('') + tail)
}

describe.concurrent('続きから流す', { timeout: 90_000 }, () => {
  it('済んだ要求は送らず残りだけを送り、新しいフォルダの要約が全部を合わせた表になる', async () => {
    const busy = await startFake((b) => (b.model === GLM ? { status: 429, json: {} } : normalReply(b)))
    const out = tmpDir()
    const first = await runMeasure(['limits', '--only', 'length'], { base: busy.base, out, env: fast })
    await busy.close()
    expect(first.code, first.out).toBe(5)
    expect(first.out).toContain('混雑のため測れなかった問いがあります。')
    const name = LINE.exec(first.out)![1]
    expect(fs.readdirSync(out)).toEqual([name])
    const before = fs.readFileSync(path.join(out, name, 'records.jsonl'), 'utf-8')

    const calm = await startFake()
    const cost = await runMeasure(['limits', '--cost', '--resume', name], { base: calm.base, out, key: null })
    expect(cost.out).toContain('要求の最大の回数: 1回')
    const second = await runMeasure(['limits', '--resume', name], { base: calm.base, out, env: fast })
    await calm.close()
    expect(second.code, second.out).toBe(0)
    expect(calm.seen.map((s) => s.body.model)).toEqual([GLM])
    // 前のフォルダは変えない
    expect(fs.readFileSync(path.join(out, name, 'records.jsonl'), 'utf-8')).toBe(before)
    const next = runOf(out, added(out, name))
    expect(next.meta).toMatchObject({ resumedFrom: name, carried: before.trim().split('\n').length, total: 1, sent: { length: 1 }, only: ['length'], skipped: [] })
    expect(next.records.length).toBe(next.meta.carried + 1)
    const table = next.read('summary.md').split('## ').find((s) => s.startsWith('上限で止まる'))!
    expect(table.split('\n').filter((l) => /^\| (?!モデル)\S/.test(l))).toHaveLength(6)
  })

  /** 前の回で返事が返った要求の記録。 */
  const answered = (j: ReturnType<typeof buildJobs>[number], extra: object = {}) => ({
    question: j.question, model: j.model, variant: j.variant, n: j.n, attempt: 1, status: 200, seconds: 11, firstCharSeconds: 1,
    finish_reason: 'stop', done: true, usage: { prompt_tokens: 100, completion_tokens: 300 }, content: 'a', reasoning: '',
    reasoningField: 'none', contentState: '本文あり', marks: [], changes: { max_tokens: { sent: 64 } }, contentLength: 1, reasoningLength: 0, ...extra,
  })
  /** 前の回で条件に当たらず送らなかった要求（記録の行が無いので、続きでは条件を見直す）。 */
  const unmet = (j: ReturnType<typeof buildJobs>[number]) => ['reasoningOnly', 'contentOnly', 'nonstream'].includes(j.variant) && j.question !== 'length'

  it('Kimi の打ち切りだけが残った回は、前の回の速さで1件だけ送る', async () => {
    const name = '2026-01-02-0304-limits'
    const out = tmpDir()
    const done = buildJobs().filter((j) => !unmet(j) && j.id !== `cutoff/${KIMI}/none/1`).map((j) => answered(j))
    prior(out, name, done, {}, '{"question":"cut') // 書きかけの最後の行は捨てる
    const fake = await startFake(() => streamReply({ finish: 'length' }))
    const r = await runMeasure(['limits', '--resume', name], { base: fake.base, out, env: fast })
    await fake.close()
    expect(r.code, r.out).toBe(0)
    // 300トークン÷10秒＝毎秒30。5分で 9,000 にしかならないので送る
    expect(fake.seen.map((s) => [s.body.model, s.body.max_tokens])).toEqual([[KIMI, 16384]])
    const { meta } = runOf(out, added(out, name))
    expect(meta.carried).toBe(done.length)
    // ほかの残り（考えの片方ずつ8件・gemma の非ストリーム2件）は、前の記録を見て、また送らない
    expect(meta.skipped.map((s: any) => s.variant).sort()).toEqual([...Array(4).fill('contentOnly'), 'nonstream', 'nonstream', ...Array(4).fill('reasoningOnly')])
  })

  it('非ストリームだけが測れなかった回は、前の回の切られ方を見てそれだけ送る', async () => {
    const name = '2026-01-02-0304-limits'
    const out = tmpDir()
    const [first, second, plain] = ['none/1', 'none/2', 'nonstream/1'].map((id) => buildJobs().find((j) => j.id === `cutoff/${GEMMA}/${id}`)!)
    prior(out, name, [
      answered(first, { seconds: 301, done: false, finish_reason: null, usage: null }), // 約5分で切られた＝測れた
      answered(second),
      answered(plain, { status: null, seconds: 5, done: undefined, finish_reason: null, usage: null }), // すぐ切れた＝測れていない
    ], { only: ['cutoff'] })
    const fake = await startFake()
    const r = await runMeasure(['limits', '--resume', name], { base: fake.base, out, env: fast })
    await fake.close()
    expect(r.code, r.out).toBe(0)
    expect(fake.seen.map((s) => [s.body.model, s.body.max_tokens, s.body.stream ?? false])).toEqual([[GEMMA, 32000, false]])
    const reasons = runOf(out, added(out, name)).meta.skipped.map((s: any) => s.reason)
    expect(reasons).toContain('gemma で約5分の打ち切りを確かめる') // Kimi は送らない
  })

  it('続きでも測れなければ、同じ1行は出さない。回線で止まった 3 は出す', async () => {
    const name = '2026-01-02-0304-limits'
    const out = tmpDir()
    prior(out, name, [], { only: ['length'] })
    const busy = await startFake(() => ({ status: 429, json: {} }))
    const r = await runMeasure(['limits', '--resume', name], { base: busy.base, out, env: fast })
    await busy.close()
    expect(r.code, r.out).toBe(1) // 使える返事が1件も無い
    expect(r.out).toContain(AGAIN)
    expect(r.out).not.toMatch(LINE)

    const out2 = tmpDir()
    prior(out2, name, [], { only: ['length'] })
    const gone = await startFake()
    await gone.close()
    const env = { MEASURE_NET_RESUME_MS: '0', MEASURE_NET_RETRY_MS: '0' }
    const off = await runMeasure(['limits', '--resume', name], { base: gone.base, out: out2, env })
    expect(off.code).toBe(3)
    expect(off.out).not.toContain(AGAIN)
    expect(LINE.exec(off.out)![1]).toBe(added(out2, name))
  })

  it.skipIf(!HAS_ZSH)('続けられない指定は、キーを聞かずに 1。要求は出ない', async () => {
    const out = tmpDir()
    const good = '2026-01-02-0304-limits'
    prior(out, good, [])
    prior(out, '2026-01-02-0305-basic', [], { group: 'basic' })
    prior(out, '2026-01-02-0306-limits', [], { group: 'basic' })
    prior(out, '2026-01-02-0307-limits', [{ question: 'length', model: GLM }], {}, 'こわれた行\n{"question":"length","model":"m"}\n')
    const fake = await startFake()
    const cases: [string[], string][] = [
      [['--resume', `../${good}`], '名前だけを指定してください'],
      [['--resume', `${out}/${good}`], '名前だけを指定してください'],
      [['--resume', '2026-01-02-0399-limits'], '結果のフォルダがありません'],
      [['--resume', '2026-01-02-0305-basic'], 'limits の結果ではない'],
      [['--resume', '2026-01-02-0306-limits'], 'limits の結果ではない'],
      [['--resume', '2026-01-02-0307-limits'], '記録が読めない'],
      [['--resume', good, '--only', 'length'], '使い方'],
      [['--resume'], '使い方'],
    ]
    for (const [args, text] of cases) {
      const r = await runChild('/bin/zsh', ['-f', SH, 'limits', ...args], childEnv(tmpDir(), { MEASURE_BASE: fake.base, MEASURE_OUT: out }), `${FAKE_KEY}\n`)
      expect(r.code, `${args} ${r.out}`).toBe(1)
      expect(r.out).toContain(text)
      expect(r.out).not.toContain('貼り付けて')
      expect(r.out).not.toContain('終了コード')
    }
    expect((await runMeasure(['basic', '--resume', good], { out, key: null })).out).toContain('使い方')
    await fake.close()
    expect(fake.seen.length).toBe(0)
    expect(fs.readdirSync(out)).toHaveLength(4)
  })
})

describe.concurrent('終わり方と文', { timeout: 90_000 }, () => {
  const sh = async (args: string[], reply: Parameters<typeof startFake>[0], out = tmpDir()) => {
    const fake = await startFake(reply)
    const env = childEnv(tmpDir(), { MEASURE_BASE: fake.base, MEASURE_OUT: out, ...fast })
    const r = await runChild('/bin/zsh', ['-f', SH, 'limits', ...args], env, `${FAKE_KEY}\n`)
    await fake.close()
    return { ...r, out: r.out, dir: out, seen: fake.seen }
  }
  const ASK = '測れなかった問いがあります。上の1行を実行してください。'

  it.skipIf(!HAS_ZSH)('測れなかった問いがあれば 5 で、上の1行を案内する。続きの回は本体の文だけ', async () => {
    const reply = (b: any) => (b.model === GLM ? { status: 429, json: {} } : normalReply(b))
    const first = await sh(['--only', 'length'], reply)
    expect(first.code, first.out).toBe(5)
    expect(first.out).toContain(ASK)
    expect(first.out).not.toContain('終わりました')
    const second = await sh(['--resume', LINE.exec(first.out)![1]], reply, first.dir)
    expect(second.code, second.out).toBe(5)
    expect(second.out).toContain(AGAIN)
    expect(second.out).not.toContain(ASK)
    expect(second.out).not.toContain('途中で止まりました')
  })

  it.skipIf(!HAS_ZSH)('403 は1つのモデルだけなら 5。全部なら 1 でキーの文', async () => {
    const one = await sh(['--only', 'length'], (b) => (b.model === KIMI ? { status: 403, json: {} } : normalReply(b)))
    expect(one.code, one.out).toBe(5)
    expect(one.seen.filter((s) => s.body.model === KIMI)).toHaveLength(1)
    expect(one.seen).toHaveLength(5)
    expect(one.out).not.toContain('キーが使えませんでした')
    const all = await sh(['--only', 'length'], () => ({ status: 403, json: {} }))
    expect(all.code, all.out).toBe(1)
    expect(all.out.match(/キーが使えませんでした/g)).toHaveLength(1)
    expect(all.out).not.toContain('途中で止まりました')
    expect(readRun(all.dir).meta.stopped).toContain('403')
  })

  it.skipIf(!HAS_ZSH)('使える返事が1件も無ければ 1 で「終わりました」と言わない', async () => {
    const r = await sh(['--only', 'length'], () => ({ status: 404, json: {} }))
    expect(r.code, r.out).toBe(1)
    expect(r.out).toContain('使える返事が1件もありませんでした。')
    expect(r.out).toContain('AI にそう伝えてください。')
    expect(r.out).not.toContain('終わりました')
  })

  it('Retry-After: 1 の混雑が60秒続いても、測り切る', async () => {
    let start = 0
    const fake = await startFake((b) => {
      start ||= performance.now()
      return performance.now() - start < 60 * 20 ? { status: 429, headers: { 'retry-after': '1' }, json: {} } : normalReply(b)
    })
    const out = tmpDir()
    const r = await runMeasure(['limits', '--only', 'length'], { base: fake.base, out, env: { MEASURE_SECOND_MS: '20' } })
    await fake.close()
    expect(r.code, r.out).toBe(0)
    expect(readRun(out).records.filter((x) => x.status === 200)).toHaveLength(6)
  })
})
