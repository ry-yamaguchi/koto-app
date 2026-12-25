import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { spawnSync } from 'child_process'
// @ts-expect-error — ビルド用スクリプト（型定義は持たない）
import { parseSpecPage, compareSpecs, specExitCode, formatSpecReport, SpecPageError, MIN_SPEC_ROWS } from '../scripts/lib/modelSpecPage.mjs'
import { MODEL_SPEC_IDS, MODEL_SPECS_PAGE_UPDATED, modelSpecOf, type ModelSpec } from '../src/shared/modelSpecs'

// 仕様ページの照合（scripts/check-model-specs.mjs）の読み取りと判定を固定する。
// 最悪の誤診は「ページの形が変わって読めていないのに、全部一致と言う」こと。
// 下の HTML は形だけを真似た自前のもの。

interface Page {
  date?: string
  heads?: string[]
  rows: string[][]
  modeRows: string[][]
  notes: string[]
}

const HEADS = ['モデル名', 'context 長', '<code><span>max_tokens</span></code> の上限', 'vision', 'tool call', 'reasoning ※9']
const tr = (cells: string[], tag = 'td') => `<tr>${cells.map((c) => `<${tag}><p>${c}</p></${tag}>`).join('\n')}</tr>`
const table = (heads: string[], rows: string[][]) =>
  `<table class="t"><thead>${tr(heads, 'th')}</thead><tbody>${rows.map((r) => tr(r)).join('\n')}</tbody></table>`
const specTable = (p: Page) => table(p.heads ?? HEADS, p.rows)
const html = (p: Page) => `<html><body>
<p><em>${p.date ?? '[更新: 2026年3月4日]'}</em></p>
${specTable(p)}
<ul>${p.notes.map((n) => `<li><p>${n}</p></li>`).join('')}</ul>
${table(['モデル名', '既定の状態', '無効にできるか', '制御の方法'], p.modeRows)}
</body></html>`

const NOTES = ['※1 固定の上限はありません。', '※2 時間で打ち切られることがあります。', '※3 画像は無視されます。']
const base = (): Page => ({
  rows: [
    ['alpha', '131,072', '32,000', '✕ ※3', '✓', '✓'],
    ['beta', '262,144', '32,000 ※2', '✓', '✓', '✓'],
    ['gamma', '4,096', '※1', '✕', '✕', '✕'],
    ['delta', '262,144', '8,000', '✓（1リクエストあたり画像3枚まで）', '✕', '✕'],
    ['epsilon', '40,960', '※1', '✕', '✓', '✓'],
  ],
  modeRows: [['alpha', '有効', 'できない', 'x'], ['beta', '有効', 'できる', 'x'], ['epsilon', '無効', '―', 'x']],
  notes: [...NOTES],
})

const spec = (id: string, v: Partial<ModelSpec>): ModelSpec => ({
  id, quota: 'included', context: null, maxOutput: null, tools: null, vision: null, maxImages: null,
  reasoning: null, seed: {}, lightEffort: null, ...v,
})
const koto = (): ModelSpec[] => [
  spec('alpha', { context: 131072, maxOutput: 32000, vision: 'ignored', tools: 'yes', reasoning: 'on' }),
  spec('beta', { context: 262144, maxOutput: 32000, vision: 'yes', tools: 'yes', reasoning: 'onCanOff' }),
  spec('gamma', { context: 4096, maxOutput: 'noFixed', vision: 'no', tools: 'no', reasoning: 'none' }),
  spec('delta', { context: 262144, maxOutput: 8000, vision: 'yes', maxImages: 3, tools: 'no', reasoning: 'none' }),
  spec('epsilon', { context: 40960, maxOutput: 'noFixed', vision: 'no', tools: 'yes', reasoning: 'offCanOn' }),
  spec('unlisted', { quota: 'excluded' }),
]
const run = (p: Page, specs = koto(), declinedIds: string[] = [], confirmedUpdated = '2026-03-04') =>
  compareSpecs(parseSpecPage(html(p)), specs, { confirmedUpdated, declinedIds })
