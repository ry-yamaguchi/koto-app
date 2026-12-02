import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 認証情報の窓の接続テストに足した3つ（Tavily・Brave Search・コンテナレジストリ）。
// どれも共通の部品（ConnectionTestButton）を通り、失敗は 📋 コピーできる。Brave の断りは押す前から出ている。

vi.mock('react', async () => (await import('./ops-hanamiiVercel-harness')).reactModule)
vi.mock('react/jsx-runtime', async () => (await import('./ops-hanamiiVercel-harness')).jsxRuntimeModule)
vi.mock('react/jsx-dev-runtime', async () => (await import('./ops-hanamiiVercel-harness')).jsxDevRuntimeModule)

import { mount, settle, type Mounted } from './ops-hanamiiVercel-harness'
import { TavilyTestButton, BraveTestButton, RegistryTestButton, BRAVE_TEST_NOTE, UNSAVED_TEST_NOTE } from '../src/renderer/components/CredentialsTestButtons'

const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf-8')
let calls: Record<string, unknown[][]>
let outcome: Record<string, any>

beforeEach(() => {
  calls = { tavily: [], brave: [], registry: [] }
  outcome = {
    tavily: { ok: true, message: '接続OK（今月の利用: 150 / 1,000）' },
    brave: { ok: true, message: '接続OK' },
    registry: { ok: true, message: '接続OK（ログインできました）' },
  }
  const rec = (k: string, fn: () => unknown) => async (...a: unknown[]) => { calls[k].push(a); return fn() }
  ;(globalThis as any).window = {
    electronAPI: {
      app: { getVersion: async () => '9.9.9-テスト' },
      web: { testTavily: rec('tavily', () => outcome.tavily), testBrave: rec('brave', () => outcome.brave) },
      registry: { testLogin: rec('registry', () => outcome.registry) },
    },
  }
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => {} } }, configurable: true })
})
afterEach(() => { delete (globalThis as any).window })

const press = async (m: Mounted) => { m.button('接続テスト')!.click(); await settle() }
const copies = (m: Mounted) => m.buttons().filter(b => b.text.includes('📋 コピー'))

describe('Tavily', () => {
  it('★★ 空欄は呼ばず「キーが空です」。ok の文・保存していない一言・引数（trim）', async () => {
    let m = mount(TavilyTestButton, { apiKey: ' ', saved: null })
    await press(m)
    expect(calls.tavily).toEqual([])
    expect(m.has('キーが空です')).toBe(true)
    m.unmount()
    m = mount(TavilyTestButton, { apiKey: ' tvly-x ', saved: null })
    await press(m)
    expect(calls.tavily).toEqual([['tvly-x']])
    expect(m.has('接続OK（今月の利用: 150 / 1,000）')).toBe(true)
    expect(m.has(UNSAVED_TEST_NOTE)).toBe(true)
    m.unmount()
  })
  it('★★ 保存済みと同じ値なら一言は出ない', async () => {
    const m = mount(TavilyTestButton, { apiKey: 'tvly-x', saved: 'tvly-x' })
    await press(m)
    expect(m.has(UNSAVED_TEST_NOTE)).toBe(false)
    m.unmount()
  })
  it('★★ 失敗は select-text・📋 コピーが1つ。一言は出ない', async () => {
    outcome.tavily = { ok: false, message: 'TavilyのAPIキーが無効です\n詳細: HTTP 401' }
    const m = mount(TavilyTestButton, { apiKey: 'k', saved: null })
    await press(m)
    expect(m.has('TavilyのAPIキーが無効です')).toBe(true)
    expect(copies(m)).toHaveLength(1)
    expect(m.has(UNSAVED_TEST_NOTE)).toBe(false)
    m.unmount()
  })
})

describe('Brave Search', () => {
  it('★★ 断りは押す前から出ている（検索を1回使う）', () => {
    const m = mount(BraveTestButton, { apiKey: '', saved: null })
    expect(BRAVE_TEST_NOTE).toBe('検索を1回使います（Brave のクレジットから引かれます）。')
    expect(m.has(BRAVE_TEST_NOTE)).toBe(true)
    m.unmount()
  })
  it('★★ 空欄は呼ばない・ok・失敗は 📋 コピー', async () => {
    let m = mount(BraveTestButton, { apiKey: '', saved: null })
    await press(m)
    expect(calls.brave).toEqual([])
    expect(m.has('キーが空です')).toBe(true)
    m.unmount()
    m = mount(BraveTestButton, { apiKey: ' b ', saved: null })
    await press(m)
    expect(calls.brave).toEqual([['b']])
    expect(m.has('接続OK')).toBe(true)
    expect(m.has(BRAVE_TEST_NOTE)).toBe(true)
    m.unmount()
    outcome.brave = { ok: false, message: 'Brave検索のAPIキーが無効です\n詳細: HTTP 422' }
    m = mount(BraveTestButton, { apiKey: 'b', saved: null })
    await press(m)
    expect(copies(m)).toHaveLength(1)
    m.unmount()
  })
})

