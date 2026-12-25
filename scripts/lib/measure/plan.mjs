// plan.mjs — 測りの表（問い・モデル・回数・上限・指定・見込み）。純粋（通信もファイルも触らない）。
// 1要求＝1件の job。送るかどうかが前の結果で決まるものは when を持ち、decide() が判断する。

export const KIMI = 'preview/Kimi-K2.7-Code'
export const GLM = 'preview/GLM-5.3-Flash'
export const DEEPSEEK = 'preview/DeepSeek-V4.1-Flash-1017'
export const GPTOSS = 'gpt-oss-120b'
export const QWEN = 'preview/Qwen3.6-35B-A3B'
export const GEMMA = 'preview/gemma-4-31B-it'
export const PHI = 'preview/Phi-4-mini-instruct-cpu'
export const LLMJP = 'llm-jp-3.1-8x13b-instruct4'

/**
 * 考えを止める・弱める指定（ここ1か所）。表に無いモデルには何も付けない。
 * Kimi には指定を送らない（公式が禁じている）。gpt-oss は none を受け付けないので low。
 */
export const EFFORT = Object.freeze({
  [GPTOSS]: { reasoning_effort: 'low' },
  [QWEN]: { reasoning_effort: 'none' },
  [DEEPSEEK]: { reasoning_effort: 'none' },
  [GLM]: { reasoning_effort: 'low' },
})
export const effortFor = (model) => (Object.prototype.hasOwnProperty.call(EFFORT, model) ? { ...EFFORT[model] } : {})

/** 送る max_tokens（Koto の値からここへ上書きする。context は Koto の値のまま）。 */
export const MAX_TOKENS = Object.freeze({ greet: 4096, summary: 8192, length: 64, cutoffGemma: 32000, cutoffKimi: 16384, context: 16384, resend: 16 })
/** context の送り直しの上限（読める長さ 4,096 より小さくなる。見込みの最大の計算に使う）。 */
export const CONTEXT_RETRY_MAX = 4096

export const QUESTIONS = ['greet', 'summary', 'length', 'cutoff', 'context', 'resend']
export const QUESTION_LABEL = { greet: 'あいさつ', summary: 'まとめ', length: '上限で止まる', cutoff: '5分の打ち切り', context: '読める長さ', resend: '考えの送り返し' }

/** 同じモデルの列の中の順（小さいものから。打ち切りは最後）。 */
const ORDER = ['resend', 'length', 'greet', 'summary', 'context', 'cutoff']

/** 429 の送り直しの枠。モデルの列ごとに持つ（混雑した列が、ほかの列の分を使わない）。 */
export const LANE_RETRY = 10
/** 1要求の返事を待つ最長の秒数（打ち切りの約5分より長くする）。 */
export const TIMEOUT_SECONDS = 420
/** 打ち切りの確かめで、この秒数より前に stop で終わったら別の依頼でもう1回。 */
export const CUTOFF_SECONDS = 300
/** この幅の秒数で、上限以外の終わり方をしたら「約5分で切られた」とみなす。 */
export const CUT_FROM_SECONDS = 240
export const CUT_TO_SECONDS = 400
/** 最後まで届いた stop を、打ち切りと見る最小の秒数。これより短ければ、自分から書き終えた回。 */
export const CUT_FINISHED_SECONDS = 290
/** 速さの見本にする最小の出力（これより短い返事の速さは当てにならない）。 */
export const SPEED_MIN_TOKENS = 200

export const CUTOFF_PROMPTS = [
  '1 から 1000000 までの数を、カンマで区切って順に書き続けてください。省略せず、説明も書かないでください。',
  '架空の町の名前を、番号を付けて1行に1つずつ、5000 個書き続けてください。省略せず、説明も書かないでください。',
]

const GREET_MODELS = [KIMI, GLM, DEEPSEEK, GPTOSS, QWEN]
const EFFORT_MODELS = [GPTOSS, QWEN, DEEPSEEK, GLM]
const RESEND_MODELS = [KIMI, GPTOSS, GLM, DEEPSEEK]

