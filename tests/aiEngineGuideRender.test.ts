// P-231・P-232・P-236（2026-12-14 作者決定）: 初回の案内・📚 資料の料金の1行・設定の単価の詳細を、実際に描いて確かめる。
// DOM 環境は入れていないので、最初の useState だけ試験用に差し替え（タブの選び）、本物の react-dom/server で HTML にする。
import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const rt = vi.hoisted(() => ({ n: 0, first: undefined as unknown }))
vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>()
  return {
    ...real,
    useState: (init: unknown) => {
      const i = rt.n++
      return i === 0 && rt.first !== undefined ? [rt.first, () => {}] : real.useState(init as never)
    },
  }
})

// 描くときの localStorage は空の入れ物（キーも設定も無い状態）
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0, clear: () => {} })

import OnboardingModal from '../src/renderer/components/OnboardingModal'
import KnowledgeModal from '../src/renderer/components/KnowledgeModal'
import KnowledgePacksTab from '../src/renderer/components/KnowledgePacksTab'
import SettingsModal from '../src/renderer/components/SettingsModal'
import { KNOWLEDGE_COST_NOTE } from '../src/shared/dataDestinationNotes'

function render(el: Parameters<typeof renderToStaticMarkup>[0], first?: unknown): string {
  rt.n = 0
  rt.first = first
  try { return renderToStaticMarkup(el) } finally { rt.first = undefined }
}
const text = (html: string) => html.replace(/<[^>]*>/g, '')

describe('P-231 初回の案内（APIキーの取得）', () => {
  const html = () => render(createElement(OnboardingModal as never, { onDone: () => {}, onOpenCredentials: () => {} } as never), 2)
  it('カードと電話認証を言い、「無料」「無償」と書かない', () => {
    const t = text(html())
    expect(t).toContain('申し込みにはクレジットカードの登録と電話番号の認証が要り、使った量に応じて料金がかかることがあります。')
    expect(t).toContain('コントロールパネルでプランを選び、APIキー（アカウントトークン）を発行')
    expect(t).not.toMatch(/無料|無償/)
  })
  it('リンクは AI Engine の製品ページを指す', () => {
    expect(html()).toContain('href="https://ai.sakura.ad.jp/sakura-ai/ai-engine/"')
  })
})

describe('P-232 📚 資料の料金の1行', () => {
  const modal = (tab: string, apiKey = 'k') =>
    render(createElement(KnowledgeModal as never, { apiKey, onClose: () => {}, onOpenCredentials: () => {}, projectDir: '/tmp/p' } as never), tab)
  for (const tab of ['library', 'collector', 'packs']) {
    it(`${tab} タブで料金の1行が1回だけ出る`, () => {
      const t = text(modal(tab))
      expect(t.split(KNOWLEDGE_COST_NOTE).length - 1).toBe(1)
    })
  }
  it('キーが無い画面では出さない', () => {
    expect(text(modal('library', ''))).not.toContain(KNOWLEDGE_COST_NOTE)
  })
  it('資料パックのタブに「取り込みは最初の一回だけです」は無い', () => {
    const t = text(render(createElement(KnowledgePacksTab as never, { apiKey: 'k', onUploaded: () => {} } as never)))
    expect(t).toContain('会話1回あたり')
    expect(t).not.toContain('取り込みは最初の一回だけです')
  })
})

describe('P-236 設定の「単価について」', () => {
  it('詳細に、利用枠はリクエストの回数で数えると出る', () => {
    const t = text(render(createElement(SettingsModal as never, { onClose: () => {} } as never)))
    expect(t).toContain('月ごとの利用枠は、リクエストの回数で数えます。')
    expect(t).toContain('概算単価')
  })
})

// ── 文書（README・使い方ガイド）とリンク ──
import fs from 'node:fs'
import path from 'node:path'
const doc = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf-8')

describe('P-231・P-232 文書', () => {
  for (const rel of ['README.md', 'docs/usage-guide.html']) {
    it(`${rel}: APIキーの項目にカードと電話認証が入り、トップへのリンクが残らない`, () => {
      const d = doc(rel)
      expect(d).toContain('申し込みにはクレジットカードの登録と電話番号の認証が要ります。')
      expect(d).not.toMatch(/https:\/\/ai\.sakura\.ad\.jp\/[")]/)
    })
    it(`${rel}: 解約の項目がある`, () => {
      expect(doc(rel)).toContain('資料が1件でも残っていると、さくらのAI Engine を解約できません。')
    })
  }
  it('画面のソースにも、AI Engine のトップを指すリンクが残らない', () => {
    for (const rel of ['src/main/main.ts', 'src/renderer/components/ChatApp.tsx', 'src/renderer/components/ChatKeyMissing.tsx', 'src/renderer/components/NewProjectModal.tsx', 'src/renderer/components/OnboardingModal.tsx']) {
      expect(doc(rel), rel).not.toMatch(/https:\/\/ai\.sakura\.ad\.jp\/['"\)]/)
      expect(doc(rel), rel).toContain('https://ai.sakura.ad.jp/sakura-ai/ai-engine/')
    }
  })
})
