import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ── 段階3B（3B-6a）: 手順6の節（components/DedicatedTeardownSection.tsx）の「保存場所の読み込み」──────────────────────────
// 設計書: docs/teardown-unify-plan.md の 10.11.9（D1 手順6）の1。保存場所の一覧の読み込み（placements の state と effect）は、パネルから節へ移した。
// 節の確認 → 実行・二重押し・stale・進み具合は tests/dedicatedTeardownSection.test.ts が固定している（そのファイルは F-6 の400行の上限に近いので、別ファイル）。
// ここは、💾 の行（消える保存場所の名指し）が**消すものを取り違えない**ことを、偽の React と偽の window（storage.placement）で確かめる:
//   ・プロジェクトが切り替わったら、新しいプロジェクトの保存場所を読み直す。古い問い合わせの遅い答えは、新しい表示を上書きしない
//   ・古い形（placement が1件だけ）しか返らなくても、その1件を名指しする（黙って0件にして、消えるものを隠さない）
// 再検分（3B-6a）で、`[projectDir]` の依存・`alive` の見張り・古い形への道のどれを外しても、既存のテストが全部緑のままだったので足した。

vi.mock('react', async () => (await import('./appRunPanelRt')).reactModule())
vi.mock('react/jsx-runtime', async () => (await import('./appRunPanelRt')).jsxRuntimeModule())
vi.mock('react/jsx-dev-runtime', async () => (await import('./appRunPanelRt')).jsxDevRuntimeModule())

import { RT } from './appRunPanelRt'
import DedicatedTeardownSection from '../src/renderer/components/DedicatedTeardownSection'

const settle = async () => { for (let i = 0; i < 6; i++) { await new Promise<void>(r => setTimeout(r, 0)); await Promise.resolve() } }
const until = async (cond: () => boolean, what: string) => {
  for (let k = 0; k < 200 && !cond(); k++) await settle()
  expect(cond(), what).toBe(true)
}

let placementImpl: (dir: string) => Promise<unknown>
let opened: Array<{ close: () => void }> = []

beforeEach(() => {
  placementImpl = async () => ({ ok: true, placements: [] })
  const w: any = new EventTarget()
  w.electronAPI = {
    apprunDedicated: { onTeardownProgress: () => () => {} },
    storage: { placement: (dir: string) => placementImpl(dir) },
  }
  w.addEventListener = EventTarget.prototype.addEventListener.bind(w)
  w.removeEventListener = EventTarget.prototype.removeEventListener.bind(w)
  w.dispatchEvent = EventTarget.prototype.dispatchEvent.bind(w)
  ;(globalThis as any).window = w
})
afterEach(() => { for (const m of opened) m.close(); opened = []; delete (globalThis as any).window })

function mount(projectDir: string, apprunState: Record<string, unknown> = { clusterID: 'c-1' }) {
  const props = {
    projectDir, locked: false, showButton: true, tearingDown: false, running: false, runningRecord: null, nowMs: 0,
    apprunState, appRecord: null, summaryLines: [], view: null, notes: [], onStart: () => {}, onDone: async () => {},
  }
  const inst = RT.mount(DedicatedTeardownSection as any, props)
  const view = {
    text: () => RT.textOf(RT.expand(inst.tree)),
    setProjectDir: (dir: string) => { RT.setProps(inst, { ...inst.props, projectDir: dir }) },
    close: () => { RT.unmount(inst) },
  }
  opened.push(view)
  return view
}

