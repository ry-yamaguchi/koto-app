import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

// G-4: 破棄（cloudTeardown）と公開の削除（cloud）の呼び出しが、ルーティング削除を渡している（呼び出しの形ごと）。
const CALL = 'telemetryCleanup: rid => removeAppRoutings(creds, rid)'
const read = (f: string) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')

describe('ルーティング削除の結線', () => {
  it('cloudTeardown.ts の applyPlan に渡している', () => {
    const src = read('src/main/ipc/cloudTeardown.ts')
    expect(src).toMatch(/applyPlan\(\{[^\n]*telemetryCleanup: rid => removeAppRoutings\(creds, rid\)/)
    expect(src).toContain("import { removeAppRoutings } from '../cloud/monitoringCleanup'")
  })
  it('cloud.ts の applyForProject に渡している', () => {
    const src = read('src/main/ipc/cloud.ts')
    expect(src).toContain(CALL)
    const i = src.indexOf('applyForProject({')
    expect(i).toBeGreaterThan(0)
    expect(src.slice(i, i + 600)).toContain(CALL)
    expect(src).toContain("import { removeAppRoutings } from '../cloud/monitoringCleanup'")
  })
})