const text = (r: unknown): string => formatSpecReport(r).join('\n')
const unreadableOf = (p: Page) => run(p).unreadable.map((u: { id: string; field: string }) => `${u.id}:${u.field}`)

describe('照合', () => {
  it('全部一致なら 0。表に無い行（値が全部 null）はページに無くてよい', () => {
    const r = run(base())
    expect(r.matched).toEqual(['alpha', 'beta', 'gamma', 'delta', 'epsilon'])
    expect(specExitCode(r)).toBe(0)
    expect(formatSpecReport(r)).toHaveLength(1)
    expect(text(r)).toContain('一致: モデル 5 件')
    expect(text(r)).toContain('2026-03-04')
  })

  it.each<[string, number, number, string]>([
    ['context', 0, 1, '65,536'],
    ['maxOutput', 0, 2, '16,000'],
    ['vision', 1, 3, '✕'],
    ['maxImages', 3, 3, '✓（1リクエストあたり画像4枚まで）'],
    ['tools', 0, 4, '✕'],
    ['reasoning', 2, 5, '✓'],
  ])('%s の食い違いは1件の diffs', (field, row, col, value) => {
    const p = base()
    p.rows[row][col] = value
    if (field === 'reasoning') p.modeRows.push(['gamma', '有効', 'できる', 'x'])
    const r = run(p)
    expect(r.diffs.map((d: { id: string; field: string }) => [d.id, d.field])).toEqual([[p.rows[row][0], field]])
    expect(r.matched).toHaveLength(4)
    expect(specExitCode(r)).toBe(1)
    expect(text(r)).toContain('食い違い 1 件')
  })

  it('値が全部読める新顔だけでも 1', () => {
    const p = base()
    p.rows.push(['zeta', '8,192', '4,000', '✕', '✕', '✕'])
    const r = run(p)
    expect(r.newcomers.map((n: { id: string }) => n.id)).toEqual(['zeta'])
    expect(r.unreadable).toEqual([])
    expect(specExitCode(r)).toBe(1)
    expect(text(r)).toContain('src/shared/modelSpecs.ts')
    expect(text(r)).not.toContain('scripts/lib/modelSpecPage.mjs')
  })

  it('読めない値だけなら、直す場所は読み取りの側', () => {
    const p = base()
    p.rows[0][4] = '○'
    const r = run(p)
    expect(text(r)).toContain('scripts/lib/modelSpecPage.mjs')
    expect(text(r)).not.toContain('src/shared/modelSpecs.ts')
  })

  it('新顔に読めない値があっても、出して 1。入れないと決めたものは失敗にしない', () => {
    const p = base()
    p.rows.push(['zeta', '8,192', '?', '✕', '✕', '✕'])
    const r = run(p)
    expect(r.newcomers.map((n: { id: string }) => n.id)).toEqual(['zeta'])
    expect(specExitCode(r)).toBe(1)
    expect(text(r)).toContain('context=8192 maxOutput=読めない')
    expect(text(r)).toContain('npm run check:pricing')
    const d = run(p, koto(), ['zeta'])
    expect(d.declined.map((n: { id: string }) => n.id)).toEqual(['zeta'])
    expect(d.newcomers).toEqual([])
    expect(specExitCode(d)).toBe(0)
  })

  it('ページから消えたものは missing', () => {
    const r = run(base(), [...koto(), spec('gone', { context: 1000 })])
    expect(r.missing).toEqual(['gone'])
    expect(specExitCode(r)).toBe(1)
  })

  it('仕様の表に無いと記録した行がページに載ったら diffs', () => {
    const p = base()
    p.rows.push(['unlisted', '8,192', '4,000', '✕', '✓', '✕'])
    const r = run(p)
    expect(r.diffs.map((d: { field: string }) => d.field)).toEqual(['context', 'maxOutput', 'vision', 'tools', 'reasoning'])
    expect(specExitCode(r)).toBe(1)
  })

  it('更新日だけ違えば 1', () => {
    const r = run(base(), koto(), [], '2026-01-01')
    expect(r.diffs).toEqual([])
    expect(specExitCode(r)).toBe(1)
    expect(text(r)).toContain('表の値は一致しています。ページが更新されているので、全文を読んで')
  })
})

