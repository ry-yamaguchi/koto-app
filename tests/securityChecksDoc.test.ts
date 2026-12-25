// tests/securityChecksDoc.test.ts — docs/security-checks.md（セキュリティチェックが調べていること）と、ソースのずれの見張り（P-201・0.6.45）
//
// 作者 2026-12-07（docs/roadmap.md の決定9）: 「調べている項目の一覧は、公開リポジトリの新しい文書に置き、ずれたらテストが落ちる形」。
// 文書は、`<!-- check:名前 -->` 〜 `<!-- /check:名前 -->` の囲みの中の表と一覧を、ソースの定義に突き合わせる。
// 囲みの外は、名前を決めた項目（`- **名前** — 文`）と、段落の一部の文だけを読む。ほかの説明の文は、このテストでは確かめない。
//
// 読むのは docs/security-checks.md と src だけ。CLAUDE.md・README・使い方ガイド・公開しない docs は読まない
// （読むと、公開の写しの木で落ちる。sync-public.mjs がそういうテストを写さないため、公開の木から黙って外れる）。
//
// 文書の長さの網（A11）: 囲みの外の文の文字数の上限は、実測を100字単位で切り上げた値。
// 作者の言葉（2026-12-07・tests/textLength.test.ts と tests/guideFacts.test.ts のコメントの全文）:
// 「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」。
// 実測（U2 の文書・囲みの外の、空でない行の文字数の合計。囲みの印の行は数えない）: 3,287 字。上限 3,300 字。
//
// 変えたら docs/security-checks.md の一覧も同じ作業で直す（掟9）。落ちたときは、文書とソースのどちらが正しいかを見てから直す。

import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { secretShapeCatalog, findSecretShapes, maskSecretShapes } from '../src/shared/secretShapes'
import { findingsInWrite, RISKY_CODE_EXTS, RISKY_RULE_SOURCES, SAMPLE_FILE_SUFFIXES, isSampleFileName } from '../src/shared/writeCheck'
import { createWriteWatch } from '../src/shared/writeWatch'
import { WRITE_CHECK_MAX_FILES, WRITE_CHECK_MAX_CHARS, WRITE_CHECK_MAX_LINE_CHARS, WRITE_CHECK_READ_LIMIT_BYTES } from '../src/shared/writeCheckLimits'
import { PUBLISH_SCAN_LIST_LIMIT, PUBLISH_SCAN_MAX_FILES, PUBLISH_SCAN_FILE_LIMIT_BYTES, PUBLISH_SCAN_TOTAL_LIMIT_BYTES } from '../src/shared/publishScanLimits'
import { LOCKFILE_NAMES, ASSET_FILE_EXTS, scanTargetOf, LIBRARY_DIR_NAMES, isInLibraryDir } from '../src/shared/publishScanTargets'
import {
  SECRET_GLOBS,
  SECRET_NAME_HINT_RE,
  SERVICE_ACCOUNT_KEY_RE,
  BUILD_CONFIG_FILES,
  isSecretFile,
  looksSecretButPublished,
  dockerignoreLines,
} from '../src/shared/publishExclude'
import { publishScanViewOf } from '../src/renderer/publishScanWords'
import type { PublishScanDone } from '../src/shared/publishScanTypes'
import {
  WRITE_FINDING_KINDS,
  WRITE_MARKS_LIMIT,
  TEST_PATH_QUIET_KINDS,
  isSecretKind,
  plainPhraseOf,
  scanFindingLine,
  isServedPath,
  severityOf,
  type WriteFindingKind,
  type ScanFinding,
} from '../src/shared/securityFindings'
import { AI_CHECK_MODES, checkpointsFor, SECRET_PROMPT_LIMIT, OTHERS_PROMPT_LIMIT } from '../src/shared/aiCheckPrompt'
import { AI_CHECK_MAX_TOKENS, AI_FINDINGS_PER_BATCH, AI_FINDINGS_SHOWN, AI_CHECK_READ_LIMIT_BYTES } from '../src/shared/aiCheckLimits'
import { OSV_MAX_PACKAGES, OSV_BATCH_SIZE, OSV_DETAIL_LIMIT, LOCKFILE_READ_LIMIT_BYTES, MANIFEST_READ_LIMIT_BYTES } from '../src/shared/osvLimits'
import { lockfileDeps } from '../src/shared/lockfileDeps'
import type { RuntimeChoice } from '../src/shared/runtimeDetect'
import type { OsvDone } from '../src/shared/osvTypes'
import { SAKURA_BASE_URL } from '../src/main/sakura/engine'
import { OSV_QUERYBATCH_URL, OSV_VULN_URL_PREFIX } from '../src/main/cloud/osvClient'
import type { AiCheckMode } from '../src/shared/aiCheckPrompt'
import { AI_CHECK_KINDS, aiKindForPrompt, aiKindPhrase, certaintyMark, fixItemsOf, scanFixItemsOf, type AiFinding } from '../src/shared/aiCheckFindings'
import {
  PY_APP_MARKS,
  checkModeLabel,
  checkModeOf,
  pickCheckTargets,
  classifyUnchecked,
  orderOthers,
  AI_CHECK_CONTENT_EXTS,
  AI_CHECK_CONTENT_NAMES,
  DATA_FILE_EXTS,
  DATA_FILE_RE,
  NAME_ONLY_WHEN_NOT_TEXT_RE,
  SECURITY_CHECK_MAX_FILES,
  CHUNK_CHARS,
  BATCH_CHARS,
  MAX_BATCHES,
} from '../src/renderer/securityCheck'
import { mergeCheckResults, type BatchResult } from '../src/renderer/aiCheckMerge'
import { osvIsAllClear } from '../src/renderer/osvCheckWords'
import { PUBLISH_SCAN_TITLE, PUBLISH_SCAN_BUTTON_NO_AI, GITHUB_SCAN_TITLE } from '../src/renderer/publishScanWords'
import { OSV_BUTTON_LABEL, OSV_SETTINGS_TITLE, OSV_SECTION_TITLE } from '../src/renderer/osvCheckWords'
import { AI_CHECK_BUTTON_LABEL } from '../src/renderer/aiCheckEstimate'
import { WRITE_FIX_BUTTON_LABEL } from '../src/renderer/writeFix'
import { NOTE_HEADING } from '../src/renderer/aiCheckMerge'
import { PUBLISH_DIR_LABEL } from '../src/shared/publishRoot'

const ROOT = path.join(__dirname, '..')
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf-8')
const DOC = read('docs/security-checks.md')
const DOC_LINES = DOC.split('\n')

// ── 囲み（3-A の23個。書き下す）─────────────────────────────────────────────

const REGION_NAMES = [
  'overview',
  'secret-warn',
  'secret-mask',
  'secret-quiet',
  'secret-files',
  'risky-exts',
  'risky-kinds',
  'risky-inputs',
  'risky-misses',
  'scan-skips',
  'asset-exts',
  'scan-limits',
  'ai-endpoint',
  'ai-sends',
  'ai-content-exts',
  'ai-data-exts',
  'ai-modes',
  'ai-checkpoints',
  'ai-kinds',
  'ai-limits',
  'osv-sends',
  'osv-limits',
  'write-limits',
] as const

/** 拡張子を並べるだけの囲み。行の長さの上限（160字）から除く。 */
const EXT_ONLY_REGIONS = ['risky-exts', 'asset-exts', 'ai-content-exts', 'ai-data-exts']

const startIdx = (name: string): number[] => DOC_LINES.flatMap((l, i) => (l.trim() === `<!-- check:${name} -->` ? [i] : []))
const endIdx = (name: string): number[] => DOC_LINES.flatMap((l, i) => (l.trim() === `<!-- /check:${name} -->` ? [i] : []))

/** 囲みの中の行（印の行は含まない）。 */
function regionLines(name: string): string[] {
  const s = startIdx(name)
  const e = endIdx(name)
  expect(s.length, `囲み ${name} の始まりが1つでない`).toBe(1)
  expect(e.length, `囲み ${name} の終わりが1つでない`).toBe(1)
  expect(e[0], `囲み ${name} の終わりが始まりより前`).toBeGreaterThan(s[0])
  return DOC_LINES.slice(s[0] + 1, e[0])
}
const region = (name: string): string => regionLines(name).join('\n')

/** セルの分け方: `\|` でない `|` で分け、前後の空白を除き、`\|` を `|` に戻す。 */
function splitRow(line: string): string[] {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1)
  return t.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'))
}

/** 表の行（見出し・区切りを除く）。どの行もセルの数が見出しと同じでなければ落とす。 */
function tableRows(name: string): string[][] {
  const lines = regionLines(name).filter(l => l.startsWith('|'))
  expect(lines.length, `囲み ${name} に表が無い`).toBeGreaterThanOrEqual(3)
  const head = splitRow(lines[0])
  expect(lines[1].replace(/[\s|:-]/g, ''), `囲み ${name} の2行目が区切りでない`).toBe('')
  const rows = lines.slice(2).map(splitRow)
  for (const r of rows) expect(r.length, `囲み ${name} のセルの数が見出し（${head.length}）と違う: ${r.join(' / ')}`).toBe(head.length)
  return rows
}
const tableHead = (name: string): string[] => splitRow(regionLines(name).filter(l => l.startsWith('|'))[0])

