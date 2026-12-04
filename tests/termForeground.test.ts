import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { shellIsForeground, type PsRunner } from '../src/main/termForeground'

const fake = (out: string): PsRunner => async () => out

describe('shellIsForeground（偽の ps）', () => {
  it('前面が自分なら true', async () => { expect(await shellIsForeground(4242, fake('  4242\n'))).toBe(true) })
  it('別のグループなら false', async () => { expect(await shellIsForeground(4242, fake('4243'))).toBe(false) })
  it('0・数字でない・空は null', async () => {
    expect(await shellIsForeground(4242, fake('0'))).toBeNull()
    expect(await shellIsForeground(4242, fake('abc'))).toBeNull()
    expect(await shellIsForeground(4242, fake(''))).toBeNull()
  })
  it('runner が投げたら null', async () => {
    expect(await shellIsForeground(4242, async () => { throw new Error('x') })).toBeNull()
  })
  it('pid が不正なら null で ps を呼ばない', async () => {
    const run = vi.fn(async () => '1')
    for (const p of [0, -1, 1.5, NaN]) expect(await shellIsForeground(p, run)).toBeNull()
    expect(run).not.toHaveBeenCalled()
  })
  it('ps の呼び方', async () => {
    const run = vi.fn(async () => '4242')
    await shellIsForeground(4242, run)
    expect(run.mock.calls[0]).toEqual(['/bin/ps', ['-o', 'tpgid=', '-p', '4242'], { timeout: 2000 }])
  })
})

let pty: any = null
try { pty = createRequire(import.meta.url)('node-pty') } catch { pty = null }
const itPty = pty ? it : it.skip

async function until(cond: () => Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await cond()) return true
    await new Promise(r => setTimeout(r, 100))
  }
  return false
}

describe('shellIsForeground（本物の pty）', () => {
  itPty('入力待ち → 実行中 → Ctrl+C で入力待ち', async () => {
    const [sh, args] = fs.existsSync('/bin/zsh') ? ['/bin/zsh', ['-f']] : ['/bin/bash', ['--noprofile', '--norc']]
    const t = pty.spawn(sh, args, { name: 'xterm-256color', cols: 80, rows: 24, env: process.env })
    try {
      expect(await until(async () => (await shellIsForeground(t.pid)) === true)).toBe(true)
      t.write('sleep 5\r')
      expect(await until(async () => (await shellIsForeground(t.pid)) === false)).toBe(true)
      t.write('\x03')
      expect(await until(async () => (await shellIsForeground(t.pid)) === true)).toBe(true)
    } finally { t.kill() }
  }, 20000)
})
