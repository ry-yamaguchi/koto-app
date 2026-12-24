// tests/modelPickerPrice.test.ts — モデルの欄の吹き出しの単価（チャット欄の上・新規作成・チャットモード）。
// 単価の文は設定の欄（priceLabel）と同じ priceLine 1つ。さくらの一覧の行にだけ印が付き、Claude の行には付かない。

import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { pickerTooltipLines } from '../src/renderer/components/ModelSelect'
import { PRICING, priceLabel, priceLine } from '../src/shared/usageBudget'
import { modelPickerText } from '../src/shared/modelInfo'

const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf-8')
const UNKNOWN = ['some-brand-new-model-2027', 'claude-x', 'constructor', '__proto__']

describe('モデルの欄の吹き出しの単価', () => {
  it('PRICING の全 id で、最後の行が設定と同じ単価の文', () => {
    for (const id of Object.keys(PRICING)) {
      const lines = pickerTooltipLines(id, true)
      const p = PRICING[id]
      expect(lines[lines.length - 1]).toBe(`入力¥${p.in} / 出力¥${p.out} ・100万トークン`)
      expect(lines[lines.length - 1]).toBe(priceLine(id))
    }
  })

  it('Kimi は説明と単価の2行（説明が先）', () => {
    const lines = pickerTooltipLines('preview/Kimi-K2.7-Code', true)
    expect(lines).toEqual(['標準（おすすめ・コードが得意）', priceLine('preview/Kimi-K2.7-Code')])
    expect(lines[1]).toMatch(/^入力¥\d+ \/ 出力¥\d+ ・100万トークン$/)
  })

  it('表に無い id は「料金表になし・見積もり」の1行だけで ¥ を含まない', () => {
    for (const id of UNKNOWN) {
      expect(modelPickerText(id).description || '').toBe('')
      expect(pickerTooltipLines(id, true)).toEqual(['料金表になし・見積もり'])
      expect(pickerTooltipLines(id, true)[0]).not.toContain('¥')
    }
  })

  it('sakura が偽なら ¥ も「料金表」も出ない', () => {
    for (const id of [...Object.keys(PRICING), ...UNKNOWN]) {
      const text = pickerTooltipLines(id, false).join('\n')
      expect(text).not.toContain('¥')
      expect(text).not.toContain('料金表')
    }
  })

  it('全 id と表に無い id で priceLabel(id) は（priceLine(id)）', () => {
    for (const id of [...Object.keys(PRICING), ...UNKNOWN]) expect(priceLabel(id)).toBe(`（${priceLine(id)}）`)
  })

  it('priceLabel は priceLine を括弧で包むだけ・単価の書式は priceLine にしかない', () => {
    const src = read('src/shared/usageBudget.ts')
    expect(src).toContain('return `（${priceLine(model)}）`')
    expect(src.split('入力¥${p.in} / 出力¥${p.out}').length - 1).toBe(1)
  })

  it('さくらの一覧を作る useModels.ts の1か所で全行に sakura: true を付け、Claude の一覧には付けない', () => {
    const src = read('src/renderer/hooks/useModels.ts')
    expect(src).toContain('ids.map(id => ({ id, label: modelLabel(id), sakura: true as const }))')
    expect(src.split('sakura: true').length - 1).toBe(1)
    expect(read('src/renderer/hooks/useClaudeModels.ts')).not.toContain('sakura')
  })

  it('ModelSelect はボタンの下と一覧の下の両方で、その行の sakura を見て呼ぶ', () => {
    const src = read('src/renderer/components/ModelSelect.tsx')
    expect(src).toContain('pickerTooltipLines(value, !!current?.sakura)')
    expect(src).toContain('pickerTooltipLines(hoverId, !!models.find(m => m.id === hoverId)?.sakura)')
    expect(src).not.toContain('DEFAULT_PRICE')
  })

  it('入口3つ（チャット欄の上・チャットモード・新規作成）は同じ ModelSelect と一覧の受け渡しを通る', () => {
    // 一覧の行（sakura の印つき）を作り直さずに ModelSelect へ渡す形を、呼び出しごと見る
    const panel = read('src/renderer/components/ChatPanel.tsx')
    expect(panel).toContain('<ModelSelect\n              models={claudeActive ? claudeModels : models}\n')
    expect(panel).toContain('const { models, claudeModels, claudeActive, model, claudeModelId } = ai')
    const choice = read('src/renderer/hooks/useProjectAiChoice.ts')
    expect(choice).toContain('const { models, live: modelsLive } = useModelList(apiKey)')
    expect(choice).toContain('    models, modelsLive, claudeKey, claudeModels, claudeLive, choice,\n')
    const app = read('src/renderer/components/ChatApp.tsx')
    expect(app).toContain('<ModelSelect\n              models={models}\n')
    expect(app).toContain('const { models, live: modelsLive } = useModelList(apiKey)')
    expect(read('src/renderer/components/CreationAiField.tsx')).toContain('<ModelSelect\n          models={field.models}\n')
    expect(read('src/renderer/hooks/useCreationAi.ts')).toContain('useModels(apiKey)')
  })
})