describe('注と列', () => {
  it('注の番号が入れ替わっても、文で読む', () => {
    const p = base()
    p.rows[0][3] = '✕ ※1'
    p.rows[2][2] = '※3'
    p.rows[4][2] = '※3'
    p.notes = ['※1 画像は無視されます。', '※2 時間で打ち切られることがあります。', '※3 固定の上限はありません。']
    expect(specExitCode(run(p))).toBe(0)
  })

  it('注の意味が変わったら unreadable。一致にも食い違いにも数えない', () => {
    const p = base()
    p.notes = ['※1 上限はモデルごとに違います。', '※2 x', '※3 画像を送るとエラーになります。']
    expect(unreadableOf(p)).toEqual(['alpha:vision', 'gamma:maxOutput', 'epsilon:maxOutput'])
    const r = run(p)
    expect(r.diffs).toEqual([])
    expect(r.matched).toEqual(['beta', 'delta'])
    expect(specExitCode(r)).toBe(1)
    expect(text(r)).toContain('alpha vision: ✕ ※3')
  })

  it('同じ番号に違う注があれば、その番号は読まない', () => {
    const p = base()
    p.notes = ['※3 別の意味です。', ...NOTES]
    expect(unreadableOf(p)).toEqual(['alpha:vision'])
  })

  it.each<[string, string, string]>([
    ['否定', '※3 画像は無視されず、400 エラーになります。', 'alpha:vision'],
    ['括弧での否定', '※3 画像を送るとエラーになります（無視はされません）', 'alpha:vision'],
    ['条件の追加', '※3 画像は無視されます。ただし一部は除きます。', 'alpha:vision'],
    ['上限の条件', '※1 固定の上限はありません。ただし 8,192 を超える指定はできません。', 'gamma:maxOutput,epsilon:maxOutput'],
    ['上限の打ち消し', '※1 固定の上限はありません。「x」まで指定できます。固定の上限はありません、とは言えなくなりました。', 'gamma:maxOutput,epsilon:maxOutput'],
  ])('注の%sは unreadable', (_name, note, want) => {
    const p = base()
    p.notes = p.notes.map((n) => (n.startsWith(note.slice(0, 2)) ? note : n))
    expect(unreadableOf(p).join(',')).toBe(want)
  })

  it('注に続きの文がある今の形は読む', () => {
    const p = base()
    p.notes = ['※1 固定の上限はありません。「context 長 − 入力の長さ」まで指定できます。', '※2 x', '※3 送ってもエラーにはならず、画像は無視されます。']
    expect(specExitCode(run(p))).toBe(0)
  })

  it.each<[string, number, number, string, string]>([
    ['context の別の書き方', 0, 1, '128K', 'alpha:context'],
    ['maxOutput の別の書き方', 0, 2, '約32,000', 'alpha:maxOutput'],
    ['vision の知らない括弧書き', 1, 3, '✓（一部のみ）', 'beta:vision'],
    ['画像の枚数の打ち消し', 3, 3, '✓（画像3枚まで対応は終了しました）', 'delta:vision'],
    ['画像の枚数の前の条件', 3, 3, '✓（申請した場合のみ画像3枚まで）', 'delta:vision'],
    ['画像の枚数の後ろの条件', 3, 3, '✓（画像3枚まで・合計 1MB まで）', 'delta:vision'],
    ['vision の知らない注', 1, 3, '✓ ※2', 'beta:vision'],
    ['tools の別の記号', 0, 4, '○', 'alpha:tools'],
    ['reasoning の別の記号', 0, 5, '△', 'alpha:reasoning'],
  ])('%s は unreadable', (_name, row, col, value, want) => {
    const p = base()
    p.rows[row][col] = value
    expect(unreadableOf(p)).toEqual([want])
    expect(specExitCode(run(p))).toBe(1)
  })

  it('考えるモードの表との矛盾・行の欠け・知らない語は unreadable', () => {
    const contradict = base()
    contradict.modeRows.push(['gamma', '有効', 'できる', 'x'])
    expect(unreadableOf(contradict)).toEqual(['gamma:reasoning'])
    const lacking = base()
    lacking.modeRows = lacking.modeRows.slice(1)
    expect(unreadableOf(lacking)).toEqual(['alpha:reasoning'])
    const word = base()
    word.modeRows[0][1] = '自動'
    word.modeRows[1][2] = '条件つき'
    expect(unreadableOf(word)).toEqual(['alpha:reasoning', 'beta:reasoning'])
  })

  it('script とコメントの中の表は数えない', () => {
    const extra = `<script>var t = \`${specTable(base())}\`</script><!-- ${specTable(base())} -->`
    expect(parseSpecPage(html(base()) + extra).rows).toHaveLength(5)
  })

  it('</tr> の無い行も落とさない', () => {
    const last = tr(['zeta', '8,192', '4,000', '✕', '✕', '✕']).replace('</tr>', '')
    const body = html(base()).replace('</tbody>', `${last}</tbody>`)
    expect(parseSpecPage(body).rows.map((r: { id: string }) => r.id)).toContain('zeta')
  })

  it('列の順の入れ替えと列の追加があっても読める', () => {
    const p = base()
    const turn = (r: string[]) => [...r.slice().reverse(), '追加']
    p.heads = turn(HEADS)
    p.rows = p.rows.map(turn)
    expect(specExitCode(run(p))).toBe(0)
  })
})

