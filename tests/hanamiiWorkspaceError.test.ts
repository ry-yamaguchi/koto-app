import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'

// ── P-161: ワークスペースの取得の失敗は、公開の失敗（msg）と分けて持つ ──────────────────────────
// 5C 回9 の実機: 認証情報の窓は【公開】の上に開くのでパネルは作り直されない。
// トークンを入れ直してワークスペースが取れても、手順5 の下に古い「認証に失敗しました」が残っていた。
//   ・取得の失敗は手順2 の欄の中に、原文の詳細つきで出す
//   ・取り直しの先頭で消す／失敗でだけ立てる
//   ・公開の失敗（msg）は、ワークスペースの取り直しで消さない
//   ・古い応答が、新しい結果を上書きしない（世代の守り）

vi.mock('react', async () => (await import('./ops-hanamiiVercel-harness')).reactModule)
vi.mock('react/jsx-runtime', async () => (await import('./ops-hanamiiVercel-harness')).jsxRuntimeModule)
vi.mock('react/jsx-dev-runtime', async () => (await import('./ops-hanamiiVercel-harness')).jsxDevRuntimeModule)
vi.mock('../src/renderer/components/SecurityCheckSection', () => ({ default: () => null }))
vi.mock('../src/renderer/components/UnusedFilesSection', () => ({ default: () => null }))
vi.mock('../src/renderer/components/AccessKeySection', () => ({ default: () => null }))
vi.mock('../src/renderer/components/CredentialsModal', () => ({
  getHanamiiToken: async () => 'test-only-placeholder-token',
  getHanamiiTokenById: async () => 'test-only-placeholder-token',
  listHanamiiTokenEntries: async () => ({ tokens: [{ id: 't1', label: 'テスト用' }], activeId: 't1' }),
}))

import HanamiiPanel from '../src/renderer/components/HanamiiPanel'
import {
  makeWorld, installWindow, resetMain, mount, settle, deferred,
  type World, type Mounted,
} from './ops-hanamiiVercel-harness'

const onUnhandled = () => {}
process.on('unhandledRejection', onUnhandled)
afterAll(() => { process.off('unhandledRejection', onUnhandled) })

const DIR = '/tmp/koto-ops-test/projWs'
const AUTH_FAILED = '認証に失敗しました（HANAMII のトークンを確認してください）'
const AUTH_REPLY = { ok: false, message: `${AUTH_FAILED}\n詳細: HTTP 401 invalid token` }
const WS_OK = { ok: true, workspaces: [{ id: 'ws1', name: 'テスト用ワークスペース', role: 'owner' }] }

let world: World
let live: Mounted[] = []
beforeEach(() => {
  resetMain()
  world = makeWorld(DIR)
  installWindow(world)
  live = []
})
afterEach(() => {
  for (const m of live) m.unmount()
  live = []
  resetMain()
})
const open = (): Mounted => {
  const m = mount(HanamiiPanel as any, { apiKey: 'k', projectDir: DIR, onOpenCredentials: () => {} })
  live.push(m)
  return m
}
/** 認証情報の窓でトークンを入れ直した（パネルは作り直されず、この出来事だけが届く）。 */
const credentialsChanged = async (): Promise<void> => {
  ;(globalThis as any).window.dispatchEvent(new Event('sakura:credentials-changed'))
  await settle()
}
/** 手順2 の欄（見出しから「環境変数（任意）」の前まで）の文字。 */
const step2 = (m: Mounted): string => {
  const t = m.text()
  const a = t.indexOf('手順2 ワークスペース')
  const b = t.indexOf('環境変数（任意）')
  return a < 0 ? '' : t.slice(a, b < 0 ? undefined : b)
}

