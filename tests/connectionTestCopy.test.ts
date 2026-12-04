import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 認証情報の窓の「🔌 接続テスト」6つ（AI Engine・GitHub・Claude・HANAMII・Vercel・さくらのクラウド）は、
// 失敗の文をどれも 📋 コピーできる（ConnectionTestButton.tsx の1つの部品を通る）。偽の React の上でボタンを実際に押す。
// ConnectionChecklist（内訳の失敗の行）も、失敗があるときだけ 📋 コピーを1つ出す。

vi.mock('react', async () => (await import('./ops-hanamiiVercel-harness')).reactModule)
vi.mock('react/jsx-runtime', async () => (await import('./ops-hanamiiVercel-harness')).jsxRuntimeModule)
vi.mock('react/jsx-dev-runtime', async () => (await import('./ops-hanamiiVercel-harness')).jsxDevRuntimeModule)

import { mount, settle, type Mounted } from './ops-hanamiiVercel-harness'
import {
  KeyTestButton, GithubTestButton, AnthropicTestButton, HanamiiTestButton, VercelTestButton, CloudTestButton, UNSAVED_TEST_NOTE,
} from '../src/renderer/components/CredentialsTestButtons'
import ConnectionChecklist from '../src/renderer/components/ConnectionChecklist'
import { CLOUD_EMPTY_KEY_TEXT } from '../src/renderer/cloudConnectionItems'

type Calls = Record<string, unknown[][]>
let calls: Calls
let outcome: Record<string, any>
let written: string[]

const reset = () => {
  calls = { sakura: [], github: [], claude: [], hanamii: [], vercel: [], cloud: [] }
  outcome = {
    sakura: { models: [1, 2, 3] },
    github: { ok: true, login: 'octo' },
    claude: { ok: true, modelCount: 5 },
    hanamii: { ok: true },
    vercel: { ok: true, message: 'チームを確認しました' },
    cloud: { ok: true, checks: { apprun: { ok: true }, registry: { ok: true }, billing: { ok: true }, storage: { ok: true } } },
  }
  written = []
}

beforeEach(() => {
  reset()
  const rec = (k: string, fn: (...a: unknown[]) => unknown) => async (...a: unknown[]) => { calls[k].push(a); return fn(...a) }
  ;(globalThis as any).window = {
    electronAPI: {
      app: { getVersion: async () => '9.9.9-テスト' },
      sakura: { models: rec('sakura', () => { if (outcome.sakura.throw) throw new Error(outcome.sakura.throw); return outcome.sakura.models }) },
      github: { test: rec('github', () => outcome.github) },
      claude: { test: rec('claude', () => outcome.claude) },
      hanamii: { testConnection: rec('hanamii', () => outcome.hanamii) },
      vercel: { testConnection: rec('vercel', () => outcome.vercel) },
      cloud: { testConnection: rec('cloud', () => outcome.cloud) },
    },
  }
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t: string) => { written.push(t) } } }, configurable: true })
})
afterEach(() => { delete (globalThis as any).window })

const press = async (m: Mounted) => { m.button('接続テスト')!.click(); await settle() }
const copies = (m: Mounted) => m.buttons().filter(b => b.text.includes('📋 コピー'))

type Case = { name: string; Cmp: (p: any) => unknown; ok: Record<string, any>; empty: Record<string, any>; emptyText: string; key: string
  ng: () => void; ngText: string; okText: string; args: unknown[] }
