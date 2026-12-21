// 「資料（RAG）」の添え方を固定する（作者の決定 2026-12-07・P-197）。
// RAG の語は入口だけに括弧で1回添える: タイトルバーの 📚 のツールチップ・📚 資料の画面の見出し・README と使い方ガイドの項目の見出し。
// それ以外（チャットの切り替え「📚 資料を使う／使わない」・Claude の送る範囲の説明など）には足さない。
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(__dirname, '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8')

describe('資料（RAG）: 入口には添える（作者 2026-12-07）', () => {
  it('タイトルバーの 📚 のツールチップ', () => {
    expect(read('src/renderer/components/TitleBar.tsx')).toContain('title="資料（RAG）"')
  })
  it('📚 資料の画面の見出し', () => {
    expect(read('src/renderer/components/KnowledgeModal.tsx')).toMatch(/<h2[^>]*>📚 資料（RAG）<\/h2>/)
  })
  it('README の見出しと目次', () => {
    const readme = read('README.md')
    expect(readme).toContain('### (7) 資料（RAG）')
    expect(readme).toContain('[(7) 資料（RAG）](#7-資料rag)')
  })
  it('使い方ガイドの項目の見出し', () => {
    expect(read('docs/usage-guide.html')).toContain('<b>📚 資料（RAG）</b>')
  })
})

describe('資料（RAG）: 入口でないところには添えない', () => {
  it('チャットの切り替えのボタンは「📚 資料を使う／使わない」のまま', () => {
    const chat = read('src/renderer/components/ChatPanel.tsx')
    expect(chat).toContain("'📚 資料を使う' : '📚 資料を使わない'")
    expect(chat).not.toMatch(/資料を使(う|わない)（RAG）/)
  })
  it('Claude の送る範囲の説明に RAG の語を出さない', () => {
    const line = read('src/renderer/claudeMode.ts').split('\n').find((l) => l.includes('「📚 資料を使う」にしたプロジェクトだけ'))
    expect(line).toBeDefined()
    expect(line).not.toContain('RAG')
  })
  it('📚 資料の画面で、見出しのほかに「RAG」を画面の文字として出さない', () => {
    const src = read('src/renderer/components/KnowledgeModal.tsx')
    // コメント行は除き、JSX の文字と文字列だけを見る
    const shown = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && l.includes('RAG'))
    expect(shown).toEqual([expect.stringContaining('📚 資料（RAG）')])
  })
})
