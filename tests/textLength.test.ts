// 文書と画面の文が、また長くなるのを防ぐ網（2026-12-01）。
//
// 10/9 に文を削ったが見張りが無く、2か月で README は 27,593 → 47,605 字へ戻った。ここは「長さ」だけを見る。
// 事実が落ちていないかは readmeFacts・guideFacts などが見る。
//
// 上限の置き方:
//   既定の上限（下の LIMITS）を超えている節・段落・項目だけ、いまの値を tests/textLengthBaseline.json の docs に書く（増えたら落ちる）。
//   画面の文は、110字を超える文の件数をファイルごとに baseline の sentences に書く（増えたら落ちる）。
//   baseline を増やす・直すのは作者に確かめてから。減ったときは console に出すだけ（落とさない）。
// 読むのは公開される文書（README.md・docs/usage-guide.html・CHANGELOG.md）と src だけ。公開しない文書は読まない。
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import ts from 'typescript'

const ROOT = path.join(__dirname, '..')
const BASELINE_FILE = path.join(__dirname, 'textLengthBaseline.json')
const WRITE = process.env.KOTO_TEXTLEN_WRITE_BASELINE === '1'

const LIMITS = {
  readmeTotal: 18_968, // 18,888 から +80（実測 18,948 ＋20）: 作者 2026-12-17 問1「上げる」・問11「イ」（対応している機能の表に公式と実測を並べた）。18,843 から +45（実測 18,868 ＋20）: 作者 2026-12-17 問1「上げる」（画像の枚数の項目）。18,706 から +137（実測 18,823 ＋20）: 作者 2026-12-14（P-231・P-232・0.6.46 のカード・電話認証と解約の文）。18,000 から +200: 作者の問いで未検証の項目を網羅したため（2026-12-02）。18,200 から +174（実測 18,354 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（SQL の確認・AI の確認の範囲）。18,374 から +117（実測 18,471 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（調べている項目の一覧）。18,491 から +215（実測 18,686 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（🗄 サーバー）
  readmeParagraph: 160,
  readmeSectionDefault: 1_300,
  // 節の番号 → 上限（(11) 公開だけが長い。共用型・専有型・破棄の表を持つ）
  readmeSections: { 11: 4_700, 12: 1_359 } as Record<number, number>, // (12) 既定 1,300 から +59（実測 1,339 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（調べている項目の一覧）
  guideTotal: 15_162, // 15,121 から +41（実測 15,142 ＋20）: 作者 2026-12-17 問1「上げる」（画像の枚数の項目）。15,047 から +74（実測 15,101 ＋20）: 作者 2026-12-14（P-231・P-232・0.6.46 のカード・電話認証と解約の文）。14,500 から +100: 作者の問いで未検証の項目を網羅したため（2026-12-02）。14,600 から +25（実測 14,605 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（資料（RAG））。14,625 から +157（実測 14,762 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（SQL の確認・AI の確認の範囲）。14,782 から +84（実測 14,846 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（調べている項目の一覧）。14,866 から +181（実測 15,027 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（🗄 サーバー）
  guideItem: 160, // p と li
  guideSectionDefault: 1_300,
  // h2 の見出しの頭 → 上限
  guideSections: [['公開する', 4_300], ['困ったとき', 1_600], ['簡易セキュリティチェック', 1_394]] as Array<[string, number]>, // 困ったとき +300: 作者の問いで未検証の項目を網羅したため（2026-12-02）。簡易セキュリティチェック: 既定 1,300 から +21（実測 1,301 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（SQL の確認・AI の確認の範囲）。1,321 から +73（実測 1,374 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（調べている項目の一覧）
  changelogItem: 140,
  sentence: 110,
}
const CHANGELOG_AFTER = [0, 6, 40]

const NOTE = '短く書く（CLAUDE.md 掟5）。どうしても要るなら作者に確かめてから baseline（tests/textLengthBaseline.json）を直す。'

type Baseline = { docs: Record<string, number>; sentences: Record<string, number> }
const readBaseline = (): Baseline => {
  try {
    const j = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf-8'))
    return { docs: j.docs ?? {}, sentences: j.sentences ?? {} }
  } catch {
    return { docs: {}, sentences: {} }
  }
}
const baseline = readBaseline()