const CASES: Case[] = [
  { name: 'AI Engine', Cmp: KeyTestButton, key: 'sakura', ok: { apiKey: ' k1 ', saved: null }, empty: { apiKey: '  ', saved: null }, emptyText: 'キーが空です',
    ng: () => { outcome.sakura = { throw: 'Error invoking remote method \'x\': Error: 失敗A' } }, ngText: '失敗A', okText: '接続できました（利用可能なモデル: 3個）', args: ['k1'] },
  { name: 'GitHub', Cmp: GithubTestButton, key: 'github', ok: { apiKey: ' ghp_x ', saved: null }, empty: { apiKey: '', saved: null }, emptyText: 'トークンが空です',
    ng: () => { outcome.github = { ok: false, message: '失敗B' } }, ngText: '失敗B', okText: '接続OK（ログイン: octo）', args: ['ghp_x'] },
  { name: 'Claude', Cmp: AnthropicTestButton, key: 'claude', ok: { apiKey: ' ck ', saved: null }, empty: { apiKey: ' ', saved: null }, emptyText: 'キーが空です',
    ng: () => { outcome.claude = { ok: false, message: '失敗C' } }, ngText: '失敗C', okText: '接続OK（利用可能なモデル: 5個）', args: ['ck'] },
  { name: 'HANAMII', Cmp: HanamiiTestButton, key: 'hanamii', ok: { token: ' ht ', saved: null }, empty: { token: '', saved: null }, emptyText: 'トークンが空です',
    ng: () => { outcome.hanamii = { ok: false, message: '失敗D' } }, ngText: '失敗D', okText: '接続OK', args: ['ht'] },
  { name: 'Vercel', Cmp: VercelTestButton, key: 'vercel', ok: { token: ' vt ', teamId: '', saved: null }, empty: { token: ' ', teamId: 'team', saved: null }, emptyText: 'トークンが空です',
    ng: () => { outcome.vercel = { ok: false, message: '失敗E' } }, ngText: '失敗E', okText: 'チームを確認しました', args: ['vt', undefined] },
  { name: 'さくらのクラウド', Cmp: CloudTestButton, key: 'cloud', ok: { token: ' ct ', secret: ' cs ', saved: null }, empty: { token: 'a', secret: ' ', saved: null }, emptyText: CLOUD_EMPTY_KEY_TEXT,
    ng: () => { outcome.cloud = { ok: false, message: '失敗F' } }, ngText: '失敗F', okText: 'すべて確認できました', args: [{ token: 'ct', secret: 'cs' }] },
]

describe('a. 失敗の文は 6つとも 📋 コピーでき、select-text で', () => {
  for (const c of CASES) {
    it(`★★ ${c.name}`, async () => {
      c.ng()
      const m = mount(c.Cmp, c.ok)
      await press(m)
      expect(m.has(c.ngText)).toBe(true)
      expect(copies(m)).toHaveLength(1)
      expect(m.classOf(c.ngText)).toContain('select-text')
      expect(m.classOf(c.ngText)).toContain('whitespace-pre-wrap')
      m.unmount()
    })
  }
  it('★★ Vercel の warn も 📋 コピー・select-text・（頭の印は付けない）', async () => {
    outcome.vercel = { ok: true, warn: true, message: 'チームIDを外して通りました' }
    const m = mount(VercelTestButton, { token: 't', teamId: 'x', saved: null })
    await press(m)
    expect(m.has('チームIDを外して通りました')).toBe(true)
    expect(copies(m)).toHaveLength(1)
    expect(m.classOf('チームIDを外して通りました')).toContain('select-text')
    m.unmount()
  })
  it('★ さくらのクラウド: 全体の文が無い内訳だけの失敗は黄色の要約（コピーは内訳側の1つ）', async () => {
    outcome.cloud = { ok: false, checks: { apprun: { ok: true }, registry: { ok: true }, billing: { ok: true }, storage: { ok: false, message: 'x' } } }
    const m = mount(CloudTestButton, { token: 't', secret: 's', saved: null })
    await press(m)
    expect(m.has('一部の権限が確認できませんでした')).toBe(true)
    expect(m.has('❌')).toBe(false)
    expect(copies(m)).toHaveLength(1)
    m.unmount()
  })
})

describe('b. 空欄のとき IPC を呼ばず、いまの文を出す', () => {
  for (const c of CASES) {
    it(`★★ ${c.name}`, async () => {
      const m = mount(c.Cmp, c.empty)
      await press(m)
      expect(calls[c.key]).toEqual([])
      expect(m.has(c.emptyText)).toBe(true)
      m.unmount()
    })
  }
})

