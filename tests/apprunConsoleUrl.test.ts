import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// 旧い AppRun の管理画面 URL（2026-12-02 に 404 と実機で確認）が src と tests に残らないことを固定する。
// 文字列を分けて書くので、このファイル自身は対象から外さなくてよい。
const OLD = 'secure.sakura.ad.jp/' + 'cloud/apprun'

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx|js|json|html|css)$/.test(n)) out.push(p)
  }
  return out
}

describe('AppRun の旧い管理画面URLが残っていない', () => {
  it('src と tests のどこにも（コメントの中も）無い', () => {
    const hits = [...walk('src'), ...walk('tests')].filter(f => readFileSync(f, 'utf8').includes(OLD))
    expect(hits).toEqual([])
  })
})
