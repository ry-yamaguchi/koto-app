import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// roadmap #35 → 委譲仕様 UX-E（判断8）: 接続テストの見せ方を、共用型と専有型で揃える。
// 表示（チェックリストのUI）を複製しない——ConnectionChecklist.tsx という1つの部品を
// AccessKeySection.tsx 経由で両方のパネルが使っていることをソースで固定する（掟10）。
//
// UX-E で①「キー」節ごと AccessKeySection.tsx に一元化したため、<ConnectionChecklist> を
// 描くJSXそのものは AccessKeySection.tsx の中に1箇所だけあり（tests/accessKeySection.test.ts
// が固定する）、各パネルは test.checks に渡す配列（項目名・note）を組み立てるだけになった。
// ここでは「各パネルが AccessKeySection へ正しい内訳・注記を渡しているか」を固定する。

const checklist = readFileSync(join(__dirname, '..', 'src/renderer/components/ConnectionChecklist.tsx'), 'utf-8')
const accessKeySection = readFileSync(join(__dirname, '..', 'src/renderer/components/AccessKeySection.tsx'), 'utf-8')
const appRunPanel = readFileSync(join(__dirname, '..', 'src/renderer/components/AppRunPanel.tsx'), 'utf-8')
const dedicatedPanel = readFileSync(join(__dirname, '..', 'src/renderer/components/AppRunDedicatedPanel.tsx'), 'utf-8')

describe('ConnectionChecklist.tsx: ✓/✗ と項目名・失敗理由・注記を描く共通部品', () => {
  it('items を map して StatusIcon（ok/ng）を出し、note があれば添える', () => {
    expect(checklist).toContain('items.map(c =>')
    expect(checklist).toContain("<StatusIcon kind={c.ok ? 'ok' : 'ng'} />")
    expect(checklist).toContain('{note &&')
  })

  // P（2026-09-10 レビューの修理・バッチ3・掟5: エラーメッセージは選択・コピー可能に）。
  // 失敗理由の行（c.message を出す span）そのものに select-text が付いていることを、
  // その行の className ごと見る（別の行の select-text に当たらないよう一意に指す）。
  it('失敗理由（c.message）の行に select-text が付いている', () => {
    expect(checklist).toContain('<span className="ml-2 text-[11px] text-ink-muted select-text"><FailureLines text={c.message} /></span>')
  })
})

describe('AccessKeySection.tsx（①を一元化した共通部品）は ConnectionChecklist を使う', () => {
  it('import し、test.checks を渡している', () => {
    expect(accessKeySection).toContain("import ConnectionChecklist")
    expect(accessKeySection).toContain('<ConnectionChecklist items={test.checks} note={test.note} />')
  })

  it('チェックリストの手描き（インラインの map）はもう無い（ConnectionChecklist に一元化した）', () => {
    expect(accessKeySection).not.toContain("c.ok ? '✓' : '✗'")
  })
})

describe('AppRunPanel（共用型）は AccessKeySection の test.checks に3項目を渡している', () => {
  it('AccessKeySection を使っている', () => {
    expect(appRunPanel).toContain('<AccessKeySection')
  })

  it('AppRun参照/コンテナレジストリ一覧/請求（コスト）参照/オブジェクトストレージ参照の4項目と注記を渡している', () => {
    const at = appRunPanel.indexOf('<AccessKeySection')
    expect(at).toBeGreaterThan(0)
    const end = appRunPanel.indexOf('</AccessKeySection>', at)
    expect(end).toBeGreaterThan(at)
    const block = appRunPanel.slice(at, end)
    // 4項目の定義は renderer/cloudConnectionItems.ts の1か所（認証情報の窓の接続テストも同じものを通る）
    expect(block).toContain('checks: connChecks ? cloudCheckItems(connChecks) : undefined')
    const items = readFileSync(join(__dirname, '..', 'src/renderer/cloudConnectionItems.ts'), 'utf-8')
    expect(items).toContain("label: 'AppRun 参照'")
    expect(items).toContain("label: 'コンテナレジストリ 一覧'")
    expect(items).toContain("label: '請求（コスト）参照'")
    expect(items).toContain('label: STORAGE_CHECK_LABEL')
    expect(items).toContain("'オブジェクトストレージ 参照'")
    expect(block).toContain('note: CLOUD_CHECK_NOTE')
    expect(block).not.toContain('※ 「作成」権限は実際に作成するまで')
    expect(items).toContain("export const CLOUD_CHECK_NOTE = '※ 「作成」権限は実際に作成するまで確認できません。'")
  })

  it('チェックリストの手描き（インラインの map）はもう無い（ConnectionChecklist に一元化した）', () => {
    expect(appRunPanel).not.toContain("c.ok ? '✓' : '✗'")
  })
})

