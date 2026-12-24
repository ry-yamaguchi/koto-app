import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// 📚 資料の検索と設定の注記: 回答に使うモデル（設定の IDE の既定）を、送る口と名前の行が同じ変数から読む。
const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8')
const knowledge = read('src/renderer/components/KnowledgeModal.tsx')
const settings = read('src/renderer/components/SettingsModal.tsx')
const count = (s: string, sub: string) => s.split(sub).length - 1

describe('KnowledgeModal が回答に使うモデル', () => {
  it('getDefaultModel は1か所だけで、IDE の既定を読む', () => {
    expect(count(knowledge, 'getDefaultModel(')).toBe(1)
    expect(knowledge).toContain("const ragModel = getDefaultModel('ide')")
  })
  it('送る口と名前の行が同じ変数を読む', () => {
    expect(count(knowledge, 'chatModel: ragModel,')).toBe(1)
    expect(count(knowledge, 'モデル: {modelLabel(ragModel)}')).toBe(1)
  })
  it('名前の行は「手順3 資料を検索」の見出しの直下', () => {
    expect(knowledge).toMatch(/手順3 資料を検索<\/h3>\s*\n\s*<p[^>]*>モデル: \{modelLabel\(ragModel\)\}<\/p>/)
  })
  it('直す前の chatModel: getDefaultModel() は無い', () => {
    expect(knowledge).not.toContain('chatModel: getDefaultModel(')
  })
  it('設定の既定が変わったら描き直す（購読が1回）', () => {
    expect(count(knowledge, 'useSyncExternalStore(subscribeAiChoice, getAiChoiceVersion, getAiChoiceVersion)')).toBe(1)
  })
})

describe('設定の「IDEで使うモデル（さくらのAI Engine）」の注記', () => {
  it('仕様の文そのもの', () => {
    expect(count(settings, 'モデルをまだ選んでいないプロジェクト、🛡 簡易セキュリティチェック、📚 資料の検索で使います。')).toBe(1)
  })
  it('直す前の文は無い', () => {
    expect(settings).not.toContain('モデルをまだ選んでいないプロジェクトと、')
  })
})