const len = (s: string): number => [...s].length
const readOpt = (rel: string): string | null => {
  try { return fs.readFileSync(path.join(ROOT, rel), 'utf-8') } catch { return null }
}

/** 測った値。key → { n: 字数, limit: 既定の上限, head: 表示用 } */
type Measure = { key: string; n: number; limit: number; head: string }

const uniqueKey = (seen: Map<string, number>, key: string): string => {
  const c = (seen.get(key) ?? 0) + 1
  seen.set(key, c)
  return c === 1 ? key : `${key}#${c}`
}

// ---------------------------------------------------------------- README
const readmeMeasures = (md: string): Measure[] => {
  const out: Measure[] = []
  const seen = new Map<string, number>()
  const add = (key: string, n: number, limit: number, head: string) => out.push({ key: uniqueKey(seen, key), n, limit, head })
  add('README 全体', len(md), LIMITS.readmeTotal, 'README 全体')

  const lines = md.split('\n')
  let inCode = false
  let title = '(冒頭)'
  let sectionLen = 0
  let sectionLimit = LIMITS.readmeSectionDefault
  const flushSection = () => { if (sectionLen > 0 || title !== '(冒頭)') add(`README 節 ${title}`, sectionLen, sectionLimit, title) }

  let para: string[] = []
  let isItem = false
  const flushPara = () => {
    if (para.length === 0) return
    const text = para.join('')
    add(`README 段落 ${title} ｜ ${text.slice(0, 24)}`, len(text), LIMITS.readmeParagraph, `${title} ｜ ${text.slice(0, 30)}`)
    para = []
    isItem = false
  }
  for (const line of lines) {
    if (/^\s*```/.test(line)) { flushPara(); inCode = !inCode; sectionLen += len(line) + 1; continue }
    if (inCode) { sectionLen += len(line) + 1; continue }
    const h = /^(#{2,3}) (.*)$/.exec(line)
    if (h) {
      flushPara(); flushSection()
      title = line.trim()
      sectionLen = len(line) + 1
      const num = /^#{2,3} \((\d+)\)/.exec(line)
      sectionLimit = num && LIMITS.readmeSections[Number(num[1])] ? LIMITS.readmeSections[Number(num[1])] : LIMITS.readmeSectionDefault
      continue
    }
    sectionLen += len(line) + 1
    if (/^#{1,6} /.test(line) || /^\s*\|/.test(line) || /^\s*(-{3,}|\*{3,})\s*$/.test(line) || /^\s*<!--.*-->\s*$/.test(line)) { flushPara(); continue }
    if (line.trim() === '') { flushPara(); continue }
    const li = /^\s*(?:[-*+]|\d+\.)\s+(.*)$/.exec(line)
    if (li) { flushPara(); para = [li[1].trim()]; isItem = true; continue }
    para.push(line.trim())
  }
  flushPara(); flushSection()
  void isItem
  return out
}

// ---------------------------------------------------------------- 使い方ガイド
const decode = (s: string): string =>
  s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
const collapse = (s: string): string => decode(s).replace(/\s+/g, ' ').trim()

const guideMeasures = (html: string): Measure[] => {
  const out: Measure[] = []
  const seen = new Map<string, number>()
  const add = (key: string, n: number, limit: number, head: string) => out.push({ key: uniqueKey(seen, key), n, limit, head })
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
  add('GUIDE 全体', len(collapse(body.replace(/<[^>]*>/g, ' '))), LIMITS.guideTotal, 'ガイド全体')

  // タグを順に読む。h2 で節を切り、p・li は一番内側のものだけにその中の文字を足す（入れ子の li は親から除く）。
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g
  let last = 0
  let h2Title = '(冒頭)'
  let h2Text = ''
  let h2Open = false
  let inH2 = false
  const stack: Array<{ tag: string; text: string }> = []
  const flushH2 = () => {
    if (!h2Open) return
    const limit = LIMITS.guideSections.find(([p]) => h2Title.startsWith(p))?.[1] ?? LIMITS.guideSectionDefault
    add(`GUIDE 節 ${h2Title}`, len(collapse(h2Text)), limit, `h2 ${h2Title}`)
  }
  const pushText = (t: string) => {
    if (inH2) { h2Title += t; return }
    h2Text += t
    if (stack.length) stack[stack.length - 1].text += t
  }
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(body))) {
    pushText(body.slice(last, m.index))
    last = m.index + m[0].length
    const close = m[1] === '/'
    const tag = m[2].toLowerCase()
    if (tag === 'h2') {
      if (!close) { flushH2(); h2Title = ''; h2Text = ''; h2Open = true; inH2 = true } else { inH2 = false; h2Title = collapse(h2Title) }
      continue
    }
    if (tag === 'p' || tag === 'li') {
      if (!close) stack.push({ tag, text: '' })
      else {
        // 開いたままの別のタグ（p が閉じずに li が来るなど）を飛ばして、同じ種類の一番内側を閉じる
        let i = stack.length - 1
        while (i >= 0 && stack[i].tag !== tag) i--
        if (i >= 0) {
          const item = stack.splice(i)[0]
          const text = collapse(item.text)
          if (text) add(`GUIDE ${tag} ${h2Title} ｜ ${text.slice(0, 24)}`, len(text), LIMITS.guideItem, `${tag} ${h2Title} ｜ ${text.slice(0, 30)}`)
        }
      }
      continue
    }
    if (!close && /^(br)$/.test(tag)) pushText(' ')
  }
  pushText(body.slice(last))
  flushH2()
  return out
}

// ---------------------------------------------------------------- CHANGELOG
const versionNewerThan = (v: string, base: number[]): boolean => {
  const mm = /^(\d+)\.(\d+)\.(\d+)/.exec(v)
  if (!mm) return false
  const a = [Number(mm[1]), Number(mm[2]), Number(mm[3])]
  for (let i = 0; i < 3; i++) { if (a[i] !== base[i]) return a[i] > base[i] }
  return false
}
const changelogMeasures = (md: string): Measure[] => {
  const out: Measure[] = []
  const seen = new Map<string, number>()
  let cur: string | null = null
  let item: string[] = []
  const flush = () => {
    if (item.length && cur) {
      const text = item.join('')
      const key = uniqueKey(seen, `CHANGELOG ${cur} ｜ ${text.slice(0, 24)}`)
      out.push({ key, n: len(text), limit: LIMITS.changelogItem, head: `${cur} ｜ ${text.slice(0, 30)}` })
    }
    item = []
  }
  let inCode = false
  for (const line of md.split('\n')) {
    if (/^\s*```/.test(line)) { inCode = !inCode; continue }
    if (inCode) continue
    const h = /^## (?:\[([^\]]+)\]|(\S+))/.exec(line)
    if (h) {
      flush()
      const name = h[1] ?? h[2]
      cur = name === '未リリース' || /unreleased/i.test(name) || versionNewerThan(name, CHANGELOG_AFTER) ? name : null
      continue
    }
    if (!cur) continue
    const li = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (li) { flush(); item = [li[1].trim()]; continue }
    if (line.trim() === '' || /^\s*>/.test(line) || /^#{1,6} /.test(line)) { flush(); continue }
    if (item.length) item.push(line.trim())
  }
  flush()
  return out
}

// ---------------------------------------------------------------- 画面の文（構文木）
type Row = { file: string; line: number; len: number; text: string }
const J = /[ぁ-んァ-ヶ一-龠]/
const walkSrc = (dir: string, files: string[] = []): string[] => {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n)
    if (fs.statSync(p).isDirectory()) walkSrc(p, files)
    else if (/\.(ts|tsx)$/.test(n) && !/\.d\.ts$/.test(n)) files.push(p)
  }
  return files
}
const extractRows = (): Row[] => {
  const rows: Row[] = []
  const tplText = (n: ts.Node): string =>
    ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => '${' + s.expression.getText().slice(0, 40) + '}' + s.literal.text).join('') : (n as ts.StringLiteral).text
  const isLit = (n: ts.Node): boolean => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)
  const jsxKids = (n: ts.Node): readonly ts.JsxChild[] => (ts.isJsxElement(n) || ts.isJsxFragment(n) ? n.children : [])
  const hasDirect = (n: ts.Node): boolean => jsxKids(n).some((c) => ts.isJsxText(c) && J.test(c.text))
  const jsxText = (n: ts.Node): string => {
    let s = ''
    for (const c of jsxKids(n)) {
      if (ts.isJsxText(c)) s += c.text.replace(/\s*\n\s*/g, '')
      else if (ts.isJsxExpression(c)) s += c.expression ? (isLit(c.expression) ? tplText(c.expression) : '{' + c.expression.getText().replace(/\s+/g, ' ').slice(0, 120) + '}') : ''
      else if (ts.isJsxElement(c) || ts.isJsxFragment(c)) s += jsxText(c)
    }
    return s
  }
  // + でつないだ文字列は1つの文にまとめる
  const concat = (n: ts.Node): string => {
    if (ts.isParenthesizedExpression(n)) return concat(n.expression)
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) return concat(n.left) + concat(n.right)
    if (isLit(n)) return tplText(n)
    return '${' + n.getText().replace(/\s+/g, ' ').slice(0, 60) + '}'
  }
  for (const f of walkSrc(path.join(ROOT, 'src'))) {
    const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf-8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const rel = path.relative(ROOT, f).split(path.sep).join('/')
    const add = (n: ts.Node, text: string) => {
      const t = text.trim()
      if (!J.test(t)) return
      rows.push({ file: rel, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, len: len(t), text: t })
    }
    const visit = (n: ts.Node, inJsx: boolean): void => {
      if (ts.isImportDeclaration(n) || ts.isLiteralTypeNode(n)) return
      if ((ts.isJsxElement(n) || ts.isJsxFragment(n)) && hasDirect(n)) {
        if (!inJsx) add(n, jsxText(n))
        n.children.forEach((c) => visit(c, true))
        if (ts.isJsxElement(n)) visit(n.openingElement, false)
        return
      }
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const t = concat(n)
        if (J.test(t)) {
          add(n, t)
          const inner = (m: ts.Node): void => {
            if (ts.isTemplateExpression(m)) m.templateSpans.forEach((s) => visit(s.expression, false))
            else if (ts.isBinaryExpression(m) || ts.isParenthesizedExpression(m)) ts.forEachChild(m, inner)
            else if (!isLit(m)) visit(m, false)
          }
          inner(n)
          return
        }
      }
      if (isLit(n)) {
        add(n, tplText(n))
        if (ts.isTemplateExpression(n)) n.templateSpans.forEach((s) => visit(s.expression, false))
        return
      }
      ts.forEachChild(n, (c) => visit(c, inJsx && !ts.isJsxExpression(n) ? inJsx : ts.isJsxExpression(n) ? false : inJsx))
    }
    visit(sf, false)
  }
  return rows
}

