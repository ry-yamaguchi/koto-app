import { describe, it, expect } from 'vitest'
import { buildTeardownConfirm } from '../src/renderer/teardown/confirm'
import { runTeardownFlow } from '../src/renderer/teardown/flow'
import { dedicatedTeardownSpec, DEDICATED_TEARDOWN_WORDS, dedicatedConfirmTitleOf, dedicatedActivityLabelOf, type DedicatedTeardownRecord } from '../src/renderer/teardown/targets/dedicated'
import { sharedTeardownSpec } from '../src/renderer/teardown/targets/shared'
import { hanamiiTeardownSpec } from '../src/renderer/teardown/targets/hanamii'
import type { TeardownFacts } from '../src/renderer/teardown/types'
import type { ConfirmOptions } from '../src/renderer/useConfirm'

// ── P-151: 専有型の確認の見出し。実際に消すのが保存場所だけの回（資源の ID が無く、印だけが残った回）は「保存場所を削除します」──────
// 確認の文は3つの入口（【公開】の手順6・📡 の 🗑）が runTeardownFlow → buildTeardownConfirm で作る。プロジェクトの削除の窓は専有型を止める側（確認を出さない）。

const CLUSTER_TITLE = '専有型クラスタを削除します'
const STORAGE_TITLE = '保存場所を削除します'
const NAMED = [{ bucket: 'koto-data-a', prefix: 'myapp/', shared: false }]
const facts = (record: DedicatedTeardownRecord, over: Partial<TeardownFacts<DedicatedTeardownRecord>> = {}): TeardownFacts<DedicatedTeardownRecord> => ({
  projectName: 'myapp', record, placements: NAMED, placementsUnreadable: false, placementsUnreadableCause: null,
  otherTargets: [], otherTargetsUnreadable: false, waitNote: null, ...over,
})