function allJobs() {
  const jobs = []
  // after: ほかのモデルの列で先に決まっていなければならない job。exclusive: 同じ印の中で送るのは多くても1つ
  const add = (question, model, variant, n, extra = {}) => jobs.push({ id: `${question}/${model}/${variant}/${n}`, question, model, variant, n, when: null, expected: true, after: [], exclusive: null, ...extra })
  for (const m of GREET_MODELS) {
    for (const n of [1, 2]) {
      add('greet', m, 'none', n)
      if (EFFORT_MODELS.includes(m)) add('greet', m, 'effort', n)
    }
  }
  for (const [m, count] of [[KIMI, 2], [GLM, 2], [GPTOSS, 1], [QWEN, 1], [DEEPSEEK, 1]]) {
    for (let n = 1; n <= count; n++) add('summary', m, 'none', n)
    if (EFFORT_MODELS.includes(m)) add('summary', m, 'effort', 1, { when: 'effortOk' })
  }
  for (const m of GREET_MODELS) add('length', m, 'stream', 1)
  add('length', KIMI, 'nonstream', 1)
  add('cutoff', GEMMA, 'none', 1)
  add('cutoff', GEMMA, 'none', 2, { when: 'cutoffRetry', expected: false })
  // 非ストリームは、切られたストリームと同じ依頼（n は依頼の番号）
  add('cutoff', GEMMA, 'nonstream', 1, { when: 'gemmaNonstream', exclusive: 'cutoffExtra' })
  add('cutoff', GEMMA, 'nonstream', 2, { when: 'gemmaNonstream', exclusive: 'cutoffExtra', expected: false })
  add('cutoff', KIMI, 'none', 1, { when: 'kimiCutoff', exclusive: 'cutoffExtra', expected: false, after: [`cutoff/${GEMMA}/none/1`, `cutoff/${GEMMA}/none/2`] })
  for (const m of [PHI, LLMJP]) {
    add('context', m, 'first', 1)
    add('context', m, 'retry', 1, { when: 'contextRetry', expected: false })
  }
  for (const m of RESEND_MODELS) {
    add('resend', m, 'plain', 1)
    add('resend', m, 'both', 1)
    add('resend', m, 'reasoningOnly', 1, { when: 'reasoningOnly', expected: false })
    add('resend', m, 'contentOnly', 1, { when: 'contentOnly', expected: false })
  }
  return jobs
}

/** 送る順に並べた job の一覧。only があれば、その問いだけ。 */
export function buildJobs(only = null) {
  return allJobs()
    .filter((j) => !only || only.includes(j.question))
    .map((j, i) => [j, i])
    .sort((a, b) => ORDER.indexOf(a[0].question) - ORDER.indexOf(b[0].question) || a[1] - b[1])
    .map(([j]) => j)
}

/** モデルごとの列。 */
export function lanesOf(jobs) {
  const lanes = new Map()
  for (const j of jobs) {
    if (!lanes.has(j.model)) lanes.set(j.model, [])
    lanes.get(j.model).push(j)
  }
  return [...lanes.values()]
}

/** 回数を数える単位。exclusive の組は、まとめて1つ。 */
const slotOf = (job) => job.exclusive ?? job.id

/** 問いごとの最大の回数（429 の送り直しは数えない）。 */
export function questionCaps(jobs) {
  const slots = {}
  for (const j of jobs) (slots[j.question] ??= new Set()).add(slotOf(j))
  return Object.fromEntries(Object.entries(slots).map(([q, s]) => [q, s.size]))
}
export const totalCap = (jobs) => Object.values(questionCaps(jobs)).reduce((s, n) => s + n, 0) + lanesOf(jobs).length * LANE_RETRY

/** job の送る・送らないや中身が other の結果で決まるか（同じモデルの列の中）。 */
export function dependsOn(job, other) {
  if (!job.when || other.id === job.id || other.model !== job.model) return false
  if (job.when === 'effortOk') return other.question === 'greet' && other.variant === 'effort'
  if (job.when === 'cutoffRetry') return other.question === 'cutoff' && other.variant === 'none' && other.n === 1
  if (job.when === 'gemmaNonstream') return other.question === 'cutoff' && other.variant === 'none'
  if (job.when === 'kimiCutoff') return other.question !== 'cutoff'
  if (job.when === 'contextRetry') return other.question === 'context' && other.variant === 'first'
  return other.question === 'resend' && other.variant === (job.when === 'contentOnly' ? 'reasoningOnly' : 'both')
}

