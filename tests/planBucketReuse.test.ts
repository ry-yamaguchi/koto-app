import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { computePlan } from '../src/main/cloud/planner'
import { defaultSpec } from '../src/main/cloud/spec'
import { emptyState } from '../src/main/cloud/state'
import { PlanView } from '../src/renderer/components/PlanView'

// G-6: 公開は保存場所を作らない。計画の bucket の create は「使用（新規作成なし）」で、reuse が付く（PlanView は「使用」と出す）。
describe('計画の保存場所の行', () => {
  const spec = defaultSpec({ name: 'myapp', hasDockerfile: false })
  spec.persistence = { objectStorage: [{ bucket: 'koto-data-x', prefix: 'projects/myapp/', shared: true, consentedAt: '2026-08-14T00:00:00.000Z' }] }
  const plan = computePlan(spec, emptyState('myapp', 'sakura-apprun'))
  const create = plan.actions.find(a => a.kind === 'bucket' && a.type === 'create')!

  it('description と reuse', () => {
    expect(create.description).toBe('保存場所『koto-data-x』を使用（新規作成なし）')
    expect(create.reuse).toBe(true)
  })
  it('PlanView は「使用」と出し、「作成」とは出さない（アプリの行の「作成」とは別）', () => {
    const html = renderToStaticMarkup(createElement(PlanView, { plan: { actions: [create], hasDestructive: false, hasStatefulDelete: false } as any }))
    expect(html).toContain('>使用<')
    expect(html).not.toContain('>作成<')
    expect(html).toContain('保存場所')
  })
  it('削除・更新の文は変えない', () => {
    const st = emptyState('myapp', 'sakura-apprun')
    st.resources.push({ kind: 'bucket', id: 'koto-data-x', stateful: true, key: 'bucket:koto-data-x', prefix: 'projects/myapp/' })
    const p = computePlan(spec, st)
    const noop = p.actions.find(a => a.kind === 'bucket')!
    expect(noop.reuse).toBeUndefined()
  })
})

describe('配線（渡し忘れを止める）', () => {
  it('公開の applyForProject に missingBucketVerdict を渡している', () => {
    const cloud = readFileSync('src/main/ipc/cloud.ts', 'utf-8')
    expect(cloud).toMatch(/projectDir,\n\s+missingBucketVerdict,\n\s+\.\.\.\(storage \? \{ storage \} : \{\}\)/)
    expect(cloud).toContain("import { preflightStorageRow } from '../cloud/preflightStorageRow'")
  })
  it('apply.ts は保存場所を作る口を持たない', () => {
    const apply = readFileSync('src/main/cloud/apply.ts', 'utf-8')
    expect(apply).not.toMatch(/\.ensureBucket\(|\.createBucket\(/)
    expect(apply).not.toMatch(/^\s+ensureBucket\(/m)
  })
})