describe('P-151 専有型の確認の見出し', () => {
  it.each([
    ['印だけ（資源の ID が無い）', { storageLeftoverBucket: 'koto-data-a' }, STORAGE_TITLE],
    ['印だけ（複数形のみ・単数も同じ回に書かれる形）', { storageLeftoverBucket: 'a', storageLeftoverBuckets: ['a', 'b'] }, STORAGE_TITLE],
    ['クラスタの ID だけ', { clusterID: 'c1' }, CLUSTER_TITLE],
    ['アプリの ID だけ', { applicationID: 'a1' }, CLUSTER_TITLE],
    ['ロードバランサの ID だけ', { loadBalancerID: 'lb1' }, CLUSTER_TITLE],
    ['ASG の ID だけ', { asgID: 'asg1' }, CLUSTER_TITLE],
    ['資源の ID と印の両方', { clusterID: 'c1', storageLeftoverBucket: 'koto-data-a' }, CLUSTER_TITLE],
    ['何も無い（幽霊の行。実際は確認の前に流れが止める）', {}, CLUSTER_TITLE],
  ] as const)('★★★ %s → 「%s」', (_n, record, title) => {
    const c = buildTeardownConfirm(dedicatedTeardownSpec, facts(record as DedicatedTeardownRecord))
    expect(c.title).toBe(title)
    expect(c.confirmLabel).toBe('削除する')
    expect(c.danger).toBe(true)
  })

  // 見出しが「保存場所を削除します」なのに本文が「削除は行われません」と言う食い違いを作らない（確認の窓の中で正反対のことを言わない）。
  it.each([
    ['設定を読めない（settings）', { placements: [], placementsUnreadable: true, placementsUnreadableCause: 'settings' as const }],
    ['問い合わせられなかった（call）', { placements: [], placementsUnreadable: true, placementsUnreadableCause: 'call' as const }],
    ['名前のある保存場所が0件', { placements: [] }],
    ['保存場所が全部「残す」', { placements: [{ bucket: 'koto-data-a', prefix: 'myapp/', shared: true, keep: { risk: 'twin', folders: ['b'] } } as never] }],
  ])('★★★ 保存場所だけの記録でも、消す保存場所が無い回（%s）は「保存場所を削除します」と言わない', (_n, over) => {
    const c = buildTeardownConfirm(dedicatedTeardownSpec, facts({ storageLeftoverBucket: 'koto-data-a' }, over as never))
    expect(c.title).not.toBe(STORAGE_TITLE)
  })

  it('★★★ 確認を出す流れが、見出しに使う（保存場所だけの回 → 保存場所、資源のある回 → クラスタ）', async () => {
    const opened: string[] = []
    const deps = (record: DedicatedTeardownRecord) => ({
      loadFacts: async () => facts(record),
      confirm: async (o: ConfirmOptions) => { opened.push(o.title); return false },
      loadAuth: async () => ({ token: 't', secret: 's' }), invoke: async () => ({ ok: true }) as never,
      beginActivity: () => () => {}, keyMissingMessage: '',
    })
    await runTeardownFlow('/p', dedicatedTeardownSpec, deps({ storageLeftoverBucket: 'koto-data-a' }))
    await runTeardownFlow('/p', dedicatedTeardownSpec, deps({ clusterID: 'c1' }))
    await runTeardownFlow('/p', dedicatedTeardownSpec, deps({ clusterID: 'c1', storageLeftoverBucket: 'koto-data-a' }))
    expect(opened).toEqual([STORAGE_TITLE, CLUSTER_TITLE, CLUSTER_TITLE])
    expect(DEDICATED_TEARDOWN_WORDS.confirmTitle).toBe(CLUSTER_TITLE)
  })

  // 窓を閉じる警告に出る名前（beginActivity に渡す文字列）。保存場所だけを消す回は「保存場所の削除」、ほかは今まで通り「専有型クラスタの削除」。
  it('★★★ 窓を閉じる警告の名前も、流れが同じ判断で選ぶ（保存場所だけの回 → 保存場所の削除、それ以外 → 専有型クラスタの削除）', async () => {
    const run = async (record: DedicatedTeardownRecord, over: Partial<TeardownFacts<DedicatedTeardownRecord>> = {}) => {
      const labels: string[] = []
      await runTeardownFlow('/p', dedicatedTeardownSpec, {
        loadFacts: async () => facts(record, over),
        confirm: async () => true,
        loadAuth: async () => ({ token: 't', secret: 's' }), invoke: async () => ({ ok: true }) as never,
        beginActivity: (label: string) => { labels.push(label); return () => {} }, keyMissingMessage: '',
      })
      return labels
    }
    const NAMED = { placements: [{ bucket: 'koto-data-a', prefix: 'myapp/', shared: true }] }
    expect(await run({ storageLeftoverBucket: 'koto-data-a' }, NAMED)).toEqual(['保存場所の削除'])
    expect(await run({ clusterID: 'c1' })).toEqual(['専有型クラスタの削除'])
    expect(await run({ clusterID: 'c1', storageLeftoverBucket: 'koto-data-a' })).toEqual(['専有型クラスタの削除'])
    // 消す保存場所が無い回（設定を読めない）は、確認の前に断る（P-156）ので、活動レジストリにも載らない
    expect(await run({ storageLeftoverBucket: 'koto-data-a' }, { placements: [], placementsUnreadable: true, placementsUnreadableCause: 'settings' })).toEqual([])
    // 資源の ID がある回は、設定を読めなくても確認へ進む（計算資源は消せる）
    expect(await run({ clusterID: 'c1', storageLeftoverBucket: 'koto-data-a' }, { placements: [], placementsUnreadable: true, placementsUnreadableCause: 'settings' })).toEqual(['専有型クラスタの削除'])
    expect(DEDICATED_TEARDOWN_WORDS.activityLabel).toBe('専有型クラスタの削除')
  })

  // 全部「残す」＋記録に鍵がある回（keptNothing の門を通らず確認が出る）。確認は「保存場所は残ります」・「続ける」と言うので、窓を閉じる警告の名前も「削除」と言わない
  it('★★★ 全部「残す」で記録に鍵がある回は、確認の見出しも窓を閉じる警告の名前も、何も消さない側にそろう', async () => {
    const KEPT = [{ bucket: 'koto-data-a', prefix: 'myapp/', shared: true, keep: { risk: 'twin', folders: ['b'] } } as never]
    const record: DedicatedTeardownRecord = { storageLeftoverBucket: 'koto-data-a', storagePermissionId: 'perm1' }
    const titles: string[] = []; const labels: string[] = []
    const out = await runTeardownFlow('/p', dedicatedTeardownSpec, {
      loadFacts: async () => facts(record, { placements: KEPT }),
      confirm: async (o: ConfirmOptions) => { titles.push(o.title); return true },
      loadAuth: async () => ({ token: 't', secret: 's' }), invoke: async () => ({ ok: true }) as never,
      beginActivity: (label: string) => { labels.push(label); return () => {} }, keyMissingMessage: '',
    })
    expect(out.cancelled).toBe(false)
    expect(titles).toEqual(['保存場所は残ります'])
    expect(labels).toEqual(['保存場所の処理'])
    expect(labels[0]).not.toContain('削除')
  })

  it('★★★ 見出しと窓を閉じる警告の名前は、同じ回で必ずそろう（片方だけ保存場所、にならない）', () => {
    const cases: Array<[DedicatedTeardownRecord, TeardownFacts<DedicatedTeardownRecord>['placements'], boolean]> = [
      [{ storageLeftoverBucket: 'a' }, NAMED, true], [{ storageLeftoverBucket: 'a' }, [], false], [{ clusterID: 'c' }, NAMED, false], [{}, NAMED, false],
    ]
    for (const [r, pl, only] of cases) {
      expect(dedicatedConfirmTitleOf(r, pl) !== null).toBe(only)
      expect(dedicatedActivityLabelOf(r, pl) !== null).toBe(only)
    }
  })

  // 共用型・HANAMII の仕様書は口を持たない（影響しない）
  it('共用型・HANAMII の仕様書は activityLabelOf を持たない', () => {
    expect(sharedTeardownSpec.activityLabelOf).toBeUndefined()
    expect(hanamiiTeardownSpec.activityLabelOf).toBeUndefined()
  })
})
