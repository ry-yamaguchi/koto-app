import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from 'vitest'

// P-159（お金）: 共用型【公開】の手順2「保存場所」の行（SpecSummary）は、開いた時点の spec の写しのままだった。
// 用意しても「なし」・消しても名前が残る。公開の設定（env.json）が無い画面では「☁ 公開の設定を作成」も出たままだった。
// 偽の React で AppRunPanel を実際に動かし（tests/ops-shared-panel.test.ts と同じ流儀）、偽の loadEnv（ディスクの代わり）の
// 中身を変えてから知らせを飛ばし、**描かれた文**で固定する（掟10・振る舞い）。
//
// 変異（当てて落ちることを確認）: (a) 受け口が env を読み直さない（旧 onPrepared のまま）→ 用意・作成案内・破棄の3つが落ちる
//   (b) 破棄の知らせ（sakura-meta-changed）を聞かない → 破棄のテストが落ちる
//   (c) 変わったのに plan・preflight を消さない → 古い結果のテストが落ちる
//   (d) 変わっていないのにも消す → 変わらないときのテストが落ちる
//   (e) placements を破棄の知らせで取り直さない → 「使っています」のテストが落ちる

import { RT } from './appRunPanelRt'

vi.mock('react', async () => (await import('./appRunPanelRt')).reactModule())
vi.mock('react/jsx-runtime', async () => (await import('./appRunPanelRt')).jsxRuntimeModule())
vi.mock('react/jsx-dev-runtime', async () => (await import('./appRunPanelRt')).jsxDevRuntimeModule())

let mainOps: typeof import('../src/main/projectOps')
let Panel: (p: any) => unknown
const DIR = '/tmp/koto-p159/proj-a'

const BASE = {
  name: 'myapp', backend: 'apprun', region: 'is1a',
  service: { port: 8080, source: { type: 'image', ref: 'x' }, scale: { min: 0, max: 10 } },
  guardrails: { ttlHours: 0 },
}
const withBuckets = (names: string[]) => ({
  ...BASE,
  persistence: { objectStorage: names.map(bucket => ({ bucket, prefix: 'projects/myapp/', shared: true, consentedAt: '2026-11-30T00:00:00.000Z' })) },
})
/** ディスクの env.json の代わり。null＝まだ無い。 */
let disk: unknown = null
let loadEnvOk = true
let planCalls = 0
/** storage.placement（費用の表示・破棄の案内が読む写し）の代わり。 */
let placementsOnDisk: { bucket: string; prefix: string; shared: boolean }[] = []

function installWindow() {
  const base: Record<string, unknown> = {
    hasKey: true,
    checkPrereqs: { sourceType: 'image', builderMode: 'builtin', builder: true, registry: true },
    checkExpiry: { ok: true, expired: false, createdAt: null, ttlHours: 0 },
    appUrl: { ok: true, url: null }, isPublished: { ok: true, published: false },
    getAccessLimit: { ok: true, deployed: false },
    registryName: { ok: true, name: 'koto-reg', origin: 'owned' },
    preflight: { ok: true, canPublish: true, summary: '確認できました（古い結果）', checks: [] },
    getTraffics: { ok: true, state: { kind: 'latest' } },
  }
  const cloud: any = new Proxy({
    loadEnv: async () => (loadEnvOk ? { ok: true, spec: disk } : { ok: false, errors: ['読めません'] }),
    plan: async () => { planCalls++; return { ok: true, plan: { actions: [{ type: 'create', kind: 'apprun-app', name: 'myapp', description: '古い計画' }], hasDestructive: false, hasStatefulDelete: false } } },
    onApplyProgress: () => () => {},
  } as Record<string, unknown>, {
    get: (t, p: string) => (p in t ? t[p] : async () => (p in base ? base[p] : { ok: true })),
  })
  const api: any = {
    cloud,
    storage: { placement: async () => ({ ok: true, placements: placementsOnDisk }) },
    fs: { readFile: async () => '{}', exists: async () => false, trash: async () => {} },
    stageTiming: { estimates: async () => null },
    publishMeta: { forgetTarget: async () => ({ ok: true, meta: {} }) },
    win: { setBusy: () => {} },
    secure: { decrypt: async () => '' },
    projectOps: {
      get: async (dir: string) => mainOps.getOps(dir),
      ack: async (dir: string, upTo?: number) => ({ ok: true, acked: mainOps.ackOps(dir, upTo) }),
      onChanged: () => () => {},
    },
  }
  const store = new Map<string, string>()
  const win: any = new EventTarget()
  win.electronAPI = api
  win.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, String(v)) }, removeItem: (k: string) => { store.delete(k) } }
  win.addEventListener = EventTarget.prototype.addEventListener.bind(win)
  win.removeEventListener = EventTarget.prototype.removeEventListener.bind(win)
  win.dispatchEvent = EventTarget.prototype.dispatchEvent.bind(win)
  ;(globalThis as any).window = win
  ;(globalThis as any).localStorage = win.localStorage
}

