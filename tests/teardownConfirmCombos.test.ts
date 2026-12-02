import { describe, it, expect } from 'vitest'
import { buildTeardownConfirm, buildTeardownConfirmBody } from '../src/renderer/teardown/confirm'
import { sharedTeardownSpec, type SharedTeardownRecord } from '../src/renderer/teardown/targets/shared'
import { hanamiiTeardownSpec, type HanamiiTeardownRecord } from '../src/renderer/teardown/targets/hanamii'
import { dedicatedTeardownSpec } from '../src/renderer/teardown/targets/dedicated'
import type { TeardownFacts, TeardownPlacement } from '../src/renderer/teardown/types'
import { urlChangesOnTeardownNotice } from '../src/shared/cloudCost'

// 確認の最後の段落（「元に戻せません。」＋課金の文）を、作り手の組み立てを全部の組み合わせで見て固定する（2026-12-02）。
// どの回も、1〜2文で通じる。主語を取り違えない（「保存場所は、ほかに使うプロジェクトが無いときだけ止まります」は、保存場所そのものが止まると読める）。
// お金（課金が止まる・続く）と元に戻せないことは、どの組み合わせでも落とさない。

const TWIN = { risk: 'twin' as const, folders: ['x'] }
const GONE: TeardownPlacement = { bucket: 'koto-a', prefix: 'projects/p/', shared: false }
const GONE2: TeardownPlacement = { bucket: 'koto-b', prefix: 'projects/p/', shared: true }
const KEPT: TeardownPlacement = { bucket: 'koto-k', prefix: 'projects/p/', shared: true, keep: TWIN }

const STORAGE_STOPS = '保存場所の課金は、ほかに使うプロジェクトが無いときだけ止まります。'
const STORAGE_KEPT = '保存場所は残るため、月額は続きます。'
const sentences = (s: string) => s.split('。').filter(x => x.trim() !== '').length
const lastParagraph = (body: string) => body.split('\n\n').filter(Boolean).pop() ?? ''

const VERBS = ['破棄', '削除'] as const
const TARGETS: string[][] = [[], ['AppRun アプリ『a』'], ['アプリ『a』', 'ロードバランサ『lb』', 'クラスタ『c』']]
const PLACEMENTS: Array<[string, TeardownPlacement[]]> = [['無し', []], ['消す1件', [GONE]], ['消す2件', [GONE, GONE2]], ['残す1件', [KEPT]], ['消す+残す', [GONE, KEPT]]]
const LEFTOVER = [undefined, '残っている保存場所を削除します。'] as const

