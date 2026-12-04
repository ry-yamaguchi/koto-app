import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { applyNeedsConfirm } from '../src/renderer/applyConfirm'

// G-6: 共用型の【公開】の確認の窓は「増える・消える」ときだけ。公開は保存場所を作らないので、
// 保存場所の create（reuse）だけの計画では確認を出さない。

const act = (type: string, kind: string, reuse?: true) => ({ type, kind, ...(reuse ? { reuse } : {}) })

describe('applyNeedsConfirm', () => {
  it('★ 保存場所の create（reuse）と更新だけ → 確認を出さない', () => {
    expect(applyNeedsConfirm({ hasDestructive: false, actions: [act('create', 'bucket', true), act('update', 'apprun-app')] })).toBe(false)
  })
  it('アプリを新しく作る → 確認を出す', () => {
    expect(applyNeedsConfirm({ hasDestructive: false, actions: [act('create', 'bucket', true), act('create', 'apprun-app')] })).toBe(true)
  })
  it('★ reuse の印が無い保存場所の create → 確認を出す（印が無ければ作りうるものとして数える）', () => {
    expect(applyNeedsConfirm({ hasDestructive: false, actions: [act('create', 'bucket')] })).toBe(true)
  })
  it('レジストリの create は reuse でも数える（今までどおり）', () => {
    expect(applyNeedsConfirm({ hasDestructive: false, actions: [act('create', 'registry', true)] })).toBe(true)
  })
  it('削除がある → 確認を出す', () => {
    expect(applyNeedsConfirm({ hasDestructive: false, actions: [act('delete', 'bucket')] })).toBe(true)
  })
  it('hasDestructive → 確認を出す', () => {
    expect(applyNeedsConfirm({ hasDestructive: true, actions: [act('update', 'apprun-app')] })).toBe(true)
  })
  it('更新だけ → 確認を出さない', () => {
    expect(applyNeedsConfirm({ hasDestructive: false, actions: [act('update', 'apprun-app'), act('noop', 'bucket')] })).toBe(false)
  })
})

describe('配線: AppRunPanel の startApply は applyNeedsConfirm を呼ぶ', () => {
  const panel = fs.readFileSync(path.join(__dirname, '../src/renderer/components/AppRunPanel.tsx'), 'utf-8')
  it('呼び出しの形ごと見る・直す前の書き方は残っていない', () => {
    expect(panel).toContain('const needsConfirm = applyNeedsConfirm(r.plan)')
    expect(panel).not.toContain("r.plan.actions.some(a => a.type === 'create' || a.type === 'delete')")
    expect(panel).not.toContain("(a.type === 'create' && !(a.kind === 'bucket' && a.reuse))")
  })
})
