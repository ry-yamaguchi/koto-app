// P-144・P-145（2026-11-24 作者決定）: 利用額の見立ての断りと、資料（RAG）の料金の説明。
// 計算（usageBudget.ts）は控えめのまま変えない。画面と文書が「月ごとの利用枠を引いていない」「資料の料金は見立てと上限に入らない」と言うことを固定する。
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { USAGE_ESTIMATE_NOTE } from '../src/renderer/components/SettingsModal'

const root = path.join(__dirname, '..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf-8')

describe('利用額の見立ての断り（P-145）', () => {
  it('断りの文は、利用枠を引いていないことと、請求の確かめ先を言う', () => {
    expect(USAGE_ESTIMATE_NOTE).toBe('概算で、月ごとの利用枠は引いていません。請求はさくらのコントロールパネルで確認してください。')
  })
  it('設定の画面は、利用額の数字のすぐ下で断りを1回だけ出す（ソースの形の固定）', () => {
    const src = read('src/renderer/components/SettingsModal.tsx')
    expect(src.split('{USAGE_ESTIMATE_NOTE}').length - 1).toBe(1)
    const amount = src.indexOf('¥{usage.costYen.toFixed(1)}')
    const note = src.indexOf('{USAGE_ESTIMATE_NOTE}')
    expect(amount).toBeGreaterThan(0)
    expect(note).toBeGreaterThan(amount)
    expect(note - amount).toBeLessThan(400)
  })
  it('画面と文書に「無料枠」「無償」と書かない（月ごとの利用枠と言う）', () => {
    const src = read('src/renderer/components/SettingsModal.tsx')
    expect(src).not.toContain('無料枠')
    expect(src).toContain('実際の請求と月ごとの利用枠は')
  })
  it('初回の案内（OnboardingModal）にも「無料」「無償」と書かない。カードの登録を言う（P-231）', () => {
    const src = read('src/renderer/components/OnboardingModal.tsx')
    expect(src).not.toMatch(/無料|無償/)
    expect(src).toContain('クレジットカード')
    for (const rel of ['README.md', 'docs/usage-guide.html']) expect(read(rel), rel).toContain('クレジットカード')
  })
})

describe('資料（RAG）の料金の説明（P-144）', () => {
  it('README と使い方ガイドは、資料の料金が利用額の推定と上限に入らないことを言う', () => {
    // 料金の行の言葉の組で見る（2026-12-02 に言い回しを短くした。2つの文書は同じ文）
    const line = read('README.md').split('\n').find(l => l.startsWith('- **料金** — 登録している量に応じて')) ?? ''
    const guide = read('docs/usage-guide.html').split('\n').find(l => l.includes('<li><b>資料の料金</b> — 登録している量に応じて')) ?? ''
    for (const w of ['さくらのAI Engine の料金がかかります', '〔チャンク〕100個ごと', '月ごとの利用枠', '利用額の推定と月間上限に入りません']) {
      expect(line, w).toContain(w)
      expect(guide, w).toContain(w)
    }
  })
  it('README と使い方ガイドは、利用額が利用枠を引く前の見立てだと言う', () => {
    for (const rel of ['README.md', 'docs/usage-guide.html']) {
      expect(read(rel), rel).toContain('さくらの月ごとの利用枠を差し引かないため、実際の請求より大きくなることがあります。')
      // 料金表に無いモデルは、少なく数えることもある（片側だけを言わない。実物は usageBudget.ts の unknownPriceRuleText）
      expect(read(rel), rel).toContain('いちばん高い単価で見積もるため、実際より少ないことがあります。')
    }
  })
  it('直す前の「資料を探すと費用が出ます」の言い方は残っていない', () => {
    expect(read('README.md')).not.toContain('さくらのAI Engineの費用も出ます')
    expect(read('docs/usage-guide.html')).not.toContain('さくらのAI Engine の費用も出ます')
  })
})