describe('手順6の節: 保存場所の読み込み（💾 の行）', () => {
  it('★★ プロジェクトが切り替わったら、新しいプロジェクトの保存場所を読み直す。古い問い合わせの遅い答えは、新しい表示を上書きしない', async () => {
    const bucketOf: Record<string, string> = { '/tmp/proj-a': 'koto-data-of-a', '/tmp/proj-b': 'koto-data-of-b' }
    const asked: string[] = []
    let releaseA!: () => void
    const heldA = new Promise<void>(r => { releaseA = r })
    placementImpl = async (dir: string) => {
      asked.push(dir)
      if (dir === '/tmp/proj-a') await heldA // A の答えは、B へ切り替えたあとに遅れて届く
      return { ok: true, placements: [{ bucket: bucketOf[dir], prefix: 'projects/x/', shared: true }] }
    }
    const v = mount('/tmp/proj-a')
    await settle()
    expect(asked).toEqual(['/tmp/proj-a'])
    v.setProjectDir('/tmp/proj-b')
    await until(() => v.text().includes('koto-data-of-b'), '切り替えたのに、新しいプロジェクトの保存場所を読み直さない')
    expect(asked, '切り替えたプロジェクトの保存場所を問い合わせていない').toEqual(['/tmp/proj-a', '/tmp/proj-b'])
    releaseA() // 古い問い合わせの答えが、いま届く
    await settle(); await settle()
    expect(v.text(), '古いプロジェクトの保存場所が新しい画面に出た（消すものを取り違える）').not.toContain('koto-data-of-a')
    expect(v.text()).toContain('koto-data-of-b')
  })

  it('★ 古い形（placement が1件だけ・placements なし）しか返らなくても、その1件を💾で名指しする（黙って0件にしない）', async () => {
    placementImpl = async () => ({ ok: true, placement: { bucket: 'koto-data-old-shape', prefix: 'projects/x/', shared: false } })
    const v = mount('/tmp/proj-a')
    await until(() => v.text().includes('koto-data-old-shape'), '古い形の保存場所が出ない（消えるものが隠れる）')
    expect(v.text()).toContain('のデータも削除します')
  })

  it('★ 読めなかった回（ok:false・例外）は、💾 の行を出さずに画面は動き続ける（読めなくても削除そのものはできる）', async () => {
    placementImpl = async () => ({ ok: false })
    const a = mount('/tmp/proj-a')
    await settle(); await settle()
    expect(a.text()).not.toContain('💾')
    expect(a.text()).toContain('すべて削除する')
    placementImpl = async () => { throw new Error('読めない') }
    const b = mount('/tmp/proj-b')
    await settle(); await settle()
    expect(b.text()).not.toContain('💾')
    expect(b.text()).toContain('すべて削除する')
  })

  it.each([
    ['ok:false', async () => ({ ok: false })],
    ['例外', async () => { throw new Error('読めない') }],
  ] as Array<[string, () => Promise<unknown>]>)('★★★ A から B へ切り替えて、B の保存場所を読めなかった回（%s）は、A の保存場所の 💾 の行を B に出し続けない', async (_name, failB) => {
    placementImpl = async (dir: string) => dir === '/tmp/proj-a'
      ? { ok: true, placements: [{ bucket: 'koto-data-of-a', prefix: 'projects/x/', shared: true }] }
      : failB()
    const v = mount('/tmp/proj-a')
    await until(() => v.text().includes('保存場所『koto-data-of-a』'), 'A の保存場所が出ない')
    v.setProjectDir('/tmp/proj-b')
    await settle(); await settle()
    expect(v.text(), 'A の保存場所が B の画面に出続けた（消えるものを取り違える）').not.toContain('koto-data-of-a')
    expect(v.text()).not.toContain('💾')
    expect(v.text()).toContain('すべて削除する')
  })

  it('★★ 同じプロジェクトで保存場所を用意した直後の読み直しが読めなかった回は、いまの一覧を消さない（捨てるのはプロジェクトが変わったときだけ）', async () => {
    let n = 0
    placementImpl = async () => (++n === 1 ? { ok: true, placements: [{ bucket: 'koto-data-of-a', prefix: 'projects/x/', shared: true }] } : { ok: false })
    const v = mount('/tmp/proj-a')
    await until(() => v.text().includes('保存場所『koto-data-of-a』'), 'A の保存場所が出ない')
    ;(globalThis as any).window.dispatchEvent(new Event('sakura:storage-prepared'))
    await until(() => n === 2, '読み直さない')
    await settle(); await settle()
    expect(v.text()).toContain('保存場所『koto-data-of-a』')
  })

  it('★★ 破棄が済んだ知らせ（sakura-meta-changed）でも保存場所を読み直す（古い写しで 🗄️ の行が「記録を外せる」と言わない）。遅れて届いた古い答えは捨てる', async () => {
    let n = 0
    const releases: Array<() => void> = []
    placementImpl = async () => {
      const mine = ++n
      if (mine === 2) await new Promise<void>(r => { releases.push(r) }) // 1回目の知らせへの答えを遅らせる
      return mine === 1 || mine === 2
        ? { ok: true, placements: [{ bucket: 'koto-data-of-a', prefix: 'projects/x/', shared: true }] }
        : { ok: true, placements: [] }
    }
    const v = mount('/tmp/proj-a')
    await until(() => v.text().includes('保存場所『koto-data-of-a』'), 'A の保存場所が出ない')
    const w = (globalThis as any).window
    w.dispatchEvent(new Event('sakura-meta-changed')) // 2回目（遅れる）
    await until(() => n === 2, '破棄が済んだ知らせで読み直さない')
    w.dispatchEvent(new Event('sakura-meta-changed')) // 3回目（保存場所は無くなった）
    await until(() => n === 3, '2回目の知らせで読み直さない')
    await until(() => !v.text().includes('💾'), '3回目の答え（0件）が表示に入らない')
    releases.forEach(r => r()) // 古い2回目の答えが、新しい3回目の表示を上書きしない
    await settle(); await settle()
    expect(v.text()).not.toContain('💾')
  })

  it('★★ 破棄のあとの読み直しが読めなかった回（ok:false）は、🗄️ の行が古い写しで「記録を外せる／削除できません」と言わない（今までの文に戻る）', async () => {
    let n = 0
    placementImpl = async () => (++n === 1 ? { ok: true, placements: [] } : { ok: false })
    const v = mount('/tmp/proj-a', { storageLeftoverBucket: 'koto-gone' })
    await until(() => n === 1, '最初の読みが走らない')
    await settle(); await settle()
    const first = v.text()
    expect(first, '読めた回は、設定に無い保存場所を言い分ける').toMatch(/記録を外|削除できません/)
    ;(globalThis as any).window.dispatchEvent(new Event('sakura-meta-changed'))
    await until(() => n === 2, '破棄が済んだ知らせで読み直さない')
    await settle(); await settle()
    expect(v.text(), '読めていない回が、古い写しで「記録を外せる」と言い続けた').not.toMatch(/記録を外|削除できません/)
    expect(v.text()).toContain('再度「すべて削除する」を押してください')
  })
})
