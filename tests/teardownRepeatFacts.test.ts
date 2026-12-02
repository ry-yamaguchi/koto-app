import { describe, it, expect } from 'vitest'
import { applyPlan, alreadyGoneAppLine, notConfirmedGoneAppMessage, type CloudClientLike } from '../src/main/cloud/apply'
import { defaultSpec } from '../src/main/cloud/spec'
import { emptyState } from '../src/main/cloud/state'
import type { Plan } from '../src/main/cloud/planner'
import { stepsWithoutRepeatedLines } from '../src/renderer/teardown/projectDeleteDedupe'
import type { ProjectDeleteStep } from '../src/renderer/teardown/projectDeletePlan'
import { toTeardownView } from '../src/shared/teardownResult'
import { SHARED_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/shared'
import { HANAMII_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/hanamii'

// ── 2: 押し直しで、前の回に消えていたアプリを「削除」と言わない（共用型 apply の 404）──────────────────────────
const deletePlan: Plan = {
  actions: [{ type: 'delete', kind: 'apprun-app', name: 'myapp', stateful: false, description: 'AppRunアプリ『myapp』を削除' } as any],
  hasDestructive: true,
  hasStatefulDelete: false,
}
function stateWithApp() {
  const state = emptyState('myapp', 'sakura-apprun')
  state.resources.push({ kind: 'apprun-app', id: 'app-1', stateful: false, key: 'apprun-app:myapp' })
  return state
}
function clientDeleting(res: Record<string, unknown>, list: Record<string, unknown> | Error = { ok: true, dryRun: false, data: { data: [] } }) {
  const deleted: string[] = []
  const client: CloudClientLike = {
    dryRun: false,
    async ensureUser() { return { ok: true, dryRun: false } },
    async listApps() { if (list instanceof Error) throw list; return list },
    async getApp() { return { ok: true, dryRun: false, data: {} } },
    async createApp() { return { ok: true, dryRun: false } },
    async patchApp() { return { ok: true, dryRun: false } },
    async deleteApp(id: string) { deleted.push(id); return res },
  }
  return { client, deleted }
}

describe('共用型の削除: アプリが 404 だった回は、一覧で無いと確かめられたときだけ「すでにありませんでした」と言う', () => {
  it('★★★ 404 で、一覧にも無い: 「…を削除」と言わず「すでにありませんでした」。記録からは外れ、止まらない', async () => {
    const { client, deleted } = clientDeleting({ ok: false, dryRun: false, status: 404 })
    const r = await applyPlan({ plan: deletePlan, spec: defaultSpec({ name: 'myapp', hasDockerfile: false }), state: stateWithApp(), client, confirmed: true })
    expect(deleted).toEqual(['app-1'])
    expect(r.ok).toBe(true)
    expect(r.executed).toEqual(['AppRunアプリ『myapp』は、すでにありませんでした'])
    expect(r.executed).toEqual([alreadyGoneAppLine('myapp')])
    expect(r.executed.join('')).not.toContain('を削除')
    expect(r.state.resources.some(x => x.kind === 'apprun-app')).toBe(false)
  })

  const notGone = [
    ['一覧にまだ居る（削除中の 404）', { ok: true, dryRun: false, data: { data: [{ id: 'app-1', name: 'myapp' }] } }, 'listed'],
    ['一覧が取れない', { ok: false, dryRun: false, status: 500, data: {} }, 'unknown'],
    ['一覧の形が読めない', { ok: true, dryRun: false, data: { items: [] } }, 'unknown'],
    ['一覧の取得が投げる', new Error('network'), 'unknown'],
  ] as const
  it.each(notGone)('★★★ 404 で、%s: 「すでにありませんでした」と言わず、止まる。記録は残る（押し直せる）。月額の誤解を作らない', async (_n, list, seen) => {
    const { client } = clientDeleting({ ok: false, dryRun: false, status: 404 }, list as any)
    const r = await applyPlan({ plan: deletePlan, spec: defaultSpec({ name: 'myapp', hasDockerfile: false }), state: stateWithApp(), client, confirmed: true })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(notConfirmedGoneAppMessage('myapp', seen))
    expect(r.message).not.toContain('すでにありません')
    expect(r.executed).toEqual([])
    expect(r.state.resources.some(x => x.kind === 'apprun-app')).toBe(true)
  })

  it('★★ 記録に ID が無く、名前で DELETE して 404 になった回も、一覧に名前が居れば残っているとして止まる', async () => {
    const state = emptyState('myapp', 'sakura-apprun')
    const { client } = clientDeleting({ ok: false, dryRun: false, status: 404 }, { ok: true, dryRun: false, data: { data: [{ id: 'real-id', name: 'myapp' }] } })
    const r = await applyPlan({ plan: deletePlan, spec: defaultSpec({ name: 'myapp', hasDockerfile: false }), state, client, confirmed: true })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(notConfirmedGoneAppMessage('myapp', 'listed'))
  })

  it('★★★ 対照: 204 で消せた回は、これまでどおり「…を削除」。500 は失敗で止まり、記録に残る', async () => {
    const ok = clientDeleting({ ok: true, dryRun: false, status: 204 })
    const r1 = await applyPlan({ plan: deletePlan, spec: defaultSpec({ name: 'myapp', hasDockerfile: false }), state: stateWithApp(), client: ok.client, confirmed: true })
    expect(r1.executed).toEqual(['AppRunアプリ『myapp』を削除'])
    const bad = clientDeleting({ ok: false, dryRun: false, status: 500 })
    const r2 = await applyPlan({ plan: deletePlan, spec: defaultSpec({ name: 'myapp', hasDockerfile: false }), state: stateWithApp(), client: bad.client, confirmed: true })
    expect(r2.ok).toBe(false)
    expect(r2.executed).toEqual([])
    expect(r2.state.resources.some(x => x.kind === 'apprun-app')).toBe(true)
  })
})

// ── 4: プロジェクトの削除の結果で、前の段が言った文を、あとの段が言い直さない ───────────────────────────────────
const LINE = '保存場所『koto-data』のデータを削除しました — 保存場所は残します。'
const WARN = '⚠️ データの保存場所『koto-data』は残るため、月額495円（税込）の課金は続きます。'
const viewOf = (target: 'hanamii' | 'sakura-apprun', executed: string[], warnings: string[]) =>
  ({ ...toTeardownView(target, { ok: true, appDeleted: true }), executed, warnings })
const P1 = [{ bucket: 'koto-data', prefix: 'projects/a/' }]
const doneStep = (target: 'hanamii' | 'sakura-apprun', executed: string[], warnings: string[], label?: string, shown: ReadonlyArray<{ bucket: string; prefix: string }> | null = P1): ProjectDeleteStep =>
  ({ target, kind: 'done', view: viewOf(target, executed, warnings), words: target === 'hanamii' ? HANAMII_TEARDOWN_WORDS : SHARED_TEARDOWN_WORDS, ...(label ? { leftover: true, label } : {}), ...(shown ? { shown } : {}) }) as ProjectDeleteStep

describe('プロジェクトの削除の結果: 同じ文は1回', () => {
  it('★★★ HANAMII の段と保存場所の段が同じ文を持つとき、あとの段から外す（HANAMII の段には残る＝どの段が片づけたかは失わない）', () => {
    const out = stepsWithoutRepeatedLines([doneStep('hanamii', [LINE], [WARN]), doneStep('sakura-apprun', [LINE], [WARN], '保存場所')])
    const v = (i: number) => (out[i] as Extract<ProjectDeleteStep, { kind: 'done' }>).view
    expect(v(0).executed).toEqual([LINE])
    expect(v(0).warnings).toEqual([WARN])
    expect(v(1).executed).toEqual([])
    expect(v(1).warnings).toEqual([])
    const all = out.flatMap(s => (s.kind === 'done' ? [...s.view.executed, ...s.view.warnings] : []))
    expect(all.filter(l => l === LINE)).toHaveLength(1)
    expect(all.filter(l => l === WARN)).toHaveLength(1)
  })

  it('★★ 違う文は両方残る・重ならなければ同じ段をそのまま返す（描き直さない）・段の見出し用の呼び名（label）も変えない', () => {
    const other = '保存場所『koto-other』のデータを削除しました。'
    const steps = [doneStep('hanamii', [LINE], [WARN]), doneStep('sakura-apprun', [other], [], '保存場所')]
    const out = stepsWithoutRepeatedLines(steps)
    expect(out[1]).toBe(steps[1])
    expect((out[1] as any).label).toBe('保存場所')
    const partly = stepsWithoutRepeatedLines([doneStep('hanamii', [LINE], [WARN]), doneStep('sakura-apprun', [LINE, other], [WARN], '保存場所')])
    expect((partly[1] as any).view.executed).toEqual([other])
  })

  it('★★ 元の段は書き換えない（フォルダを移してよいかの判断は、段の結果そのものを読む）', () => {
    const steps = [doneStep('hanamii', [LINE], [WARN]), doneStep('sakura-apprun', [LINE], [WARN], '保存場所')]
    stepsWithoutRepeatedLines(steps)
    expect((steps[1] as any).view.warnings).toEqual([WARN])
  })

  it('★★★ 同じ保存場所の別の prefix を片づけた段の行は、除かない（文は prefix を言わないので、組で照らす）', () => {
    const p2 = [{ bucket: 'koto-data', prefix: 'projects/b/' }]
    const out = stepsWithoutRepeatedLines([doneStep('hanamii', [LINE], [WARN]), doneStep('sakura-apprun', [LINE], [WARN], '保存場所', p2)])
    expect((out[1] as any).view.executed).toEqual([LINE])
    expect((out[1] as any).view.warnings).toEqual([WARN])
  })

  it('★★★ どちらかの段の組が分からない回（shown が無い）は、除かない。別の保存場所の同名の行も除かない。組が同じ・部分集合なら除く', () => {
    const unknownFirst = stepsWithoutRepeatedLines([doneStep('hanamii', [LINE], [WARN], undefined, null), doneStep('sakura-apprun', [LINE], [WARN], '保存場所')])
    expect((unknownFirst[1] as any).view.executed).toEqual([LINE])
    const unknownSecond = stepsWithoutRepeatedLines([doneStep('hanamii', [LINE], [WARN]), doneStep('sakura-apprun', [LINE], [WARN], '保存場所', null)])
    expect((unknownSecond[1] as any).view.executed).toEqual([LINE])
    const both = [{ bucket: 'koto-data', prefix: 'projects/a/' }, { bucket: 'koto-data', prefix: 'projects/b/' }]
    const subset = stepsWithoutRepeatedLines([doneStep('hanamii', [LINE], [WARN], undefined, both), doneStep('sakura-apprun', [LINE], [WARN], '保存場所', P1)])
    expect((subset[1] as any).view.executed).toEqual([])
    const superset = stepsWithoutRepeatedLines([doneStep('hanamii', [LINE], [WARN], undefined, P1), doneStep('sakura-apprun', [LINE], [WARN], '保存場所', both)])
    expect((superset[1] as any).view.executed).toEqual([LINE])
  })
})
