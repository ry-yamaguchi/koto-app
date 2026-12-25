// scripts/measure-models を、127.0.0.1 の偽サーバに向けて最後まで流す（本体と sh）。本物の宛先へは出ない。
import { describe, it, expect, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  startFake, runMeasure, runChild, readRun, childEnv, tmpDir, removeTmpDirs, normalReply, streamReply, data,
  FAKE_KEY, SH, type Seen,
} from './measureModelsFake'
import { KIMI, GLM, DEEPSEEK, GPTOSS, QWEN, GEMMA, PHI, LLMJP, speedOf } from '../scripts/lib/measure/plan.mjs'

afterAll(removeTmpDirs)

const fast = { MEASURE_SECOND_MS: '10' }

/** 送った要求を「モデル・指定・max_tokens・形」で数える。 */
function tally(seen: Seen[]) {
  const t: Record<string, number> = {}
  for (const { body } of seen) {
    const extra = [body.reasoning_effort, body.tools ? 'tools' : null, body.messages.some((m: any) => m.reasoning) ? 'thought' : null].filter(Boolean)
    const key = [body.model, body.max_tokens, body.stream ? 'stream' : 'json', ...extra].join(' ')
    t[key] = (t[key] ?? 0) + 1
  }
  return t
}

describe.concurrent('本体を偽サーバに流す', { timeout: 90_000 }, () => {
  it('limits の全部: 要求の一覧が表のとおりで、記録と要約に数字が出る', async () => {
    // Kimi の返事は遅く短め（20 トークン/秒ほど）→ ふつうは打ち切りの確かめを送る
    const fake = await startFake((b) => (b.stream && b.model === KIMI && b.max_tokens !== 16 ? streamReply({ completion: 200, holdMs: 800 }) : normalReply(b)))
    const out = tmpDir()
    // 「1秒」を 0.1 秒にする。打ち切りの2回目の境（300秒＝30秒）は、機械が忙しくても超えない
    const { code, out: screen } = await runMeasure(['limits'], { base: fake.base, out, env: { MEASURE_SECOND_MS: '100' } })
    await fake.close()
    expect(code, screen).toBe(0)

    // 機械が忙しいと、返事の先頭と末尾がまとめて届き、速さが大きく出る。Kimi の打ち切りは、記録した速さのとおりかを見る
    // （送る側・送らない側の両方は、時間に左右されない単体の試しで固定している）
    const run = readRun(out)
    const speeds = run.records.filter((r) => r.model === KIMI && r.question !== 'cutoff').map(speedOf).filter((v) => v != null) as number[]
    const slow = speeds.length > 0 && Math.max(...speeds) * 300 < 16384 ? 1 : 0

    const expected: Record<string, number> = {}
    const add = (key: string, n: number) => { expected[key] = n }
    for (const m of [KIMI, GLM, DEEPSEEK, GPTOSS, QWEN]) add(`${m} 4096 stream`, 2)
    add(`${GPTOSS} 4096 stream low`, 2)
    add(`${GLM} 4096 stream low`, 2)
    add(`${QWEN} 4096 stream none`, 2)
    add(`${DEEPSEEK} 4096 stream none`, 2)
    add(`${KIMI} 8192 json`, 2)
    add(`${GLM} 8192 json`, 2)
    for (const m of [GPTOSS, QWEN, DEEPSEEK]) add(`${m} 8192 json`, 1)
    add(`${GPTOSS} 8192 json low`, 1)
    add(`${GLM} 8192 json low`, 1)
    add(`${QWEN} 8192 json none`, 1)
    add(`${DEEPSEEK} 8192 json none`, 1)
    for (const m of [KIMI, GLM, DEEPSEEK, GPTOSS, QWEN]) add(`${m} 64 stream`, 1)
    add(`${KIMI} 64 json`, 1)
    add(`${GEMMA} 32000 stream`, 2)
    if (slow) add(`${KIMI} 16384 stream`, 1)
    for (const m of [PHI, LLMJP]) {
      add(`${m} 16384 stream`, 1)
      add(`${m} ${4096 - 2417 - 32} stream`, 1)
    }
    for (const m of [KIMI, GPTOSS, GLM, DEEPSEEK]) {
      add(`${m} 16 stream tools`, 1)
      add(`${m} 16 stream tools thought`, 1)
    }
    expect(tally(fake.seen)).toEqual(expected)
    expect(fake.seen.every((s) => s.auth === `Bearer ${FAKE_KEY}`)).toBe(true)
    // User-Agent の無い要求を断る入口があるので、必ず付ける
    expect(fake.seen.every((s) => s.agent === 'node')).toBe(true)

    expect(run.name).toMatch(/^\d{4}-\d\d-\d\d-\d{4}-limits$/)
    expect(run.records.length).toBe(49 + slow)
    expect(run.meta).toMatchObject({ group: 'limits', total: 49 + slow, stopped: null, host: `127.0.0.1:${fake.port}` })
    expect(run.meta.sent).toEqual({ resend: 8, length: 6, greet: 18, summary: 11, context: 4, cutoff: 2 + slow })
    // 表の60件のうち、条件に当たらず送らないもの。ここに無い要求はすべて送る
    const skipped = run.meta.skipped.map((s: any) => `${s.question} ${s.model} ${s.variant} ${s.n}: ${s.reason}`)
    const unsent = [
      // 考えの欄を両方付けた回が 200 なので、片方ずつの回は要らない
      ...[KIMI, GPTOSS, GLM, DEEPSEEK].map((m) => `resend ${m} reasoningOnly 1: 両方の欄を付けた回が 400 ではなかった`),
      ...[KIMI, GPTOSS, GLM, DEEPSEEK].map((m) => `resend ${m} contentOnly 1: reasoning だけの回が 400 ではなかった`),
      // gemma はすぐ stop で終わる（2回目は送る）。約5分で切られていないので、非ストリームは要らない
      ...[1, 2].map((n) => `cutoff ${GEMMA} nonstream ${n}: ストリームが約5分で切られなかった`),
    ]
    const kimi = skipped.filter((s: string) => s.startsWith(`cutoff ${KIMI} `))
    expect(kimi.length).toBe(1 - slow)
    expect(skipped.filter((s: string) => !kimi.includes(s)).sort()).toEqual(unsent.sort())
    expect(run.meta.endedAt).toBeTruthy()

    const greet = run.records.find((r) => r.question === 'greet' && r.model === GLM && r.variant === 'effort')
    expect(greet).toMatchObject({
      status: 200, finish_reason: 'stop', reasoningField: 'reasoning', done: true, contentState: '本文あり',
      usage: { completion_tokens: 900 }, changes: { max_tokens: { koto: 4096, sent: 4096 }, reasoning_effort: { koto: 'low', sent: 'low' } },
    })
    expect(greet.head.length).toBe(3)
    const summary = run.records.find((r) => r.question === 'summary')
    expect(summary.responseShape.message).toContain('reasoning_content')

    const md = run.read('summary.md')
    expect(md).toContain('| GLM-5.3-Flash | reasoning_effort low | 1 | 200 | stop | 900 |')
    expect(md).toContain('| 超えた | 超えない |')
    // 偽のまとめにある「決めたこと」は10のうち6つ
    expect(md).toContain('| 受け入れる | 上限でない | 6/10 |')
    expect(md).toContain('| 1500 | 300 |')
    expect(md).toContain('2417')
    expect(md).toContain('両方の欄を付けた回が 400 ではなかった')
    const all = ['summary.md', 'records.jsonl', 'meta.json'].map((f) => run.read(f)).join('')
    expect(all).not.toContain(FAKE_KEY)
    expect(all).not.toContain(os.homedir())
    const steps = [...screen.matchAll(/^(\d+)\/60 /gm)].map((m) => Number(m[1]))
    expect(new Set(steps).size).toBe(49 + slow)
    expect(screen).not.toContain('こんにちは。')
    expect(screen).not.toContain(FAKE_KEY)
  })

  it('条件の反対側: Kimi が速ければ送らない・gemma が length なら2回目なし・両方の欄が 400 なら reasoning だけ', async () => {
    const fake = await startFake((b) => {
      if (b.model === GEMMA) return streamReply({ finish: 'length' })
      if (b.messages.some((m: any) => m.reasoning_content)) return { status: 400, json: { error: { message: 'reasoning_content は受け付けない' } } }
      return normalReply(b)
    })
    const out = tmpDir()
    const { code, out: screen } = await runMeasure(['limits', '--only', 'cutoff,resend,greet'], { base: fake.base, out })
    await fake.close()
    expect(code, screen).toBe(0)
    const t = tally(fake.seen)
    expect(t[`${GEMMA} 32000 stream`]).toBe(1)
    expect(t[`${KIMI} 16384 stream`]).toBeUndefined()
    expect(fake.seen.filter((s) => s.body.max_tokens === 16).length).toBe(12)
    const run = readRun(out)
    expect(run.records.filter((r) => r.status === 400).length).toBe(4) // 400 で止まらない
    expect(run.meta.only).toEqual(['cutoff', 'resend', 'greet'])
    // 忙しいと速さが取れないことがある。どちらでも送らない
    expect(run.meta.skipped.map((s: any) => s.reason).join()).toMatch(/16384 が5分に届く|Kimi の速さが取れなかった/)
    expect(run.read('summary.md')).toContain('reasoning_content は受け付けない')
  })

  it('gemma のストリームが約5分で切られたら、同じ依頼を非ストリームで1回だけ送り、Kimi は送らない', async () => {
    // 「1秒」を 10 ミリ秒にして、270秒ぶんたってから、finish_reason も [DONE] もなしで切る
    const cut = streamReply({ holdMs: 2700 })
    cut.sse![3] = data({ choices: [{ delta: {} }] })
    const fake = await startFake((b) => (b.stream && b.model === GEMMA ? { ...cut, cut: true } : normalReply(b)))
    const out = tmpDir()
    const { code, out: screen } = await runMeasure(['limits', '--only', 'cutoff'], { base: fake.base, out, env: fast })
    await fake.close()
    expect(code, screen).toBe(0)
    // ストリーム1回目（切られた）→ 非ストリーム。stop で終わっていないので2回目の依頼は送らない
    expect(fake.seen.map((s) => [s.body.model, s.body.stream ?? false])).toEqual([[GEMMA, true], [GEMMA, false]])
    expect(fake.seen[1].body.messages).toEqual(fake.seen[0].body.messages)
    const run = readRun(out)
    expect(run.meta.skipped.map((s: any) => `${s.model} ${s.variant} ${s.n}: ${s.reason}`).sort()).toEqual([
      `${GEMMA} none 2: 1回目が5分より前の stop ではなかった`,
      `${GEMMA} nonstream 2: 1回目の依頼の分で確かめる`,
      `${KIMI} none 1: gemma で約5分の打ち切りを確かめる`,
    ].sort())
    expect(run.read('summary.md')).toContain('| gemma-4-31B-it | 非ストリーム | 1 | 200 |')
  })

  it('429 は待って送り直し、ヘッダーを残す。いつまでも 429 なら列ごとの枠で終えて、残りの流し方を出す', async () => {
    const fake = await startFake(() => ({ status: 429, headers: { 'retry-after': '1', 'x-ratelimit-reset': '9' }, json: { error: { message: 'rate' } } }))
    const out = tmpDir()
    const { code, out: screen } = await runMeasure(['limits', '--only', 'length'], { base: fake.base, out, env: { MEASURE_SECOND_MS: '1' } })
    await fake.close()
    expect(code, screen).toBe(1) // 使える返事が1件も無い
    // 1要求の列は 5回＋後ろで1回。Kimi（2要求）は 5＋5＋1＋1
    expect(fake.seen.length).toBe(4 * 6 + 12)
    const run = readRun(out)
    expect(run.records.length).toBe(36)
    expect(run.records[0]).toMatchObject({ status: 429, waitSeconds: 20, rateHeaders: { 'retry-after': '1', 'x-ratelimit-reset': '9' } })
    expect(run.read('summary.md')).toContain('429 のため測れなかった')
    expect(screen).toContain('混雑のため待っています')
    expect(screen).toContain('混雑のため測れなかった問いがあります。')
    expect(screen).toMatch(/zsh '.*measure-models\.sh' limits --resume \S+-limits$/m)
  })

  it('混むモデルがあっても、ほかのモデルの要求は全部送る', async () => {
    const busy = [KIMI, GLM, DEEPSEEK]
    const fake = await startFake((b) => (busy.includes(b.model) ? { status: 429, json: {} } : normalReply(b)))
    const out = tmpDir()
    const { code, out: screen } = await runMeasure(['limits'], { base: fake.base, out, env: { MEASURE_SECOND_MS: '1' } })
    await fake.close()
    expect(code, screen).toBe(5)
    const run = readRun(out)
    expect(run.meta.stopped).toBeNull()
    for (const m of busy) expect(fake.seen.filter((s) => s.body.model === m).length).toBeLessThanOrEqual(13)
    const calm = run.records.filter((r) => !busy.includes(r.model))
    expect(calm.every((r) => r.status !== 429)).toBe(true)
    expect(calm.filter((r) => r.model === GPTOSS).length).toBe(9) // 考え2・上限1・あいさつ4・まとめ2
    expect(run.meta.skipped.some((s: any) => s.reason.includes('送り直しの枠を使い切った'))).toBe(true)
    expect(run.meta.skipped.every((s: any) => busy.includes(s.model) || !s.reason.includes('枠'))).toBe(true)
  })

  it('後ろに回した要求が通ったら、その結果を待っていた要求も送る', async () => {
    let phi = 0
    const fake = await startFake((b) => (b.model === PHI && ++phi <= 5 ? { status: 429, json: {} } : normalReply(b)))
    const out = tmpDir()
    const { code, out: screen } = await runMeasure(['limits', '--only', 'context'], { base: fake.base, out, env: { MEASURE_SECOND_MS: '1' } })
    await fake.close()
    expect(code, screen).toBe(0)
    expect(fake.seen.filter((s) => s.body.model === PHI).map((s) => s.body.max_tokens)).toEqual([...Array(6).fill(16384), 4096 - 2417 - 32])
    expect(readRun(out).meta.skipped).toEqual([])
    expect(screen).not.toContain('測れなかった')
  })

  it('途中でキーが使えなくなっても、済んだ分を残して続けられる1行を出す', async () => {
    let n = 0
    const fake = await startFake((b) => (++n > 5 ? { status: 401, json: { error: { message: 'no' } } } : normalReply(b)))
    const { code, out: screen } = await runMeasure(['limits', '--only', 'greet'], { base: fake.base, out: tmpDir() })
    await fake.close()
    expect(code, screen).toBe(1)
    expect(screen.match(/キーが使えませんでした/g)).toHaveLength(1)
    expect(screen).toMatch(/済んだ分を残して続きから流すには、次の1行を実行してください:\n.*limits --resume \S+-limits$/m)
  })

  it('401・403 は残りを送らず 1', async () => {
    for (const status of [401, 403]) {
      const fake = await startFake(() => ({ status, json: { error: { message: 'no' } } }))
      const out = tmpDir()
      const { code, out: screen } = await runMeasure(['limits'], { base: fake.base, out })
      await fake.close()
      expect(code, screen).toBe(1)
      expect(screen).toContain('キーが使えませんでした。')
      expect(screen.match(/キーが使えませんでした/g)).toHaveLength(1)
      expect(screen).not.toContain('--resume')
      expect(fake.seen.length).toBeLessThanOrEqual(8) // 列ごとの1件目まで
      expect(readRun(out).meta.stopped).toContain('キーが使えなかった')
    }
  })

  it('回線の失敗は残りを送らず 3（--net も 3）', async () => {
    const fake = await startFake()
    await fake.close()
    const out = tmpDir()
    const env = { MEASURE_NET_RESUME_MS: '0', MEASURE_NET_RETRY_MS: '0' }
    const { code, out: screen } = await runMeasure(['limits', '--only', 'length'], { base: fake.base, out, env })
    expect(code).toBe(3)
    expect(screen).toContain('回線が戻るのを待っています')
    expect(screen.match(/回線が戻るのを待っています/g)).toHaveLength(1)
    expect(screen).toMatch(/limits --resume \S+-limits$/m)
    const run = readRun(out)
    expect(run.records.length).toBeLessThanOrEqual(5) // 各モデルの列の1件目だけ
    expect(run.records.every((r) => r.status === null)).toBe(true)
    expect(run.records.length + run.meta.skipped.length).toBe(6) // 送らなかった分も残る
    expect(run.meta.skipped.every((s: any) => s.reason === '回線の失敗で止めた')).toBe(true)
    const net = await runMeasure(['limits', '--net'], { base: fake.base, key: null, env: { MEASURE_NET_WAIT_MS: '0' } })
    expect(net.code).toBe(3)
  })

  it('転送は追わない', async () => {
    const fake = await startFake(() => ({ status: 307, headers: { Location: '/v1/elsewhere' }, json: {} }))
    const out = tmpDir()
    const { code } = await runMeasure(['limits', '--only', 'length'], { base: fake.base, out })
    await fake.close()
    expect(code).toBe(1)
    expect(fake.seen.length).toBe(6)
    expect(fake.seen.every((s) => s.url === '/v1/chat/completions')).toBe(true)
  })

  it('キーの文字が返ったら、今回のフォルダだけを消して 2（前の結果は残る）', async () => {
    const fake = await startFake((b, n, seen) => (n === 3 ? { status: 400, json: { error: { message: seen.auth } } } : normalReply(b)))
    const out = tmpDir()
    fs.mkdirSync(path.join(out, 'before-limits'))
    fs.writeFileSync(path.join(out, 'before-limits', 'summary.md'), '前の結果')
    const { code, out: screen } = await runMeasure(['limits', '--only', 'length'], { base: fake.base, out })
    await fake.close()
    expect(code).toBe(2)
    expect(fs.readdirSync(out)).toEqual(['before-limits'])
    expect(fs.readFileSync(path.join(out, 'before-limits', 'summary.md'), 'utf-8')).toBe('前の結果')
    expect(screen).not.toContain(FAKE_KEY)
  })

  it('MEASURE_BASE が 127.0.0.1 の形でなければ 1 で要求ゼロ。basic は MEASURE_BASE があれば 1 で要求ゼロ', async () => {
    const fake = await startFake()
    const out = tmpDir()
    for (const base of [`http://localhost:${fake.port}/v1`, `http://127.0.0.1:${fake.port}/v2`]) {
      expect((await runMeasure(['limits', '--only', 'length'], { base, out })).code).toBe(1)
    }
    expect((await runMeasure(['basic'], { base: fake.base, out })).code).toBe(1)
    expect((await runMeasure(['basic', '--net'], { base: fake.base, out })).code).toBe(1)
    expect((await runMeasure(['limits'], { base: fake.base, out, key: null })).code).toBe(1)
    await fake.close()
    expect(fake.seen.length).toBe(0)
    expect(fs.readdirSync(out)).toEqual([])
  })

  it('--cost は通信せず、キーが無くても出る', async () => {
    const fake = await startFake()
    const { code, out } = await runMeasure(['limits', '--cost', '--only', 'context'], { base: fake.base, key: null })
    await fake.close()
    expect(code).toBe(0)
    expect(out).toContain('要求の最大の回数: 4回')
    expect(out).toContain('実際の請求ではありません。')
    expect(fake.seen.length).toBe(0)
  })
})