/** セルの中の `…` を順に取り出す。 */
const codes = (text: string): string[] => [...text.matchAll(/`([^`]+)`/g)].map(m => m[1])
/** 囲みの1列目の名前を、並びのまま取り出す。 */
const firstColCodes = (name: string): string[] => tableRows(name).flatMap(r => codes(r[0]))
/** 一覧の囲み（表でない1行）の名前を、並びのまま取り出す。囲みが1行でないこと・名前に重複が無いことも見る。 */
function listCodes(name: string): string[] {
  const lines = regionLines(name).filter(l => l.trim() !== '')
  expect(lines.length, `一覧の囲み ${name} が1行でない`).toBe(1)
  expect(lines[0].startsWith('|'), `一覧の囲み ${name} が表になっている`).toBe(false)
  const names = codes(lines[0])
  expect(new Set(names).size, `一覧の囲み ${name} に名前の重複がある`).toBe(names.length)
  return names
}
/** 上限の値の書き方（3桁ごとのコンマ）。 */
const fmt = (n: number): string => n.toLocaleString('en-US')

/** 囲みの外の項目: `- **名前** — 文`。名前が文書にちょうど1つ（section を指せばその節の中で1つ）でなければ落とす。 */
function item(name: string, section?: string): string {
  let lines = DOC_LINES
  if (section) {
    const from = DOC_LINES.findIndex(l => l === `## ${section}`)
    expect(from, `節「${section}」が無い`).toBeGreaterThanOrEqual(0)
    const rest = DOC_LINES.slice(from + 1)
    const next = rest.findIndex(l => l.startsWith('## '))
    lines = next < 0 ? rest : rest.slice(0, next)
  }
  const head = `- **${name}** — `
  const hit = lines.filter(l => l.startsWith(head))
  expect(hit.length, `項目「${name}」が${section ? `節「${section}」に` : '文書に'}ちょうど1つでない`).toBe(1)
  return hit[0].slice(head.length)
}

// ── A0: 囲み ─────────────────────────────────────────────────────────────────

describe('一覧の文書: 囲み', () => {
  it('23個の囲みが、それぞれ文書にちょうど1回ずつあり、ほかの囲みは無い', () => {
    expect(REGION_NAMES.length).toBe(23)
    expect(new Set(REGION_NAMES).size).toBe(23)
    for (const n of REGION_NAMES) {
      expect(startIdx(n).length, `${n} の始まり`).toBe(1)
      expect(endIdx(n).length, `${n} の終わり`).toBe(1)
      expect(endIdx(n)[0], `${n} の並び`).toBeGreaterThan(startIdx(n)[0])
    }
    const marks = [...DOC.matchAll(/<!--\s*(\/?)check:([^\s>]*)\s*-->/g)]
    expect(marks.length).toBe(46)
    for (const m of marks) expect(REGION_NAMES as readonly string[], `知らない囲み ${m[2]}`).toContain(m[2])
    // 印のように見えて、形が違うもの（行全体でない・名前が空など）も許さない
    expect(DOC.split('check:').length - 1).toBe(46)
  })

  it('囲みどうしは重ならない', () => {
    const spans = REGION_NAMES.map(n => [startIdx(n)[0], endIdx(n)[0]] as const).sort((a, b) => a[0] - b[0])
    for (let i = 1; i < spans.length; i++) expect(spans[i][0], '囲みが重なっている').toBeGreaterThan(spans[i - 1][1])
  })
})

// ── A1〜A3: 秘密の形 ─────────────────────────────────────────────────────────

describe('一覧の文書: キーやパスワードの形', () => {
  it('知らせる形（secret-warn）の名前の並びと画面の言い方が、ソースの定義と同じ', () => {
    const warns = secretShapeCatalog().filter(s => s.warns)
    expect(firstColCodes('secret-warn')).toEqual(warns.map(s => s.id))
    const rows = tableRows('secret-warn')
    expect(rows.length).toBe(warns.length)
    warns.forEach((s, i) => expect(rows[i][2], `${s.id} の画面の言い方`).toBe(plainPhraseOf(s.kind as WriteFindingKind)))
  })

  it('伏せ字にするだけの形（secret-mask）の名前の並びが、ソースの定義と同じ', () => {
    const masks = secretShapeCatalog().filter(s => !s.warns)
    expect(masks.length).toBeGreaterThan(0)
    expect(firstColCodes('secret-mask')).toEqual(masks.map(s => s.id))
    expect(tableRows('secret-mask').length).toBe(masks.length)
  })

  it('名前で決める形は2つで、「テストの置き場所」の項目がその2つを挙げる', () => {
    const named = secretShapeCatalog().filter(s => s.warns && s.kind === 'named-secret').map(s => s.id)
    expect(named).toEqual(['named-secret', 'named-secret-define'])
    const text = item('テストの置き場所')
    for (const id of named) expect(codes(text), `${id} が「テストの置き場所」に無い`).toContain(id)
    expect([...TEST_PATH_QUIET_KINDS]).toEqual(['named-secret'])
  })
})

// ── A4: 危ない書き方の種類 ─────────────────────────────────────────────────────

describe('一覧の文書: 訪問者の入力をそのまま使う書き方', () => {
  it('種類（risky-kinds）の並びと画面の言い方が、ソースの定義と同じ', () => {
    const kinds = WRITE_FINDING_KINDS.filter(k => !isSecretKind(k))
    expect(kinds.length).toBe(3)
    expect(firstColCodes('risky-kinds')).toEqual([...kinds])
    const rows = tableRows('risky-kinds')
    expect(rows.length).toBe(kinds.length)
    kinds.forEach((k, i) => expect(rows[i][1], `${k} の画面の言い方`).toBe(plainPhraseOf(k)))
  })
})

// ── A5・A5b: AI の確認の見方と観点 ──────────────────────────────────────────────

/** 文書の見方の呼び名（書き下す）。 */
const MODE_COLUMN: Record<AiCheckMode, string> = {
  static: 'サイト',
  node: 'Node.js のアプリ',
  script: 'PHP・Python のアプリ',
}

describe('一覧の文書: AI の確認の見方と観点', () => {
  it('見方の呼び名の対応は、AI_CHECK_MODES と同じ集合', () => {
    expect(new Set(Object.keys(MODE_COLUMN))).toEqual(new Set(AI_CHECK_MODES))
  })

  it('観点の表（ai-checkpoints）の見出しと、見方ごとの○の行が、checkpointsFor と同じ', () => {
    const head = tableHead('ai-checkpoints')
    expect(head.slice(1)).toEqual(AI_CHECK_MODES.map(m => MODE_COLUMN[m]))
    const rows = tableRows('ai-checkpoints')
    for (const r of rows) {
      for (const mark of r.slice(1)) expect(['○', '―'], `印は○か―だけ: ${r[0]}`).toContain(mark)
      expect(r.slice(1).some(m => m === '○'), `どの見方にも無い観点: ${r[0]}`).toBe(true)
    }
    AI_CHECK_MODES.forEach((m, i) => {
      expect(rows.filter(r => r[i + 1] === '○').map(r => r[0]), `${MODE_COLUMN[m]} の観点`).toEqual(checkpointsFor(m))
    })
  })

  it('見方の表（ai-modes）の並び・Python のアプリの印・画面の呼び名が、ソースと同じ', () => {
    const rows = tableRows('ai-modes')
    expect(rows.map(r => r[0])).toEqual(AI_CHECK_MODES.map(m => MODE_COLUMN[m]))
    expect(codes(rows[2][1]).filter(n => n !== '.php' && n !== '.py').sort()).toEqual([...PY_APP_MARKS].sort())
    expect(codes(rows[1][1])).toContain('package.json')
    expect(codes(rows[2][1]), '3行目に .php と .py').toEqual(expect.arrayContaining(['.php', '.py']))
    expect(DOC).toContain(`「${checkModeLabel('static')}」`)
    expect(DOC).toContain(`「${checkModeLabel('script')}」`)
    expect(checkModeLabel('node')).toBe(checkModeLabel('script'))
  })
})

// ── A6: 指摘の種類 ──────────────────────────────────────────────────────────────

describe('一覧の文書: AI の確認の指摘の種類', () => {
  it('種類（ai-kinds）の並び・AI への説明・画面の言い方が、ソースの定義と同じ', () => {
    expect(firstColCodes('ai-kinds')).toEqual([...AI_CHECK_KINDS])
    const rows = tableRows('ai-kinds')
    expect(rows.length).toBe(AI_CHECK_KINDS.length)
    AI_CHECK_KINDS.forEach((k, i) => {
      expect(rows[i][1], `${k} の AI への説明`).toBe(aiKindForPrompt(k))
      expect(rows[i][2], `${k} の画面の言い方`).toBe(aiKindPhrase(k))
    })
  })
})

// ── A7: 画面の名前と、その当て先 ─────────────────────────────────────────────────

/** 文字列がソースにちょうど n 回出る。 */
const countIn = (src: string, s: string): number => src.split(s).length - 1

describe('一覧の文書: 画面の名前', () => {
  it('文書の画面の名前が、ソースの定数と同じ', () => {
    const names = [
      `**${PUBLISH_SCAN_TITLE}**`,
      `【${PUBLISH_SCAN_BUTTON_NO_AI}】`,
      `【${AI_CHECK_BUTTON_LABEL}】`,
      `【${OSV_BUTTON_LABEL}】`,
      GITHUB_SCAN_TITLE,
      `【${WRITE_FIX_BUTTON_LABEL}】`,
      `「${OSV_SETTINGS_TITLE}」`,
      `「${PUBLISH_DIR_LABEL}」`,
      `**${OSV_SECTION_TITLE}**`,
      `「${NOTE_HEADING}」`,
      '「IDEで使うモデル（さくらのAI Engine）」',
      '🛡 簡易セキュリティチェック',
      '💾 GitHubに保存',
    ]
    for (const n of names) expect(DOC, `文書に ${n} が無い`).toContain(n)
  })

  it('画面の名前の当て先が、ソースにちょうどの数だけある', () => {
    const section = read('src/renderer/components/SecurityCheckSection.tsx')
    expect(countIn(section, '🛡 簡易セキュリティチェック</p>')).toBe(1)
    expect(countIn(section, '>{WRITE_FIX_BUTTON_LABEL}</button>')).toBe(1)
    expect(countIn(section, '🛠 AIに修正させる')).toBe(0)
    expect(countIn(read('src/renderer/components/GithubSaveModal.tsx'), '>💾 GitHubに保存</h2>')).toBe(1)
    expect(countIn(read('src/renderer/components/SettingsModal.tsx'), '>IDEで使うモデル（さくらのAI Engine）</label>')).toBe(1)
    const sc = read('src/renderer/securityCheck.ts')
    expect(countIn(sc, 'const model = aiCheckModel()')).toBe(1)
    expect(countIn(sc, "export function aiCheckModel(): string {\n  return getDefaultModel('ide')\n}")).toBe(1)
    expect(countIn(sc, 'const model = getDefaultModel()')).toBe(0)
    expect(countIn(read('src/renderer/components/AiCheckEstimateBox.tsx'), "'AIに確認してもらう'")).toBe(0)
  })
})

