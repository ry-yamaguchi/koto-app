import { describe, it, expect } from 'vitest'
import { buildTeardownConfirm } from '../src/renderer/teardown/confirm'
import { dedicatedTeardownSpec, type DedicatedTeardownRecord } from '../src/renderer/teardown/targets/dedicated'
import type { TeardownFacts } from '../src/renderer/teardown/types'

// 確認の費用の行（costLine）と、残す保存場所の月額。
//  ・消す保存場所だけ: 費用の行が「保存場所の課金は、ほかに使うプロジェクトが無いときだけ止まります。」
//  ・消す＋残す が混じる: 費用の行は消す側だけを言うので、残す側の月額が続くことは 💾 の「残ります（月額が続きます）」が言う（keptAlongsideRemoved）
//  ・残すだけ: 費用の行が「保存場所は残るため、月額は続きます。」（💾 に括弧を付けない。同じことを2回言わない）
// この3つのどれでも、残す保存場所の月額が続くことを、ちょうど1回言う。

const REMOVED = { bucket: 'koto-data-a', prefix: 'myapp/', shared: false }
const KEPT = { bucket: 'koto-data-b', prefix: 'myapp/', shared: true, keep: { risk: 'twin', folders: ['b'] } }
const facts = <R,>(record: R, placements: unknown[]): TeardownFacts<R> => ({
  projectName: 'myapp', record, placements: placements as never, placementsUnreadable: false, placementsUnreadableCause: null,
  otherTargets: [], otherTargetsUnreadable: false, waitNote: null,
})
const count = (s: string, sub: string) => s.split(sub).length - 1

describe('確認: 残す保存場所の月額が続くことを、どの組み合わせでもちょうど1回言う', () => {
  const cases: Array<[string, unknown[]]> = [
    ['消す＋残す（混じる）', [REMOVED, KEPT]],
    ['残すだけ', [KEPT]],
  ]
  it.each(cases)('専有型・%s', (_n, placements) => {
    const body = buildTeardownConfirm(dedicatedTeardownSpec, facts({ clusterID: 'c1' } as DedicatedTeardownRecord, placements)).body
    expect(body).toContain('koto-data-b')
    expect(count(body, '月額が続きます') + count(body, '月額は続きます')).toBe(1)
  })
  it('混じる回は、残す側の 💾 の括弧が言う（費用の行は消す側だけを言う）', () => {
    const body = buildTeardownConfirm(dedicatedTeardownSpec, facts({ clusterID: 'c1' } as DedicatedTeardownRecord, [REMOVED, KEPT])).body
    expect(body).toContain('保存場所『koto-data-b』とデータは残ります（月額が続きます）')
    expect(body).toContain('保存場所の課金は、ほかに使うプロジェクトが無いときだけ止まります。')
  })
  it('残すだけの回は、費用の行が言う（💾 に括弧を付けない）', () => {
    const body = buildTeardownConfirm(dedicatedTeardownSpec, facts({ clusterID: 'c1' } as DedicatedTeardownRecord, [KEPT])).body
    expect(body).toContain('保存場所は残るため、月額は続きます。')
    expect(body).not.toContain('残ります（月額が続きます）')
  })
})
