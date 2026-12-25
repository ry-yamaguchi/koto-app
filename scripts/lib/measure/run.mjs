// run.mjs — モデルごとの列の実行。
import { LANE_RETRY, decide, dependsOn, lanesOf } from './plan.mjs'
import { recordOf } from './requests.mjs'
import { isMeasured } from './resume.mjs'
import { sleep, StopError } from './send.mjs'

const shortName = (label) => label.replace(/（[^（]*）$/, '')

export const KEY_TEXT = 'キーが使えませんでした。キーを確かめて、もう一度この台本を実行してください。'
const EXHAUSTED = 'このモデルの 429 の送り直しの枠を使い切った'
const DENIED = 'このモデルは 403'
const STOPPED = { offline: '回線の失敗で止めた', limit: '要求の上限で止めた', auth: 'キーが使えなかったので止めた' }
/** 何も出ないまま、この秒数がたったら「待っています」を出す。 */
const QUIET_SECONDS = 30

/**
 * モデルごとに1本の列で送る（列どうしは同時）。429 が続いた要求は列の最後に回して1回だけ試す。
 * 全部を止めるのは 401・回線・上限・キーの文字。403 はそのモデルの列だけを終える。
 * carried は続きから流すときの、前の回で済んだ要求の結果（id → 記録の行）。
 * 返り値は { stop: null・'offline'・'limit'・'auth', lost: 測れなかった要求の数, crowded: 混雑で測れなかったか, results }。
 * キーの文字が出たら StopError('key') を投げる。
 */
