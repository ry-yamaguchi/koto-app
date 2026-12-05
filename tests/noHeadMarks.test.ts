import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import ts from 'typescript'

// 構文木の網（0.6.41・作者 2026-12-01 決定「文の頭の印だけを外す。ボタン・メニュー・画面・公開先の名前の絵文字は残す」）。
// src の全 ts/tsx の文字列（引用符・テンプレート・JSX の文）を構文木で読み、**頭（と改行のあと）に「状態の印」が付いた文が増えない**ことを見る。
// 数える印は、名前には使われない状態の印だけ（⚠ ✅ ✓ ❌ ✗ ⛔ ⏳ ⌛ ⏱ ⏰ ℹ ⏭ ⏸ 🔔 💡 📎 🔀 🟢）。
// 動作を表す絵文字（🚀 🗑 📡 など）はボタン・画面の名前にも使うので、ここでは数えない（残す名前は印の種類で分ける）。
//
// 許すのは次の2つの表だけ。どちらも、数が完全に一致することを見る。**増やすときは、理由を書く。**
//   1. DATA_MARKS（main と shared）: データの印。ファイルと数を名指しする。
//   2. RENDERER_MARKS（renderer）: 選択・ボタンの印（コピーの ✓・添付の 📎・選んでいるものの ✓）だけ。理由つき。文の頭の印は 0。

const ROOT = path.join(__dirname, '..')
const STATE_MARK = /^(?:⚠️?|✅|✓|✔|❌|✗|✘|⛔|⏳|⌛|⏱|⏰|ℹ️?|⏭|⏸|🔔|💡|📎|🔀|🟢)/

// 文字列の頭と、改行のあとの頭が、状態の印で始まるか（頭の空白は見てから外す）。
function headMarks(text: string): string[] {
  const hits: string[] = []
  for (const line of text.split('\n')) {
    const t = line.replace(/^[\s　]+/, '')
    if (STATE_MARK.test(t)) hits.push(t.slice(0, 24))
  }
  return hits
}

function walk(dir: string, out: string[]): void {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n)
    if (fs.statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(n) && !/\.d\.ts$/.test(n)) out.push(p)
  }
}

/** ファイルごとの、頭が状態の印の文の数と、その文の頭。コメントは構文木に入らないので数えない。 */
function scan(): Map<string, string[]> {
  const files: string[] = []
  walk(path.join(ROOT, 'src'), files)
  const result = new Map<string, string[]>()
  for (const f of files) {
    const rel = path.relative(ROOT, f)
    if (rel === path.join('src', 'shared', 'markText.ts')) continue // 印の定義そのもの
    const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf-8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const hits: string[] = []
    const add = (text: string) => { hits.push(...headMarks(text)) }
    const visit = (n: ts.Node): void => {
      if (ts.isImportDeclaration(n) || ts.isLiteralTypeNode(n)) return
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) add(n.text)
      else if (ts.isTemplateExpression(n)) {
        add(n.head.text)
        for (const s of n.templateSpans) add(s.literal.text) // `${x}⚠️ …` のように、式のあとに付く印も文の頭として数える
      } else if (ts.isJsxText(n)) add(n.text)
      ts.forEachChild(n, visit)
    }
    visit(sf)
    if (hits.length > 0) result.set(rel.split(path.sep).join('/'), hits)
  }
  return result
}

