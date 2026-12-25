// report.mjs — 記録（records.jsonl・meta.json）と要約（summary.md）。要約は数字と事実だけ（結論は書かない）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SAMPLE_FACTS, THOUGHT_SHORT, THOUGHT_LONG } from './samples.mjs'
import { QUESTION_LABEL, buildJobs, speedOf } from './plan.mjs'

/** 結果に手元のパスを書かない。 */
export function scrub(text, home = os.homedir()) {
  return home && home.length > 1 ? String(text).split(home).join('<home>') : String(text)
}

const two = (n) => String(n).padStart(2, '0')
export const stampOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`

/**
 * 今回の結果のフォルダを新しく作る（すでにある物は使わない・消さない）。
 * requested（sh が先に決めた名前）は、outRoot の直下でまだ無いものだけ受ける。
 */
export function createRunDir(outRoot, group, requested, now = new Date()) {
  fs.mkdirSync(outRoot, { recursive: true })
  if (requested) {
    if (path.dirname(path.resolve(requested)) !== path.resolve(outRoot)) throw new Error('結果のフォルダの指定が出力先の直下ではありません')
    fs.mkdirSync(requested)
    return path.resolve(requested)
  }
  const base = path.join(outRoot, `${stampOf(now)}-${group}`)
  for (let n = 1; ; n++) {
    const dir = n === 1 ? base : `${base}-${n}`
    try { fs.mkdirSync(dir); return dir } catch (e) { if (e.code !== 'EEXIST') throw e }
  }
}

/** 書き出しの口。1件ごとにすぐ書く。guard はキーの点検（見つかれば投げる）。 */
export function createWriter(dir, guard) {
  const write = (name, text, append = false) => {
    const t = scrub(text)
    guard(t)
    fs[append ? 'appendFileSync' : 'writeFileSync'](path.join(dir, name), t)
  }
  return {
    dir,
    records: [],
    add(record) { write('records.jsonl', JSON.stringify(record) + '\n', true); this.records.push(record) },
    meta(meta) { write('meta.json', JSON.stringify(meta, null, 2) + '\n') },
    file(name, text) { write(name, text) },
    remove() { fs.rmSync(dir, { recursive: true, force: true }) },
  }
}

const short = (model) => model.replace(/^preview\//, '')
const cell = (v) => (v == null || v === '' ? '—' : String(v).replace(/\|/g, '\\|').replace(/\s+/g, ' '))
const table = (head, rows) => (rows.length
  ? [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n')
  : '記録なし')
const num = (v, d = 1) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : null)
const out = (r) => r.usage?.completion_tokens ?? null
const inp = (r) => r.usage?.prompt_tokens ?? null

export const variantLabel = (r) => {
  if (r.question === 'resend') return { plain: '考えの欄なし', both: 'reasoning_content と reasoning', reasoningOnly: 'reasoning だけ', contentOnly: 'reasoning_content だけ' }[r.variant]
  if (r.question === 'cutoff') return r.variant === 'nonstream' ? '非ストリーム' : 'ストリーム'
  if (r.question === 'length') return r.variant === 'stream' ? 'ストリーム' : '非ストリーム'
  if (r.question === 'context') return r.variant === 'first' ? '1回目' : '縮めて送り直し'
  if (r.variant === 'effort') return `reasoning_effort ${r.changes?.reasoning_effort?.sent}`
  return '指定なし'
}

/** limit を超えたか（超える前に上限で止まった回も分ける）。 */
export function overOf(r, limit) {
  const o = out(r)
  if (r.finish_reason === 'length' && r.changes?.max_tokens?.sent <= limit) return `${limit} で打ち切り`
  // usage が無くても、length なら送った上限まで出ている
  if (o == null) return r.finish_reason === 'length' && r.changes?.max_tokens?.sent > limit ? '超えた' : null
  return o > limit ? '超えた' : '超えない'
}

/** 同じ要求の最後の試みだけ（429 の送り直しの前の行を除く）。 */
export function lastAttempts(records) {
  const m = new Map()
  for (const r of records) m.set(`${r.question}/${r.model}/${r.variant}/${r.n}`, r)
  return [...m.values()]
}

/** HTTP 200 のあとの失敗（切断・時間切れ・ストリームの中の error・[DONE] なし）。無ければ null。 */
export function midFailureOf(r) {
  if (r.status !== 200) return null
  const named = r.failure ?? r.streamError
  if (named) return `${named.name ?? 'error'} ${named.code ?? ''}`.trim()
  return r.done === false ? '[DONE] なし' : null
}
const midCell = (r) => (r.status === 200 ? midFailureOf(r) ?? 'なし' : null)

/** 打ち切りの速さ。usage が無い回は、かけらの数で出す（トークンとは単位を分ける）。 */
function cutSpeed(r) {
  if (out(r) != null) {
    const v = num(speedOf(r))
    return { speed: v && `${v} トークン/秒`, chunks: false }
  }
  const span = r.seconds - (r.firstCharSeconds ?? 0)
  return r.textChunks > 0 && span > 0 ? { speed: `約${num(r.textChunks / span, 0)} かけら/秒`, chunks: true } : { speed: null, chunks: false }
}

/** 決めたことのうち、文に残らなかったものの名前。 */
export const lostFacts = (text) => SAMPLE_FACTS
  .filter((f) => !f.any.some((p) => (typeof p === 'string' ? String(text ?? '').includes(p) : p.test(String(text ?? '')))))
  .map((f) => f.name)

const HEAD_CHARS = 60
const excerpt = (r) => (r.errorMessage ?? r.failure?.message ?? r.streamError?.message ?? '').slice(0, 200)

/** 非ストリームの秒。Koto の待ちの上限を超えた回には印を付ける。 */
function chatSeconds(r, judge) {
  const s = num(r.seconds)
  return s != null && r.seconds * 1000 > judge.NON_STREAM_TIMEOUT_MS ? `${s}（Koto では時間切れ）` : s
}

/** judge は Koto の実物（pickContent・acceptSummary・isOutputLimit ほか）。 */
export function buildSummary(records, meta, judge) {
  // 表の並びは、届いた順でなく問いの表の順（モデル・指定がまとまる）
  const order = new Map(buildJobs().map((j, i) => [j.id, i]))
  const rank = (r) => order.get(`${r.question}/${r.model}/${r.variant}/${r.n}`) ?? order.size
  const all = lastAttempts(records).sort((a, b) => rank(a) - rank(b))
  const of = (q) => all.filter((r) => r.question === q)
  const common = (r) => [short(r.model), variantLabel(r), r.n, r.status ?? r.failure?.name, r.finish_reason]
  const sections = []
  const add = (q, body) => { if (of(q).length) sections.push(`## ${QUESTION_LABEL[q]}（${q}）\n\n${body(of(q))}`) }

  add('greet', (rs) => table(
    ['モデル', '指定', '回', 'HTTP', 'finish_reason', 'completion_tokens', '秒', '考えの字数', '本文の字数', '本文の頭', '700 超', '4096 超', '考えの欄', '混ざりの印', '途中の失敗'],
    rs.map((r) => [...common(r), out(r), num(r.seconds), r.reasoning.length, r.content.length, r.content.slice(0, HEAD_CHARS), overOf(r, 700), overOf(r, 4096),
      r.reasoningField, r.marks.join(' '), midCell(r)]),
  ))
  add('summary', (rs) => table(
    ['モデル', '指定', '回', 'HTTP', 'finish_reason', 'completion_tokens', '秒', '考えの字数', '本文の字数', '700 超', '4096 超', 'まとめとして受け入れる', '出力の上限の判定', '決めたことが残った数', '残らなかったもの', '## まとめ より前の字数', 'まとめの文の欄', '考えの欄', '混ざりの印', '途中の失敗'],
    rs.map((r) => {
      const ok = r.status === 200 && r.message
      // Koto が使う文（本文が空なら考えの欄）から、会話に残す文を実物で取り出して数える
      const text = ok ? judge.pickContent(r.message) : r.content
      const limit = ok && judge.isOutputLimit(r.finish_reason)
      const kept = ok && !limit ? judge.acceptSummary(text) : null
      const lost = kept == null ? null : lostFacts(kept)
      const at = ok ? text.trim().lastIndexOf(judge.SUMMARY_HEADING) : -1
      const from = !ok ? null : !text ? '無し' : text === r.content ? '本文' : '考えの欄'
      return [...common(r), out(r), chatSeconds(r, judge), r.reasoning.length, (kept ?? text).length, overOf(r, 700), overOf(r, 4096),
        ok ? (kept != null ? '受け入れる' : '受け入れない') : null,
        ok ? (limit ? '上限' : '上限でない') : null,
        lost && `${SAMPLE_FACTS.length - lost.length}/${SAMPLE_FACTS.length}`,
        lost && lost.join('・'),
        at >= 0 ? at : null,
        from, r.reasoningField, r.marks.join(' '), midCell(r)]
    }),
  ))
  add('length', (rs) => table(
    ['モデル', '形', '回', 'HTTP', 'finish_reason', '本文の状態', '本文の字数', '考えの字数', '考えの欄', 'completion_tokens', '[DONE]', '混ざりの印', '途中の失敗'],
    rs.map((r) => [...common(r), r.contentState, r.content.length, r.reasoning.length, r.reasoningField, out(r), r.variant === 'stream' ? (r.done ? 'あり' : 'なし') : null, r.marks.join(' '), midCell(r)]),
  ))
  add('cutoff', (rs) => {
    const speeds = rs.map(cutSpeed)
    const rows = rs.map((r, i) => [short(r.model), variantLabel(r), r.n, r.status ?? r.failure?.name, r.finish_reason, r.stop_reason,
      r.variant === 'nonstream' ? null : r.done ? 'あり' : 'なし', midCell(r), r.variant === 'nonstream' ? chatSeconds(r, judge) : num(r.seconds),
      num(r.firstCharSeconds), out(r), speeds[i].speed, r.contentLength, r.reasoningLength, r.textChunks])
    const head = ['モデル', '形', '依頼', 'HTTP', 'finish_reason', 'stop_reason', '[DONE]', '途中の失敗', '秒', '最初の文字まで', 'completion_tokens', '速さ', '本文の字数', '考えの字数', '中身のあるかけら']
    return table(head, rows) + (speeds.some((s) => s.chunks) ? '\n\n1かけらは、ほぼ1トークンです（確かめていません）。' : '')
  })
  add('context', (rs) => table(
    ['モデル', '形', '送った max_tokens', 'HTTP', '入力の見積り', '実際の入力', '実際÷見積り', 'finish_reason', '本文の字数', 'エラー', '途中の失敗'],
    rs.map((r) => {
      const real = inp(r) ?? (Number(/has (\d+) input tokens/i.exec(r.errorMessage ?? '')?.[1]) || null)
      return [short(r.model), variantLabel(r), r.changes.max_tokens.sent, r.status ?? r.failure?.name, r.inputEstimate, real,
        real ? num(real / r.inputEstimate, 2) : null, r.finish_reason, r.content.length, excerpt(r), midCell(r)]
    }),
  ))
  add('resend', (rs) => {
    const sent = `送った考えの見積り: reasoning_content ${judge.estimateTokens(THOUGHT_SHORT)}・reasoning ${judge.estimateTokens(THOUGHT_LONG)} トークン`
    return `${sent}\n\n` + table(
      ['モデル', '形', 'HTTP', 'finish_reason', '本文の字数', '考えの字数', 'prompt_tokens', '考えの欄なしとの差', 'エラー', '途中の失敗'],
      rs.map((r) => {
        const base = rs.find((x) => x.model === r.model && x.variant === 'plain')
        const diff = r.variant !== 'plain' && inp(r) != null && base && inp(base) != null ? inp(r) - inp(base) : null
        return [short(r.model), variantLabel(r), r.status ?? r.failure?.name, r.finish_reason, r.content.length, r.reasoning.length, inp(r), diff, excerpt(r), midCell(r)]
      }),
    )
  })

  const limited = records.filter((r) => r.status === 429)
  const failed = all.filter((r) => r.status !== 200 || midFailureOf(r))
  const why = (r) => (r.status === 429 ? '429 のため測れなかった' : [midFailureOf(r), excerpt(r)].filter(Boolean).join(' '))
  return [
    `# 測りの記録（${meta.group}）`,
    '',
    `- 始め: ${meta.startedAt}`,
    `- 終わり: ${meta.endedAt ?? '（途中）'}`,
    `- Koto の版: ${meta.kotoVersion}（コミット ${meta.gitCommit ?? '不明'}）`,
    `- 宛先: ${meta.host}`,
    `- 送った回数: ${meta.total}（${Object.entries(meta.sent).map(([q, n]) => `${q} ${n}`).join('・') || 'なし'}）`,
    ...(meta.only ? [`- 絞り: ${meta.only.join(',')}`] : []),
    ...(meta.stopped ? [`- 途中で止めた: ${meta.stopped}`] : []),
    '',
    sections.join('\n\n'),
    '',
    '## うまくいかなかった要求',
    '',
    table(['問い', 'モデル', '形', '回', 'HTTP', '内容'], failed.map((r) => [r.question, short(r.model), variantLabel(r), r.n, r.status ?? r.failure?.name, why(r)])),
    '',
    '## 429',
    '',
    table(['時刻', '問い', 'モデル', '何回目の試み', '待った秒', 'ヘッダー'], limited.map((r) => [r.startedAt, r.question, short(r.model), r.attempt, r.waitSeconds, JSON.stringify(r.rateHeaders)])),
    '',
    '## 送らなかった要求',
    '',
    table(['問い', 'モデル', '形', '回', '理由'], meta.skipped.map((s) => [s.question, short(s.model), s.variant, s.n, s.reason])),
    '',
  ].join('\n')
}