describe('HanamiiPanel: ワークスペースの取得の失敗は手順2 の欄に出し、取り直しで消える', () => {
  it('★★★ 失敗は手順2 の欄の中に、原文の詳細つきで出る（公開の失敗の欄には出ない）', async () => {
    world.workspacesReply = AUTH_REPLY
    const screen = open()
    await settle()
    expect(step2(screen)).toContain(AUTH_FAILED)
    expect(step2(screen)).toContain('詳細: HTTP 401 invalid token')
    // 取得中のまま止まって見えない
    expect(step2(screen)).not.toContain('取得中…')
    // 手順2 の外（公開の失敗の欄）には出ない: 文は1回だけ
    expect(screen.count(AUTH_FAILED)).toBe(1)
  })

  it('★★★ トークンを入れ直して取れたら、古い失敗の文は消える（5C 回9 の実機）', async () => {
    world.workspacesReply = AUTH_REPLY
    const screen = open()
    await settle()
    expect(screen.has(AUTH_FAILED)).toBe(true)

    world.workspacesReply = WS_OK
    await credentialsChanged()
    expect(world.calls.listWorkspaces).toBe(2)
    expect(screen.has(AUTH_FAILED), '成功したのに古い失敗の文が残っている').toBe(false)
    expect(screen.has('詳細: HTTP 401')).toBe(false)
    expect(step2(screen)).toContain('テスト用ワークスペース')
  })

  it('★★ 取り直しても失敗のままなら、失敗の文は残る（2回目の失敗の詳細に替わる）', async () => {
    world.workspacesReply = AUTH_REPLY
    const screen = open()
    await settle()
    world.workspacesReply = { ok: false, message: `${AUTH_FAILED}\n詳細: HTTP 403 forbidden` }
    await credentialsChanged()
    expect(step2(screen)).toContain(AUTH_FAILED)
    expect(step2(screen)).toContain('詳細: HTTP 403 forbidden')
    expect(step2(screen)).not.toContain('HTTP 401 invalid token')
  })

  it('★★ 取り直しの間（返事を待つ間）は失敗の文を出さない（先頭で消す）', async () => {
    world.workspacesReply = AUTH_REPLY
    const screen = open()
    await settle()
    world.workspacesReply = WS_OK
    world.workspacesGate = deferred()
    await credentialsChanged()
    expect(screen.has(AUTH_FAILED), '取り直しを頼んだのに、返事の前から古い失敗が出ている').toBe(false)
    expect(step2(screen)).toContain('取得中…')
    world.workspacesGate.resolve()
    await settle()
    expect(step2(screen)).toContain('テスト用ワークスペース')
  })

  it('★★★ 公開の失敗（msg）は、ワークスペースの取り直しで消えない', async () => {
    world.publishReply = { ok: false, message: '公開に失敗しました（テスト用の失敗）' }
    const screen = open()
    await settle()
    screen.button('🚀 公開する')!.click()
    await settle()
    expect(screen.has('公開に失敗しました（テスト用の失敗）')).toBe(true)

    // 取り直しが成功しても、失敗しても、公開の失敗は残る
    await credentialsChanged()
    expect(screen.has('公開に失敗しました（テスト用の失敗）'), '取り直しの成功が公開の失敗を消した').toBe(true)
    world.workspacesReply = AUTH_REPLY
    await credentialsChanged()
    expect(screen.has('公開に失敗しました（テスト用の失敗）'), '取り直しの失敗が公開の失敗を上書きした').toBe(true)
    expect(step2(screen)).toContain(AUTH_FAILED)
    expect(step2(screen)).not.toContain('公開に失敗しました')
  })

  it('★★ 古い応答が新しい結果を上書きしない（遅い失敗が、取れた一覧のあとに届く）', async () => {
    const slow = deferred()
    world.workspacesReply = AUTH_REPLY
    world.workspacesGate = slow
    const screen = open()
    await settle()                                    // 1回目: 失敗の返事を止めている
    world.workspacesReply = WS_OK
    world.workspacesGate = null
    await credentialsChanged()                        // 2回目: 取れた
    expect(step2(screen)).toContain('テスト用ワークスペース')
    slow.resolve()                                    // 1回目の古い失敗が、いま届く
    await settle()
    expect(screen.has(AUTH_FAILED), '古い失敗の返事が、新しい結果を上書きした').toBe(false)
    expect(step2(screen)).toContain('テスト用ワークスペース')
  })

  it('★ 例外で落ちても手順2 の欄に出る（取得中のまま止まらない）', async () => {
    ;(world.api.hanamii as any).listWorkspaces = async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:443') }
    const screen = open()
    await settle()
    expect(step2(screen)).not.toContain('取得中…')
    expect(step2(screen)).toContain('インターネットに接続できませんでした')
  })
})
