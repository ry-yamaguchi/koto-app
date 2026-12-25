// resume.mjs — 測れたかの判断と、前の結果の続きから流すための読み込み。
import fs from 'node:fs'
import path from 'node:path'

/** 切れた回は、この秒数より長ければ約5分の打ち切りそのものが答え。 */
export const CUT_SECONDS = 240

/** 1件が測れたか。走っている間の判断と、続きから流すときの「済んだ」の両方がこれを通る。 */
export function isMeasured(r) {
  if (!r || r.notSent || r.status === 429) return false
  const cut = Boolean(r.failure || r.streamError) || r.done === false || r.status == null || r.status >= 500
  return cut ? r.seconds >= CUT_SECONDS : true
}

/** 記録の行が、どの要求のものか（job の id と同じ形）。 */
export const jobKey = (r) => `${r.question}/${r.model}/${r.variant}/${r.n}`

/** 結果のフォルダの名前（createRunDir と sh が作る形だけ。区切りや .. は通らない）。 */
const RUN_NAME = /^\d{4}-\d\d-\d\d-\d{4}-(limits|basic)(-\d+)?$/

export class ResumeError extends Error {}

/** 1行1件の記録を読む。書きかけで壊れた最後の1行は捨てる。 */
function readRecords(file) {
  let text = ''
  try { text = fs.readFileSync(file, 'utf-8') } catch (e) {
    // 1件も返らないうちに止めた回は、記録のファイルが無い
    if (e.code !== 'ENOENT') throw e
  }
  const lines = text.split('\n').filter((l) => l.trim())
  return lines.flatMap((line, i) => {
    try {
      const r = JSON.parse(line)
      if (typeof r?.question === 'string' && typeof r.model === 'string') return [r]
    } catch { /* 下で扱う */ }
    if (i === lines.length - 1) return []
    throw new Error('読めない行があります')
  })
}

/**
 * 前の結果を読む。返り値は { name, only, records（全部の行）, measured（済んだ要求の id → 行） }。
 * 続けられないときは ResumeError（画面に出す文）。
 */
export function readResume(outRoot, name, questions) {
  const kind = RUN_NAME.exec(name ?? '')?.[1]
  if (!kind) throw new ResumeError('--resume には、結果のフォルダの名前だけを指定してください。')
  const dir = outRoot ? path.join(outRoot, name) : null
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new ResumeError(`結果のフォルダがありません: ${name}`)
  const notLimits = new ResumeError(`limits の結果ではないので、続けられません: ${name}`)
  if (kind !== 'limits') throw notLimits
  let meta, records
  try {
    meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf-8'))
    records = readRecords(path.join(dir, 'records.jsonl'))
    const only = meta.only
    if (only !== null && !(Array.isArray(only) && only.every((q) => questions.includes(q)))) throw new Error('絞りが読めません')
  } catch {
    throw new ResumeError(`記録が読めないので、続けられません: ${name}`)
  }
  if (meta.group !== 'limits') throw notLimits
  const last = new Map(records.map((r) => [jobKey(r), r]))
  const measured = new Map([...last].filter(([, r]) => isMeasured(r)))
  return { name, only: meta.only, records, measured }
}
