import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PlanView } from '../src/renderer/components/PlanView'

// D-3（2026-12-03）: 計画の一覧。借りるレジストリの行は頭の印が「使用」、新しく作る registry は「作成」。
const row = (extra: Record<string, unknown>) => ({
  type: 'create', kind: 'registry', name: 'myapp', stateful: false, destructive: false, description: 'd', ...extra,
})
const html = (actions: any[]) => renderToStaticMarkup(createElement(PlanView, { plan: { actions, hasDestructive: false, hasStatefulDelete: false } as any }))

describe('PlanView の registry の行', () => {
  it('reuse の行は「使用」で、「作成」とは出ない', () => {
    const h = html([row({ name: 'r641reg-1203', reuse: true })])
    expect(h).toContain('>使用<')
    expect(h).not.toContain('>作成<')
    expect(h).toContain('r641reg-1203')
    expect(h).toContain('レジストリ')
  })
  it('reuse の無い registry の create は「作成」', () => {
    const h = html([row({})])
    expect(h).toContain('>作成<')
    expect(h).not.toContain('>使用<')
  })
})
