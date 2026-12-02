import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// 認証情報の窓の「さくらのクラウド」の接続テスト（CloudTestButton）。入力中の値を押した瞬間に main へ引数で渡し、
// 4点の内訳を AppRun の手順1と同じ行の名前で出す。空のときは main を呼ばない。偽の React の上でボタンを実際に押す。

vi.mock('react', async () => (await import('./ops-hanamiiVercel-harness')).reactModule)
vi.mock('react/jsx-runtime', async () => (await import('./ops-hanamiiVercel-harness')).jsxRuntimeModule)
vi.mock('react/jsx-dev-runtime', async () => (await import('./ops-hanamiiVercel-harness')).jsxDevRuntimeModule)

import { mount, settle, type Mounted } from './ops-hanamiiVercel-harness'
import { CloudTestButton } from '../src/renderer/components/CredentialsTestButtons'

const okCheck = { ok: true }
let calls: unknown[][] = []
let storage: { ok: boolean; message?: string } = okCheck

beforeEach(() => {
  calls = []
  storage = okCheck
  ;(globalThis as any).window = {
    electronAPI: {
      cloud: {
        testConnection: async (...args: unknown[]) => {
          calls.push(args)
          const checks = { apprun: okCheck, registry: okCheck, billing: okCheck, storage }
          return { ok: storage.ok, checks }
        },
      },
    },
  }
})
afterEach(() => { delete (globalThis as any).window })

const press = async (m: Mounted) => { m.button('接続テスト')!.click(); await settle() }

describe('CloudTestButton', () => {
  it('★★ 入力中のトークンとシークレットを、押した瞬間に1回だけ main へ渡す', async () => {
    const m = mount(CloudTestButton, { token: ' tok ', secret: 'sec', saved: null })
    await press(m)
    expect(calls).toEqual([[{ token: 'tok', secret: 'sec' }]])
    m.unmount()
  })

  it('★★ 4点の行（AppRun 参照・コンテナレジストリ 一覧・請求（コスト）参照・オブジェクトストレージ 参照）が出る', async () => {
    const m = mount(CloudTestButton, { token: 't', secret: 's', saved: null })
    await press(m)
    for (const label of ['AppRun 参照', 'コンテナレジストリ 一覧', '請求（コスト）参照', 'オブジェクトストレージ 参照']) expect(m.has(label), label).toBe(true)
    m.unmount()
  })

  it('★★ 保存場所だけが落ちた回は、その行に失敗の文が出て、全体は「すべて確認できました」にならない', async () => {
    storage = { ok: false, message: '権限不足または認証失敗。データの保存を使うときに必要です。' }
    const m = mount(CloudTestButton, { token: 't', secret: 's', saved: null })
    await press(m)
    expect(m.has('権限不足または認証失敗。データの保存を使うときに必要です。')).toBe(true)
    expect(m.has('すべて確認できました')).toBe(false)
    m.unmount()
  })

  it('★★ 通った回は AppRun の手順1と同じ要約と断り（「作成」権限は実際に作成するまで確認できません）が出る', async () => {
    const m = mount(CloudTestButton, { token: 't', secret: 's', saved: null })
    await press(m)
    expect(m.has('すべて確認できました')).toBe(true)
    expect(m.has('※ 「作成」権限は実際に作成するまで確認できません。')).toBe(true)
    m.unmount()
  })

  it('★★ 一部だけ落ちた回は「一部の権限が確認できませんでした」を出す（ボタンの横が空にならない）。断りも出る', async () => {
    storage = { ok: false, message: 'x' }
    const m = mount(CloudTestButton, { token: 't', secret: 's', saved: null })
    await press(m)
    expect(m.has('一部の権限が確認できませんでした')).toBe(true)
    expect(m.has('※ 「作成」権限は実際に作成するまで確認できません。')).toBe(true)
    m.unmount()
  })

  it('★ どちらかが空なら、ほかの欄と同じ形の文「トークンかシークレットが空です」を出す', async () => {
    const m = mount(CloudTestButton, { token: '', secret: 's', saved: null })
    await press(m)
    expect(m.has('トークンかシークレットが空です')).toBe(true)
    expect(m.has('入力してください')).toBe(false)
    m.unmount()
  })

  it('★ どちらかが空なら main を呼ばない', async () => {
    for (const p of [{ token: '', secret: 's' }, { token: 't', secret: '  ' }]) {
      const m = mount(CloudTestButton, { ...p, saved: null })
      await press(m)
      expect(m.has('📋 コピー')).toBe(true) // 失敗の帯（頭の印は付けない。コピーのボタンが付く）
      m.unmount()
    }
    expect(calls).toEqual([])
  })
})