/** max_tokens の値（job ごと。context の送り直しは実行時に決まる）。 */
export function maxTokensOf(job) {
  if (job.question === 'cutoff') return job.model === KIMI ? MAX_TOKENS.cutoffKimi : MAX_TOKENS.cutoffGemma
  if (job.question === 'context' && job.variant === 'retry') return CONTEXT_RETRY_MAX
  return MAX_TOKENS[job.question]
}

/** 見込みの出力（仮定）。 */
export function expectedOut(job) {
  if (job.question === 'greet') return job.variant === 'effort' ? 600 : 1600
  if (job.question === 'summary') return 2500
  if (job.question === 'length') return 64
  if (job.question === 'cutoff') return job.model === KIMI ? MAX_TOKENS.cutoffKimi : MAX_TOKENS.cutoffGemma
  if (job.question === 'context') return 600
  return 16
}

// ── 送るかどうか ────────────────────────────────────────────────────
// results は job の id → 結果（送った回だけ入る。429 で測れなかった回も入る）。

/**
 * 使える速さ（出力トークン ÷ 最初の文字から終わりまでの秒）。取れなければ null。
 * 最初の文字の時刻が無い回（非ストリーム）は全体の秒で割る（実際より遅めに出る）。
 */
export function speedOf(r) {
  const out = r?.usage?.completion_tokens
  if (!r || r.status !== 200 || typeof out !== 'number' || out < SPEED_MIN_TOKENS) return null
  const span = r.seconds - (r.firstCharSeconds ?? 0)
  return span > 0 ? out / span : null
}

/** 約5分で切られた回か（records.jsonl に残る項目だけで決める）。 */
export function cutAtFive(r) {
  if (!r || r.finish_reason === 'length') return false
  // 最後まで届いた stop は、5分の手前なら自分から書き終えた回
  const finished = r.finish_reason === 'stop' && r.done !== false && !r.failure && !r.streamError
  return r.seconds >= (finished ? CUT_FINISHED_SECONDS : CUT_FROM_SECONDS) && r.seconds <= CUT_TO_SECONDS
}

/**
 * job を送るか。送らないなら { skip: 理由 }、送るなら { skip: null }。
 * safeMaxTokens・isContextLimitError は Koto の実物を渡す（context の送り直し）。
 */
export function decide(job, results, fns) {
  const send = { skip: null }
  const get = (question, variant, n = 1, model = job.model) => results.get(`${question}/${model}/${variant}/${n}`)
  if (!job.when) return send
  if (job.when === 'effortOk') {
    const tried = [get('greet', 'effort', 1), get('greet', 'effort', 2)].filter(Boolean)
    return tried.length && tried.every((r) => r.status !== 200) ? { skip: 'あいさつの指定ありが2回とも HTTP 200 でなかった' } : send
  }
  if (job.when === 'cutoffRetry') {
    const first = get('cutoff', 'none', 1)
    if (first && first.status === 200 && first.finish_reason === 'stop' && first.seconds < CUTOFF_SECONDS && !cutAtFive(first)) return send
    return { skip: '1回目が5分より前の stop ではなかった' }
  }
  if (job.when === 'gemmaNonstream') {
    const cut = (n) => cutAtFive(get('cutoff', 'none', n))
    // 1回目が切られていれば、2回目の分は送らない（非ストリームは1回だけ）
    if (job.n === 2 && cut(1)) return { skip: '1回目の依頼の分で確かめる' }
    return cut(job.n) ? send : { skip: 'ストリームが約5分で切られなかった' }
  }
  if (job.when === 'kimiCutoff') {
    if ([1, 2].some((n) => cutAtFive(get('cutoff', 'none', n, GEMMA)))) return { skip: 'gemma で約5分の打ち切りを確かめる' }
    const speeds = [...results.values()].filter((r) => r.model === job.model).map(speedOf).filter((v) => v != null)
    if (!speeds.length) return { skip: 'Kimi の速さが取れなかった' }
    const max = Math.max(...speeds)
    if (max * CUTOFF_SECONDS >= MAX_TOKENS.cutoffKimi) return { skip: `速さの最大 ${max.toFixed(1)} トークン/秒なら 16384 が5分に届く` }
    return send
  }
  if (job.when === 'contextRetry') {
    const first = get('context', 'first')
    const msg = first?.errorMessage ?? ''
    const safe = first?.status === 400 && fns.isContextLimitError(msg) ? fns.safeMaxTokens(msg, MAX_TOKENS.context) : null
    return safe == null ? { skip: '1回目が縮めて送り直せる 400 ではなかった' } : { skip: null, maxTokens: safe }
  }
  if (job.when === 'reasoningOnly') {
    return get('resend', 'both')?.status === 400 ? send : { skip: '両方の欄を付けた回が 400 ではなかった' }
  }
  if (job.when === 'contentOnly') {
    return get('resend', 'reasoningOnly')?.status === 400 ? send : { skip: 'reasoning だけの回が 400 ではなかった' }
  }
  throw new Error(`知らない条件: ${job.when}`)
}

