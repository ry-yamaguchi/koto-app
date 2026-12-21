import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import CreationAiField from '../src/renderer/components/CreationAiField'

// 新規作成の AI の欄の振る舞い。ボタンの出方・busy・押したときの chooseBrain。
const props = (o: Record<string, unknown> = {}) => ({
  apiKey: 'a', claudeKey: 'c', brain: 'sakura' as const,
  chooseBrain: vi.fn(), models: [{ id: 'm1', label: 'M1' }], value: 'm1', onChange: vi.fn(), busy: false, ...o,
})

// 関数コンポーネントが返す要素を辿り、type が 'button' のものを集める（ModelSelect は呼ばない）
function buttons(node: unknown, out: { props: any }[] = []): { props: any }[] {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) { node.forEach(n => buttons(n, out)); return out }
  const el = node as { type?: unknown; props?: { children?: unknown } }
  if (el.type === 'button') out.push(el as { props: any })
  if (el.props && typeof el.type === 'string') buttons(el.props.children, out)
  return out
}
const text = (n: unknown): string => (typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : n && typeof n === 'object' ? text((n as any).props?.children) : '')

describe('CreationAiField', () => {
  it('両方のキーがあるとき、ボタンが「さくらのAI Engine」「Claude」の順に2つ', () => {
    const html = renderToStaticMarkup(React.createElement(CreationAiField, props()))
    const labels = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map(m => m[1])
    expect(labels).toEqual(['さくらのAI Engine', 'Claude'])
    expect(html).not.toContain('disabled=""')
  })
  it('busy=true で両方のボタンが disabled', () => {
    const html = renderToStaticMarkup(React.createElement(CreationAiField, props({ busy: true })))
    expect((html.match(/<button[^>]*disabled=""/g) ?? []).length).toBe(2)
  })
  it('キーが片方だけならボタンは無く、名前が出る', () => {
    const a = renderToStaticMarkup(React.createElement(CreationAiField, props({ claudeKey: '', brain: 'sakura' })))
    expect(a).not.toMatch(/<button[^>]*>(さくらのAI Engine|Claude)<\/button>/)
    expect(a).toContain('さくらのAI Engine')
    const b = renderToStaticMarkup(React.createElement(CreationAiField, props({ apiKey: '', brain: 'claude' })))
    expect(b).not.toMatch(/<button[^>]*>(さくらのAI Engine|Claude)<\/button>/)
    expect(b).toContain('Claude')
  })
  it('ボタンを押すと chooseBrain が sakura・claude の順に呼ばれる', () => {
    const p = props()
    const bs = buttons(CreationAiField(p))
    expect(bs.map(b => text(b.props.children))).toEqual(['さくらのAI Engine', 'Claude'])
    bs.forEach(b => b.props.onClick())
    expect(p.chooseBrain.mock.calls).toEqual([['sakura'], ['claude']])
  })
})
