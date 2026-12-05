import { describe, it, expect } from 'vitest'
import fs from 'node:fs'

// P-180: 「🚀 公開する」を事前チェックで止めたとき・計画を取れなかったとき、ボタンのすぐ下に1文と「手順3 を見る」を出す。
// 理由は手順3 が担う（同じ事実を2回言わない）。ソースを読む配線のテスト。
const src = fs.readFileSync('src/renderer/components/AppRunPanel.tsx', 'utf-8')
const startApply = src.slice(src.indexOf('const startApply = async () => {'), src.indexOf('const doApply = async'))

describe('applyStopped', () => {
  it('startApply: 頭で下ろし、止めたときと計画の失敗2か所で立てる', () => {
    expect(startApply).toContain('clearResults()\n    setApplyStopped(false)')
    expect(startApply).toContain('if (shouldBlockPublish(pf).block) { setApplyStopped(true); return }')
    expect(startApply).toContain("setPlanError(r.errors.join(' / '))\n        setApplyStopped(true)")
    expect(startApply).toContain("setPlanError(failureText(e, { readOnly: true }))\n      setApplyStopped(true)")
    expect(startApply.match(/setApplyStopped\(true\)/g)?.length).toBe(3)
  })
  it('手順3 の確かめ直し（runPreflight）とプロジェクトの切り替えで下ろす', () => {
    expect(src).toContain('const runPreflight = async () => {\n    setApplyStopped(false)')
    expect(src).toContain("setPlan(null); setPlanError(''); setApplyStopped(false)\n    setConfirm(null)")
  })
  it('ボタン列の下に、立っている間だけ文と「手順3 を見る」を出す。手順3 の section に ref', () => {
    expect(src).toContain('<section ref={step3Ref}')
    expect(src).toContain('{showApplyStopped && (')
    expect(src).not.toContain('{applyStopped && (')
    expect(src).toContain('<p className="text-xs text-ink leading-relaxed">公開していません。</p>')
    expect(src).not.toContain('手順3 の赤い表示を確認してください')
    expect(src).toContain("step3Ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })")
    expect(src).toContain('>手順3 を見る</button>')
    const i = src.indexOf('🗑 破棄する（削除）</button>\n        </div>\n        {showApplyStopped')
    expect(i).toBeGreaterThan(0)
  })
  it('文は、手順3 に赤い表示（planError か canPublish が false）があるときだけ出す', () => {
    expect(src).toContain('const showApplyStopped = applyStopped && (!!planError || preflight?.canPublish === false)')
  })
  it('古いコメント「ここで新しいエラー表示は作らない」は残さない', () => {
    expect(src).not.toContain('新しいエラー表示は作らない')
  })
})
