// scripts/measure-models の要約の表（summary.md）。通信はしない（本文を作る受け口は 127.0.0.1）。
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildJobs, KIMI, GLM, GEMMA, PHI } from '../scripts/lib/measure/plan.mjs'
import { buildSummary, createWriter } from '../scripts/lib/measure/report.mjs'
import { loadSource } from '../scripts/lib/measure/bodies.mjs'
import { recordOf } from '../scripts/lib/measure/requests.mjs'
import { THOUGHT_SHORT, THOUGHT_LONG } from '../scripts/lib/measure/samples.mjs'
import { tmpDir, removeTmpDirs, SUMMARY_TEXT } from './measureModelsFake'

afterAll(removeTmpDirs)

describe('要約の表', () => {
  let judge: any
  beforeAll(async () => { judge = await loadSource() }, 60_000)

  const meta = { group: 'limits', startedAt: 's', endedAt: 'e', kotoVersion: 'v', gitCommit: null, host: 'h', sent: {}, total: 0, only: null, skipped: [], stopped: null }
  const rec = (question: string, model: string, variant: string, extra: object) => ({
    question, model, variant, n: 1, attempt: 1, status: 200, seconds: 11, firstCharSeconds: 1, finish_reason: 'stop', done: undefined,
    usage: { prompt_tokens: 1200, completion_tokens: 800 }, content: 'こんにちは', reasoning: 'かんがえ', reasoningField: 'reasoning', contentState: '本文あり',
    contentLength: 5, reasoningLength: 4, marks: [] as string[], changes: { max_tokens: { sent: 4096 } }, failure: null, streamError: null, ...extra,
  })
  const rowOf = (record: object, model: string) => buildSummary([record], meta as any, judge).split('\n').find((l) => l.startsWith(`| ${model.replace('preview/', '')} |`))

  it('あいさつ: 700・4096・考えの欄・混ざりの印・途中の失敗', () => {
    const r = rec('greet', GLM, 'none', { done: true, marks: ['<think>', '</think>'] })
    expect(rowOf(r, GLM)).toBe('| GLM-5.3-Flash | 指定なし | 1 | 200 | stop | 800 | 11.0 | 4 | 5 | こんにちは | 超えた | 超えない | reasoning | <think> </think> | なし |')
  })

  it('HTTP 200 のあとの失敗は、表と「うまくいかなかった要求」に出る', () => {
    const cases: [object, string][] = [
      [{ done: false, failure: { name: 'AbortedError', code: 'ECONNRESET', message: '途中で切れた' } }, 'AbortedError ECONNRESET'],
      [{ done: true, streamError: { name: 'Timeout', code: 504, message: 'upstream timeout' } }, 'Timeout 504'],
      [{ done: false }, '[DONE] なし'],
    ]
    for (const [extra, shown] of cases) {
      for (const [q, v] of [['greet', 'none'], ['length', 'stream'], ['summary', 'none'], ['context', 'first'], ['resend', 'plain']]) {
        const md = buildSummary([rec(q, GLM, v, extra)], meta as any, judge)
        const [table, failed] = md.split('## うまくいかなかった要求')
        expect(table, `${q} ${shown}`).toContain(`| ${shown} |`)
        expect(failed.split('## 429')[0], `${q} ${shown}`).toContain(shown)
      }
    }
  })

  it('あいさつ: 本文の頭を60字まで出す', () => {
    const content = `利用者はプロジェクトを開いた直後で、\n${'あ'.repeat(80)}`
    const head = content.replace('\n', ' ').slice(0, 60)
    expect(rowOf(rec('greet', GLM, 'none', { content }), GLM)).toContain(`| ${head} |`)
  })

  const summaryRow = (text: string, extra: object = {}, message: object = { content: text }) =>
    rowOf(rec('summary', KIMI, 'none', { content: text, message, ...extra }), KIMI)!.split('|').slice(1, -1).map((c) => c.trim())
  /** 列: 本文の字数・受け入れる・残った数・残らなかったもの・見出しより前の字数・秒 */
  const pick = (c: string[]) => ({ chars: c[8], ok: c[11], count: c[13], lost: c[14], before: c[15], seconds: c[6] })

  it('まとめ: 考えの欄にだけある語は数えない（Koto が会話に残す文で数える）', () => {
    const thought = `考え: ${SUMMARY_TEXT.replace('## まとめ', '')} shopfront.jpg\n`
    const reply = `${thought}## まとめ\n- パン屋の紹介サイトを作っている。\n- 見出しの色は #7A4E2D。`
    const c = pick(summaryRow('', { reasoning: reply }, { content: null, reasoning: reply }))
    const kept = judge.acceptSummary(reply)
    expect(c).toMatchObject({ chars: String(kept.length), ok: '受け入れる', count: '1/10', before: String(thought.length) })
    expect(c.lost).toContain('access.html・朝いちばんの、まるい香り。')
  })

  it('まとめ: 受け入れない回は、残った数を出さない', () => {
    for (const extra of [{ finish_reason: 'length' }, {}]) {
      const text = 'finish_reason' in extra ? SUMMARY_TEXT : '見出しは #7A4E2D にします。'
      expect(pick(summaryRow(text, extra))).toMatchObject({ chars: String(text.length), ok: '受け入れない', count: '—', lost: '—' })
    }
  })

  it('まとめ: 300秒を超えた回は、Koto では時間切れと分かる', () => {
    expect(judge.NON_STREAM_TIMEOUT_MS).toBe(300_000)
    expect(pick(summaryRow(SUMMARY_TEXT, { seconds: 325.5 })).seconds).toBe('325.5（Koto では時間切れ）')
    expect(pick(summaryRow(SUMMARY_TEXT, { seconds: 300 })).seconds).toBe('300.0')
  })

  it('length・context・打ち切りの行', () => {
    const length = rec('length', GLM, 'stream', { done: true, finish_reason: 'length', content: '', contentState: '空文字', changes: { max_tokens: { sent: 64 } } })
    expect(rowOf(length, GLM)).toBe('| GLM-5.3-Flash | ストリーム | 1 | 200 | length | 空文字 | 0 | 4 | reasoning | 800 | あり | — | なし |')
    const context = rec('context', PHI, 'first', { inputEstimate: 600, done: true })
    expect(rowOf(context, PHI)).toContain('| 600 | 1200 | 2.00 |')
    const cutoff = rec('cutoff', GEMMA, 'none', { done: true, textChunks: 7 })
    expect(rowOf(cutoff, GEMMA)).toBe('| gemma-4-31B-it | ストリーム | 1 | 200 | stop | — | あり | なし | 11.0 | 1.0 | 800 | 80.0 トークン/秒 | 5 | 4 | 7 |')
  })

  it('打ち切りが切れて usage が無い回は、かけらの数を秒で割って出す', () => {
    const long = '1,'.repeat(3000)
    const job = buildJobs().find((j) => j.id === `cutoff/${GEMMA}/none/1`)!
    const r = { attempt: 1, status: 200, seconds: 301, firstCharSeconds: 1, usage: null, finish_reason: null, done: false, textChunks: 18000,
      content: long, reasoning: '', headers: {}, raw: '', failure: { name: 'AbortedError', code: 'ECONNRESET', message: 'x' } }
    const record: any = recordOf(job, { changes: { max_tokens: { sent: 32000 } }, inputEstimate: 50 }, r)
    expect(record.content.length).toBeLessThan(1100)
    expect(record.contentLength).toBe(6000)
    expect(record).not.toHaveProperty('outputEstimate')
    expect(rowOf(record, GEMMA)).toContain('| — | 約60 かけら/秒 |')
    const note = '1かけらは、ほぼ1トークンです（確かめていません）。'
    expect(buildSummary([record], meta as any, judge)).toContain(note)
    expect(buildSummary([rec('cutoff', GEMMA, 'none', {})], meta as any, judge)).not.toContain(note)
    const capped = rec('greet', GLM, 'none', { usage: null, finish_reason: 'length' })
    expect(rowOf(capped, GLM)).toContain('| 超えた | 4096 で打ち切り |')
  })

  it('打ち切りの非ストリームは、形と時間切れが分かる', () => {
    const r = rec('cutoff', GEMMA, 'nonstream', { seconds: 301, firstCharSeconds: null, usage: { completion_tokens: 3010 } })
    expect(rowOf(r, GEMMA)).toBe('| gemma-4-31B-it | 非ストリーム | 1 | 200 | stop | — | — | なし | 301.0（Koto では時間切れ） | — | 3010 | 10.0 トークン/秒 | 5 | 4 | — |')
  })

  it('考えの送り返し: 終わり方と字数、送った考えの大きさ', () => {
    const md = buildSummary([rec('resend', GLM, 'plain', { finish_reason: 'length' }), rec('resend', GLM, 'contentOnly', { usage: { prompt_tokens: 1300 } })], meta as any, judge)
    expect(md).toContain(`送った考えの見積り: reasoning_content ${judge.estimateTokens(THOUGHT_SHORT)}・reasoning ${judge.estimateTokens(THOUGHT_LONG)} トークン`)
    expect(md).toContain('| GLM-5.3-Flash | 考えの欄なし | 200 | length | 5 | 4 | 1200 | — |')
    expect(md).toContain('| GLM-5.3-Flash | reasoning_content だけ | 200 | stop | 5 | 4 | 1300 | 100 |')
  })

  it('書き出しは手元のパスを <home> にする', () => {
    const dir = tmpDir()
    createWriter(dir, () => {}).file('a.txt', `${os.homedir()}/x`)
    expect(fs.readFileSync(path.join(dir, 'a.txt'), 'utf-8')).toBe('<home>/x')
  })
})