describe('コンテナレジストリ', () => {
  const props = { name: 'reg1', user: 'u', password: 'pw-secret' }
  it('★★ 保存済みの値を引数で渡し、ok の文・一言は出ない', async () => {
    const m = mount(RegistryTestButton, props)
    await press(m)
    expect(calls.registry).toEqual([['reg1', 'u', 'pw-secret']])
    expect(m.has('接続OK（ログインできました）')).toBe(true)
    expect(m.has('まだ保存していません')).toBe(false)
    m.unmount()
  })
  it('★★ warn は 📋 コピーでき、一言は出ない', async () => {
    outcome.registry = { ok: true, warn: true, message: 'コンテナレジストリには届きましたが、確かめられませんでした。' }
    const m = mount(RegistryTestButton, props)
    await press(m)
    expect(m.has('コンテナレジストリには届きましたが、確かめられませんでした。')).toBe(true)
    expect(copies(m)).toHaveLength(1)
    expect(m.has('まだ保存していません')).toBe(false)
    m.unmount()
  })
  it('★★ ng は 📋 コピー1つ', async () => {
    outcome.registry = { ok: false, message: 'この名前のコンテナレジストリが見つかりませんでした。\n詳細: HTTP 404' }
    const m = mount(RegistryTestButton, props)
    await press(m)
    expect(m.has('この名前のコンテナレジストリが見つかりませんでした。')).toBe(true)
    expect(copies(m)).toHaveLength(1)
    m.unmount()
  })
})

describe('配線（ソース）', () => {
  const buttons = read('src/renderer/components/CredentialsTestButtons.tsx')
  it('★★ 3つのボタンが、どれも共通の部品を1つ通る（状態・ボタン・ErrorBand を自前で持たない）', () => {
    for (const name of ['TavilyTestButton', 'BraveTestButton', 'RegistryTestButton']) {
      const at = buttons.indexOf(`export function ${name}(`)
      expect(at, name).toBeGreaterThan(0)
      const next = buttons.indexOf('\nexport ', at + 10)
      const body = buttons.slice(at, next < 0 ? undefined : next)
      expect(body.split('<ConnectionTestButton ').length - 1, name).toBe(1)
      expect(body, name).not.toMatch(/useState|<button|ErrorBand/)
    }
    expect(buttons).not.toMatch(/secure\.encrypt|localStorage|onSave|save\(/)
  })
  it('★★ カードが3つのボタンを置き、Brave の断りの文はカードに書かない（部品の定数だけ）', () => {
    const reg = read('src/renderer/components/credentials/RegistryCard.tsx')
    const web = read('src/renderer/components/credentials/WebSearchCard.tsx')
    expect(reg).toContain('<RegistryTestButton name={regInfo.name} user={regInfo.user} password={regInfo.password} />')
    expect(web).toContain('<TavilyTestButton apiKey={tavilyKey} saved={tavilySaved} />')
    expect(web).toContain('<BraveTestButton apiKey={braveKey} saved={braveSaved} />')
    expect(web).not.toContain('検索を1回使います')
  })
  it('★★ 窓は Web 検索の保存済みの値を、ほかの欄と同じ savedKeyOf（項目の id）で求めて渡す', () => {
    const modal = read('src/renderer/components/CredentialsModal.tsx')
    expect(modal).toContain("tavilySaved={singleSaved('tavily')}")
    expect(modal).toContain("braveSaved={singleSaved('braveSearch')}")
    expect(modal).toContain("return e ? savedKeyOf(e.id, 'apiKey') : null")
    expect(modal).not.toContain('function Field(')
  })
  it('★★ 切り出した節は 400 行以下・文は窓に残っていない', () => {
    const modal = read('src/renderer/components/CredentialsModal.tsx')
    for (const f of ['RegistryCard', 'WebSearchCard', 'Field']) {
      expect(read(`src/renderer/components/credentials/${f}.tsx`).split('\n').length, f).toBeLessThanOrEqual(400)
    }
    expect(modal).not.toContain('ほかのどこにもコピーがありません')
    expect(modal).not.toContain('どちらか一方の登録でOK')
  })
  it('★★ IPC は main・preload・global.d.ts の3点が揃う', () => {
    const web = read('src/main/ipc/web.ts')
    const keys = read('src/main/ipc/cloudKeys.ts')
    const preload = read('src/main/preload.ts')
    const dts = read('src/renderer/global.d.ts')
    for (const ch of ['web:testTavily', 'web:testBrave']) {
      expect(web).toContain(`ipcMain.handle('${ch}'`)
      expect(preload).toContain(`ipcRenderer.invoke('${ch}'`)
    }
    expect(keys).toContain("ipcMain.handle('registry:testLogin'")
    expect(preload).toContain("ipcRenderer.invoke('registry:testLogin'")
    expect(dts).toContain('testTavily(key: string)')
    expect(dts).toContain('testBrave(key: string)')
    expect(dts).toContain('testLogin(name: string, user: string, password: string)')
  })
  it('★★ main は保存しない（掟4）・検索は呼ばない・redirect は manual', () => {
    const t = read('src/main/webConnectionTest.ts')
    expect(t).not.toMatch(/writeFile|saveCredentials|localStorage/)
    expect(t).not.toContain("api.tavily.com/search")
    expect(t.split("redirect: 'manual',").length - 1).toBe(2)
    const r = read('src/main/cloud/registryLoginCheck.ts')
    expect(r).not.toMatch(/writeFile|saveRegistryCredentials|execFile|spawn/)
    expect(r.split("redirect: 'manual',").length - 1).toBe(1)
  })
  it('★★ 画面の文に禁止語（無償・無料・Claude Code・丸数字）が無い', () => {
    for (const rel of ['src/main/webConnectionTest.ts', 'src/main/cloud/registryLoginCheck.ts', 'src/main/webSearchFailure.ts']) {
      expect(read(rel)).not.toMatch(/Claude Code|無償|[①-⑳㉑-㊿]/)
    }
    expect(BRAVE_TEST_NOTE).not.toMatch(/無償|無料/)
  })
})
