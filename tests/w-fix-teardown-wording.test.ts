import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { manualTeardownGuide } from '../src/shared/teardownSupport'

// ── W-79（2026-09-27決定）: Vercel の破棄の案内は、番号で分けて「Vercel のプロジェクトを削除」と「鍵を削除」を書く ──
// ── W-43（同）: セキュリティチェックの説明は「全部」と言い切らず、使い方ガイドと同じ「原則すべて…名前を出します」──
//
// 既存の teardownSupport.test.ts は 'koto-'・'_vercel'・'オブジェクトストレージ'・'コントロールパネル' の
// toContain だけで、(1)(2) の番号分けも「Vercel のプロジェクトを削除」も見ていなかった。旧文に戻しても
// 全部通ってしまう（検分の変異で確認）。manualTeardownGuide は純関数なので、文面を直に固定する。

describe('W-79: manualTeardownGuide(vercel) は(1)(2)で分け、削除するものを取り違えさせない', () => {
  const g = manualTeardownGuide('vercel')

  it('★ (1)は Vercel のダッシュボードで「プロジェクトを削除」', () => {
    const i1 = g.indexOf('(1)')
    expect(i1).toBeGreaterThanOrEqual(0)
    const step1 = g.slice(i1, g.indexOf('(2)'))
    expect(step1).toContain('Vercel のダッシュボード')
    expect(step1).toContain('プロジェクトを削除')
  })

  it('★ (2)はコントロールパネルで、オブジェクトストレージのパーミッションを削除する（アクセスキーも一緒に無効になる）', () => {
    const i2 = g.indexOf('(2)')
    expect(i2).toBeGreaterThanOrEqual(0)
    const step2 = g.slice(i2)
    expect(step2).toContain('コントロールパネル')
    expect(step2).toContain('koto-<プロジェクト名>_vercel')
    expect(step2).toContain('を削除')
    expect(step2).toContain('さくらのクラウドのコントロールパネルで、オブジェクトストレージのパーミッション「koto-<プロジェクト名>_vercel」を削除') // 隣のリンクは Vercel のダッシュボードなので、どこのコントロールパネルかを言う
    expect(step2).toContain('アクセスキーも無効になります')
    // 0.6.21: 「鍵」のたとえは使わない（直す前は「鍵「koto-…」を削除（オブジェクトストレージのパーミッション）」）
    expect(step2).not.toContain('鍵')
  })

  it('★ (1)が(2)より先にあり、番号は2つだけ（3つ目を勝手に増やさない）', () => {
    expect(g.indexOf('(1)')).toBeLessThan(g.indexOf('(2)'))
    expect(g).not.toContain('(3)')
    expect(g.match(/\(\d\)/g)).toHaveLength(2)
    expect(g, '丸数字が戻っている（2026-10-07・作者の決定: 列挙は (1) (2)）').not.toMatch(/[①-⑳]/)
  })

  it('Koto からは削除できないと先に断る', () => {
    expect(g.startsWith('Koto からは削除できません')).toBe(true)
  })
})

describe('W-43: セキュリティチェックの説明は「全部」と言い切らない', () => {
  const src = readFileSync(join(__dirname, '..', 'src/renderer/components/SecurityCheckSection.tsx'), 'utf-8')

  it('★ 説明は「すべて確認する」と言い切らず、最終的には自分で確認することを言う', () => {
    expect(src).not.toContain('公開されるファイルを、原則すべて確認します')
    // 2026-12-01 作者の指摘: 見出しが「簡易セキュリティチェック」なので「簡易的な確認です。」は言い直し。外した。戻さない。
    expect(src).toContain('最終的にはご自身で確認してください。')
    expect(src).not.toContain('簡易的な確認です。')
    // 2026-10-09 画面の文を短くする（T123）: 「量が多いときは何回かに分けます。」は内部のやり方なので外した。戻さない。
    expect(src).not.toContain('量が多いときは何回かに分けます')
  })

  it('★ 旧文の「全部確認します」に戻っていない', () => {
    expect(src).not.toContain('全部確認します')
  })
})
