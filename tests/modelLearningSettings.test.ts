import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createElement, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// 部品を関数として呼んで【記録を消去】の onClick を押すために、そのときだけ useState を差し替える
const hook = vi.hoisted(() => ({ direct: false, bumps: 0 }))
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const useState = (init: unknown) => (hook.direct ? [init, () => { hook.bumps++ }] : actual.useState(init))
  return { ...actual, default: { ...(actual as any).default, useState }, useState }
})

import ModelLearningSettings, {
  MODEL_LEARNING_TITLE, MODEL_LEARNING_NOTE, MODEL_LEARNING_ERASE, eraseLearnedRefusal,
} from '../src/renderer/components/ModelLearningSettings'
import { getLearningMirror, setMirrorEntry, resetLearningMirrorForTest } from '../src/renderer/learningMirror'

const M = 'example/model-a'
const OTHER = 'example/model-b'
// 端末の時間帯で日付がずれないように、正午を使う
const AT = new Date(2026, 11, 14, 12, 0, 0).getTime()
const forget = vi.fn(() => Promise.resolve())

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(AT + 60_000)
  resetLearningMirrorForTest()
  forget.mockClear()
  hook.direct = false
  hook.bumps = 0
  vi.stubGlobal('window', { electronAPI: { learning: { forget } } })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const render = () => renderToStaticMarkup(createElement(ModelLearningSettings))

/** 要素の木から button を上から順に集める。 */
function buttons(node: ReactNode, out: Array<{ onClick: () => void }> = []) {
  if (Array.isArray(node)) node.forEach(n => buttons(n, out))
  else if (isValidElement(node)) {
    const props = node.props as any
    if (node.type === 'button') out.push(props)
    buttons(props.children, out)
  }
  return out
}
const press = (index: number) => {
  hook.direct = true
  try { buttons(ModelLearningSettings())[index].onClick() } finally { hook.direct = false }
}

describe('ModelLearningSettings', () => {
  it('0件なら何も描かない（使えるの記録と、消しても変わらない記録は数えない）', () => {
    expect(render()).toBe('')
    setMirrorEntry('tool', M, true, AT)
    setMirrorEntry('vision', 'gpt-oss-120b', false, AT)
    expect(render()).toBe('')
  })

  it('見出し・1行・ボタン・説明を描く', () => {
    setMirrorEntry('tool', M, false, AT)
    setMirrorEntry('vision', OTHER, false, AT - 1000)
    const html = render()
    expect(html).toContain(MODEL_LEARNING_TITLE)
    expect(html).toContain(`${M}: ツールを使えない（12月14日）`)
    expect(html).toContain(`${OTHER}: 画像を読めない（12月14日）`)
    expect(html).toContain(MODEL_LEARNING_NOTE)
    expect(html.split(`>${MODEL_LEARNING_ERASE}</button>`).length - 1).toBe(2)
  })

  it('モデルは表示名で出る', () => {
    setMirrorEntry('tool', 'preview/Kimi-K2.7-Code', false, AT)
    expect(render()).toContain('Kimi K2.7 Code（プレビュー）: ツールを使えない')
  })

  it('文を固定する', () => {
    expect(MODEL_LEARNING_TITLE).toBe('モデルの対応の記録')
    expect(MODEL_LEARNING_NOTE).toBe('会話の途中で確認した結果です。記録を消去すると、次に使うときに確認し直します。')
    expect(MODEL_LEARNING_ERASE).toBe('記録を消去')
  })

  for (const [kind, other, label] of [['tool', 'vision', 'ツールを使えない'], ['vision', 'tool', '画像を読めない']] as const) {
    it(`押すとその1件だけが消える（${label}）`, () => {
      setMirrorEntry(kind, M, false, AT)          // いちばん新しい＝1行目
      setMirrorEntry(other, M, false, AT - 1000)
      setMirrorEntry(kind, OTHER, false, AT - 2000)
      press(0)

      const key = kind === 'tool' ? 'toolSupport' : 'visionSupport'
      const otherKey = kind === 'tool' ? 'visionSupport' : 'toolSupport'
      expect(Object.keys(getLearningMirror()[key])).toEqual([OTHER])
      expect(Object.keys(getLearningMirror()[otherKey])).toEqual([M])
      expect(forget.mock.calls).toEqual([[kind, M]])
      expect(hook.bumps).toBe(1)
      const html = render()
      expect(html).not.toContain(`${M}: ${label}`)
      expect(html).toContain(`${OTHER}: ${label}`)
    })
  }

  it('最後の1件を消すと欄ごと消える', () => {
    setMirrorEntry('tool', M, false, AT)
    press(0)
    expect(render()).toBe('')
  })

  it('モデルの名前が空なら消す口を呼ばない（名前を省くと全部消える）', () => {
    setMirrorEntry('tool', M, false, AT)
    setMirrorEntry('vision', M, false, AT)
    eraseLearnedRefusal({ kind: 'tool', model: '', at: AT })
    eraseLearnedRefusal({ kind: 'vision', model: '', at: AT })
    expect(forget).not.toHaveBeenCalled()
    expect(Object.keys(getLearningMirror().toolSupport)).toEqual([M])
    expect(Object.keys(getLearningMirror().visionSupport)).toEqual([M])
  })

  it('確認のダイアログは出さない', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/ModelLearningSettings.tsx'), 'utf-8')
    expect(src).not.toContain('useConfirm')
    expect(src).not.toContain('window.confirm(')
  })
})

describe('SettingsModal.tsx への置き方', () => {
  const MODAL = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/SettingsModal.tsx'), 'utf-8')
  it('「チャットで使うモデル」の欄のすぐ下・「既定の月間上限」の前に1つ', () => {
    expect(MODAL.split('<ModelLearningSettings />').length - 1).toBe(1)
    const at = MODAL.indexOf('<ModelLearningSettings />')
    expect(at).toBeGreaterThan(MODAL.indexOf('チャットモードの会話で使います。'))
    expect(at).toBeLessThan(MODAL.indexOf('既定の月間上限（円）'))
  })
})