describe('確認の最後の段落: 全部の組み合わせ', () => {
  const cases: Array<{ id: string; opts: Parameters<typeof buildTeardownConfirmBody>[0] }> = []
  for (const verb of VERBS) for (const targets of TARGETS) for (const [pn, placements] of PLACEMENTS)
    for (const claims of [true, false]) for (const irreversibleNote of ['always', 'storage-only'] as const) for (const leftoverNote of LEFTOVER)
      cases.push({
        id: `${verb}・対象${targets.length}・保存場所${pn}・課金${claims ? '言う' : '言わない'}・${irreversibleNote}・${leftoverNote ? '残り' : '通常'}`,
        opts: { verb, targets, placements, dataNote: 'N', claimsComputeBillingStops: claims, irreversibleNote, ...(leftoverNote ? { leftoverNote } : {}) },
      })

  it(`全部で ${cases.length} 通り。どれも、最後の段落が1〜2文・主語が正しい・お金と元に戻せないことを落とさない`, () => {
    expect(cases.length).toBeGreaterThan(100)
    let checkedCost = 0
    for (const { id, opts } of cases) {
      const body = buildTeardownConfirmBody(opts)
      const last = lastParagraph(body)
      expect(last, id).not.toContain('保存場所は、ほかに使う')
      // 0.6.41: 「破棄すると、」「削除すると、」は付けない（課金の文は主語から始まり、「元に戻せません。」にそのまま続く）
      expect(last, id).not.toMatch(/(?:破棄|削除)すると、/)
      const removing = (opts.placements ?? []).filter(p => p && !p.keep).length
      const keptOnly = removing === 0 && (opts.placements ?? []).some(p => p && p.keep)
      const kinds = opts.leftoverNote ? [] : opts.targets.map(t => t.split('『')[0])
      const computeStops = opts.claimsComputeBillingStops && kinds.length > 0
      if (!removing && !keptOnly && !computeStops) {
        // 課金の文が1つも無い回: 最後の段落は課金の話をしない
        expect(last, id).not.toContain('止まり')
        continue
      }
      checkedCost++
      // 最後の段落は課金の文を含み、1〜2文
      expect(last, id).toMatch(/課金|月額/)
      expect(sentences(last), `${id}\n${last}`).toBeGreaterThanOrEqual(1)
      expect(sentences(last), `${id}\n${last}`).toBeLessThanOrEqual(2)
      if (removing) expect(last, id).toContain(STORAGE_STOPS)
      else if (keptOnly) expect(last, id).toContain(STORAGE_KEPT)
      if (computeStops) for (const k of new Set(kinds)) expect(last, id).toContain(k)
      if (computeStops) expect(last, id).toMatch(/の課金は止まり(?:、|ます。)/)
      // 元に戻せないこと: 消す保存場所があるときは、必ず言う
      if (removing) expect(last, id).toMatch(/元に戻せません。/)
      // 課金の文は、公開先の課金と保存場所の課金で、同じ語（止まります）を言うだけ。「保存場所は止まる」とは言わない
      expect(last, id).not.toMatch(/保存場所は(?:、[^。]*)?止まります/)
    }
    expect(checkedCost).toBeGreaterThan(50)
  })

  it('代表の文（書き下す）', () => {
    const b = (o: Partial<Parameters<typeof buildTeardownConfirmBody>[0]>) => lastParagraph(buildTeardownConfirmBody({
      verb: '破棄', targets: ['アプリ『a』'], placements: [GONE], dataNote: 'N', claimsComputeBillingStops: true, irreversibleNote: 'always', ...o,
    }))
    expect(b({})).toBe(`元に戻せません。アプリの課金は止まり、${STORAGE_STOPS}`)
    expect(b({ claimsComputeBillingStops: false })).toBe(`元に戻せません。${STORAGE_STOPS}`)
    expect(b({ irreversibleNote: 'storage-only', claimsComputeBillingStops: false })).toBe(`保存場所のデータは元に戻せません。${STORAGE_STOPS}`)
    expect(b({ placements: [KEPT] })).toBe(`元に戻せません。アプリの課金は止まり、${STORAGE_KEPT}`)
    // 何も消さない回（残す保存場所だけ）は、元に戻せないとは言わない
    expect(b({ targets: [], placements: [KEPT], claimsComputeBillingStops: false })).toBe(STORAGE_KEPT)
  })
})

// 0.6.41 同じことを2回言わない: 消える保存場所の名前は、どの組み合わせでも必ず1回は出る（先頭の段落が全部挙げる回は、💾 の段落から「…のデータも削除します。」を外す）
describe('消える保存場所の名前は、どの組み合わせでも必ず1回は出る（2回目は出さない）', () => {
  const NOTE = (names: string) => `保存場所${names}のデータも削除します。ほかのプロジェクトのデータと自分で置いたファイルは残します。残るものが無ければ、保存場所も削除します。`
  const count = (s: string, sub: string) => s.split(sub).length - 1
  const SETS: Array<[string, TeardownPlacement[]]> = [['消す1件', [GONE]], ['消す2件', [GONE, GONE2]], ['消す+残す', [GONE, KEPT]], ['消す2件+残す', [GONE, GONE2, KEPT]]]
  for (const verb of VERBS) for (const targets of TARGETS) for (const [pn, placements] of SETS) for (const leftoverNote of LEFTOVER) {
    it(`${verb}・対象${targets.length}・${pn}・${leftoverNote ? '残り' : '通常'}`, () => {
      const removed = placements.filter(p => !p.keep)
      const names = removed.map(p => `『${p.bucket}』`).join('')
      const kept = placements.some(p => p.keep)
      const dataNote = NOTE(names) + (kept ? '『koto-k』は残ります。' : '')
      const body = buildTeardownConfirmBody({ verb, targets, placements, dataNote, claimsComputeBillingStops: true, irreversibleNote: 'always', ...(leftoverNote ? { leftoverNote } : {}) })
      for (const p of removed) {
        const n = count(body, `『${p.bucket}』`)
        expect(n, `${p.bucket} が0回（名前が出ていない）\n${body}`).toBeGreaterThanOrEqual(1)
        // 先頭の段落が全部挙げる回（残り・残す保存場所の混じる回でない）は、ちょうど1回
        if (!leftoverNote && !kept) expect(n, `${p.bucket} が2回以上\n${body}`).toBe(1)
      }
      // 名前を挙げない回（残り・残す保存場所が混じる回）は、💾 の文を今のまま言う
      if (leftoverNote || kept) expect(body).toContain(`保存場所${names}のデータも削除します。`)
      else expect(body).not.toContain('のデータも削除します')
      // 消すデータを残す側の文に取り違えない: 💾 の段落の残りの文は落とさない
      expect(body).toContain('ほかのプロジェクトのデータと自分で置いたファイルは残します。')
    })
  }
})