// ── A9: 囲みの外の文 ─────────────────────────────────────────────────────────────

describe('一覧の文書: 囲みの外の文', () => {
  it('「見つからなくても、安全とは限りません。」と、確かめていない範囲の断りがある', () => {
    expect(DOC_LINES.some(l => l.startsWith('**見つからなくても、安全とは限りません。**'))).toBe(true)
    expect(DOC).toContain('ほかの説明の文は、テストでは確かめていません。')
  })

  it('確かさの印と、秘密ファイルの指摘の文が、ソースの文と同じ', () => {
    const marks = item('確かさの印')
    expect(marks).toContain(`「${certaintyMark('ai')}」`)
    expect(marks).toContain(`「${certaintyMark('unverified')}」`)
    const line = scanFindingLine({ kind: 'secret-name', severity: 'now', file: 'x' }, 'publish')
    expect(line.startsWith('x ')).toBe(true)
    expect(DOC).toContain(line.slice(2))
  })
})

// ── A11: 長さと言葉 ──────────────────────────────────────────────────────────────

/** 囲みの内側の行の番号（印の行を含む）。 */
const insideLines = new Set<number>()
for (const n of REGION_NAMES) for (let i = startIdx(n)[0]; i <= endIdx(n)[0]; i++) insideLines.add(i)
const outsideText = (): string[] => DOC_LINES.filter((l, i) => !insideLines.has(i) && l.trim() !== '')

/** 囲みの外の文の文字数の上限。U2 の実測 3,287 字を100字単位で切り上げた値（作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」）。
 *  0.6.47 で「出力の上限で止まった返事」の1行を足し、実測 3,336 字＋20字にした（作者 2026-12-17「上げる」）。
 *  0.6.48 でその1行を上限の表（ai-limits）へ移した。値は変えていない。 */
const OUTSIDE_LIMIT = 3_356