describe('AppRunDedicatedPanel（専有型）も AccessKeySection の test.checks に3項目を渡している（roadmap #35 本題・W-38）', () => {
  it('AccessKeySection を使っている', () => {
    expect(dedicatedPanel).toContain('<AccessKeySection')
  })

  // W-38（2026-09-27 決定・案2）: 「公開に対応したときに確認します」の注記は古い。
  // 接続テストでレジストリも確かめる（共用型と同じ3項目）ようにし、注記は消した。
  it('専有型API参照（制限・プラン）/コンテナレジストリ 一覧/請求（コスト）参照の3項目を渡している', () => {
    const at = dedicatedPanel.indexOf('<AccessKeySection')
    expect(at).toBeGreaterThan(0)
    const end = dedicatedPanel.indexOf('</AccessKeySection>', at)
    expect(end).toBeGreaterThan(at)
    const block = dedicatedPanel.slice(at, end)
    // 行の定義は cloudConnectionItems.ts の1か所（registry・billing・storage は共用型と同じ定義から引く）
    expect(block).toContain('checks: connChecks ? dedicatedCheckItems(connChecks) : undefined')
    expect(block).not.toContain("label: '")
    const items = readFileSync(join(__dirname, '..', 'src/renderer/cloudConnectionItems.ts'), 'utf-8')
    expect(items).toContain("label: '専有型API 参照（制限・プラン）'")
    expect(items.match(/label: 'コンテナレジストリ 一覧'/g)).toHaveLength(1)
    expect(items.match(/label: '請求（コスト）参照'/g)).toHaveLength(1)
    expect(items).toContain('label: STORAGE_CHECK_LABEL')
    expect(dedicatedPanel).not.toContain("'コンテナレジストリ 一覧'")
    expect(block).not.toContain('レジストリの権限は、アプリの公開に対応したときに確認します') // 直す前の形
  })

  // roadmap #35 の元々の目的（共用型と専有型で①の文言を揃える）は、UX-E で
  // AccessKeySection.tsx に一元化したことでファイルレベルでも達成された——
  // 「すべて確認できました」「一部の権限が確認できませんでした」という文言は
  // dedicatedPanel 自身にはもう出てこず、AccessKeySection.tsx に1箇所だけある。
  it('①の要約文言はもう複製していない（AccessKeySection.tsx に一元化）', () => {
    expect(dedicatedPanel).not.toContain('すべて確認できました')
    expect(dedicatedPanel).not.toContain('一部の権限が確認できませんでした')
    expect(accessKeySection).not.toContain('すべて確認できました')
    expect(accessKeySection).toContain('okSummary(test.checks)')
    expect(accessKeySection).toContain('ngSummary(test.checks)')
    expect(accessKeySection).not.toContain('一部の権限が確認できませんでした')
    // 要約の文は connectionSummary.ts の1か所（AccessKeySection と認証情報の窓の両方が通る）
    const summary = readFileSync(join(__dirname, '..', 'src/renderer/connectionSummary.ts'), 'utf-8')
    expect(summary).toContain('すべて確認できました')
    expect(summary).toContain('一部の権限が確認できませんでした')
  })
})