describe('c. 成功の文・「まだ保存していません」は ok のときだけ', () => {
  for (const c of CASES) {
    it(`★★ ${c.name}: 成功の文は一字も変わらず、保存済みと違えば一言が出る`, async () => {
      const m = mount(c.Cmp, c.ok)
      await press(m)
      expect(m.has(c.okText)).toBe(true)
      expect(m.has(UNSAVED_TEST_NOTE)).toBe(true)
      expect(copies(m)).toHaveLength(1)
      expect(m.classOf(c.okText)).toContain('select-text')
      expect(m.classOf(UNSAVED_TEST_NOTE)).toContain('select-text')
      copies(m)[0].click(); await settle()
      expect(written).toEqual([c.okText])
      m.unmount()
    })
    it(`★ ${c.name}: ng では一言が出ない`, async () => {
      c.ng()
      const m = mount(c.Cmp, c.ok)
      await press(m)
      expect(m.has(UNSAVED_TEST_NOTE)).toBe(false)
      m.unmount()
    })
  }
  it('★ Vercel の warn では一言が出ない', async () => {
    outcome.vercel = { ok: true, warn: true, message: 'w' }
    const m = mount(VercelTestButton, { token: 't', teamId: '', saved: null })
    await press(m)
    expect(m.has(UNSAVED_TEST_NOTE)).toBe(false)
    m.unmount()
  })
  it('★ Vercel の ok で文が空なら「接続OK」', async () => {
    outcome.vercel = { ok: true }
    const m = mount(VercelTestButton, { token: 't', teamId: '', saved: null })
    await press(m)
    expect(m.has('接続OK')).toBe(true)
    m.unmount()
  })
})

describe('d. IPC へ渡す引数', () => {
  for (const c of CASES) {
    it(`★★ ${c.name}`, async () => {
      const m = mount(c.Cmp, c.ok)
      await press(m)
      expect(calls[c.key]).toEqual([c.args])
      m.unmount()
    })
  }
  it('★ Vercel は teamId を trim して渡す', async () => {
    const m = mount(VercelTestButton, { token: 't', teamId: ' team ', saved: null })
    await press(m)
    expect(calls.vercel).toEqual([['t', 'team']])
    m.unmount()
  })
})

describe('e. ConnectionChecklist の 📋 コピー', () => {
  const items = (failed: boolean) => [
    { key: 'a', label: 'AppRun 参照', ok: true },
    { key: 'b', label: '請求（コスト）参照', ok: !failed, message: '権限不足\n詳細: HTTP 403 ghp_abcdefghijklmnopqrstuvwxyz0123456789' },
    { key: 'c', label: 'オブジェクトストレージ 参照', ok: !failed, message: '1行目\n2行目' },
  ]
  it('★★ 失敗が無い回はコピーが無い', () => {
    const m = mount(ConnectionChecklist, { items: items(false) })
    expect(copies(m)).toHaveLength(0)
    m.unmount()
  })
  it('★★ 失敗がある回は1つだけ。文に失敗行のラベルと文が全部入り、秘密の形は伏せられ、版が入る', async () => {
    const m = mount(ConnectionChecklist, { items: items(true) })
    expect(copies(m)).toHaveLength(1)
    copies(m)[0].click(); await settle()
    expect(written).toHaveLength(1)
    const t = written[0]
    expect(t).toContain('請求（コスト）参照: 権限不足')
    expect(t).toContain('詳細: HTTP 403')
    expect(t).toContain('オブジェクトストレージ 参照: 1行目 2行目')
    expect(t).not.toContain('AppRun 参照')
    expect(t).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789')
    expect(t).toContain('Koto 9.9.9-テスト・')
    m.unmount()
  })
  it('★ 文の無い失敗の行は「✗ ラベル」だけ', async () => {
    const m = mount(ConnectionChecklist, { items: [{ key: 'a', label: '課金', ok: false }] })
    copies(m)[0].click(); await settle()
    expect(written[0].split('\n')[0]).toBe('課金')
    m.unmount()
  })
})