// ---------------------------------------------------------------- 判定
const docMeasures = (): Measure[] => {
  const out: Measure[] = []
  const readme = readOpt('README.md')
  if (readme) out.push(...readmeMeasures(readme))
  const guide = readOpt('docs/usage-guide.html')
  if (guide) out.push(...guideMeasures(guide))
  const cl = readOpt('CHANGELOG.md')
  if (cl) out.push(...changelogMeasures(cl))
  return out
}

const longByFile = (rows: Row[]): Map<string, Row[]> => {
  const m = new Map<string, Row[]>()
  for (const r of rows) if (r.len > LIMITS.sentence) m.set(r.file, [...(m.get(r.file) ?? []), r])
  return m
}

describe('文書の長さの上限（README・使い方ガイド・CHANGELOG の新しい版）', () => {
  const measures = docMeasures()

  it('測れている（空の文書を測って通ってしまわない）', () => {
    const keys = measures.map((x) => x.key)
    if (readOpt('README.md')) expect(keys).toContain('README 全体')
    if (readOpt('docs/usage-guide.html')) expect(keys).toContain('GUIDE 全体')
    expect(measures.length).toBeGreaterThan(0)
  })

  it('どの全体・節・段落・項目も、上限（超えているものは baseline）を超えない', () => {
    const bad: string[] = []
    for (const x of measures) {
      const limit = baseline.docs[x.key] ?? x.limit
      if (x.n > limit) bad.push(`  ${x.n}字 > ${limit}字  ${x.head}`)
    }
    expect(bad, `文書が長すぎます。\n${bad.join('\n')}\n${NOTE}`).toEqual([])
  })

  it('baseline が緩すぎる・古い行は、減らすよう促す（落とさない）', () => {
    const byKey = new Map(measures.map((x) => [x.key, x]))
    const hints: string[] = []
    for (const [key, v] of Object.entries(baseline.docs)) {
      const x = byKey.get(key)
      if (!x) hints.push(`  baseline の「${key}」は、もう文書に無い。消す`)
      else if (x.n <= x.limit) hints.push(`  「${key}」は ${x.n}字で既定の上限 ${x.limit}字 以内。baseline から消す`)
      else if (x.n < v) hints.push(`  「${key}」は ${x.n}字に減った。baseline を ${v} から ${x.n} へ減らす`)
    }
    if (hints.length) console.log(`[textLength] baseline を減らせます（作者へ知らせて直す）:\n${hints.join('\n')}`)
    expect(true).toBe(true)
  })

  it('baseline は、既定の上限を超える節・段落・項目にだけ書く', () => {
    expect(Object.keys(baseline.docs).every((k) => typeof baseline.docs[k] === 'number' && baseline.docs[k] > 0)).toBe(true)
  })
})