/** 引数を記録してから本物を呼ぶ node と caffeinate を PATH の先に置く。 */
function fakeTools(dir: string, nodeBody?: string) {
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin)
  const log = path.join(dir, 'args.log')
  const put = (name: string, text: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n${text}\n`, { mode: 0o755 })
  put('node', nodeBody ?? `exec "${process.execPath}" "$@"`)
  put('caffeinate', 'shift\nexec "$@"')
  put('rm', 'exec /bin/rm "$@"')
  put('mktemp', 'exec /usr/bin/mktemp "$@"')
  return { bin, log: () => fs.readFileSync(log, 'utf-8') }
}

function sh(args: string[], input: string, opts: { base: string; out: string; nodeBody?: string }) {
  const dir = tmpDir()
  const tools = fakeTools(dir, opts.nodeBody)
  const env = childEnv(dir, { MEASURE_BASE: opts.base, MEASURE_OUT: opts.out, MEASURE_SECOND_MS: '10' })
  env.PATH = `${tools.bin}:${env.PATH}`
  return runChild('/bin/zsh', ['-f', SH, ...args], env, input).then((r) => ({ ...r, log: tools.log }))
}

describe.skipIf(!fs.existsSync('/bin/zsh')).concurrent('sh を偽サーバに流す', { timeout: 90_000 }, () => {
  it('最後まで流れる。前後の空白は除き、キーは子のコマンドの引数に載らない', async () => {
    const fake = await startFake()
    const out = tmpDir()
    const r = await sh(['limits'], `  ${FAKE_KEY}  \n`, { base: fake.base, out })
    await fake.close()
    expect(r.code, r.out).toBe(0)
    expect(r.out).toContain('合計: 見込み')
    expect(r.out).toContain('終わりました。AI に「終わった」と伝えてください。')
    expect(fake.seen.every((s) => s.auth === `Bearer ${FAKE_KEY}`)).toBe(true)
    expect(fake.seen.length).toBeGreaterThan(40)
    expect(r.log()).toContain('caffeinate -i node')
    expect(r.log()).not.toContain(FAKE_KEY)
    expect(r.out).not.toContain(FAKE_KEY)
    const [name] = fs.readdirSync(out)
    expect(r.out).toContain(name)
    expect(fs.existsSync(path.join(out, name, 'summary.md'))).toBe(true)
  })

  it('キーが空なら要求ゼロで 1。引数が無い・知らないときはキーを聞かずに 1', async () => {
    const fake = await startFake()
    const out = tmpDir()
    const empty = await sh(['limits', '--only', 'length'], '   \n', { base: fake.base, out })
    expect(empty.code).toBe(1)
    expect(empty.out).toContain('何もしていません')
    for (const args of [[], ['nothing']]) {
      const r = await sh(args, `${FAKE_KEY}\n`, { base: fake.base, out })
      expect(r.code).toBe(1)
      expect(r.out).toContain('使い方')
      expect(r.log()).not.toContain('--net')
    }
    await fake.close()
    expect(fake.seen.length).toBe(0)
    expect(fs.readdirSync(out)).toEqual([])
  })

  it('結果にキーの文字があれば、今回のフォルダだけを消して 2', async () => {
    const fake = await startFake()
    const out = tmpDir()
    fs.mkdirSync(path.join(out, 'before-limits'))
    fs.writeFileSync(path.join(out, 'before-limits', 'summary.md'), '前の結果')
    // 本体の代わりに、結果へキーを書いてしまう偽物
    const nodeBody = 'case "$*" in *--cost*|*--net*) exit 0;; esac\nmkdir -p "$MEASURE_RUN_DIR/sub"\nprintf "x %s y" "$SAKURA_API_KEY" > "$MEASURE_RUN_DIR/sub/.hidden"\nexit 0'
    const r = await sh(['limits'], `${FAKE_KEY}\n`, { base: fake.base, out, nodeBody })
    await fake.close()
    expect(r.code).toBe(2)
    expect(r.out).toContain('消しました')
    expect(fs.readdirSync(out)).toEqual(['before-limits'])
    expect(r.log()).not.toContain(FAKE_KEY)
  })

  it('キー違いは「終わりました」と言わず、結果の場所を出す', async () => {
    const fake = await startFake(() => ({ status: 401, json: {} }))
    const out = tmpDir()
    const r = await sh(['limits', '--only', 'length'], `${FAKE_KEY}\n`, { base: fake.base, out })
    await fake.close()
    expect(r.code).toBe(1)
    expect(r.out).toContain('キーが使えませんでした。')
    expect(r.out).not.toContain('終わりました。')
    expect(r.out).toContain(`結果: ${path.join(out, fs.readdirSync(out)[0])}`)
  })

  it('回線が無ければキーを聞かずに 3', async () => {
    const fake = await startFake()
    await fake.close()
    const out = tmpDir()
    const dir = tmpDir()
    const env = childEnv(dir, { MEASURE_BASE: fake.base, MEASURE_OUT: out, MEASURE_NET_WAIT_MS: '0' })
    const r = await runChild('/bin/zsh', ['-f', SH, 'limits', '--only', 'length'], env, `${FAKE_KEY}\n`)
    expect(r.code).toBe(3)
    expect(r.out).toContain('キーはまだ聞いていません')
    expect(fs.readdirSync(out)).toEqual([])
  })
})
