import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { planShownWith } from '../src/renderer/planShown'
import { PlanView } from '../src/renderer/components/PlanView'

// P-179: 保存場所が無く、保存場所なしで公開するときだけ、画面に見せる計画の bucket の行を「使わない」と言い直す。
const act = (kind: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ type: 'create', kind, name, stateful: kind === 'bucket', destructive: false, description: `${name} を使用（新規作成なし）`, reuse: true, ...extra })
const plan = (): any => ({ actions: [act('registry', 'koto-data-a'), act('bucket', 'koto-data-a'), act('bucket', 'other')], hasDestructive: false, hasStatefulDelete: false })
const pf = (skippedBucket?: string): any => ({ checks: [{ id: 'storage', label: 'x', status: 'warn', note: '『koto-data-a』が見つかりません。保存場所なしで公開します。', ...(skippedBucket ? { skippedBucket } : {}) }] })

describe('planShownWith', () => {
  it('当たる bucket の行だけ、その行の文と skipped に差し替わる（レジストリ・名前違いは変わらない）', () => {
    const p = plan()
    const r = planShownWith(p, pf('koto-data-a'))!
    expect(r.actions[1]).toMatchObject({ skipped: true, description: '『koto-data-a』が見つかりません。保存場所なしで公開します。' })
    expect(r.actions[0]).toBe(p.actions[0])
    expect(r.actions[2]).toBe(p.actions[2])
    expect(p.actions[1].description).toContain('使用')
  })
  it('名前が違えば同じ物を返す', () => {
    const p = plan()
    expect(planShownWith(p, pf('zzz'))).toBe(p)
  })
  it('印が無ければ同じ物を返す', () => {
    const p = plan()
    expect(planShownWith(p, pf())).toBe(p)
  })
  it('null でも投げない', () => {
    expect(planShownWith(null, pf('a'))).toBeNull()
    const p = plan()
    expect(planShownWith(p, null)).toBe(p)
    expect(planShownWith(p, undefined)).toBe(p)
    expect(planShownWith(p, {} as any)).toBe(p)
  })
})

describe('PlanView の「使わない」', () => {
  it('skipped の行は「使わない」で、「使用」とは出ない', () => {
    const r = planShownWith(plan(), pf('koto-data-a'))!
    const html = renderToStaticMarkup(createElement(PlanView, { plan: { ...r, actions: [r.actions[1]] } as any }))
    expect(html).toContain('>使わない<')
    expect(html).not.toContain('>使用<')
  })
  it('skipped の行には「データ保持」の印を出さない（skipped でない保存場所の行には出る）', () => {
    const r = planShownWith(plan(), pf('koto-data-a'))!
    const skippedHtml = renderToStaticMarkup(createElement(PlanView, { plan: { ...r, actions: [r.actions[1]] } as any }))
    expect(skippedHtml).not.toContain('データ保持')
    const keptHtml = renderToStaticMarkup(createElement(PlanView, { plan: { ...r, actions: [r.actions[2]] } as any }))
    expect(keptHtml).toContain('データ保持')
  })
})

describe('AppRunPanel の配線', () => {
  const src = fs.readFileSync('src/renderer/components/AppRunPanel.tsx', 'utf-8')
  it('確認が要るかは差し替える前の計画、確認の窓と PlanView は差し替えたもの', () => {
    expect(src).toContain('const needsConfirm = applyNeedsConfirm(r.plan)')
    expect(src).toContain("setConfirm({ kind: 'apply', plan: planShownWith(r.plan, pf) ?? r.plan })")
    expect(src).toContain('<PlanView plan={planShownWith(plan, preflight) ?? plan} />')
    expect(src).toContain('setPlan(r.plan)')
    expect(src).not.toContain('setPlan(planShownWith')
  })
})
