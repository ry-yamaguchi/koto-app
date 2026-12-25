#!/usr/bin/env node
/*
 * さくらのAI Engine のモデルの性質を測る道具の本体（入口は measure-models.sh）。
 *
 *   node scripts/measure-models.mjs limits --cost          見込みだけ（通信しない・キー不要）
 *   node scripts/measure-models.mjs <組> --net             回線の確かめだけ（キー不要）
 *   SAKURA_API_KEY=<キー> node scripts/measure-models.mjs limits --resume <結果のフォルダの名前>   続きから
 *   SAKURA_API_KEY=<キー> node scripts/measure-models.mjs <組> [--only 問い,…]
 *
 * 組は limits（上限・考え・打ち切り）か basic（一覧・能力・画像）。結果は docs/measurements/ に残る。
 * 終了コード: 0=全部測れた / 1=始められない・キーが使えない・使える返事が無い / 2=結果にキーの文字
 *             3=回線 / 4=要求の上限に達して止めた / 5=終わったが、測れなかった問いがある
 * MEASURE_BASE（http://127.0.0.1:<port>/v1 だけ）は試しのための宛先の差し替え。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadSource, createBodies } from './lib/measure/bodies.mjs'
import { basicCostText, runBasic } from './lib/measure/basic.mjs'
import { QUESTIONS, QUESTION_LABEL, buildJobs, questionCaps, totalCap, estimate, formatEstimate } from './lib/measure/plan.mjs'
import { resolveBase, timingsOf, createSender, checkNet, retryWaitSeconds, sleep, StopError } from './lib/measure/send.mjs'
import { createRunDir, createWriter, buildSummary, scrub } from './lib/measure/report.mjs'
import { prepareRequests } from './lib/measure/requests.mjs'
import { runLanes, KEY_TEXT } from './lib/measure/run.mjs'
import { isMeasured, readResume, ResumeError } from './lib/measure/resume.mjs'

process.noDeprecation = true
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const USAGE = [
  '使い方:',
  '  zsh scripts/measure-models.sh limits [--only 問い,…]',
  '  zsh scripts/measure-models.sh limits --resume <結果のフォルダの名前>（--only とは一緒に使えません）',
  '  zsh scripts/measure-models.sh basic',
  `問い: ${QUESTIONS.join(', ')}`,
].join('\n')

/** 引数を読む。知らない形は null。 */
export function parseArgs(argv) {
  const a = { group: null, only: null, resume: null, cost: false, net: false }
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i]
    if (v === '--cost') a.cost = true
    else if (v === '--net') a.net = true
    else if (v === '--resume') {
      const name = argv[++i]
      if (!name || name.startsWith('--') || a.resume) return null
      a.resume = name
    } else if (v === '--only') {
      const list = (argv[++i] ?? '').split(',').filter(Boolean)
      if (!list.length || list.some((q) => !QUESTIONS.includes(q))) return null
      a.only = list
    } else if ((v === 'limits' || v === 'basic') && !a.group) a.group = v
    else return null
  }
  if (!a.group && !(a.net && !a.cost)) return null
  if (a.group === 'basic' && (a.only || a.resume)) return null
  if (a.only && a.resume) return null
  return a
}