describe('画面の文（src の日本語の文字列・テンプレート・JSX の段落）', () => {
  const rows = extractRows()
  const long = longByFile(rows)

  it('取り出せている', () => {
    expect(rows.length).toBeGreaterThan(1000)
  })

  it(`${LIMITS.sentence}字を超える文が、ファイルごとに baseline の件数を超えない（baseline に無いファイルは0件）`, () => {
    const bad: string[] = []
    for (const [file, list] of long) {
      const allowed = baseline.sentences[file] ?? 0
      if (list.length > allowed) {
        bad.push(`  ${file}: ${list.length}件（baseline ${allowed}件）`)
        for (const r of list) bad.push(`      ${r.len}字 ${file}:${r.line}  ${r.text.replace(/\s+/g, ' ').slice(0, 40)}…`)
      }
    }
    expect(bad, `${LIMITS.sentence}字を超える画面の文が増えました。\n${bad.join('\n')}\n${NOTE}`).toEqual([])
  })

  it('件数が減ったファイルは、baseline を減らすよう促す（落とさない）', () => {
    const hints: string[] = []
    for (const [file, allowed] of Object.entries(baseline.sentences)) {
      const now = long.get(file)?.length ?? 0
      if (now < allowed) hints.push(`  ${file}: ${allowed}件 → ${now}件。baseline を ${now === 0 ? '消す' : `${now} へ減らす`}`)
    }
    if (hints.length) console.log(`[textLength] 画面の長い文が減りました。baseline を直してください:\n${hints.join('\n')}`)
    expect(true).toBe(true)
  })
})

// baseline の書き出し（KOTO_TEXTLEN_WRITE_BASELINE=1 npx vitest run tests/textLength.test.ts）。作者に確かめてから使う。
describe.skipIf(!WRITE)('baseline の書き出し', () => {
  it('いまの値を書く', () => {
    const docs: Record<string, number> = {}
    for (const x of docMeasures()) if (x.n > x.limit) docs[x.key] = x.n
    const sentences: Record<string, number> = {}
    for (const [file, list] of longByFile(extractRows())) sentences[file] = list.length
    const sortObj = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)))
    fs.writeFileSync(
      BASELINE_FILE,
      JSON.stringify({ _note: '長さの上限を超えているものだけ、いまの値を上限として置く。増えたら tests/textLength.test.ts が落ちる。直すのは作者に確かめてから。', docs: sortObj(docs), sentences: sortObj(sentences) }, null, 1) + '\n',
    )
    expect(true).toBe(true)
  })
})