const onUnhandled = () => {}
beforeAll(async () => {
  process.on('unhandledRejection', onUnhandled)
  installWindow()
  mainOps = await import('../src/main/projectOps')
  Panel = (await import('../src/renderer/components/AppRunPanel')).default as unknown as (p: any) => unknown
})
afterAll(() => { process.off('unhandledRejection', onUnhandled) })

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) { await new Promise(r => setTimeout(r, 0)); await Promise.resolve() }
}
let opened: Array<{ close: () => void }> = []
function mountPanel() {
  const inst = RT.mount(Panel, { apiKey: 'k', projectDir: DIR, onOpenCredentials: () => {}, visible: true })
  const view = {
    text: () => RT.textOf(RT.expand(inst.tree)),
    button: (label: string) => {
      const hits = RT.findAll(RT.expand(inst.tree), (n: any) => n.type === 'button' && RT.textOf(n).includes(label))
      if (hits.length !== 1) throw new Error(`ボタン「${label}」が ${hits.length} 件。いまの文字: ${RT.textOf(RT.expand(inst.tree)).slice(0, 500)}`)
      return hits[0]
    },
    /** 手順2の SpecSummary に渡った spec の保存場所の名前（行は spec.persistence を並べるだけ）。SpecSummary はフックを持つので展開されない。 */
    buckets: (): string[] | null => {
      const n = RT.findAll(RT.expand(inst.tree), (x: any) => x.type === 'SpecSummary')[0]
      return n ? (n.props.spec.persistence.objectStorage as any[]).map(b => b.bucket) : null
    },
    /** 計画の表示（PlanView）が出ているか。 */
    hasPlan: () => RT.findAll(RT.expand(inst.tree), (x: any) => x.type === 'PlanView').length > 0,
    close: () => { RT.unmount(inst) },
  }
  opened.push(view)
  return view
}
const fire = async (name: string) => { window.dispatchEvent(new Event(name)); await settle() }

beforeEach(() => { mainOps.resetProjectOpsForTests(); disk = withBuckets([]); loadEnvOk = true; planCalls = 0; placementsOnDisk = [] })
afterEach(() => { for (const m of opened) m.close(); opened = [] })

describe('保存場所が変わった知らせで、手順2の「保存場所」の行が読み直される', () => {
  it('用意した知らせ（sakura:storage-prepared）のあと、新しい保存場所の名前が出る', async () => {
    const v = mountPanel(); await settle()
    expect(v.buckets()).toEqual([])
    disk = withBuckets(['koto-data-new'])
    await fire('sakura:storage-prepared')
    expect(v.buckets()).toEqual(['koto-data-new'])
  })

  it('破棄が済んだ知らせ（sakura-meta-changed）のあと、消えた保存場所の名前は出ない', async () => {
    disk = withBuckets(['koto-data-old'])
    const v = mountPanel(); await settle()
    expect(v.buckets()).toEqual(['koto-data-old'])
    disk = withBuckets([])
    await fire('sakura-meta-changed')
    expect(v.buckets()).toEqual([])
  })

  it('公開の設定が無かった画面は、知らせのあと「公開の設定を作成」の案内が消え、保存場所が出る', async () => {
    disk = null
    const v = mountPanel(); await settle()
    expect(v.text()).toContain('公開の設定を作成')
    disk = withBuckets(['koto-data-new'])
    await fire('sakura:storage-prepared')
    expect(v.text()).not.toContain('公開の設定を作成')
    expect(v.buckets()).toEqual(['koto-data-new'])
  })

  it('読み直しに失敗したら、今の表示を残す（壊さない）', async () => {
    disk = withBuckets(['koto-data-old'])
    const v = mountPanel(); await settle()
    loadEnvOk = false
    await fire('sakura:storage-prepared')
    expect(v.buckets()).toEqual(['koto-data-old'])
  })
})

describe('古い結果を残さない', () => {
  it('保存場所が変わったら、前に出した計画（plan）は消える', async () => {
    const v = mountPanel(); await settle()
    await v.button('公開前に確かめる').props.onClick(); await settle()
    expect(planCalls).toBeGreaterThan(0)
    expect(v.hasPlan()).toBe(true)
    expect(v.text()).toContain('古い結果')
    disk = withBuckets(['koto-data-new'])
    await fire('sakura:storage-prepared')
    expect(v.hasPlan()).toBe(false)
    expect(v.text()).not.toContain('古い結果')
  })

  it('保存場所が変わっていない知らせでは、計画を消さない', async () => {
    const v = mountPanel(); await settle()
    await v.button('公開前に確かめる').props.onClick(); await settle()
    expect(v.hasPlan()).toBe(true)
    await fire('sakura-meta-changed')
    expect(v.hasPlan()).toBe(true)
    expect(v.text()).toContain('古い結果')
  })
})

describe('費用の表示が読む保存場所の写し（placements）も、破棄の知らせで取り直される', () => {
  const USING = '円（使用中）'
  it('破棄が済んだ知らせ（sakura-meta-changed）のあと、消えた保存場所を「使っています」と出さない', async () => {
    placementsOnDisk = [{ bucket: 'koto-data-old', prefix: 'projects/myapp/', shared: true }]
    disk = withBuckets(['koto-data-old'])
    const v = mountPanel(); await settle()
    expect(v.text()).toContain(USING)
    placementsOnDisk = []
    disk = withBuckets([])
    await fire('sakura-meta-changed')
    expect(v.text()).not.toContain(USING)
  })

  it('用意した知らせ（sakura:storage-prepared）のあとは、「使っています」が出る', async () => {
    const v = mountPanel(); await settle()
    expect(v.text()).not.toContain(USING)
    placementsOnDisk = [{ bucket: 'koto-data-new', prefix: 'projects/myapp/', shared: true }]
    await fire('sakura:storage-prepared')
    expect(v.text()).toContain(USING)
  })
})
