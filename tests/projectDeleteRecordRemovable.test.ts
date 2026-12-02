import { describe, it, expect } from 'vitest'
import { planProjectDeleteTeardown, projectDeleteBlockNote, type ProjectDeleteFacts } from '../src/renderer/teardown/projectDeletePlan'

// 専有型の保存場所の印だけが残る回で、プロジェクトの削除の止めの文が「手順6で記録を外せます」と案内してよいか（P-156）。
// 案内してよいのは、保存場所の設定を読めて（placementsRead）、名前のある保存場所が0件の回だけ（読めない回は手順6が断るので、無い導線になる）。

const facts = (over: Partial<ProjectDeleteFacts> = {}): ProjectDeleteFacts =>
  ({ targets: [], unreadable: false, unconfirmed: false, dedicated: null, placements: [], placementsRead: true, running: null, sharedLeftover: null, sharedRegistry: null, twins: null, ...over })

describe('プロジェクトの削除の止め: 「記録を外せます」の案内は、設定を読めて0件の回だけ', () => {
  it('★★★ 保存場所の設定を読めなかった回（placementsRead が false・無い）は、placements が [] でも「記録を外せます」と案内しない（手順6は断るので、無い導線になる）', () => {
    const rec = { dedicated: { storageLeftoverBucket: 'b' } }
    for (const over of [{ placementsRead: false }, { placementsRead: undefined }]) {
      const block = planProjectDeleteTeardown(facts({ ...rec, ...over })).block as any
      expect(block.reason).toBe('dedicated-storage-leftover')
      expect('recordRemovable' in block).toBe(false)
      expect(projectDeleteBlockNote(block)).not.toContain('記録を消去すると、プロジェクトを削除できます')
    }
    // 読めて0件の回だけ案内する
    const readOk = planProjectDeleteTeardown(facts({ ...rec, placementsRead: true })).block as any
    expect(readOk.recordRemovable).toBe(true)
    expect(projectDeleteBlockNote(readOk)).toContain('「すべて削除する」で記録を消去すると、プロジェクトを削除できます。')
    // 名前のある保存場所が1件でもある回は案内しない
    const named = planProjectDeleteTeardown(facts({ ...rec, placementsRead: true, placements: [{ bucket: 'other', prefix: 'p', shared: false }] })).block as any
    expect('recordRemovable' in named).toBe(false)
  })
})