describe('f. 呼び出しの形', () => {
  const src = readFileSync(join(__dirname, '..', 'src/renderer/components/CredentialsTestButtons.tsx'), 'utf-8')
  it('★★ <FailureLines の直書きが無い', () => { expect(src).not.toContain('<FailureLines') })
  it('★★ 6つのボタンの中身が、どれも共通の部品（<ConnectionTestButton）を1つ通る', () => {
    for (const name of ['KeyTestButton', 'GithubTestButton', 'AnthropicTestButton', 'HanamiiTestButton', 'VercelTestButton', 'CloudTestButton']) {
      const at = src.indexOf(`export function ${name}(`)
      expect(at, name).toBeGreaterThan(0)
      const next = src.indexOf('\nexport function', at + 10)
      const body = src.slice(at, next < 0 ? undefined : next)
      expect(body.split('<ConnectionTestButton ').length - 1, name).toBe(1)
      expect(body, name).toContain('run={async () =>')
      expect(body, name).not.toMatch(/useState|<button|ErrorBand/)
    }
  })
})

describe('見た目の守り（2026-12-01 の見本での確かめ）', () => {
  it('★ 長い失敗の文が横に並んでも、ボタンの文字は折り返さない・縮まない（「接続テス／ト」にならない）', () => {
    const src = readFileSync(join(__dirname, '..', 'src/renderer/components/ConnectionTestButton.tsx'), 'utf-8')
    const button = src.slice(src.indexOf('<button onClick={press}'), src.indexOf('</button>'))
    expect(button).toContain('className="flex-none whitespace-nowrap ')
  })
})

describe('通ったときの文を選べる（ほかの入口。ソースを要素ごと一意に指す）', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', 'src/renderer/components', p), 'utf-8')
  it('★★ ConnectionChecklist: ラベルと note に select-text', () => {
    const src = read('ConnectionChecklist.tsx')
    expect(src).toContain('<span className="ml-1.5 text-ink select-text">{c.label}</span>')
    expect(src).toContain('leading-relaxed pt-1 select-text">{note}</p>')
    expect(src).not.toContain('<span className="ml-1.5 text-ink">')
  })
  it('★★ AccessKeySection: ok・ng の要約に select-text', () => {
    const src = read('AccessKeySection.tsx')
    expect(src).toMatch(/<span className="text-brand-green font-semibold select-text">\s*\{okSummary\(test\.checks\)\}/)
    expect(src).toContain('<span className="text-brand-yellow font-semibold select-text">{ngSummary(test.checks)}</span>')
    expect(src).not.toMatch(/<span className="text-brand-green font-semibold">\s*\{okSummary/)
  })
  it('★★ OnboardingModal: 通った文に select-text', () => {
    const src = read('OnboardingModal.tsx')
    expect(src).toContain('<p className="text-xs mt-3 text-brand-green select-text">{result.msg}</p>')
    expect(src).not.toContain('<p className="text-xs mt-3 text-brand-green">{result.msg}</p>')
  })
  it('★★ ServerFilesModal: 接続できました・接続できませんでした に select-text', () => {
    const src = read('ServerFilesModal.tsx')
    expect(src).toContain('text-brand-green font-semibold select-text">接続できました<')
    expect(src).toContain('text-brand-red font-semibold select-text">接続できませんでした<')
    expect(src).not.toContain('text-brand-green font-semibold">接続できました<')
    expect(src).not.toContain('text-brand-red font-semibold">接続できませんでした<')
  })
  it('★★ VpsPanel: 鍵認証で接続できます・installMsg に select-text', () => {
    const src = read('VpsPanel.tsx')
    expect(src).toMatch(/<p className="text-sm font-semibold text-brand-green select-text">\s*\{hardened/)
    expect(src).toContain('<p className="text-xs text-brand-green font-semibold select-text">{installMsg}</p>')
    expect(src).not.toContain('<p className="text-xs text-brand-green font-semibold">{installMsg}</p>')
  })
  it('★★ ConnectionTestButton: ok の文・fallback に select-text、ok に CopyButton', () => {
    const src = read('ConnectionTestButton.tsx')
    expect(src).toContain('text-brand-green select-text">{shown.text}</span>')
    expect(src).toContain('<CopyButton text={shown.text} className="flex-none text-[11px] text-sakura hover:underline" />')
    expect(src).toContain('text-brand-yellow select-text">{shown.fallback}</span>')
  })
})