describe('形が変わって読めない', () => {
  const broken: [string, () => string][] = [
    ['見出しの改名', () => html({ ...base(), heads: HEADS.map((h) => (h === 'tool call' ? 'tools' : h)) })],
    ['仕様の表が2つ', () => html(base()) + specTable(base())],
    ['考えるモードの表が無い', () => html(base()).replace('既定の状態', '状態')],
    ['行の不足', () => html({ ...base(), rows: base().rows.slice(0, MIN_SPEC_ROWS - 1), modeRows: base().modeRows.slice(0, 2) })],
    ['見出しを変えた2つ目のモデルの表', () => html(base()) + specTable({ ...base(), heads: HEADS.map((h) => (h === 'context 長' ? '長さ' : h)) })],
    ['考えるモードの表にだけあるモデル', () => html({ ...base(), modeRows: [...base().modeRows, ['mode-only', '有効', 'できる', 'x']] })],
    ['セルの数の違い', () => { const p = base(); p.rows[1].pop(); return html(p) }],
    ['結合されたセル', () => html(base()).replace('<td><p>alpha', '<td rowspan="2"><p>alpha')],
    ['同じ名前の重複', () => { const p = base(); p.rows[1][0] = 'alpha'; return html(p) }],
    ['モデル名が空', () => { const p = base(); p.rows[1][0] = ''; return html(p) }],
    ['更新日なし', () => html({ ...base(), date: '' })],
    ['更新日が2つ', () => html(base()) + '<p>[更新: 2026年3月5日]</p>'],
    ['空の HTML', () => ''],
  ]
  it.each(broken)('%s は SpecPageError', (_name, make) => {
    expect(() => parseSpecPage(make())).toThrow(SpecPageError)
  })
})

// ── CLI（--file で通信しない）──
const root = path.resolve(__dirname, '..')

const NOTE_NO_FIXED = '※1 固定の上限はありません。'
const NOTE_IGNORED = '※3 画像は無視されます。'
const comma = (n: number) => n.toLocaleString('en-US')

