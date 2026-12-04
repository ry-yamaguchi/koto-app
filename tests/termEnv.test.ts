import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { ptyEnvOf, PTY_LC_CTYPE } from '../src/main/termEnv'

describe('ptyEnvOf', () => {
  it('ロケールがどれも無ければ LC_CTYPE=ja_JP.UTF-8 を足す・LANG は足さない', () => {
    expect(PTY_LC_CTYPE).toBe('ja_JP.UTF-8')
    const r = ptyEnvOf({ PATH: '/bin' })
    expect(r).toEqual({ PATH: '/bin', LC_CTYPE: 'ja_JP.UTF-8' })
    expect('LANG' in r).toBe(false)
  })
  it('LANG があれば LC_CTYPE を足さない', () => {
    expect(ptyEnvOf({ LANG: 'ja_JP.UTF-8' })).toEqual({ LANG: 'ja_JP.UTF-8' })
  })
  it('LC_ALL があれば足さない', () => {
    expect(ptyEnvOf({ LC_ALL: 'C' })).toEqual({ LC_ALL: 'C' })
  })
  it('LC_CTYPE があれば変えない', () => {
    expect(ptyEnvOf({ LC_CTYPE: 'en_US.UTF-8' })).toEqual({ LC_CTYPE: 'en_US.UTF-8' })
  })
  it('LANG が空文字なら無いのと同じ（LC_CTYPE を足す）', () => {
    expect(ptyEnvOf({ LANG: '' })).toEqual({ LANG: '', LC_CTYPE: 'ja_JP.UTF-8' })
  })
  it('値が undefined の項目は落とす', () => {
    const r = ptyEnvOf({ A: 'a', B: undefined })
    expect('B' in r).toBe(false)
    expect(r.A).toBe('a')
  })
  it('入力を変えない', () => {
    const src: NodeJS.ProcessEnv = { PATH: '/bin' }
    const r = ptyEnvOf(src)
    expect(src).toEqual({ PATH: '/bin' })
    expect(r).not.toBe(src)
  })
})

describe('term.ts の env', () => {
  const s = fs.readFileSync(path.resolve(__dirname, '..', 'src/main/ipc/term.ts'), 'utf8')
  it('ptyEnvOf(process.env) を渡す', () => {
    expect(s).toContain('env: ptyEnvOf(process.env)')
    expect(s).toContain("import { ptyEnvOf } from '../termEnv'")
    expect(s).not.toContain('env: process.env as Record<string, string>')
  })
})
