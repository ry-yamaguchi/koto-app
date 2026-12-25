// modelSpecPage.mjs — さくらのAI Engine のモデルの仕様ページを読み、Koto の表（src/shared/modelSpecs.ts）と突き合わせる純関数。
// CLI（scripts/check-model-specs.mjs）から使う。ネットワーク・ファイルには触れない。
//
// ページの形（値ではなく形だけ）:
// - 本文に `[更新: YYYY年M月D日]` が1つ。
// - 仕様の表と、考えるモードの表を、見出しの文字で見分ける。
// - 表の下の注は箇条書きの `※N …`。番号の意味は決め打ちせず、注の文で判断する。
// 読めないもの・知らない書き方は、一致とも食い違いとも言わない。
import { stripNonContent, textOf } from './pricingPage.mjs'

export const MODEL_SPEC_PAGE_URL = 'https://manual.sakura.ad.jp/cloud/ai-engine/chat-models.html'
/** 仕様の表がこれより少なければ、読み違いとみなす。 */
export const MIN_SPEC_ROWS = 5

/** ページの形が変わって読めない。 */
export class SpecPageError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SpecPageError'
  }
}

const SPEC_HEADS = { name: 'モデル名', context: 'context長', maxOutput: 'max_tokensの上限', vision: 'vision', tools: 'toolcall', reasoning: 'reasoning' }
const MODE_HEADS = { name: 'モデル名', state: '既定の状態', canOff: '無効にできるか', how: '制御の方法' }
const COMPARE_FIELDS = ['context', 'maxOutput', 'vision', 'maxImages', 'tools', 'reasoning']
const NUMBER = '\\d{1,3}(?:,\\d{3})*'
// 注と括弧書きは、全体がこの形のときだけ読む。否定や条件が足されたら読まない。
const NO_FIXED_NOTE = /^固定の上限はありません。(?:「[^「」\d]*」まで指定できます。)?$/
const IGNORED_NOTE = /^(?:[^、。]*エラーにはならず、)?画像は無視されます。$/
const LIMITED_VISION = /^✓\s*（(?:1リクエストあたり)?画像\s*(\d+)\s*枚まで）$/

const cellText = (fragment) => textOf(fragment).replace(/\n/g, ' ').trim()
const headKey = (text) => text.replace(/※\s*\d+/g, '').replace(/\s+/g, '')
const toNumber = (text) => Number(text.replace(/,/g, ''))

function updatedOf(body) {
  const found = [...textOf(body).matchAll(/\[\s*更新\s*[:：]\s*(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日\s*\]/g)]
  if (found.length !== 1) throw new SpecPageError(`更新日がちょうど1つではありません（${found.length}件）`)
  const [, y, m, d] = found[0]
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
}

/** 表を行の配列にする。セルは中身の HTML と属性。 */
function tablesOf(body) {
  return [...body.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table\s*>/gi)].map((t) =>
    // 行は <tr で区切る。</tr> が無い行も落とさない。
    t[1].split(/<tr\b[^>]*>/i).slice(1).map((r) =>
      [...r.matchAll(/<(th|td)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi)].map((c) => ({ attrs: c[2], text: cellText(c[3]) }))))
}

/** 見出しを全部持つ表を1つだけ選び、行を見出しの名前で引ける形にする。 */
function pickTable(tables, heads, label) {
  const wanted = Object.values(heads)
  const hits = tables.filter((rows) => {
    const keys = (rows[0] ?? []).map((c) => headKey(c.text))
    return wanted.every((h) => keys.includes(h))
  })
  if (hits.length !== 1) throw new SpecPageError(`${label}がちょうど1つではありません（${hits.length}件）`)
  const [header, ...body] = hits[0]
  const keys = header.map((c) => headKey(c.text))
  for (const h of wanted) {
    if (keys.indexOf(h) !== keys.lastIndexOf(h)) throw new SpecPageError(`${label}に同じ見出しが2つあります（${h}）`)
  }
  const names = new Set()
  return [header, ...body].map((cells) => {
    if (cells.some((c) => /\b(rowspan|colspan)\s*=/i.test(c.attrs))) throw new SpecPageError(`${label}に結合されたセルがあります`)
    if (cells.length !== header.length) throw new SpecPageError(`${label}に、見出しとセルの数が違う行があります`)
    return Object.fromEntries(Object.entries(heads).map(([k, h]) => [k, cells[keys.indexOf(h)].text]))
  }).slice(1).map((row) => {
    if (!row.name) throw new SpecPageError(`${label}に、モデル名が空の行があります`)
    if (names.has(row.name)) throw new SpecPageError(`${label}に、同じモデル名が2回あります（${row.name}）`)
    names.add(row.name)
    return row
  })
}