// ── 見込み ──────────────────────────────────────────────────────────
const yen = (price, i, o) => (i * price.in + o * price.out) / 1e6

/**
 * 問いごとの回数・見込みの円・最大の円と、かかる時間の目安。
 * inputOf(job) は入力の見積り（トークン）。pricing は Koto の料金表。
 */
export function estimate(jobs, inputOf, pricing) {
  const rows = new Map()
  const lanes = new Map()
  const groups = new Map() // exclusive の組は、いちばん大きい1つで数える
  for (const j of jobs) {
    const price = pricing[j.model]
    if (!price) throw new Error(`料金表に無いモデル: ${j.model}`)
    const row = rows.get(j.question) ?? { question: j.question, count: 0, expected: 0, max: 0 }
    const input = inputOf(j)
    const max = yen(price, input, maxTokensOf(j))
    if (!j.exclusive) {
      row.count++
      row.max += max
    } else {
      const g = groups.get(j.exclusive)
      if (!g) row.count++
      row.max += Math.max(0, max - (g ?? 0))
      groups.set(j.exclusive, Math.max(max, g ?? 0))
    }
    if (j.expected) row.expected += yen(price, input, expectedOut(j))
    rows.set(j.question, row)
    // 時間の目安: 毎秒30トークンと置き、1要求は5分まで、次の要求まで2秒
    // 最長は、どの要求も返事が来ずに時間切れになった場合（同じ列の exclusive の組は1回）
    const t = lanes.get(j.model) ?? { expected: 0, worst: 0, groups: new Set() }
    if (j.expected) t.expected += Math.min(expectedOut(j) / 30, 300) + 2
    if (!t.groups.has(slotOf(j))) t.worst += TIMEOUT_SECONDS + 2
    t.groups.add(slotOf(j))
    lanes.set(j.model, t)
  }
  const list = QUESTIONS.filter((q) => rows.has(q)).map((q) => rows.get(q))
  const sum = (k) => list.reduce((s, r) => s + r[k], 0)
  const longest = (k) => Math.max(0, ...[...lanes.values()].map((t) => t[k]))
  return { rows: list, expected: sum('expected'), max: sum('max'), count: sum('count'), minutes: Math.ceil(longest('expected') / 60), worstMinutes: Math.ceil(longest('worst') / 60), lanes: lanes.size }
}

export function formatEstimate(e) {
  return [
    '見込み（limits）',
    ...e.rows.map((r) => `  ${QUESTION_LABEL[r.question]} ${r.question}: 最大${r.count}回 / 見込み ${r.expected.toFixed(2)}円 / 最大 ${r.max.toFixed(2)}円`),
    `合計: 見込み ${e.expected.toFixed(2)}円 / 最大 ${e.max.toFixed(2)}円`,
    `要求の最大の回数: ${e.count}回（ほかに 429 の送り直し モデルごとに${LANE_RETRY}回・合わせて${e.lanes * LANE_RETRY}回まで）`,
    `かかる時間の目安: 約${e.minutes}分（返事が来ないときは最長 約${e.worstMinutes}分。混雑で待つと延びます）`,
    '実際の請求ではありません。',
  ].join('\n')
}