// 3つの公開先（共用型・HANAMII・専有型）の確認を通した形でも、同じことを見る
const facts = <R>(record: R, placements: TeardownPlacement[]): TeardownFacts<R> => ({
  projectName: 'p', record, placements, placementsUnreadable: false, placementsUnreadableCause: null,
  otherTargets: [], otherTargetsUnreadable: false, waitNote: null,
})
const hanamiiRec: HanamiiTeardownRecord = { projectId: 'p1', name: 'p', tokenId: null, storageLeftoverBuckets: null }
const sharedRec = (o: Partial<SharedTeardownRecord> = {}): SharedTeardownRecord =>
  ({ appNames: [], registryName: null, registryOrigin: 'owned', registryUsers: [], placements: [], stateOnlyBuckets: [], keyRecorded: true, ...o })
const dedicatedRec = { applicationID: 'app-1', applicationName: 'myapp', loadBalancerID: 'lb-1', asgID: 'asg-1', clusterID: 'cl-1' } as never
const REC = (p: TeardownPlacement) => ({ bucket: p.bucket, prefix: p.prefix, shared: p.shared })

describe('3つの公開先の確認: 最後の段落と、🔗 を付けない公開URLの文', () => {
  const builds: Array<[string, (p: TeardownPlacement[]) => { body: string }]> = [
    ['HANAMII', p => buildTeardownConfirm(hanamiiTeardownSpec, facts(hanamiiRec, p))],
    ['共用型', p => buildTeardownConfirm(sharedTeardownSpec, facts(sharedRec({ appNames: ['myapp'], placements: [GONE, GONE2, KEPT].map(REC) }), p))],
    ['専有型', p => buildTeardownConfirm(dedicatedTeardownSpec, facts(dedicatedRec, p))],
  ]
  for (const [name, build] of builds) {
    for (const [pn, placements] of PLACEMENTS) {
      it(`${name}・保存場所${pn}: 最後の段落は1〜2文で、主語が正しい`, () => {
        const body = build(placements).body
        const last = lastParagraph(body)
        expect(last).not.toContain('保存場所は、ほかに使う')
        if (/課金|月額/.test(last)) {
          expect(sentences(last), last).toBeLessThanOrEqual(2)
          expect(sentences(last), last).toBeGreaterThanOrEqual(1)
        }
        // 公開URLの文は頭に印を付けない（共用型だけが言う）
        expect(body).not.toContain('🔗')
        if (name === '共用型') {
          expect(body).toContain(urlChangesOnTeardownNotice())
          // 公開URLの文は「元に戻せません」と言わない。最後の段落が言う（言わない回に、この文だけが出ない）
          expect(urlChangesOnTeardownNotice()).not.toContain('元に戻せません')
          expect(last, '公開URLの文が出る回は、最後の段落が「元に戻せません」と言う').toContain('元に戻せません。')
        } else expect(body).not.toContain(urlChangesOnTeardownNotice())
      })
    }
  }
})