/** 箇条書きの `※N …` を番号ごとの文にする。同じ番号に違う文があれば、その番号は使わない（null）。 */
function notesOf(body) {
  const notes = new Map()
  for (const li of body.matchAll(/<li\b[^>]*>((?:(?!<li\b)[\s\S])*?)<\/li\s*>/gi)) {
    const m = cellText(li[1]).match(/^※\s*(\d+)\s*(.*)$/)
    if (!m) continue
    notes.set(m[1], notes.has(m[1]) && notes.get(m[1]) !== m[2] ? null : m[2])
  }
  return notes
}

// 次の4つは、読めなければ undefined を返す。

function maxOutputOf(raw, notes) {
  const num = raw.match(new RegExp(`^(${NUMBER})(?:\\s*※\\s*\\d+)*$`))
  if (num) return toNumber(num[1])
  const note = raw.match(/^※\s*(\d+)$/)
  return note && NO_FIXED_NOTE.test(notes.get(note[1])) ? 'noFixed' : undefined
}

function visionOf(raw, notes) {
  if (raw === '✓') return { vision: 'yes', maxImages: null }
  const limited = raw.match(LIMITED_VISION)
  if (limited) return { vision: 'yes', maxImages: Number(limited[1]) }
  if (raw === '✕') return { vision: 'no', maxImages: null }
  const note = raw.match(/^✕\s*※\s*(\d+)$/)
  return note && IGNORED_NOTE.test(notes.get(note[1])) ? { vision: 'ignored', maxImages: null } : undefined
}

const toolsOf = (raw) => (raw === '✓' ? 'yes' : raw === '✕' ? 'no' : undefined)

function reasoningOf(raw, mode) {
  if (raw === '✕') return mode ? undefined : 'none'
  if (raw !== '✓' || !mode) return undefined
  if (mode.state === '無効') return 'offCanOn'
  if (mode.state !== '有効') return undefined
  return mode.canOff === 'できない' ? 'on' : mode.canOff === 'できる' ? 'onCanOff' : undefined
}

/** ページを読む。形が違えば SpecPageError。読めない値は null にして unreadable へ。 */
export function parseSpecPage(html) {
  const body = stripNonContent(String(html))
  const updated = updatedOf(body)
  const tables = tablesOf(body)
  const specRows = pickTable(tables, SPEC_HEADS, '仕様の表')
  const modes = new Map(pickTable(tables, MODE_HEADS, '考えるモードの表').map((r) => [r.name, r]))
  // 見出しを変えた表が足されると、そこの新しいモデルを見落とす。
  const modelTables = tables.filter((rows) => (rows[0] ?? []).some((c) => headKey(c.text) === SPEC_HEADS.name))
  if (modelTables.length !== 2) throw new SpecPageError(`読み方を知らないモデルの表があります（${modelTables.length - 2}件）`)
  if (specRows.length < MIN_SPEC_ROWS) throw new SpecPageError(`仕様の表の行が少なすぎます（${specRows.length}行）`)
  const stray = [...modes.keys()].find((name) => !specRows.some((r) => r.name === name))
  if (stray) throw new SpecPageError(`考えるモードの表のモデルが、仕様の表にありません（${stray}）`)
  const notes = notesOf(body)
  const rows = specRows.map((r) => {
    const unreadable = []
    const read = (field, value, raw) => {
      if (value !== undefined) return value
      unreadable.push({ field, raw })
      return null
    }
    const context = read('context', /^\d{1,3}(?:,\d{3})+$/.test(r.context) ? toNumber(r.context) : undefined, r.context)
    const maxOutput = read('maxOutput', maxOutputOf(r.maxOutput, notes), r.maxOutput)
    const v = read('vision', visionOf(r.vision, notes), r.vision)
    const tools = read('tools', toolsOf(r.tools), r.tools)
    const mode = modes.get(r.name)
    const modeRaw = mode ? `${r.reasoning}（既定の状態: ${mode.state}／無効にできるか: ${mode.canOff}）` : `${r.reasoning}（考えるモードの表に行なし）`
    const reasoning = read('reasoning', reasoningOf(r.reasoning, mode), modeRaw)
    return { id: r.name, context, maxOutput, vision: v?.vision ?? null, maxImages: v?.maxImages ?? null, tools, reasoning, unreadable }
  })
  return { updated, rows }
}

