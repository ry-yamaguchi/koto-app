import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import { h, resetHarness, newProjectDir, setup, APP } from './sharedTeardownHarness'
import { splitFailureDetail } from '../src/shared/failureDetail'

// ── P-160: 401・403 で固定の文を返す口は、番号と相手の本文を詳細として残す ────────────────────────
// 以前の cloud.ts の読み取り・設定の口は、401/403 で「認証に失敗しました。APIキーを確認してください。」だけを返し、
// 番号と相手の本文（原文）を捨てていた。問い合わせ（さくら・作者）で原因を見分けられない。
// 本物の main に「どの呼び出しも 401（または 403）を返す」偽の client を流し、返る message で固定する（掟10）。

const reply = vi.hoisted(() => ({ status: 401, data: { is_fatal: true, error_code: 'unauthorized', error_msg: 'APIキーが無効です（テスト用の本文）' } as unknown }))

vi.mock('electron', async () => (await import('./sharedTeardownHarness')).electronMock())
vi.mock('../src/main/cloud/auth', async (orig) => (await import('./sharedTeardownHarness')).authMock(await orig()))
/** どのメソッドを呼んでも、いまの reply（401・403）を返すクラス。 */
function alwaysRefused() {
  return class {
    dryRun = false
    constructor(_opts?: unknown) {
      return new Proxy(this, {
        get: (t, p) => (p in t || typeof p !== 'string' || p === 'then') ? (t as any)[p]
          : async () => ({ dryRun: false, ok: false, status: reply.status, data: reply.data }),
      })
    }
  }
}
vi.mock('../src/main/cloud/client', async (orig) => ({ ...(await orig<Record<string, unknown>>()), SakuraCloudClient: alwaysRefused() }))

import { registerCloudHandlers } from '../src/main/ipc/cloud'
import { resetProjectOpsForTests } from '../src/main/projectOps'

registerCloudHandlers({} as any)
const call = (name: string, ...args: unknown[]): Promise<any> => Promise.resolve(h.handlers.get(name)!({}, ...args))

let dir = ''
beforeEach(() => {
  resetProjectOpsForTests(); resetHarness()
  dir = newProjectDir()
  setup(dir, { env: [], resources: [APP] })
  reply.status = 401
})
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(dir, { recursive: true, force: true }) })

const SENTENCE = '認証に失敗しました。APIキーを確認してください。'

describe('cloud.ts の IPC: 401・403 の固定の文は、番号と相手の本文を詳細に残す', () => {
  it.each([
    ['cloud:cost', () => call('cloud:cost')],
    ['cloud:appUrl', () => call('cloud:appUrl', dir)],
    ['cloud:appHealth', () => call('cloud:appHealth', dir)],
    ['cloud:listVersions', () => call('cloud:listVersions', dir)],
    ['cloud:getTraffics', () => call('cloud:getTraffics', dir)],
    ['cloud:getAccessLimit', () => call('cloud:getAccessLimit', dir)],
    ['cloud:setAccessLimit', () => call('cloud:setAccessLimit', dir, { isEnabled: true, ips: [{ ip: '203.0.113.7', prefix: 32 }] })],
  ])('%s', async (_name, run) => {
    for (const status of [401, 403]) {
      reply.status = status
      const r = await run()
      expect(r.ok).toBe(false)
      const { text, detail } = splitFailureDetail(r.message)
      expect(text, '文の言い回しは変えない').toBe(SENTENCE)
      expect(detail).toContain(`HTTP ${status}`)
      expect(detail, '相手の本文の理由').toContain('APIキーが無効です（テスト用の本文）')
    }
  })

  it('本文に秘密の形が混ざっても、詳細では伏せる', async () => {
    reply.data = { error_msg: 'invalid key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }
    const r = await call('cloud:cost')
    expect(splitFailureDetail(r.message).detail).toContain('HTTP 401')
    expect(r.message).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789')
    reply.data = { is_fatal: true, error_code: 'unauthorized', error_msg: 'APIキーが無効です（テスト用の本文）' }
  })
})
