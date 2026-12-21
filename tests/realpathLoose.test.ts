// tests/realpathLoose.test.ts — 書き出して使い回す realpathLoose の振る舞い（単位U）。
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { realpathLoose } from '../src/main/realpathLoose'

describe('realpathLoose', () => {
  let dir: string
  let real: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-rl-'))
    real = fs.realpathSync(dir)
  })
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

  it('まだ無いパスは、存在する祖先を解いて残りを足す', () => {
    expect(realpathLoose(path.join(dir, 'a', 'b', 'c.txt'))).toBe(path.join(real, 'a', 'b', 'c.txt'))
  })

  it('存在するパスは realpath と同じ', () => {
    fs.writeFileSync(path.join(dir, 'f.txt'), 'x')
    expect(realpathLoose(path.join(dir, 'f.txt'))).toBe(path.join(real, 'f.txt'))
  })

  it('中を指すリンクは解かれる（まだ無い先も、リンクの先に付く）', () => {
    fs.mkdirSync(path.join(dir, 'target'))
    fs.symlinkSync(path.join(dir, 'target'), path.join(dir, 'link'))
    expect(realpathLoose(path.join(dir, 'link', 'new.txt'))).toBe(path.join(real, 'target', 'new.txt'))
  })

  it('渡した realpath の関数を使う', () => {
    const seen: string[] = []
    const out = realpathLoose(path.join(dir, 'zzz'), (p) => { seen.push(p); return fs.realpathSync(p) })
    expect(seen[0]).toBe(path.join(dir, 'zzz'))
    expect(out).toBe(path.join(real, 'zzz'))
  })

  const caseInsensitive = (() => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-rlc-'))
    try {
      fs.writeFileSync(path.join(d, 'A'), '')
      return fs.existsSync(path.join(d, 'a'))
    } finally { fs.rmSync(d, { recursive: true, force: true }) }
  })()

  it.skipIf(!caseInsensitive)('native を渡すと、ディスク上の綴りが返る（大文字と小文字を区別しない FS）', () => {
    fs.mkdirSync(path.join(dir, 'Mixed'))
    const got = realpathLoose(path.join(dir, 'mixed', 'new.txt'), fs.realpathSync.native)
    expect(got).toBe(path.join(fs.realpathSync.native(dir), 'Mixed', 'new.txt'))
  })

  it.skipIf(!caseInsensitive)('既定（JS 版）は、渡した綴りのまま返す（readConfinement の振る舞い）', () => {
    fs.mkdirSync(path.join(dir, 'Mixed'))
    expect(realpathLoose(path.join(dir, 'mixed', 'new.txt'))).toBe(path.join(real, 'mixed', 'new.txt'))
  })
})
