#!/usr/bin/env node
/*
 * 定期メンテ用（キー不要）: さくらのAI Engine のモデルの仕様ページと、
 * Koto の表（src/shared/modelSpecs.ts）を突き合わせる。お知らせのページは見ない。
 *
 * 役割分担:
 *   npm run check:specs   … キー不要。仕様ページ × modelSpecs.ts（長さ・上限・画像・ツール・考える挙動・更新日）
 *   npm run check:pricing … キー不要。料金
 *   npm run check:models  … キーが要る。API の提供モデル一覧
 *
 * 使い方:
 *   npm run check:specs
 *   node scripts/check-model-specs.mjs --file <保存した HTML>   … 通信せずに照合する
 *
 * 終了コード:
 *   0 … 全部一致
 *   1 … 食い違い・新顔・ページから消えた・読めない値・更新日の違い
 *   2 … ページを取れない／形が変わって読めない／Koto の表を読めない／引数の誤り
 */
import { readFile } from 'node:fs/promises'
import {
  MODEL_SPEC_PAGE_URL, parseSpecPage, compareSpecs, specExitCode, formatSpecReport, SpecPageError,
} from './lib/modelSpecPage.mjs'
import { DECLINED } from './lib/pricingDeclined.mjs'

const FETCH_TIMEOUT_MS = 30_000

async function fetchPage() {
  let res
  try {
    res = await fetch(MODEL_SPEC_PAGE_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'follow' })
    if (res.ok) return await res.text()
  } catch (e) {
    const why = e?.name === 'TimeoutError' ? `${FETCH_TIMEOUT_MS / 1000}秒で応答がありませんでした` : (e?.cause?.message ?? e?.message ?? String(e))
    throw new Error(`仕様ページを取得できませんでした（${why}）: ${MODEL_SPEC_PAGE_URL}`)
  }
  throw new Error(`仕様ページを取得できませんでした（HTTP ${res.status}）: ${MODEL_SPEC_PAGE_URL}`)
}

/** CI は依存を入れないので、Node の型を外す読み込みで TypeScript の表をそのまま読む。 */
async function readKotoSpecs() {
  // この読み込みで Node が出す「種類の指定が無い」という注意は、結果に混ぜない。ほかの注意はそのまま出す。
  const emit = process.emitWarning
  process.emitWarning = (warning, ...rest) => {
    if (!String(warning).startsWith('Module type of file:')) emit.call(process, warning, ...rest)
  }
  let m
  try {
    m = await import('../src/shared/modelSpecs.ts')
  } finally {
    process.emitWarning = emit
  }
  const specs = (m.MODEL_SPEC_IDS ?? []).map((id) => m.modelSpecOf(id)).filter(Boolean)
  if (!specs.length || !m.MODEL_SPECS_PAGE_UPDATED) throw new Error('src/shared/modelSpecs.ts の表を読めません')
  return { specs, confirmedUpdated: m.MODEL_SPECS_PAGE_UPDATED }
}

async function main(args) {
  const fromFile = args.length === 2 && args[0] === '--file' && !args[1].startsWith('--')
  if (args.length && !fromFile) throw new Error('使い方: node scripts/check-model-specs.mjs [--file <保存した HTML>]')
  const { specs, confirmedUpdated } = await readKotoSpecs()
  const html = fromFile ? await readFile(args[1], 'utf8') : await fetchPage()
  const result = compareSpecs(parseSpecPage(html), specs, { confirmedUpdated, declinedIds: DECLINED.map((d) => d.id) })
  console.log(formatSpecReport(result).join('\n'))
  return specExitCode(result)
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (e) {
  console.error(`❌ 照合できませんでした: ${e?.message ?? e}`)
  if (e instanceof SpecPageError) {
    console.error(`   ページを開いて形を確かめ、scripts/lib/modelSpecPage.mjs を直してください: ${MODEL_SPEC_PAGE_URL}`)
  }
  process.exitCode = 2
}
