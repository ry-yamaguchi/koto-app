// basic.mjs — 組 basic: 今ある台本を順に流して出力を残し、コードに決め打ちしたモデル名を一覧と照らす。
import { spawn } from 'node:child_process'
import path from 'node:path'
import { loadSource } from './bodies.mjs'
import { NON_CHAT, readAppConfig } from '../appConfig.mjs'

/** コードに決め打ちしたモデル名の読み先（値は src の export から読む。手で写さない）。 */
export const FIXED_NAMES = [
  { name: 'DEFAULT_MODEL', from: 'src/shared/modelInfo.ts' },
  { name: 'DEFAULT_VISION_MODEL', from: 'src/shared/modelInfo.ts' },
  { name: 'DEFAULT_CHAT_MODEL', from: 'src/renderer/usage.ts' },
  { name: 'DELEGATE_MODELS', from: 'src/main/claude/toolText.ts' },
  { name: 'RAG_EMBED_MODEL', from: 'src/main/rag/client.ts' },
]

/** 読めない名前は null（落とさない）。 */
export async function readFixedNames(root, list = FIXED_NAMES, load = loadSource) {
  const out = []
  for (const f of list) {
    let value = null
    try {
      const v = (await load(path.join(root, f.from)))[f.name]
      if (typeof v === 'string') value = [v]
      else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) value = [...v]
    } catch { /* 読めないと書く */ }
    out.push({ ...f, value })
  }
  return out
}

export function fixedNamesReport(names, listed) {
  return names.flatMap((n) => (n.value
    ? n.value.map((id) => `${n.name}: ${id} … ${listed.includes(id) ? '一覧にある' : '一覧に無い'}（${n.from}）`)
    : [`${n.name}: 読めない（${n.from}）`])).join('\n') + '\n'
}

/** 画像を確かめるモデル: 仕様の表で vision が yes か ignored のもの全部。 */
export async function visionModelIds(root, load = loadSource) {
  const specs = await load(path.join(root, 'src/shared/modelSpecs.ts'))
  return specs.MODEL_SPEC_IDS.filter((id) => ['yes', 'ignored'].includes(specs.modelSpecOf(id).vision))
}

/** 回数の見込み（probe-models は1モデル3回と一覧1回）。 */
const basicTotal = (chatCount, visionCount) => 1 + 1 + (1 + chatCount * 3) + visionCount

export function basicCost(chatCount, visionCount) {
  const total = basicTotal(chatCount, visionCount)
  return [
    '見込み（basic）',
    `  モデルの一覧: 1回`,
    `  check-models: 1回`,
    `  probe-models: 約${1 + chatCount * 3}回（チャットのモデル ${chatCount} 件に各3回と一覧1回）`,
    `  verify-vision: ${visionCount}回`,
    `要求の回数の目安: 約${total}回`,
    'かかる時間の目安: 約5分',
    '実際の請求ではありません。',
  ].join('\n')
}

const chatCount = () => readAppConfig().models.filter((id) => !NON_CHAT.test(id)).length

export async function basicCostText(root) {
  const chat = chatCount()
  return basicCost(chat, (await visionModelIds(root)).length)
}

/** 子の台本を流し、出力（標準出力と標準エラー）をまとめて返す。キーは環境変数で渡す（引数に載せない）。 */
export function runScript(root, script, args, key, timeoutMs = 600_000) {
  return new Promise((resolve) => {
    let text = ''
    const child = spawn(process.execPath, [path.join(root, 'scripts', script), ...args], {
      cwd: root, env: { ...process.env, SAKURA_API_KEY: key }, stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs,
    })
    child.stdout.setEncoding('utf8').on('data', (d) => { text += d })
    child.stderr.setEncoding('utf8').on('data', (d) => { text += d })
    child.on('error', (e) => resolve({ code: null, text: text + String(e.message) }))
    child.on('close', (code) => resolve({ code, text }))
  })
}

/**
 * basic の本体。返り値は止めた理由（null・'offline'・'auth'）。キーの文字が出たら writer と sender の点検が投げる。
 */
export async function runBasic({ root, key, sender, writer, meta, say, run = runScript, load = loadSource }) {
  say('1/4 モデルの一覧')
  const res = await sender.send('models', '/models', null)
  writer.file('models.json', res.raw)
  meta.sent = sender.sent()
  meta.total = sender.total()
  const vision = await visionModelIds(root, load)
  meta.note = `送った回数はモデルの一覧の分だけです。子の台本の分は数えていません（目安は約${basicTotal(chatCount(), vision.length) - 1}回）`
  writer.meta(meta)
  if (res.notSent) return 'offline'
  if (res.status === 401 || res.status === 403) return 'auth'
  let listed = []
  try { listed = (JSON.parse(res.raw).data ?? []).map((m) => m?.id).filter((id) => typeof id === 'string') } catch { /* 読めなければ空 */ }
  const names = await readFixedNames(root, FIXED_NAMES, load)
  writer.file('fixed-names.txt', res.status === 200 ? fixedNamesReport(names, listed) : `モデルの一覧を取れませんでした（HTTP ${res.status}）\n`)

  const steps = [
    ['2/4 check-models', 'check-models.mjs', [[]]],
    ['3/4 probe-models', 'probe-models.mjs', [[]]],
    ['4/4 verify-vision', 'verify-vision.mjs', vision.map((id) => [id])],
  ]
  for (const [label, script, argsList] of steps) {
    say(label)
    let text = ''
    for (const args of argsList) {
      const r = await run(root, script, args, key)
      text += r.text + `\n（終了コード ${r.code}）\n`
      writer.file(script.replace('.mjs', '.txt'), text)
    }
  }
  return null
}