// ── 許す表 ──────────────────────────────────────────────────────────────────
// データの印（main と shared）: 文の見た目ではなく、**コードが読む意味**（警告の行・色の調子）として持つもの。画面では FailureLines・warningLine・結果欄が必ず外す。
const DATA_MARKS: Record<string, { count: number; why: string }> = {
  'src/main/cloud/apply.ts': { count: 1, why: 'アプリを消したあと、ログとメトリクスを残す設定を消せなかった行（G-4）。executed へ入り、hasWarnMark が警告へ移す' },
  'src/main/cloud/storageTeardown.ts': { count: 2, why: '鍵の警告の行（keyWarningLines）。共用型の skipped に入り、tests/keyRevokeGuide.test.ts が頭の印を固定している。画面は stripMarks で外す' },
  'src/main/cloud/teardownShell.ts': { count: 1, why: '公開の記録を消せなかった行。executed へ入り、hasWarnMark が警告へ移す' },
  'src/main/ipc/apprunDedicatedTeardown.ts': { count: 3, why: '保存場所の印を書けなかった・下ろせなかった・設定に記録が残った行。executed へ入り、警告へ移る' },
  'src/main/ipc/cloudTeardownStorage.ts': { count: 1, why: '設定に保存場所の記録が残った行（ENV_KEPT_NOTE）。executed へ入り、警告へ移る' },
  'src/main/ipc/hanamiiTeardown.ts': { count: 2, why: '設定に保存場所の記録が残った行・保存場所を記録できなかった行。executed へ入り、警告へ移る' },
  'src/shared/cloudCost.ts': { count: 3, why: '月額が続く警告（teardownRemainingWarnings）。警告の行として teardownResult が読む。画面は warningLine で外す' },
  'src/shared/dedicatedRegistryNote.ts': { count: 1, why: 'コンテナレジストリが残り月額が続く行（dedicatedRegistryResultLine）。専有型の削除の executed へ入り、警告へ移る' },
  'src/shared/hanamiiDeletionText.ts': { count: 1, why: '受け付けの印を書けなかった行（HANAMII_ACCEPTED_MARK_FAILED_LINE）。executed へ入り、警告へ移る' },
  'src/shared/publishVerify.ts': { count: 20, why: '公開後の確認の行は印を色の調子として持つ。描く所が splitMark して色を付ける。aboutCurrentTarget は ✅ を印なしに落とす' },
  'src/shared/teardownSupport.ts': { count: 1, why: 'アクセスキーを無効にしていない行（storageMarkKeyLeftLine）。executed へ入り、警告へ移る' },
}

// 画面（src/renderer）に残してよい印。**文ではなく、選択・ボタンの印**だけ（2026-12-01 作者の決定で、作業中の表は空にした）。
// ファイルと数を名指しする。ここに足すときは、理由を書く。
const RENDERER_MARKS: Record<string, { count: number; why: string }> = {
  'src/renderer/components/ChatApp.tsx': { count: 2, why: 'コピーのボタンの ✓（押したあとの印）と、添付のボタン 📎（ボタンの名前）' },
  'src/renderer/components/ChatPanel.tsx': { count: 2, why: 'コピーのボタンの ✓（押したあとの印）と、添付のボタン 📎（ボタンの名前）' },
  'src/renderer/components/ModelSelect.tsx': { count: 1, why: 'モデルの選択肢の、選んでいるものの印（✓）' },
  'src/renderer/components/StandardInstructionSelect.tsx': { count: 1, why: '標準指示の選択肢の、選んでいるものの印（✓）' },
  'src/renderer/components/Sidebar.tsx': { count: 2, why: 'プロジェクトの一覧の、開いているものの印（✓）' },
  'src/renderer/components/WorkflowBar.tsx': { count: 1, why: '公開先の選択肢の、選んでいるものの印（✓）' },
}

describe('構文木の網: 頭に状態の印が付いた文が増えない', () => {
  const found = scan()
  const fileOf = (rel: string) => found.get(rel) ?? []

  it('main と shared: データの印の表と一致する（表に無いファイルに、頭の印の文を足さない）', () => {
    const actual: Record<string, number> = {}
    for (const [rel, hits] of found) if (!rel.startsWith('src/renderer/')) actual[rel] = hits.length
    const allowed: Record<string, number> = {}
    for (const [rel, v] of Object.entries(DATA_MARKS)) allowed[rel] = v.count
    expect(actual).toEqual(allowed)
  })

  it('データの印の表には、すべて理由が書いてある', () => {
    for (const [rel, v] of Object.entries(DATA_MARKS)) expect(v.why.length, rel).toBeGreaterThan(10)
  })

  it('renderer: 許す表（選択・ボタンの印）と一致する（数が完全に一致。表に無いファイルは 0）', () => {
    const actual: Record<string, number> = {}
    for (const [rel, hits] of found) if (rel.startsWith('src/renderer/')) actual[rel] = hits.length
    const allowed: Record<string, number> = {}
    for (const [rel, v] of Object.entries(RENDERER_MARKS)) allowed[rel] = v.count
    expect(actual).toEqual(allowed)
  })

  it('renderer の許す表には、すべて理由が書いてある', () => {
    for (const [rel, v] of Object.entries(RENDERER_MARKS)) expect(v.why.length, rel).toBeGreaterThan(10)
  })

  it('構文木の読み方が働いている（印つきの文の見本を3つの形で拾える）', () => {
    expect(headMarks('⚠️ 注意')).toHaveLength(1)
    expect(headMarks('済みました\n✅ 完了')).toHaveLength(1)
    expect(headMarks('  ⏳ 待っています')).toHaveLength(1)
    expect(headMarks('🚀 公開する')).toHaveLength(0) // ボタンの名前は数えない
    expect(headMarks('「⚠️」は印です')).toHaveLength(0) // 頭でなければ数えない
  })
})
