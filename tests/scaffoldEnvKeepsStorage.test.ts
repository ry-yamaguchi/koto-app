import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { h, resetHarness, newProjectDir, setup, envBuckets, CONSENTED_AT } from './sharedTeardownHarness'

// P-159（お金）: env.json が無いプロジェクトで「💾 データの保存」から保存場所を用意すると、同意済みの保存場所つきの
// env.json ができる。そのあと案内どおり「公開の設定を作成」（cloud:scaffoldEnv）を押すと、既定で丸ごと上書きして
// 同意済みの記録が消えた（バケットは残って月額が続き、公開しても鍵が渡らない）。
// 本物の main に偽の env.json を置いて流し、**ディスクに残った記録**で固定する（掟10・振る舞い）。

vi.mock('electron', async () => (await import('./sharedTeardownHarness')).electronMock())
vi.mock('../src/main/cloud/auth', async (orig) => (await import('./sharedTeardownHarness')).authMock(await orig()))

import { registerCloudHandlers } from '../src/main/ipc/cloud'

registerCloudHandlers({} as any)
const call = (name: string, ...args: unknown[]): Promise<any> => Promise.resolve(h.handlers.get(name)!({}, ...args))
const envFile = (d: string) => path.join(d, '.sakura-cloud', 'env.json')

let dir = ''
beforeEach(() => { resetHarness(); dir = newProjectDir() })
afterEach(() => { fs.rmSync(path.dirname(dir), { recursive: true, force: true }) })

describe('cloud:scaffoldEnv は、既にある env.json の同意済みの保存場所を消さない', () => {
  it('同意済みの保存場所つきの env.json があれば、押しても記録が残り、返る spec にも入っている', async () => {
    setup(dir, { env: ['koto-data-a'], resources: [] })
    const r = await call('cloud:scaffoldEnv', dir, 'myapp')
    expect(r.ok).toBe(true)
    expect(envBuckets(dir)).toEqual(['koto-data-a'])
    expect(r.spec.persistence.objectStorage.map((b: any) => b.bucket)).toEqual(['koto-data-a'])
    expect(JSON.parse(fs.readFileSync(envFile(dir), 'utf-8')).persistence.objectStorage[0].consentedAt).toBe(CONSENTED_AT)
  })

  it('名前が食い違っても、既にある env.json の名前と prefix をそのまま保つ', async () => {
    setup(dir, { env: ['koto-data-a'], resources: [] })
    const r = await call('cloud:scaffoldEnv', dir, 'other-name')
    expect(r.ok).toBe(true)
    expect(r.spec.name).toBe('myapp')
    expect(r.spec.persistence.objectStorage[0].prefix).toBe('projects/myapp/')
  })

  it('env.json が無ければ、今までどおり既定から作る', async () => {
    const r = await call('cloud:scaffoldEnv', dir, 'myapp')
    expect(r.ok).toBe(true)
    expect(fs.existsSync(envFile(dir))).toBe(true)
    expect(envBuckets(dir)).toEqual([])
    expect(r.spec.name).toBe('myapp')
  })

  it('壊れた env.json は作り直すが、読める範囲の同意済みの保存場所は残す', async () => {
    setup(dir, { env: ['koto-data-a'], resources: [] })
    const broken = JSON.parse(fs.readFileSync(envFile(dir), 'utf-8'))
    delete broken.service // 検証に通らない形
    fs.writeFileSync(envFile(dir), JSON.stringify(broken), 'utf-8')
    const r = await call('cloud:scaffoldEnv', dir, 'myapp')
    expect(r.ok).toBe(true)
    expect(envBuckets(dir)).toEqual(['koto-data-a'])
  })

  it('objectStorage が配列でない壊れ方でも、例外にせず既定から作り直せる（作り直せなくならない）', async () => {
    fs.mkdirSync(path.dirname(envFile(dir)), { recursive: true })
    fs.writeFileSync(envFile(dir), JSON.stringify({ name: 'x', persistence: { objectStorage: {} } }), 'utf-8')
    const r = await call('cloud:scaffoldEnv', dir, 'myapp')
    expect(r.ok).toBe(true)
    expect(r.spec.name).toBe('myapp')
    expect(envBuckets(dir)).toEqual([])
  })
})
