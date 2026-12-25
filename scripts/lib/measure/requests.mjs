// requests.mjs — 測り（limits）の要求の組み立てと、記録の1行の形。
import { textOfBody } from './bodies.mjs'
import { KIMI, MAX_TOKENS, CUTOFF_PROMPTS, effortFor } from './plan.mjs'
import { THOUGHT_SHORT, THOUGHT_LONG } from './samples.mjs'

/** 考えの欄を付けた写しを返す（ツールを呼んだ assistant の発言へ）。 */
export function withThoughts(body, fields) {
  const copy = structuredClone(body)
  const target = copy.messages.find((m) => m.role === 'assistant' && m.tool_calls)
  if (!target) throw new Error('ツールを呼んだ発言がありません')
  Object.assign(target, fields)
  return copy
}

/**
 * job ごとの送る本文と「Koto の値 → 送った値」を作る。本文は実物から作り、上書きはここだけ。
 */
export async function prepareRequests(jobs, bodies, estimateTokens) {
  const cache = new Map()
  const once = (key, make) => {
    if (!cache.has(key)) cache.set(key, make())
    return cache.get(key)
  }
  const prepared = new Map()
  for (const job of jobs) {
    const { question, model, variant, n } = job
    let built
    if (question === 'greet' || (question === 'length' && variant === 'stream')) built = await once(`greet/${model}`, () => bodies.greet(model))
    else if (question === 'summary' || question === 'length') built = await once(`summary/${model}`, () => bodies.summary(model))
    else if (question === 'context') built = await once(`ide/${model}`, () => bodies.ide(model))
    else if (question === 'resend') built = await once(`tool/${model}`, () => bodies.toolRound(model))
    else {
      const max = model === KIMI ? MAX_TOKENS.cutoffKimi : MAX_TOKENS.cutoffGemma
      const make = variant === 'nonstream' ? bodies.plainChat : bodies.plain
      built = await once(`plain/${model}/${variant}/${n}`, () => make(model, CUTOFF_PROMPTS[n - 1], max))
    }
    let body = structuredClone(built.body)
    const changes = {}
    const set = (name, value, koto) => {
      body[name] = value
      changes[name] = { koto: koto ?? null, sent: value }
    }
    if (['greet', 'summary', 'length', 'resend'].includes(question)) set('max_tokens', MAX_TOKENS[question], built.koto.max_tokens)
    else changes.max_tokens = { koto: built.koto.max_tokens, sent: body.max_tokens }
    // Koto が付ける指定は本文から外してある。外したこと（sent: null）も変えた所として残す
    const kotoEffort = built.koto.reasoning_effort
    if (kotoEffort) changes.reasoning_effort = { koto: kotoEffort, sent: null }
    if (variant === 'effort') for (const [k, v] of Object.entries(effortFor(model))) set(k, v, built.koto[k])
    if (question === 'resend' && variant !== 'plain') {
      const fields = {
        both: { reasoning_content: THOUGHT_SHORT, reasoning: THOUGHT_LONG },
        reasoningOnly: { reasoning: THOUGHT_LONG },
        contentOnly: { reasoning_content: THOUGHT_SHORT },
      }[variant]
      body = withThoughts(body, fields)
      for (const [k, v] of Object.entries(fields)) changes[k] = { koto: null, sent: `${v.length}字の文` }
    }
    prepared.set(job.id, { body, changes, inputEstimate: estimateTokens(textOfBody(body)) })
  }
  return prepared
}

const EDGE = 500
/** cutoff の長い文は、最初と最後の500字だけ残す。 */
const edges = (t) => (t.length <= EDGE * 2 ? t : `${t.slice(0, EDGE)}…（中略）…${t.slice(-EDGE)}`)

/** 記録の1行。 */
export function recordOf(job, req, r) {
  const { headers, raw, errorMessage, notSent, toolArgs, ...rest } = r
  const rec = {
    question: job.question, model: job.model, variant: job.variant, n: job.n, attempt: r.attempt,
    changes: req.changes, inputEstimate: req.inputEstimate, ...rest, errorMessage,
    contentLength: r.content.length, reasoningLength: r.reasoning.length,
  }
  if (job.question === 'cutoff') {
    rec.content = edges(r.content)
    rec.reasoning = edges(r.reasoning)
    delete rec.message
    if (rec.reasoningPlainText) rec.reasoningPlainText = edges(rec.reasoningPlainText)
  }
  return rec
}