/** Koto の表と全部一致するページ。 */
function pageFromKoto(): Page {
  const rows: string[][] = []
  const modeRows: string[][] = []
  for (const id of MODEL_SPEC_IDS) {
    const s = modelSpecOf(id)!
    if (s.context === null) continue
    rows.push([
      id,
      comma(s.context),
      s.maxOutput === 'noFixed' ? '※1' : comma(s.maxOutput!),
      s.vision === 'ignored' ? '✕ ※3' : s.vision === 'no' ? '✕' : s.maxImages ? `✓（画像${s.maxImages}枚まで）` : '✓',
      s.tools === 'yes' ? '✓' : '✕',
      s.reasoning === 'none' ? '✕' : '✓',
    ])
    if (s.reasoning === 'on') modeRows.push([id, '有効', 'できない', 'x'])
    if (s.reasoning === 'onCanOff') modeRows.push([id, '有効', 'できる', 'x'])
    if (s.reasoning === 'offCanOn') modeRows.push([id, '無効', '―', 'x'])
  }
  const [y, m, d] = MODEL_SPECS_PAGE_UPDATED.split('-').map(Number)
  return { date: `[更新: ${y}年${m}月${d}日]`, rows, modeRows, notes: [NOTE_NO_FIXED, NOTE_IGNORED] }
}

describe('CLI', () => {
  let dir = ''
  beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-specs-')) })
  afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }) })

  const cli = (args: string[]) => {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts/check-model-specs.mjs'), ...args], { encoding: 'utf8', timeout: 20_000 })
    return { code: r.status, out: `${r.stdout}${r.stderr}` }
  }
  const file = (body: string) => {
    const f = path.join(dir, 'page.html')
    fs.writeFileSync(f, body)
    return ['--file', f]
  }

  it('全部一致は 0', () => {
    const p = pageFromKoto()
    const r = cli(file(html(p)))
    expect(r.out.startsWith(`一致: モデル ${p.rows.length} 件`)).toBe(true)
    expect(r.code).toBe(0)
  })

  it('食い違いは 1', () => {
    const p = pageFromKoto()
    p.rows[0][1] = '1,000'
    const r = cli(file(html(p)))
    expect(r.code).toBe(1)
    expect(r.out).toContain('食い違い 1 件')
  })

  it('更新日が Koto の確かめた日と違えば 1', () => {
    const p = pageFromKoto()
    p.date = '[更新: 2000年1月2日]'
    const r = cli(file(html(p)))
    expect(r.code).toBe(1)
    expect(r.out).toContain('ページが更新されている')
  })

  it('形が変わって読めないときは、次の操作を出す', () => {
    const r = cli(file('<html></html>'))
    expect(r.out).toContain('scripts/lib/modelSpecPage.mjs を直してください: https://')
  })

  it('読めない・ファイルが無いは 2 で、「一致」と言わない', () => {
    for (const args of [file('<html></html>'), ['--file', path.join(dir, 'none.html')]]) {
      const r = cli(args)
      expect(r.code).toBe(2)
      expect(r.out).toContain('照合できませんでした')
      expect(r.out).not.toContain('一致')
      expect(r.out).not.toContain('差分なし')
    }
  })

  it('知らない引数・--file の値なしは 2', () => {
    for (const args of [['--nope'], ['--file'], ['--file', 'a', 'b']]) {
      const r = cli(args)
      expect(r.code).toBe(2)
      expect(r.out).toContain('使い方')
    }
  })
})

describe('入口と記録', () => {
  it('週次のワークフローは、同じ台本をキー無しで走らせる', () => {
    const yml = fs.readFileSync(path.join(root, '.github/workflows/check-model-specs.yml'), 'utf8')
    expect(yml).toContain("- cron: '0 0 * * 1'")
    expect(yml).toContain('- run: node scripts/check-model-specs.mjs\n')
    expect(yml).toContain('node-version: 24')
    expect(yml).not.toContain('secrets')
  })

  it('npm run check:specs も同じ台本', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    expect(pkg.scripts['check:specs']).toBe('node scripts/check-model-specs.mjs')
  })

  it('MODEL_SPECS_PAGE_UPDATED は YYYY-MM-DD で未来でない', () => {
    expect(MODEL_SPECS_PAGE_UPDATED).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(new Date(`${MODEL_SPECS_PAGE_UPDATED}T00:00:00`).getTime()).toBeLessThanOrEqual(Date.now())
  })
})