/** 文の数: 「。」の数。`` ` `` の中と全角の括弧の中は数えない。 */
const sentenceCount = (text: string): number => (text.replace(/`[^`]*`/g, '').replace(/（[^）]*）/g, '').match(/。/g) ?? []).length

/** 長さと文の数を見る単位（表のセル・項目・段落）。拡張子を並べるだけの囲みの行は、長さだけ除く。 */
function units(): { where: string; text: string; lengthExempt: boolean }[] {
  const out: { where: string; text: string; lengthExempt: boolean }[] = []
  for (const n of REGION_NAMES) {
    const exempt = EXT_ONLY_REGIONS.includes(n)
    const lines = regionLines(n)
    if (lines.some(l => l.startsWith('|'))) {
      expect(lines.filter(l => l.trim() !== '' && !l.startsWith('|')), `囲み ${n} に表でない行がある`).toEqual([])
      tableRows(n).forEach((r, ri) => r.forEach((c, ci) => out.push({ where: `${n} の${ri + 1}行目の${ci + 1}列目`, text: c, lengthExempt: exempt })))
    } else {
      expect(lines.filter(l => l.trim() !== '').length, `一覧の囲み ${n} が1行でない`).toBe(1)
      lines.filter(l => l.trim() !== '').forEach((l, i) => out.push({ where: `${n} の${i + 1}行目`, text: l, lengthExempt: exempt }))
    }
  }
  DOC_LINES.forEach((l, i) => {
    if (insideLines.has(i) || l.trim() === '' || l.startsWith('#')) return
    out.push({ where: `${i + 1}行目`, text: l.startsWith('- ') ? l.slice(2) : l, lengthExempt: false })
  })
  return out
}

/** 画面の文書で使わない語（tests/publishScanDocs.test.ts の BANNED と tests/wordingGlossary.test.ts の RULES。定数は import せず書き下す）。 */
const BANNED_WORDS: (string | RegExp)[] = [
  '無償', '無料', 'Claude Code', 'OWASP', '準拠', '対策済み', '部品', '道具', '機械',
  '合言葉', '頭脳', 'イメージの置き場', '記録を片づける', 'まっさら', '保管場所',
  /権限を作れませんでした|権限を削除できませんでした|アクセスキーの一覧を取得できませんでした/,
  /Koto が設定を渡|設定を Koto が渡/,
  '常時動く',
  /手順6から破棄|手順6で破棄|手順6「すべて削除する」から破棄|専有型クラスタを破棄|専有型クラスタの破棄|クラスタの作成・破棄/,
  /IDE モード|Claude モード/,
  '古い鍵', '新しい鍵', '保存場所の鍵', 'アプリの鍵', '通じました', '通じませんでした', '入れもの', '入れ物', '秘密の値', '様子',
  /片づけ|片付け/, '掃除', '実在確認', '作ったものを壊す', '資源', '版の目印', '起動のしかた', 'すぐ返す',
  /IP を取り直|IP の取り直/,
  /新しい版|前の版|別の版|古い版|お使いの版/,
  '指紋', '委譲', '現れません', /手続きは通り|手続き自体は通っ/, '名指し', '段目', '道具', '雑音', '司令塔', '歯止め',
  '心当たりがありません', '＝課金が続きます', /とばしま/, /つなぐ|つながりました|繋ぎます|繋がっ|繋がる/,
  /窓(?!口)/,
]
const CIRCLED = /[①-⓿❶-➓㉑-㊿]/
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}]/gu
/** 文書で使ってよい絵文字（画面に実在するもの）。 */
const ALLOWED_EMOJI = ['🛡', '💾', '🛠', '⏹']

describe('一覧の文書: 長さと言葉', () => {
  it('表のセル・項目・段落は、160字以内（拡張子を並べる4つの囲みは除く）', () => {
    for (const u of units()) {
      if (u.lengthExempt) continue
      expect([...u.text].length, `${u.where} が長い: ${u.text.slice(0, 30)}`).toBeLessThanOrEqual(160)
    }
  })

  it('表のセル・項目・段落は、2文まで', () => {
    for (const u of units()) expect(sentenceCount(u.text), `${u.where} が3文以上: ${u.text.slice(0, 30)}`).toBeLessThanOrEqual(2)
  })

  it('使わない語と丸数字が、文書の全行に無い', () => {
    DOC_LINES.forEach((l, i) => {
      for (const w of BANNED_WORDS) {
        const hit = typeof w === 'string' ? l.includes(w) : w.test(l)
        expect(hit, `${i + 1}行目に使わない語 ${String(w)}`).toBe(false)
      }
      expect(CIRCLED.test(l), `${i + 1}行目に丸数字`).toBe(false)
    })
  })

  it('絵文字は 🛡・💾・🛠・⏹ だけ', () => {
    const found = new Set(DOC.match(EMOJI) ?? [])
    for (const e of found) expect(ALLOWED_EMOJI, `使ってよくない絵文字 ${e}`).toContain(e)
    expect(found.size).toBeGreaterThan(0)
  })

  it('囲みの外の文の文字数が、上限以内', () => {
    const n = outsideText().reduce((a, l) => a + [...l].length, 0)
    expect(n, `囲みの外の文が ${n} 字。上限 ${OUTSIDE_LIMIT}。上げるなら作者に確かめる`).toBeLessThanOrEqual(OUTSIDE_LIMIT)
  })
})

// ── U3b: 秘密の形・重さ・🛠 の突き合わせ ─────────────────────────────────────────

/** 秘密の形を見本に書くときは、文字列をつないで作る（push の守りに当てない）。 */
const PW = 'pass' + 'word'
const V = 'Hunter' + '2024!x'
const AIZA = 'AI' + 'zaSyA1234567890abcdefghijklmnopqrstuv'
const kinds = (s: string): string[] => findSecretShapes(s).map(f => f.kind)
const keyKinds = (path: string, after: string): string[] => findingsInWrite({ path, before: null, after }).map(f => f.kind)

/** A2b: secret-mask の1列目の名前 → 見本（鍵は文書の名前。書き下す）。 */
const MASK_SAMPLES: Record<string, string[]> = {
  'google-api-key': ['const k = "' + AIZA + '"'],
  'named-secret-wide': ["const p = process.env.DB_" + 'PASS' + "WORD || '" + V + "'", 'if (' + PW + " === '" + V + "') ok()"],
  'named-secret-default': [PW + " = readPass() || '" + V + "'"],
  'named-secret-users': ["const users = { admin: '" + V + "' }"],
  'signing-key-argument': ["jwt.sign(payload, '" + V + "')", "crypto.createHmac('sha256', '" + V + "')"],
  'signing-key-hmac-new': ["h = hmac.new(b'" + V + "', msg)"],
  'named-secret-bare': ['DB_' + 'PASS' + 'WORD: ' + V, 'DB_' + 'PASS' + 'WORD=' + V, 'export DB_' + 'PASS' + 'WORD=' + V],
  'named-secret-spaced': ['ENV DB_' + 'PASS' + 'WORD ' + V, 'SetEnv DB_' + 'PASS' + 'WORD ' + V],
  'named-secret-ja': ['パス' + 'ワード: ' + V],
}

describe('一覧の文書: 伏せ字の例（A2b）', () => {
  it('見本の鍵が secret-mask の1列目の名前の集合と同じで、どの見本も伏せられ、点検では知らされない', () => {
    expect(new Set(Object.keys(MASK_SAMPLES))).toEqual(new Set(firstColCodes('secret-mask')))
    for (const [id, samples] of Object.entries(MASK_SAMPLES)) {
      const value = id === 'google-api-key' ? 'AI' + 'za' : V
      for (const s of samples) {
        expect(maskSecretShapes(s), `${id} が伏せられていない: ${s.slice(0, 20)}`).not.toContain(value)
        expect(findSecretShapes(s), `${id} が点検で知らされる`).toEqual([])
      }
    }
  })
})

// ── A12: 知らせない値 ────────────────────────────────────────────────────────────

const T = (v: string): string => `t = "${v}"`
interface QuietRow { ids: string[] | null; quiet: string[]; loud: [string, string][] }
/** secret-quiet の1列目 → 行の期待（書き下す）。 */
const QUIET_TABLE: Record<string, QuietRow> = {
  '名前で決める形と Bearer': {
    ids: ['named-secret', 'named-secret-define', 'bearer'],
    quiet: [
      PW + ' = "changeme"',
      PW + ' = "YOUR_API_KEY"',
      PW + ' = "${DB_PASS}"',
      PW + ' = ""',
      PW + ' = "Ab1!x"',
      PW + ' = "abc 12345"',
      PW + ' = "パスワード1234"',
      PW + ' = "/usr/local/x1"',
      PW + ' = "https://x.example/a1"',
      PW + ' = "my-secret-v2"',
      PW + ' = "abcdefghij"',
      PW + ' = "ABC_def-ghij"',
      'define("DB_' + 'PASS' + 'WORD", "changeme")',
      'Authorization: Bear' + 'er abcdefghij',
    ],
    loud: [
      [PW + ' = "' + V + '"', 'named-secret'],
      ['define("DB_' + 'PASS' + 'WORD", "' + V + '")', 'named-secret'],
      ['Authorization: Bear' + 'er abcdef123456', 'known-key'],
    ],
  },
  'ブラウザで使うキー': {
    ids: ['named-secret', 'named-secret-define'],
    quiet: [
      'api_key = "pk_' + 'live_abcdef1234567890"',
      'api_key = "pk_' + 'test_abcdef1234567890"',
      'token = "pk.' + 'eyJabc123def456"',
      'const config = { apiKey: "' + AIZA + '" }',
      'firebaseConfig.apiKey = "' + AIZA + '"',
      'maps_api_key = "' + AIZA + '"',
      'FIREBASE_API_KEY = "' + AIZA + '"',
    ],
    loud: [['GOOGLE_API_KEY = "' + AIZA + '"', 'named-secret']],
  },
  '接頭辞で決まるキー': {
    ids: null,
    quiet: [T('gh' + 'p_' + 'x'.repeat(20)), T('sk-' + 'ant-YOUR_API_KEY_HERE_xx'), T('hnm' + '_' + '0'.repeat(20))],
    loud: [
      [T('gh' + 'p_abcdefghijklmnopqrst'), 'known-key'],
      [T('sk-' + 'ant-abcdefghijklmnopqrst'), 'known-key'],
    ],
  },
  '接続文字列': {
    ids: ['url-credential', 'connection-string'],
    quiet: [
      'u = "mysql://root:${DB_PASS}@localhost/db"',
      'u = "mysql://root:$DB_PASS@h/db"',
      'u = "mysql://root:<' + 'password>@h/db"',
      'u = "mysql://root:xxxx@h/db"',
      'u = "mysql://root:{' + 'password}@h/db"',
      'u = "https://user:${PASS}@example.com/"',
    ],
    loud: [
      ['u = "mysql://root:' + 'password@localhost/db"', 'connection-string'],
      ['u = "postgres://u:' + 'pw@h/db"', 'connection-string'],
      ['u = "https://user:' + 'changeme@example.com/"', 'connection-string'],
    ],
  },
  'トークンだけの URL': {
    ids: ['url-credential'],
    quiet: [
      'u = "https://abc123def456@x.example/"',
      'u = "https://abcdefghijklmnopqr@x.example/"',
      'u = "https://abc.def123456789xyz@x.example/"',
      'u = "https://my-secret-token-v2@x.example/"',
    ],
    loud: [['u = "https://abc123def' + '456ghi789@x.example/"', 'connection-string']],
  },
  '秘密鍵': {
    ids: ['private-key'],
    quiet: [],
    loud: [['-----BEGIN ' + 'RSA PRIVATE KEY-----\nMIIBabc\n-----END ' + 'RSA PRIVATE KEY-----', 'private-key']],
  },
}

describe('一覧の文書: 知らせない値（A12）', () => {
  it('行の名前の並びと、行ごとの形の割り当てが、書き下した表と同じ', () => {
    const rows = tableRows('secret-quiet')
    expect(rows.map(r => r[0])).toEqual(Object.keys(QUIET_TABLE))
    rows.forEach(r => {
      const exp = QUIET_TABLE[r[0]]
      if (exp.ids) expect(codes(r[1]), `${r[0]} の形`).toEqual(exp.ids)
      else {
        expect(r[1]).toContain(`「${plainPhraseOf('known-key')}」`)
        expect(codes(r[1])).toContain('bearer')
      }
    })
    expect(rows[5][2]).toBe('ありません。')
    const union = new Set<string>(Object.values(QUIET_TABLE).flatMap(q => q.ids ?? []))
    for (const s of secretShapeCatalog()) if (s.warns && s.kind === 'known-key' && s.id !== 'bearer') union.add(s.id)
    expect(union).toEqual(new Set(secretShapeCatalog().filter(s => s.warns).map(s => s.id)))
  })

  it('各行の知らせない値は知らされず、知らせる値は期待の種類で知らされる', () => {
    for (const [name, q] of Object.entries(QUIET_TABLE)) {
      for (const s of q.quiet) expect(kinds(s), `${name} の知らせない値: ${s.slice(0, 24)}`).toEqual([])
      for (const [s, k] of q.loud) expect(kinds(s), `${name} の知らせる値: ${s.slice(0, 24)}`).toEqual([k])
    }
  })
})

// ── A13: 文書そのものが秘密の形に当たらない ───────────────────────────────────────

describe('一覧の文書: 文書そのもの（A13）', () => {
  it('文書の全文に、秘密の形も書いた中身の点検の指摘も無い', () => {
    expect(findSecretShapes(DOC)).toEqual([])
    expect(findingsInWrite({ path: 'docs/security-checks.md', before: null, after: DOC })).toEqual([])
  })
})

// ── A8: 一覧の表と 🛠 ────────────────────────────────────────────────────────────

describe('一覧の文書: 一覧の表と【🛠 AIに修正させる】（A8）', () => {
  it('overview の名前・始め方のボタン・外部への送信が、ソースの名前と同じ', () => {
    const rows = tableRows('overview')
    expect(rows.map(r => r[0])).toEqual(['**Koto の点検**', '**AI の確認**', '**ライブラリの脆弱性**', '**AI が書いたファイルの点検**', '**🛡 保存するファイルの点検**'])
    expect(rows[0][1]).toContain(`【${PUBLISH_SCAN_BUTTON_NO_AI}】`)
    expect(rows[1][1]).toContain(`【${AI_CHECK_BUTTON_LABEL}】`)
    expect(rows[2][1]).toContain(`【${OSV_BUTTON_LABEL}】`)
    expect(rows[4][1]).toContain(`【${PUBLISH_SCAN_BUTTON_NO_AI}】`)
    for (const i of [0, 3, 4]) expect(rows[i][3]).toBe('送信しません。AI も使いません。')
    expect(rows[1][3]).toContain('さくらのAI Engine へ送ります')
    expect(rows[1][3]).toContain('AI の利用料金がかかります')
    expect(rows[2][3]).toContain('OSV.dev へ送ります')
  })

  it('一覧の【🛠 AIに修正させる】の項目と、AI が書いたファイルの点検の項目の文が、約束を言っている', () => {
    const a = item('【🛠 AIに修正させる】', '一覧')
    for (const s of ['AI の利用料金がかかり', `「${NOTE_HEADING}」`, `「${certaintyMark('unverified')}」`, '秘密ファイル']) expect(a, s).toContain(s)
    expect(item('【🛠 AIに修正させる】', 'AI が書いたファイルの点検')).toContain('AI の利用料金がかかります')
  })

  it('fixItemsOf は確かで行のある should だけ・scanFixItemsOf は行のある指摘だけを選ぶ', () => {
    const base: AiFinding = { kind: 'input-to-html', severity: 'should', certainty: 'ai', file: 'a.js', line: 3, note: '', quote: '' }
    const found = fixItemsOf([
      base,
      { ...base, file: 'b.js', certainty: 'unverified' },
      { ...base, file: 'c.js', kind: 'other', severity: 'note' },
      { ...base, file: 'd.js', line: undefined },
    ])
    expect(found).toEqual([{ file: 'a.js', line: 3, kind: 'input-to-html' }])
    const scan: ScanFinding[] = [
      { kind: 'secret-name', severity: 'now', file: '.x/credentials.json', line: 1 },
      { kind: 'named-secret', severity: 'now', file: 'a.js', line: 2 },
      { kind: 'named-secret', severity: 'now', file: 'b.js' },
    ]
    expect(scanFixItemsOf(scan)).toEqual([{ file: 'a.js', line: 2, kind: 'named-secret' }])
  })
})

// ── A10: 重さ ────────────────────────────────────────────────────────────────────

describe('一覧の文書: 重さ（A10）', () => {
  it('項目「重さ」の言い方と、配られるかの見立てと、重さの決め方が、ソースと同じ', () => {
    const text = item('重さ')
    for (const s of ['すぐ直す', '直したほうがよい']) expect(text).toContain(s)
    expect(codes(text)).toEqual(expect.arrayContaining(['public/', 'static/']))
    const done: PublishScanDone = {
      state: 'done', scope: 'publish', mode: 'static', listed: 2, scanned: 2, findingsTotal: 2,
      findings: [
        { kind: 'secret-name', severity: 'now', file: 'a' },
        { kind: 'input-to-html', severity: 'should', file: 'b.js', line: 1 },
      ],
      notScanned: {
        tooLarge: [], tooLargeCount: 0, unreadable: [], unreadableCount: 0, binary: [], binaryCount: 0, sample: [], sampleCount: 0,
        longLine: [], longLineCount: 0, overTotal: [], overTotalCount: 0, listTruncated: false,
      },
    }
    const groups = publishScanViewOf(done).lines.filter(l => l.kind === 'group').map(l => l.text)
    expect(groups).toEqual(['すぐ直す', '直したほうがよい'])
    expect(isServedPath('node', 'public/a.js')).toBe(true)
    expect(isServedPath('node', 'static/a.js')).toBe(true)
    expect(isServedPath('static', 'a.js')).toBe(true)
    expect(isServedPath('node', 'server.js')).toBe(false)
    expect(severityOf('named-secret', true)).toBe('now')
    expect(severityOf('named-secret', false)).toBe('should')
    expect(severityOf('secret-name', true)).toBe('now')
    expect(severityOf('secret-name', false)).toBe('should')
    expect(severityOf('input-to-html', true)).toBe('should')
  })
})

// ── B7: 秘密ファイル ─────────────────────────────────────────────────────────────

describe('一覧の文書: 秘密ファイル（B7）', () => {
  it('1行目の名前が SECRET_GLOBS で、公開から外す名前は点検で指摘しない。Docker は下の階層にも当てる', () => {
    const rows = tableRows('secret-files')
    expect(codes(rows[0][0])).toEqual([...SECRET_GLOBS])
    for (const n of SECRET_GLOBS) {
      const f = n.replace('*', 'x')
      expect(isSecretFile(f), `${n} は公開から外す`).toBe(true)
      expect(looksSecretButPublished(f), `${n} は点検で指摘しない`).toBe(false)
    }
    // 問い CD1 の答えは 1（U0 が入った）: 下の階層の秘密ファイルも .dockerignore で外す
    expect(rows[0][1]).toBe('Koto が公開から外す名前で、点検では指摘しません。')
    const lines = dockerignoreLines()
    for (const n of SECRET_GLOBS) {
      expect(lines, `${n}`).toContain(n)
      expect(lines, `**/${n}`).toContain(`**/${n}`)
    }
  })

  it('2行目の名前と、名前で決める規則・指摘の文が、ソースと同じ', () => {
    const rows = tableRows('secret-files')
    expect(codes(rows[1][0])).toEqual(['credentials', 'secret', 'secretary.html', 'service-account', 'serviceAccount', 'service_account', '.json'])
    for (const p of ['a/credentials.json', 'secret.txt', 'secretary.html', 'firebase-service-account.json', 'serviceAccountKey.json', 'service_account.json']) {
      expect(looksSecretButPublished(p), p).toBe(true)
    }
    expect(looksSecretButPublished('service-account.txt')).toBe(false)
    expect(SECRET_NAME_HINT_RE.source).toBe('credentials|secret')
    expect(SERVICE_ACCOUNT_KEY_RE.source).toBe('service[-_]?account[^/]*\\.json$')
    const line = scanFindingLine({ kind: 'secret-name', severity: 'now', file: 'x' }, 'publish').slice(2)
    expect(rows[1][1]).toContain(line)
  })
})

// ── B13: テストの置き場所とファイルの種類 ────────────────────────────────────────────

describe('一覧の文書: テストの置き場所とファイルの種類（B13）', () => {
  it('テストの置き場所では名前で決める形を知らせず、それ以外では知らせる', () => {
    const sample = 'const ' + PW + ' = "' + V + '"'
    for (const p of ['tests/a.js', 'test/a.js', '__tests__/a.js', 'fixture/a.js', 'fixtures/a.js', 'a.test.js', 'a.spec.ts']) {
      expect(keyKinds(p, sample), p).toEqual([])
    }
    expect(keyKinds('src/a.js', sample)).toEqual(['named-secret'])
    const names = codes(item('テストの置き場所'))
    expect(names).toContain('fixture')
    expect(names).toContain('fixtures')
  })

  it('既知のキーは、ファイルの種類によらず注釈の行も知らせる', () => {
    const key = 'const t = "gh' + 'p_abcdefghijklmnopqrst"'
    for (const p of ['a.php', 'a.htm', 'a.py']) expect(keyKinds(p, key), p).toEqual(['known-key'])
    expect(keyKinds('a.js', '// ' + key)).toEqual(['known-key'])
  })
})

// ── U3c: 危ない書き方・Koto の点検・書いた中身の点検（B1〜B6・B15〜B17）────────────────

/** 書いた中身の点検の指摘の種類を、並びのまま取り出す（キーやパスワードの形も含む）。 */
const riskyKinds = (file: string, after: string): string[] => findingsInWrite({ path: file, before: null, after }).map(f => f.kind)
const sortedCopy = (a: readonly string[]): string[] => [...a].sort()

/** B2: risky-inputs の2列目の名前 → 見本（鍵は文書の名前。書き下す）。 */
const INPUT_SAMPLES: Record<string, string> = {
  'req.query': 'el.innerHTML = req.query.x',
  'req.body': 'el.innerHTML = req.body.x',
  'req.params': 'el.innerHTML = req.params.x',
  'request.': 'el.innerHTML = request.body.x',
  'location.search': 'el.innerHTML = location.search',
  'location.hash': 'el.innerHTML = location.hash',
  'location.href': 'el.innerHTML = location.href',
  searchParams: "el.innerHTML = url.searchParams.get('q')",
  'e.target.value': 'el.innerHTML = e.target.value',
  'getElementById(…).value': "el.innerHTML = document.getElementById('q').value",
  'querySelector(…).value': "el.innerHTML = document.querySelector('#q').value",
  'nameInput.value': 'el.innerHTML = nameInput.value',
  'emailField.value': 'el.innerHTML = emailField.value',
  'msgElem.value': 'el.innerHTML = msgElem.value',
  'msgElement.value': 'el.innerHTML = msgElement.value',
  'el.value': 'out.innerHTML = el.value',
}

/** B3: risky-kinds の3列目の名前 → 見本（種類ごと。書き下す）。 */
const EXIT_SAMPLES: Record<string, Record<string, string>> = {
  'input-to-command': {
    exec: "exec('ls ' + req.query.x)",
    execSync: 'execSync(`ls ${req.query.x}`)',
    spawn: 'spawn(`ls ${req.query.x}`)',
    'child_process.': 'child_process.exec(`ls ${req.query.x}`)',
    'childProcess.': 'childProcess.exec(`ls ${req.query.x}`)',
    'cp.': 'cp.exec(`ls ${req.query.x}`)',
    'shell.': 'shell.exec(`ls ${req.query.x}`)',
  },
  'input-to-html': {
    innerHTML: 'el.innerHTML = location.hash',
    outerHTML: 'out.outerHTML = location.hash',
    'document.write': 'document.write(location.hash)',
    insertAdjacentHTML: "out.insertAdjacentHTML('beforeend', location.hash)",
    'res.send': 'res.send(`<p>${req.query.x}</p>`)',
  },
  'input-to-path': {
    readFile: 'fs.readFile(req.query.f)',
    readFileSync: 'fs.readFileSync(req.query.f)',
    createReadStream: 'fs.createReadStream(req.query.f)',
    sendFile: 'res.sendFile(req.query.f)',
    writeFile: "fs.writeFile(req.query.f, 'x')",
    writeFileSync: "fs.writeFileSync(req.query.f, 'x')",
  },
}

/** B5: risky-misses の1列目 → [パス, 本文] の見本（書き下す）。 */
const LONG_LINE = 'el.innerHTML = location.hash; ' + 'x'.repeat(WRITE_CHECK_MAX_LINE_CHARS)
const MISS_SAMPLES: Record<string, [string, string][]> = {
  'ほかのコマンド実行': [
    ['a.js', 'execFile(`ls ${req.query.x}`)'],
    ['a.js', 'execFileSync(`ls ${req.query.x}`)'],
    ['a.js', 'spawnSync(`ls ${req.query.x}`)'],
    ['a.js', "require('child_process').exec(`ls ${req.query.x}`)"],
  ],
  'フレームワークの HTML の出口': [
    ['a.jsx', '<div dangerouslySetInnerHTML={{ __html: req.query.x }} />'],
    ['a.vue', '<div v-html="location.hash"></div>'],
    ['a.js', "$('#out').html(location.hash)"],
  ],
  'ほかの応答': [
    ['a.js', "res.write('<p>' + req.query.x)"],
    ['a.js', 'res.redirect(req.query.url)'],
    ['a.js', 'res.send(req.query.x)'],
  ],
  'ほかのファイル操作・通信': [
    ['a.js', 'fs.unlink(req.query.f)'],
    ['a.js', 'fetch(req.query.url)'],
  ],
  'コードとして実行': [['a.js', 'eval(location.hash)']],
  'データの問い合わせ': [['a.js', "db.query('SELECT * FROM t WHERE id=' + req.query.id)"]],
  '入力のすぐ後ろの `<`': [['a.html', '<script>el.innerHTML = location.hash</script>']],
  '2行以上にまたがる流れ': [['a.js', 'const x = req.query.x\nel.innerHTML = x']],
  '注釈の行': [
    ['a.js', '// el.innerHTML = location.hash'],
    ['a.js', '* el.innerHTML = location.hash'],
    ['a.js', '/* el.innerHTML = location.hash */'],
    ['a.html', '<!-- el.innerHTML = location.hash -->'],
  ],
  '長い行': [['a.js', LONG_LINE]],
}

/** B5: 項目「知らせない書き方」の名前 → 見本（a.js。書き下す）。 */
const QUIET_WRITE_SAMPLES: Record<string, string[]> = {
  escape: ['el.innerHTML = escapeHtml(location.hash)'],
  sanitize: ['el.innerHTML = sanitize(req.query.x)'],
  encode: ['el.innerHTML = encodeURIComponent(location.hash)'],
  purify: ['el.innerHTML = DOMPurify.purify(location.hash)'],
  quote: ["exec('ls ' + shellQuote(req.query.x))"],
  Number: ['el.innerHTML = Number(location.hash)'],
  parseInt: ['el.innerHTML = parseInt(req.query.x)'],
  '.length': ['el.innerHTML = location.hash.length', 'if (location.hash === "#a") el.innerHTML = "x"'],
  basename: ['fs.readFile(path.basename(req.query.f))'],
}

/** B4: 規則の正規表現の字句の写し（U3c の時点の実物から写した10個）。 */
const RULE_SOURCES_COPY: Record<string, string> = {
  input: String.raw`\b(?:req|request)\.(?:query|body|params)\b|\blocation\.(?:search|hash|href)\b|\bsearchParams\b|\.target\.value\b|\b(?:getElementById|querySelector)\([^)]*\)\.value\b|\b(?:\w*[Ii]nput|\w*[Ff]ield|\w*[Ee]lem(?:ent)?|el)\.value\b`,
  command: String.raw`(?:(?<![.\w])|\b(?:child_process|childProcess|cp|shell)\.)(?:exec|execSync|spawn)\s*\(`,
  path: String.raw`\b(?:readFile|readFileSync|createReadStream|sendFile|writeFile|writeFileSync)\s*\(`,
  htmlAssign: String.raw`\b(?:innerHTML|outerHTML)\s*\+?=(?!=)\s*(.*)$`,
  htmlCall: String.raw`\b(?:document\.write|insertAdjacentHTML)\s*\(`,
  send: String.raw`\bres\.send\s*\(`,
  safeCall: String.raw`\b\w*(?:escape|sanitize|encode|purify|quote)\w*\s*\(|\b(?:Number|parseInt|parseFloat|Boolean|Math\.\w+)\s*\(`,
  harmlessAfter: String.raw`^\s*(?:\.length\b|\?(?![?.])|[=!]==?|[<>]=?)`,
  basename: String.raw`\b(?:path\.)?basename\s*\(`,
  testPath: String.raw`(?:^|[\\/])(?:tests?|__tests__|fixtures?)[\\/]|\.(?:test|spec)\.[a-z0-9]+$`,
}

describe('一覧の文書: 危ない書き方の拡張子・入口・出口（B1〜B4）', () => {
  it('B1: 見る拡張子（risky-exts）が RISKY_CODE_EXTS と同じ', () => {
    const names = listCodes('risky-exts')
    expect(names.length).toBe(RISKY_CODE_EXTS.length)
    expect(sortedCopy(names)).toEqual(sortedCopy(RISKY_CODE_EXTS.map(e => '.' + e)))
    // 文書の言う振る舞い: 書いた拡張子は見る・書いていない拡張子は見ない
    for (const n of names) expect(riskyKinds('a' + n, 'el.innerHTML = location.hash'), n).toEqual(['input-to-html'])
    for (const n of ['.php', '.py']) expect(riskyKinds('a' + n, 'el.innerHTML = location.hash'), n).toEqual([])
  })

  it('B2: 入口（risky-inputs）の名前が見本の鍵と同じで、どの見本も input-to-html を出し、入口を替えると出ない', () => {
    const rows = tableRows('risky-inputs')
    expect(rows.length).toBe(4)
    const names = rows.flatMap(r => codes(r[1]))
    expect(names.length).toBe(16)
    expect(sortedCopy(names)).toEqual(sortedCopy(Object.keys(INPUT_SAMPLES)))
    for (const [name, sample] of Object.entries(INPUT_SAMPLES)) {
      expect(riskyKinds('a.js', sample), `入口 ${name}`).toEqual(['input-to-html'])
    }
    expect(riskyKinds('a.js', 'el.innerHTML = x')).toEqual([])
  })

  it('B3: 出口（risky-kinds の3列目）の名前が見本の鍵と同じで、どの見本もその種類だけを出す', () => {
    const rows = tableRows('risky-kinds')
    expect(rows.map(r => codes(r[0])[0])).toEqual(Object.keys(EXIT_SAMPLES))
    for (const r of rows) {
      const kind = codes(r[0])[0]
      const samples = EXIT_SAMPLES[kind]
      expect(sortedCopy(codes(r[2])), `${kind} の出口の名前`).toEqual(sortedCopy(Object.keys(samples)))
      for (const [exit, sample] of Object.entries(samples)) {
        expect(riskyKinds('a.js', sample), `${kind} の出口 ${exit}`).toEqual([kind])
      }
    }
  })

  it('B4: 規則の正規表現の字句が、書き写した10個と同じ', () => {
    expect(Object.keys(RULE_SOURCES_COPY).length).toBe(10)
    expect({ ...RISKY_RULE_SOURCES }, '規則を変えたら、docs/security-checks.md の入口・出口・見ない書き方を直してから、この写しを直す').toEqual(RULE_SOURCES_COPY)
  })
})

describe('一覧の文書: 見ない書き方と知らせない書き方（B5）', () => {
  it('risky-misses の1列目が見本の鍵と同じ並びで、どの見本も input-to-* を出さない', () => {
    const rows = tableRows('risky-misses')
    expect(rows.length).toBe(10)
    expect(rows.map(r => r[0])).toEqual(Object.keys(MISS_SAMPLES))
    for (const [name, samples] of Object.entries(MISS_SAMPLES)) {
      expect(samples.length, `${name} の見本`).toBeGreaterThan(0)
      for (const [p, body] of samples) expect(riskyKinds(p, body), `見ない書き方 ${name}: ${body.slice(0, 30)}`).toEqual([])
    }
  })

  it('「長い行」の行は上限の字数を言い、ちょうど上限の行は知らせ、「入力のすぐ後ろの <」は区切りを挟むと知らせる', () => {
    const rows = tableRows('risky-misses')
    const longRow = rows.find(r => r[0] === '長い行')
    expect(longRow?.[1]).toContain(`${fmt(WRITE_CHECK_MAX_LINE_CHARS)}字`)
    expect(LONG_LINE.length).toBeGreaterThan(WRITE_CHECK_MAX_LINE_CHARS)
    const head = 'el.innerHTML = location.hash; '
    const exact = head + 'x'.repeat(WRITE_CHECK_MAX_LINE_CHARS - head.length)
    expect(exact.length).toBe(WRITE_CHECK_MAX_LINE_CHARS)
    expect(riskyKinds('a.js', exact)).toEqual(['input-to-html'])
    expect(riskyKinds('a.html', '<script>el.innerHTML = location.hash;</script>')).toEqual(['input-to-html'])
  })

  it('項目「知らせない書き方」の名前が見本の鍵と同じで、どの見本も知らせない', () => {
    const names = codes(item('知らせない書き方'))
    expect(names.length).toBe(9)
    expect(sortedCopy(names)).toEqual(sortedCopy(Object.keys(QUIET_WRITE_SAMPLES)))
    for (const [name, samples] of Object.entries(QUIET_WRITE_SAMPLES)) {
      for (const s of samples) expect(riskyKinds('a.js', s), `知らせない書き方 ${name}: ${s}`).toEqual([])
    }
  })

  it('項目「コマンドの引数の配列」: 引数を配列で渡す形は知らせず、文字列で渡せば知らせる', () => {
    expect(codes(item('コマンドの引数の配列'))).toContain("spawn('ls', [入力])")
    expect(riskyKinds('a.js', "spawn('ls', [req.query.x])")).toEqual([])
    expect(riskyKinds('a.js', "spawn('ls ' + req.query.x)")).toEqual(['input-to-command'])
  })
})

describe('一覧の文書: 読まないファイルと素材（B6）', () => {
  it('scan-skips の各行の名前が、ソースの定義と同じ', () => {
    const rows = tableRows('scan-skips')
    expect(rows.length).toBe(5)
    const rowOf = (label: string): string[] => {
      const hit = rows.filter(r => r[0] === label || r[0].startsWith(label + '（'))
      expect(hit.length, label).toBe(1)
      return hit[0]
    }
    expect(codes(rowOf('ロックファイル')[0])).toEqual([...LOCKFILE_NAMES])
    expect(codes(rowOf('Koto のビルド設定')[0])).toEqual([...BUILD_CONFIG_FILES])
    expect(codes(rowOf('見本の名前')[0])).toEqual(SAMPLE_FILE_SUFFIXES.map(s => '.' + s))
    expect(codes(rowOf('文字として読めないファイル')[0])).toEqual(['.zip', '.db'])
    expect(rowOf('素材')[0]).toContain('素材')
  })

  it('asset-exts が ASSET_FILE_EXTS と同じ', () => {
    const names = listCodes('asset-exts')
    expect(names.length).toBe(ASSET_FILE_EXTS.length)
    expect(sortedCopy(names)).toEqual(sortedCopy(ASSET_FILE_EXTS.map(e => '.' + e)))
  })

  it('ロックファイルとビルド設定は公開の点検で飛ばし GitHub の点検では読む。素材は両方で飛ばし、見本の名前は見本と判断する', () => {
    for (const n of [...LOCKFILE_NAMES, ...BUILD_CONFIG_FILES]) {
      expect(scanTargetOf(n), `${n} の公開の点検`).toBe('skip')
      expect(scanTargetOf(n, 'github'), `${n} の GitHub の点検`).toBe('scan')
    }
    for (const e of ASSET_FILE_EXTS) {
      expect(scanTargetOf('a.' + e), `素材 ${e}`).toBe('skip')
      expect(scanTargetOf('a.' + e, 'github'), `素材 ${e}（GitHub）`).toBe('skip')
    }
    for (const s of SAMPLE_FILE_SUFFIXES) expect(isSampleFileName('a.' + s + '.js'), `見本の名前 ${s}`).toBe(true)
    expect(scanTargetOf('a.zip')).toBe('scan')
    expect(scanTargetOf('a.db')).toBe('scan')
  })

  it('ロックファイルの名前の「.」は、ほかの1字に当たらない（名前の一部だけ違うものは読む）', () => {
    expect(scanTargetOf('x/package-lockxjson')).toBe('scan')
    expect(scanTargetOf('x/yarnxlock')).toBe('scan')
    expect(scanTargetOf('x/package-lock.json')).toBe('skip')
  })
})

// ── B15・B16: 点検できなかったものと上限 ───────────────────────────────────────────

const NOT_SCANNED_BASE: PublishScanDone['notScanned'] = {
  tooLarge: [], tooLargeCount: 0, unreadable: [], unreadableCount: 0, binary: [], binaryCount: 0, sample: [], sampleCount: 0,
  longLine: [], longLineCount: 0, overTotal: [], overTotalCount: 0, listTruncated: false,
}
const doneOf = (over: Partial<PublishScanDone> = {}, notScanned: Partial<PublishScanDone['notScanned']> = {}): PublishScanDone => ({
  state: 'done', scope: 'publish', mode: 'static', listed: 1, scanned: 1, findingsTotal: 0, findings: [],
  notScanned: { ...NOT_SCANNED_BASE, ...notScanned },
  ...over,
})

describe('一覧の文書: 点検の上限と超えたとき（B15・B16）', () => {
  it('B15: 一覧の上限・大きすぎ・合計の上限・指摘の数の「超えたとき」が、結果の行に出る', () => {
    const base = publishScanViewOf(doneOf())
    expect(base.verdict).toBe('ok')

    const trunc = publishScanViewOf(doneOf({}, { listTruncated: true }))
    expect(trunc.verdict).toBe('warn')
    expect(trunc.lines.length).toBe(base.lines.length + 1)

    const large = publishScanViewOf(doneOf({}, { tooLarge: ['big.js'], tooLargeCount: 1 }))
    expect(large.lines.some(l => l.text.includes('big.js'))).toBe(true)
    const over = publishScanViewOf(doneOf({}, { overTotal: ['o.js'], overTotalCount: 1 }))
    expect(over.lines.some(l => l.text.includes('o.js'))).toBe(true)

    const many: ScanFinding[] = Array.from({ length: 25 }, (_, i) => ({ kind: 'input-to-html', severity: 'should', file: `f${i}.js`, line: 1 }))
    const list = publishScanViewOf(doneOf({ findings: many, findingsTotal: 25 }))
    const found = list.lines.filter(l => l.kind === 'finding')
    expect(found.length).toBe(PUBLISH_SCAN_LIST_LIMIT + 1)
    expect(found[found.length - 1].text).toBe(`・ほか${25 - PUBLISH_SCAN_LIST_LIMIT}件`)
  })

  it('B16: 項目が4つの場合を言い、4つのどれか1つだけで warn・ほか3つのどれか1つだけなら ok', () => {
    const text = item('点検できなかったファイルがある回')
    for (const s of ['大きすぎる', '読めない', '量が多い', '一覧に入りきらない']) expect(text, s).toContain(s)
    const warns: Partial<PublishScanDone['notScanned']>[] = [
      { tooLargeCount: 1, tooLarge: ['a.js'] },
      { unreadableCount: 1, unreadable: ['a.js'] },
      { overTotalCount: 1, overTotal: ['a.js'] },
      { listTruncated: true },
    ]
    for (const w of warns) expect(publishScanViewOf(doneOf({}, w)).verdict, JSON.stringify(w)).toBe('warn')
    const oks: Partial<PublishScanDone['notScanned']>[] = [
      { binaryCount: 1, binary: ['a.zip'] },
      { sampleCount: 1, sample: ['a.example.js'] },
      { longLineCount: 1, longLine: ['a.js'] },
    ]
    for (const o of oks) expect(publishScanViewOf(doneOf({}, o)).verdict, JSON.stringify(o)).toBe('ok')
  })
})

// ── B17: 書いた中身の点検の上限・対象の行・見ないもの ────────────────────────────────

describe('一覧の文書: 書いた中身の点検（B17）', () => {
  const KEY = 'const t = "gh' + 'p_abcdefghijklmnopqrst"'

  it('1回に見るファイルの数を超えた分は読まない（超えたときの行は上限の次の番号を言う）', async () => {
    const readPaths: string[] = []
    const watch = createWriteWatch({ displayRoot: '/p', read: async abs => { readPaths.push(abs); return 'x' } })
    for (let i = 0; i <= WRITE_CHECK_MAX_FILES; i++) watch.touch(`/p/f${i}.js`, null)
    await watch.finish()
    expect(readPaths.length).toBe(WRITE_CHECK_MAX_FILES)
    expect(readPaths).toContain(`/p/f${WRITE_CHECK_MAX_FILES - 1}.js`)
    expect(readPaths).not.toContain(`/p/f${WRITE_CHECK_MAX_FILES}.js`)
    const limitRow = tableRows('write-limits').find(r => r[0] === '1回に見るファイルの数')
    expect(limitRow?.[2]).toContain(`${WRITE_CHECK_MAX_FILES + 1}個目`)
  })

  it('読むファイルの文字数の上限を超えたファイルは見ない', async () => {
    const big = createWriteWatch({ displayRoot: '/p', read: async () => KEY + 'x'.repeat(WRITE_CHECK_MAX_CHARS) })
    big.touch('/p/a.js', null)
    expect(await big.finish()).toBeNull()
    const small = createWriteWatch({ displayRoot: '/p', read: async () => KEY })
    small.touch('/p/a.js', null)
    expect(await small.finish()).not.toBeNull()
  })

  it('項目「対象の行」: 前からあった行は知らせず、新しいファイルは知らせる', () => {
    expect(item('対象の行')).toContain('その回に新しく書かれた行だけ')
    const line = 'el.innerHTML = location.hash'
    expect(findingsInWrite({ path: 'a.js', before: line, after: line })).toEqual([])
    expect(findingsInWrite({ path: 'a.js', before: null, after: line }).map(f => f.kind)).toEqual(['input-to-html'])
  })

  it('項目「見ないもの」: 見本の名前のファイルは見ない', () => {
    expect(item('見ないもの')).toContain('見本の名前のファイル')
    expect(findingsInWrite({ path: 'config.example.js', before: null, after: KEY + '\nel.innerHTML = location.hash' })).toEqual([])
  })
})

// ── U3d: AI の確認・OSV・上限 ───────────────────────────────────────────────────

describe('一覧の文書: 中身を送るファイルとデータらしいファイル（B8・B9）', () => {
  /** 中身を送る名前（拡張子と名前）。Koto のビルド設定は中身を送らないので、名前の一覧から除く。 */
  const contentNames = (): string[] => [
    ...AI_CHECK_CONTENT_EXTS.map(e => '.' + e),
    ...AI_CHECK_CONTENT_NAMES.filter(n => !(BUILD_CONFIG_FILES as readonly string[]).includes(n)),
  ]
  const fileOf = (n: string): string => ((AI_CHECK_CONTENT_NAMES as readonly string[]).includes(n) ? 'x/' + n : 'a' + n)

  it('B8: ai-content-exts の名前が、ソースの定義（ビルド設定を除く）と同じで、どの名前のファイルも中身を送る', () => {
    const names = listCodes('ai-content-exts')
    expect(names.length).toBe(contentNames().length)
    expect(sortedCopy(names)).toEqual(sortedCopy(contentNames()))
    for (const n of names) {
      expect(pickCheckTargets([fileOf(n)]).targets, `${n} のファイル ${fileOf(n)}`).toEqual([fileOf(n)])
    }
  })

  it('B8: Koto のビルド設定とライブラリのフォルダの中は送らず、名前の「.」は、ほかの1字に当たらない', () => {
    expect(pickCheckTargets(['Dockerfile', 'x/Dockerfile']).targets).toEqual([])
    expect(pickCheckTargets(['.venv/a.py']).targets).toEqual([])
    expect(pickCheckTargets(['x/xhtaccess']).targets).toEqual([])
    expect(pickCheckTargets(['x/.htaccess']).targets).toEqual(['x/.htaccess'])
    expect(pickCheckTargets(['x/xProcfile', 'xProcfile', 'a.htaccess']).targets).toEqual([])
  })

  it('B9: ai-data-exts の名前が DATA_FILE_EXTS と「~」と同じで、データらしいファイルは要確認に倒す', () => {
    const names = listCodes('ai-data-exts')
    expect(names.length).toBe(DATA_FILE_EXTS.length + 1)
    expect(sortedCopy(names)).toEqual(sortedCopy([...DATA_FILE_EXTS.map(e => '.' + e), '~']))
    expect(DATA_FILE_RE.test('a~')).toBe(true)
    for (const e of DATA_FILE_EXTS) expect(DATA_FILE_RE.test('a.' + e), e).toBe(true)
    const ok = (): BatchResult => ({ state: 'ok', findings: [], malformed: 0, cut: 0, files: ['a.html'] })
    const info = (o: Record<string, unknown> = {}) => ({ files: 2, batches: 1, skipped: [] as string[], partial: [] as string[], ...o })
    expect(mergeCheckResults([ok()], info({ dataLike: ['a.sql'] })).verdict).toBe('warn')
    expect(mergeCheckResults([ok()], info()).verdict).toBe('ok')
    expect(item('データらしいファイル')).toContain('要確認')
  })
})

describe('一覧の文書: 上限の表（B10）', () => {
  /** 上限の名前 → 値（書き下す）。 */
  const LIMIT_TABLES: Record<string, Record<string, string>> = {
    'scan-limits': {
      一覧に入れるファイルの数: fmt(PUBLISH_SCAN_MAX_FILES),
      ファイル1つの大きさ: `${fmt(PUBLISH_SCAN_FILE_LIMIT_BYTES)} バイト`,
      '1回に読む合計': `${fmt(PUBLISH_SCAN_TOTAL_LIMIT_BYTES)} バイト`,
      結果に並べる指摘: `${fmt(PUBLISH_SCAN_LIST_LIMIT)} 件`,
    },
    'ai-limits': {
      一覧に入れるファイルの数: fmt(SECURITY_CHECK_MAX_FILES),
      読むファイルの大きさ: `${fmt(AI_CHECK_READ_LIMIT_BYTES)} バイト`,
      '1つのかたまり': `${fmt(CHUNK_CHARS)}字`,
      '1回の問い合わせ': `${fmt(BATCH_CHARS)}字`,
      問い合わせの回数: `${fmt(MAX_BATCHES)} 回`,
      '1回の返事の長さ': `${fmt(AI_CHECK_MAX_TOKENS)} トークン`,
      '1回の問い合わせの指摘': `${fmt(AI_FINDINGS_PER_BATCH)} 件`,
      結果に並べる指摘: `${fmt(AI_FINDINGS_SHOWN)} 件`,
    },
    'osv-limits': {
      照会するライブラリの数: fmt(OSV_MAX_PACKAGES),
      '1回の照会に入れる数': fmt(OSV_BATCH_SIZE),
      詳しい内容を取る脆弱性の数: fmt(OSV_DETAIL_LIMIT),
      '読む `package-lock.json` の大きさ': `${fmt(LOCKFILE_READ_LIMIT_BYTES)} バイト`,
      '読む `package.json` の大きさ': `${fmt(MANIFEST_READ_LIMIT_BYTES)} バイト`,
    },
    'write-limits': {
      '1回に見るファイルの数': fmt(WRITE_CHECK_MAX_FILES),
      読むファイルの大きさ: `${fmt(WRITE_CHECK_READ_LIMIT_BYTES)} バイト`,
      読むファイルの文字数: `${fmt(WRITE_CHECK_MAX_CHARS)}字`,
      行の長さ: `${fmt(WRITE_CHECK_MAX_LINE_CHARS)}字`,
      '印と【🛠 AIに修正させる】の件数': `${fmt(WRITE_MARKS_LIMIT)} 件`,
    },
  }

  for (const [name, expected] of Object.entries(LIMIT_TABLES)) {
    it(`${name} の「上限」列の集合と、「値」列が、ソースの定数と同じ`, () => {
      expect(tableHead(name).slice(0, 2)).toEqual(['上限', '値'])
      const rows = tableRows(name)
      expect(rows.length, `${name} の行の数`).toBe(Object.keys(expected).length)
      expect(sortedCopy(rows.map(r => r[0]))).toEqual(sortedCopy(Object.keys(expected)))
      for (const r of rows) expect(r[1], `${name} の ${r[0]}`).toBe(expected[r[0]])
    })
  }
})

describe('一覧の文書: AI へ送るもの（B11・B11b・B19）', () => {
  const sendRow = (label: string): string[] => {
    const hit = tableRows('ai-sends').filter(r => r[0] === label)
    expect(hit.length, `ai-sends の行 ${label}`).toBe(1)
    return hit[0]
  }

  it('B11: 「名前だけを送る」の行が、秘密ファイルの件数とほかのファイルの件数の上限を言う', () => {
    const cell = sendRow('名前だけを送る')[1]
    expect(cell).toContain(`秘密ファイル（1回に${SECRET_PROMPT_LIMIT}件まで）`)
    expect(cell).toContain(`（1回に${OTHERS_PROMPT_LIMIT}件まで。`)
  })

  it('B11b: 行ごとの扱いが、pickCheckTargets・classifyUnchecked の振る舞いと同じ', () => {
    expect(tableRows('ai-sends').map(r => r[0])).toEqual(['中身を送る（伏せ字にしてから）', '名前だけを送る', '送らずに結果に名前を出す', '名前も送らない'])
    const files = ['index.php', 'app.py', 'a.ts', 'x/.htaccess', 'Procfile', '.env', 'x/credentials.json', 'package-lock.json', 'Dockerfile', '.venv/lib/b.py', 'a.sql', 'a.png', 'a.rb']
    const { targets, secretFiles } = pickCheckTargets(files)
    for (const f of ['index.php', 'app.py', 'a.ts', 'x/.htaccess', 'Procfile']) expect(targets, f).toContain(f)
    for (const f of ['.env', 'x/credentials.json', 'package-lock.json', 'Dockerfile', '.venv/lib/b.py', 'a.sql', 'a.png', 'a.rb']) expect(targets, f).not.toContain(f)
    expect(secretFiles).toEqual(['.env', 'x/credentials.json'])
    const c = classifyUnchecked(files, targets, secretFiles)
    expect(c.dataLike).toEqual(['a.sql'])
    expect(c.assets).toEqual(['a.png'])
    for (const f of ['package-lock.json', '.venv/lib/b.py', 'a.rb']) expect(c.others, f).toContain(f)
    for (const list of [c.dataLike, c.assets, c.others]) expect(list).not.toContain('Dockerfile')
  })

  it('B19: 読めなかったファイルは結果に名前を出して要確認にし、.ts だけは名前だけを送る', () => {
    const ok = (): BatchResult => ({ state: 'ok', findings: [], malformed: 0, cut: 0, files: ['a.html'] })
    const merged = mergeCheckResults([ok()], { files: 2, batches: 1, skipped: [], partial: [], unreadable: ['a.php'] })
    expect(merged.verdict).toBe('warn')
    expect(merged.report).toContain('a.php')
    expect(NAME_ONLY_WHEN_NOT_TEXT_RE.source).toBe('\\.ts$')
    expect(NAME_ONLY_WHEN_NOT_TEXT_RE.flags).toContain('i')
    expect(codes(sendRow('名前だけを送る')[1])).toContain('.ts')
    expect(codes(sendRow('送らずに結果に名前を出す')[1])).toContain('.ts')
  })
})

describe('一覧の文書: 送り先（B12）', () => {
  it('ai-endpoint と osv-sends の送り先が、ソースの定数と同じ', () => {
    expect(firstColCodes('ai-endpoint')).toEqual([SAKURA_BASE_URL])
    expect(tableRows('ai-endpoint').length).toBe(1)
    expect(firstColCodes('osv-sends')).toEqual([OSV_QUERYBATCH_URL, OSV_VULN_URL_PREFIX])
    expect(tableRows('osv-sends').length).toBe(2)
  })
})

describe('一覧の文書: 見方とライブラリのフォルダ（B14）', () => {
  const ST: RuntimeChoice = { kind: 'static' }
  const NODE: RuntimeChoice = { kind: 'node', entry: 'server.js' }
  const UNS: RuntimeChoice = { kind: 'unsupported', reason: 'x' }

  it('「ライブラリのフォルダ」の名前が LIBRARY_DIR_NAMES と同じで、後ろに並べる', () => {
    const text = item('ライブラリのフォルダ')
    const names = codes(text)
    expect(names.length).toBe(LIBRARY_DIR_NAMES.length)
    expect(sortedCopy(names)).toEqual(sortedCopy(LIBRARY_DIR_NAMES))
    for (const d of names) {
      expect(isInLibraryDir(d + '/a.py'), d).toBe(true)
      expect(isInLibraryDir('x/' + d + '/a.py'), 'x/' + d).toBe(true)
    }
    expect(text).toContain('後ろに並べます')
    expect(orderOthers(['.venv/a.py', 'b.txt', 'venv/c.py', 'd.md'])).toEqual(['b.txt', 'd.md', '.venv/a.py', 'venv/c.py'])
  })

  it('見方は、PHP・Python のアプリの印と、ライブラリのフォルダと、入口で決まる', () => {
    const phpRow = tableRows('ai-modes').filter(r => r[0] === 'PHP・Python のアプリ')
    expect(phpRow.length, 'ai-modes の PHP・Python のアプリの行').toBe(1)
    const marks = codes(phpRow[0][1]).filter(n => n !== '.php' && n !== '.py')
    expect(marks.length).toBe(PY_APP_MARKS.length)
    for (const m of marks) expect(checkModeOf(ST, ['x.py', m]), `印 ${m}`).toBe('script')
    expect(checkModeOf(ST, ['index.php'])).toBe('script')
    expect(checkModeOf(ST, ['tools/build.py', 'index.html'])).toBe('static')
    expect(checkModeOf(ST, ['x.py', 'sub/requirements.txt'])).toBe('static')
    expect(checkModeOf(ST, ['.venv/lib/x.php', 'index.html'])).toBe('static')
    expect(checkModeOf(UNS, ['index.php', 'package.json'])).toBe('script')
    expect(checkModeOf(UNS, ['package.json', 'index.html'])).toBe('node')
  })

  it('項目「入口のあるアプリ」: 入口が見つかる Node.js のアプリは、PHP のファイルがあっても Node.js として見る', () => {
    expect(item('入口のあるアプリ')).toContain('Node.js のアプリとして見ます')
    expect(checkModeOf(NODE, ['server.js', 'index.php'])).toBe('node')
  })
})

describe('一覧の文書: ライブラリの脆弱性（B18）', () => {
  const done = (over: Partial<OsvDone> = {}): OsvDone => ({ kind: 'done', total: 2, sent: 2, checked: 2, findings: [], withdrawn: 0, stop: null, ...over })

  it('調べるライブラリの項目が lockfileVersion 2・3 を言い、1 は対応しない・dev は入れない', () => {
    expect(item('調べるライブラリ')).toContain('（lockfileVersion 2・3）')
    expect(lockfileDeps('{"lockfileVersion":1,"packages":{},"dependencies":{}}').state).toBe('unsupported')
    expect(lockfileDeps('{"lockfileVersion":2,"packages":{}}').state).toBe('ok')
    const dev = lockfileDeps(JSON.stringify({
      lockfileVersion: 3,
      packages: { 'node_modules/a': { version: '1.0.0', dev: true, resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz' } },
    }))
    expect(dev.state).toBe('ok')
    if (dev.state === 'ok') {
      expect(dev.skipped.dev).toBe(1)
      expect(dev.deps).toEqual([])
    }
  })

  it('問題なしと扱うのは、全部が揃った回だけ', () => {
    expect(item('問題なしと扱う条件')).toContain('0件のときだけ')
    expect(osvIsAllClear(done(), 'match')).toBe(true)
    expect(osvIsAllClear(done({ stop: { reason: 'offline', detail: '' } }), 'match')).toBe(false)
    expect(osvIsAllClear(done({ checked: 1 }), 'match')).toBe(false)
    expect(osvIsAllClear(done({ sent: 1 }), 'match')).toBe(false)
    expect(osvIsAllClear(done({ findings: [{ name: 'a', version: '1.0.0', vulns: [], fixedAll: null }] }), 'match')).toBe(false)
    expect(osvIsAllClear(done(), 'mismatch')).toBe(false)
  })

  it('読むファイルの名前が、ソースの読み方（package-lock.json と package.json の2つ）と同じ', () => {
    const src = read('src/main/osvProjectRead.ts')
    expect(countIn(src, "readTextInsideDirFs(root, 'package-lock.json', LOCKFILE_READ_LIMIT_BYTES)")).toBe(1)
    expect(countIn(src, "readTextInsideDirFs(root, 'package.json', MANIFEST_READ_LIMIT_BYTES)")).toBe(1)
    const readNames = ['package-lock.json', 'package.json']
    const limitNames = firstColCodes('osv-limits')
    expect(limitNames.length).toBe(2)
    for (const n of limitNames) expect(readNames, n).toContain(n)
    const ovRow = tableRows('overview').filter(r => r[0] === '**ライブラリの脆弱性**')
    expect(ovRow.length, 'overview のライブラリの脆弱性の行').toBe(1)
    const overviewNames = codes(ovRow[0].join(' '))
    expect(overviewNames.length).toBeGreaterThan(0)
    for (const n of overviewNames) expect(readNames, n).toContain(n)
    expect(overviewNames).toEqual(['package-lock.json'])
  })
})