/** 原本の仕様の表に無い、と記録した行。 */
const isUnlisted = (s) => [s.context, s.maxOutput, s.tools, s.vision, s.reasoning].every((v) => v === null)

/** ページと Koto の表を突き合わせる。 */
export function compareSpecs(page, specs, { confirmedUpdated, declinedIds = [] } = {}) {
  const result = {
    matched: [], diffs: [], newcomers: [], missing: [], unreadable: [], declined: [],
    updated: { page: page.updated, koto: confirmedUpdated, same: page.updated === confirmedUpdated },
  }
  const onPage = new Map(page.rows.map((r) => [r.id, r]))
  const inKoto = new Set(specs.map((s) => s.id))
  for (const spec of specs) {
    const row = onPage.get(spec.id)
    if (!row) {
      if (!isUnlisted(spec)) result.missing.push(spec.id)
      continue
    }
    const skip = new Set(row.unreadable.map((u) => u.field))
    if (skip.has('vision')) skip.add('maxImages')
    const diffs = COMPARE_FIELDS
      .filter((f) => !skip.has(f) && row[f] !== spec[f])
      .map((f) => ({ id: spec.id, field: f, page: row[f], koto: spec[f] }))
    result.diffs.push(...diffs)
    result.unreadable.push(...row.unreadable.map((u) => ({ id: spec.id, ...u })))
    if (!diffs.length && !row.unreadable.length) result.matched.push(spec.id)
  }
  const declined = new Set(declinedIds)
  for (const row of page.rows) {
    if (inKoto.has(row.id)) continue
    if (declined.has(row.id)) {
      result.declined.push(row)
      continue
    }
    result.newcomers.push(row)
    result.unreadable.push(...row.unreadable.map((u) => ({ id: row.id, ...u })))
  }
  return result
}

export function specExitCode(result) {
  const { diffs, newcomers, missing, unreadable, updated } = result
  return !diffs.length && !newcomers.length && !missing.length && !unreadable.length && updated.same === true ? 0 : 1
}

const show = (v) => (v === null ? 'なし' : String(v))

/** 結果の表示（行の配列）。 */
export function formatSpecReport(result) {
  const { matched, diffs, newcomers, missing, unreadable, updated } = result
  if (specExitCode(result) === 0) {
    return [`一致: モデル ${matched.length} 件の値が仕様ページと同じです（ページの更新日 ${updated.page}）。`]
  }
  const lines = [
    `一致 ${matched.length} 件・食い違い ${diffs.length} 件・新顔 ${newcomers.length} 件・ページから消えたもの ${missing.length} 件・読めなかった値 ${unreadable.length} 件`,
  ]
  const section = (title, items) => {
    if (items.length) lines.push('', title, ...items.map((t) => `  ${t}`))
  }
  section('食い違い', diffs.map((d) => `❌ ${d.id} ${d.field}: ページ ${show(d.page)} / Koto ${show(d.koto)}`))
  section('新顔（ページにあって Koto に無い）', newcomers.map((r) => {
    const bad = new Set(r.unreadable.map((u) => u.field))
    if (bad.has('vision')) bad.add('maxImages')
    return `❌ ${r.id}: ${COMPARE_FIELDS.map((f) => `${f}=${bad.has(f) ? '読めない' : show(r[f])}`).join(' ')}`
  }))
  section('ページから消えたもの（提供の終了の可能性）', missing.map((id) => `❌ ${id}`))
  section('読めなかった値（元の文字）', unreadable.map((u) => `❌ ${u.id} ${u.field}: ${u.raw || '（空）'}`))
  const valuesSame = !diffs.length && !newcomers.length && !missing.length && !unreadable.length
  if (!updated.same) {
    lines.push('', valuesSame
      ? `表の値は一致しています。ページが更新されているので、全文を読んで表を確かめてください（ページの更新日 ${updated.page}・Koto が確かめた日付 ${updated.koto}）。`
      : `更新日が違います: ページ ${updated.page} / Koto ${updated.koto}`)
  }
  lines.push('', '次にすること')
  if (diffs.length || newcomers.length || missing.length || !updated.same) {
    lines.push(`  原本（${MODEL_SPEC_PAGE_URL}）を読み、src/shared/modelSpecs.ts の値と MODEL_SPECS_PAGE_UPDATED を直す。`)
  }
  if (unreadable.length) {
    lines.push(`  原本（${MODEL_SPEC_PAGE_URL}）の書き方が変わっていれば、scripts/lib/modelSpecPage.mjs を直す。`)
  }
  if (newcomers.length) lines.push('  新顔は npm run check:pricing と実測で確かめてから足す。')
  return lines
}
