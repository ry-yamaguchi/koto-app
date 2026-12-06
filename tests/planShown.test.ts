import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { planShownWith } from '../src/renderer/planShown'
import { computePlan } from '../src/main/cloud/planner'
import { defaultSpec } from '../src/main/cloud/spec'
import { emptyState } from '../src/main/cloud/state'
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

// P-183: 保存場所が使えず止まる回は、その行に blocked を付け、PlanView が「使えません」と出す。
const pfB = (blockedBucket?: string): any => ({ checks: [{ id: 'storage', label: 'x', status: 'ng', note: '『koto-data-a』が見つかりません。選び直してください。', ...(blockedBucket ? { blockedBucket } : {}) }] })
const realPlans = () => {
  const spec = defaultSpec({ name: 'myapp', hasDockerfile: false })
  spec.persistence = { objectStorage: [{ bucket: 'koto-data-a', prefix: 'projects/myapp/', shared: true, consentedAt: '2026-08-14T00:00:00.000Z' }] }
  const st = emptyState('myapp', 'sakura-apprun')
  const create = computePlan(spec, st)
  st.resources.push({ kind: 'bucket', id: 'koto-data-a', stateful: true, key: 'bucket:koto-data-a', prefix: 'projects/myapp/' })
  const noop = computePlan(spec, st)
  return { create, noop }
}
const html = (a: any) => renderToStaticMarkup(createElement(PlanView, { plan: { actions: [a], hasDestructive: false, hasStatefulDelete: false } as any }))

describe('P-183 planShownWith の blocked', () => {
  it('create の行にも noop の行にも blocked:true が付く。ほかの行は同じ物・元の計画は変わらない', () => {
    const { create, noop } = realPlans()
    for (const p of [create, noop]) {
      const before = JSON.stringify(p)
      const r = planShownWith(p, pfB('koto-data-a'))!
      const i = p.actions.findIndex(a => a.kind === 'bucket')
      expect(r.actions[i]).toMatchObject({ blocked: true, description: p.actions[i].description })
      expect(r.actions[i]).not.toHaveProperty('skipped')
      r.actions.forEach((a, j) => { if (j !== i) expect(a).toBe(p.actions[j]) })
      expect(JSON.stringify(p)).toBe(before)
      expect(p.actions[i]).not.toHaveProperty('blocked')
    }
    expect(noop.actions.find(a => a.kind === 'bucket')!.type).toBe('noop')
    expect(create.actions.find(a => a.kind === 'bucket')!.type).toBe('create')
  })
  it('名前違いは同じ物。skipped の回は今までどおり（blocked は付かない）', () => {
    const p = plan()
    expect(planShownWith(p, pfB('zzz'))).toBe(p)
    const r = planShownWith(p, pf('koto-data-a'))!
    expect(r.actions[1]).toMatchObject({ skipped: true })
    expect(r.actions[1]).not.toHaveProperty('blocked')
  })
})

describe('P-183 PlanView の「使えません」と skipped の noop', () => {
  const shown = (kind: 'create' | 'noop', pfx: any) => {
    const p = realPlans()[kind]
    const r = planShownWith(p, pfx)!
    return html(r.actions.find(a => a.kind === 'bucket'))
  }
  it.each(['create', 'noop'] as const)('blocked の %s 行: 「使えません」・黄色・「データ保持」「使用」「変更なし」「作成」・説明の文・opacity-60 が出ない', kind => {
    const h = shown(kind, pfB('koto-data-a'))
    expect(h).toContain('>使えません<')
    expect(h).toContain('text-brand-yellow')
    expect(h).toContain('bg-brand-yellow')
    for (const w of ['データ保持', '>使用<', '変更なし', '>作成<', '新規作成なし', 'opacity-60', '<p']) expect(h).not.toContain(w)
  })
  it('skipped の noop 行: 「使わない」と事前チェックの文が出て、opacity-60 は付かない。create の skipped も説明が出る', () => {
    const h = shown('noop', pf('koto-data-a'))
    expect(h).toContain('>使わない<')
    expect(h).toContain('保存場所なしで公開します。')
    expect(h).not.toContain('opacity-60')
    expect(shown('create', pf('koto-data-a'))).toContain('保存場所なしで公開します。')
  })
  it('blocked でも skipped でもない行は今までどおり（create は「使用」＋説明、noop は薄く説明なし）', () => {
    const { create, noop } = realPlans()
    const c = html(create.actions.find(a => a.kind === 'bucket'))
    expect(c).toContain('>使用<')
    expect(c).toContain('新規作成なし')
    expect(c).toContain('データ保持')
    const n = html(noop.actions.find(a => a.kind === 'bucket'))
    expect(n).toContain('opacity-60')
    expect(n).toContain('変更なし')
    expect(n).not.toContain('<p')
  })
})