const quote = (p) => `'${p.replace(/'/g, `'\\''`)}'`
const version = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8')).version
function commit() {
  try {
    return execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
  } catch { return null }
}

/** 宛先・時間・出力先を決める。差し替えは試し（MEASURE_BASE）のときだけ。宛先の形が違えば null。 */
export function setupOf(env, root = ROOT) {
  const dest = resolveBase(env)
  if (!dest) return null
  const outRoot = dest.test ? env.MEASURE_OUT || null : path.join(root, 'docs', 'measurements')
  return { dest, timings: timingsOf(env, dest.test), outRoot }
}

/** limits の表と本文（本文は実物のコードから。通信は 127.0.0.1 の受け口だけ）。続きの回は残りの分だけ。 */
async function prepareLimits(only, prior) {
  const src = await loadSource()
  const jobs = buildJobs(prior ? prior.only : only).filter((j) => !prior?.measured.has(j.id))
  const prepared = await prepareRequests(jobs, await createBodies(src), src.estimateTokens)
  const costs = estimate(jobs, (j) => prepared.get(j.id).inputEstimate, src.PRICING)
  return { src, jobs, prepared, costs }
}

async function main(argv) {
  const args = parseArgs(argv)
  if (!args) { console.log(USAGE); return 1 }
  const setup = setupOf(process.env)
  if (!setup) { console.log('MEASURE_BASE は http://127.0.0.1:<port>/v1 の形だけです。何もしていません。'); return 1 }
  const { dest, timings } = setup
  if (args.group === 'basic' && dest.test && !args.cost) {
    console.log('basic は子の台本の宛先を差し替えられないので、MEASURE_BASE があるときは始めません。')
    return 1
  }
  if (args.net) {
    const why = await checkNet(dest.base, timings, console.log)
    if (why) { console.log(`つながらない理由: ${why}`); return 3 }
    return 0
  }
  // 続けられない結果は、キーを使う前に断る
  let prior = null
  try {
    if (args.resume) prior = readResume(setup.outRoot, args.resume, QUESTIONS)
  } catch (e) {
    if (!(e instanceof ResumeError)) throw e
    console.log(e.message)
    return 1
  }
  if (args.cost) {
    if (prior) console.log('続きから流す、残りの分の見込みです。')
    console.log(args.group === 'basic' ? await basicCostText(ROOT) : formatEstimate((await prepareLimits(args.only, prior)).costs))
    return 0
  }

  const key = (process.env.SAKURA_API_KEY ?? '').trim()
  if (!key) { console.log('キーがありません。何もしていません。'); return 1 }
  if (!/^[\x21-\x7e]+$/.test(key)) { console.log('キーに使えない文字があります。何もしていません。'); return 1 }

  const limits = args.group === 'limits' ? await prepareLimits(args.only, prior) : null
  const caps = limits ? questionCaps(limits.jobs) : { models: 1 }
  const sender = createSender({ base: dest.base, key, caps, total: limits ? totalCap(limits.jobs) : 3, timings })

  const outRoot = setup.outRoot ?? fs.mkdtempSync(path.join(os.tmpdir(), 'koto-measure-test-'))
  const writer = createWriter(createRunDir(outRoot, args.group, process.env.MEASURE_RUN_DIR), sender.guard)
  const meta = {
    group: args.group, startedAt: new Date().toISOString(), endedAt: null, kotoVersion: version(), gitCommit: commit(),
    host: new URL(dest.base).host, sent: {}, total: 0, only: prior ? prior.only : args.only, skipped: [], stopped: null,
    ...(prior ? { resumedFrom: prior.name, carried: prior.records.length } : {}),
  }
  const summarize = () => {
    writer.meta(meta)
    if (limits) writer.file('summary.md', buildSummary(writer.records, meta, limits.src))
  }
  const interrupted = () => {
    meta.stopped = '中断（Ctrl+C）'
    meta.sent = sender.sent()
    meta.total = sender.total()
    for (const job of sender.pending()) {
      if (job) meta.skipped.push({ question: job.question, model: job.model, variant: job.variant, n: job.n, reason: '返事の前に中断（送っているので料金がかかることがあります）' })
    }
    try { summarize() } catch (e) {
      // 消すのはキーの文字が出たときだけ。ほかの失敗では、料金のかかった記録を残す
      if (e instanceof StopError && e.reason === 'key') writer.remove()
      else console.log('要約を書けませんでした。送った分の記録は残しています。')
    }
    process.exit(130)
  }
  process.on('SIGINT', interrupted)
  process.on('SIGTERM', interrupted)

  try {
    writer.meta(meta)
    for (const record of prior?.records ?? []) writer.add(record)
    const reconnect = async (signal) => {
      await sleep(timings.netRetryMs, signal)
      return !(await checkNet(dest.base, { ...timings, netWaitMs: timings.netResumeMs }, undefined, signal))
    }
    const { stop, lost, crowded, results } = limits
      ? await runLanes({
        ...limits, sender, writer, meta, timings, reconnect, say: console.log, carried: prior?.measured,
        fns: {
          isContextLimitError: limits.src.isContextLimitError, safeMaxTokens: limits.src.safeMaxTokens,
          retryWaitSeconds,
          modelLabel: limits.src.modelLabel, questionLabel: (q) => QUESTION_LABEL[q],
        },
      })
      : { stop: await runBasic({ root: ROOT, key, sender, writer, meta, say: console.log }), lost: 0, crowded: false, results: null }
    const all = [...(results?.values() ?? [])]
    // 200 が1件も無く 403 がある回は、キーが使えないと見る
    const denied = !stop && all.some((r) => r.status === 403) && !all.some((r) => r.status === 200)
    const usable = !results || all.some((r) => isMeasured(r) && !(r.status >= 400 && r.status < 500))
    meta.endedAt = new Date().toISOString()
    meta.stopped = { offline: '回線（さくらに届かなかった）', limit: '要求の上限', auth: 'キーが使えなかった（401）' }[stop] ?? (denied ? 'キーが使えなかった（403）' : null)
    summarize()
    const resumeLine = `  zsh ${quote(path.join(ROOT, 'scripts', 'measure-models.sh'))} limits --resume ${path.basename(writer.dir)}`
    if (stop === 'auth') {
      if (!limits) console.log(KEY_TEXT) // limits は止めた時点で出している
      if (all.some((r) => r.status === 200)) console.log(`済んだ分を残して続きから流すには、次の1行を実行してください:\n${resumeLine}`)
      return 1
    }
    if (denied) {
      console.log(KEY_TEXT)
      return 1
    }
    if (crowded) console.log('混雑のため測れなかった問いがあります。')
    if (!stop && !usable) console.log('使える返事が1件もありませんでした。')
    if (lost && prior && stop !== 'offline') {
      console.log('もう一度流しても測れない問いがあります。AI にそう伝えてください。')
    } else if (lost) {
      console.log('測れなかった問いだけを流すには、次の1行を実行してください:')
      console.log(resumeLine)
    }
    if (stop) return stop === 'offline' ? 3 : 4
    if (!usable) {
      if (!lost) console.log('AI にそう伝えてください。')
      return 1
    }
    return lost ? 5 : 0
  } catch (e) {
    if (e instanceof StopError && e.reason === 'key') {
      // ほかの列の返事が書き足さないよう、消したらすぐ終える
      writer.remove()
      console.log('応答にキーの文字が入っていたので、今回の結果のフォルダを消して止めました。')
      process.exit(2)
    }
    throw e
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code },
    (e) => {
      // 例外の文にキーが混ざらないようにする
      const key = (process.env.SAKURA_API_KEY ?? '').trim()
      const msg = scrub(String(e?.message ?? e))
      console.log(`始められないか、途中で止まりました: ${key ? msg.split(key).join('***') : msg}`)
      console.log('AI にそう伝えてください。')
      process.exit(1)
    },
  )
}
