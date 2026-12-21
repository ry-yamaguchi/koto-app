// tests/atomicWriteFs.test.ts — 書き出して使い回す atomicWriteFileSync の振る舞い（単位U）。
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { atomicWriteFileSync } from '../src/main/atomicWriteFs'

describe('atomicWriteFileSync', () => {
  let dir: string
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-aw-')) })
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

  it('無いフォルダの下へも書け、中身が入る', () => {
    const file = path.join(dir, 'a', 'b', 'c.json')
    atomicWriteFileSync(file, '{"x":"日本語"}')
    expect(fs.readFileSync(file, 'utf-8')).toBe('{"x":"日本語"}')
  })

  it('.tmp が残らない', () => {
    const file = path.join(dir, 'x', 'f.txt')
    atomicWriteFileSync(file, 'one')
    expect(fs.existsSync(`${file}.tmp`)).toBe(false)
    expect(fs.readdirSync(path.dirname(file))).toEqual(['f.txt'])
  })

  it('既にあるファイルは新しい中身に置き換わり、.tmp は残らない', () => {
    const file = path.join(dir, 'f.txt')
    atomicWriteFileSync(file, 'old')
    atomicWriteFileSync(file, 'new')
    expect(fs.readFileSync(file, 'utf-8')).toBe('new')
    expect(fs.readdirSync(dir)).toEqual(['f.txt'])
  })

  it('途中で書けなくても、元のファイルは壊れない（いったん .tmp へ書いてから置き換える）', () => {
    const file = path.join(dir, 'f.txt')
    fs.writeFileSync(file, 'old')
    fs.mkdirSync(`${file}.tmp`) // .tmp へ書けない状況をつくる
    expect(() => atomicWriteFileSync(file, 'new')).toThrow()
    expect(fs.readFileSync(file, 'utf-8')).toBe('old')
  })
})