export async function runLanes({ jobs, prepared, sender, writer, meta, timings, fns, say, reconnect = null, carried = new Map() }) {
  const results = new Map(carried)
  const lost = new Set() // 測れなかった job の id
  const tried = new Set() // 1回は送った job の id
  const halter = new AbortController()
  const { signal } = halter
  let done = 0
  let stop = null
  let crowded = false
  let spokeAt = performance.now()
  const speak = (text) => { spokeAt = performance.now(); say(text) }
  const save = () => {
    meta.sent = sender.sent()
    meta.total = sender.total()
    writer.meta(meta)
  }
  const halt = (reason) => {
    if (stop) return
    stop = reason
    if (reason === 'auth') speak(KEY_TEXT)
    halter.abort()
  }
  const isSkipped = (j) => meta.skipped.some((x) => x.question === j.question && x.model === j.model && x.variant === j.variant && x.n === j.n)

  // job が「決まる」（結果が入った・送らないと決まった・列が終わった・止まった）のを、ほかの列が待てるようにする
  const gates = new Map(jobs.map((j) => {
    let open
    const closed = new Promise((r) => { open = r })
    return [j.id, { closed, open }]
  }))
  const settle = (id) => gates.get(id)?.open()
  signal.addEventListener('abort', () => gates.forEach((g) => g.open()))

  const skip = (job, reason) => {
    meta.skipped.push({ question: job.question, model: job.model, variant: job.variant, n: job.n, reason })
    settle(job.id)
  }
  const conclude = (job, last) => {
    results.set(job.id, { ...last, model: job.model })
    if (!isMeasured(last)) lost.add(job.id)
    if (last.status === 429) crowded = true
    settle(job.id)
  }
  /** 列の残りを終える。もう送ったもの（後ろに回した要求）は、送らなかった側に入れない。 */
  const drain = (queue, reason) => {
    const rest = queue.splice(0)
    for (const { job, last } of rest.filter((q) => q.from)) conclude(job, last)
    for (const { job } of rest.filter((q) => !q.from)) {
      // 前提の結果がそろっていて送らないと決まる要求は、流し直しても送らないので、測れなかった側に入れない
      const open = job.after?.length || jobs.some((o) => lost.has(o.id) && dependsOn(job, o))
      const settled = open ? null : decide(job, results, fns).skip
      skip(job, settled ?? reason)
      if (!settled) lost.add(job.id)
    }
    save()
  }

  // 回線の戻り待ちは、全部の列で1つを分け合う
  let netWait = null
  const rejoin = reconnect && (() => {
    if (!netWait) {
      speak('回線が戻るのを待っています（最長3分）…')
      netWait = Promise.resolve(reconnect(signal)).finally(() => { netWait = null })
    }
    return netWait
  })

  const quiet = setInterval(() => {
    const waiting = sender.pending?.().length ?? 0
    if (!waiting || performance.now() - spokeAt < QUIET_SECONDS * timings.secondMs) return
    speak(`返事を待っています（あと ${waiting} 件）`)
  }, timings.secondMs)

  const runLane = async (lane) => {
    const queue = lane.map((job) => ({ job, from: 0 }))
    const budget = { left: LANE_RETRY }
    let sentBefore = false
    const giveUp = () => {
      crowded = true
      drain(queue, EXHAUSTED)
    }
    while (queue.length) {
      if (stop) return
      const item = queue.shift()
      const { job } = item
      // 前提の要求が後ろに回っていれば、そのあとにする
      if (queue.some((q) => dependsOn(job, q.job) || job.after?.includes(q.job.id))) { queue.push(item); continue }
      const name = `${fns.questionLabel(job.question)}・${shortName(fns.modelLabel(job.model))}`
      let req = item.req
      if (!item.from) {
        if (job.after?.length) {
          await Promise.all(job.after.map((id) => gates.get(id)?.closed))
          if (stop) return
        }
        const d = decide(job, results, fns)
        if (d.skip) {
          done++
          skip(job, d.skip)
          save()
          continue
        }
        req = prepared.get(job.id)
        if (d.maxTokens) {
          req = {
            ...req,
            body: { ...req.body, max_tokens: d.maxTokens },
            changes: { max_tokens: { koto: req.changes.max_tokens.koto, sent: d.maxTokens } },
          }
        }
      } else if (budget.left <= 0) {
        queue.unshift(item)
        return giveUp()
      }
      if (sentBefore) await sleep(timings.gapMs, signal)
      if (item.from) {
        budget.left--
        const rest = item.notBefore - performance.now()
        if (rest > 0) {
          speak(`混雑のため待っています・${name}`)
          await sleep(rest, signal)
        }
      }
      if (stop) return
      sentBefore = true
      speak(item.from ? `混雑していた要求をもう一度送ります・${name}` : `${++done}/${jobs.length} ${name}`)
      try {
        const last = await sender.send(job.question, '/chat/completions', req.body, (r) => {
          tried.add(job.id)
          writer.add(recordOf(job, req, r))
          save()
        }, { budget, from: item.from, reconnect: rejoin, signal, tag: job, onWait: (s) => speak(`混雑のため待っています（${s}秒）・${name}`) })
        if (!last) return
        if (last.next === 'defer' && !stop) {
          const wait = fns.retryWaitSeconds(last.headers['retry-after'], Infinity)
          queue.push({ job, req, last, from: last.attempt, notBefore: performance.now() + wait * timings.secondMs })
          continue
        }
        conclude(job, last)
        if (last.status === 401) halt('auth')
        else if (last.notSent) halt('offline')
        else if (last.status === 403) return drain(queue, DENIED)
        else if (last.next === 'exhausted') return giveUp()
      } catch (e) {
        if (!(e instanceof StopError) || e.reason !== 'limit') throw e
        halt('limit')
        save()
      }
    }
  }

  try {
    await Promise.all(lanesOf(jobs).map(async (lane) => {
      try {
        await runLane(lane)
      } catch (e) {
        halter.abort() // ほかの列も、もう送らない
        throw e
      } finally {
        for (const j of lane) settle(j.id)
      }
    }))
  } finally {
    clearInterval(quiet)
  }
  if (stop) {
    for (const j of jobs) {
      if (results.has(j.id) || isSkipped(j)) continue
      if (!tried.has(j.id)) skip(j, STOPPED[stop])
      else if (!lost.has(j.id)) crowded = true // 後ろに回したまま止めた要求
      lost.add(j.id)
    }
    save()
  }
  return { stop, lost: lost.size, crowded, results }
}
