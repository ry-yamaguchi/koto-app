import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { shellQuote } from '../src/shared/shellQuote'

const samples = ['/Users/a b/c', 'a"b', '$(touch MARKER)', '`touch MARKER`', "it's", 'a\\b', '$HOME', "'", "''", '日本語 フォルダ', 'a;rm x']
const shells: Array<[string, string[]]> = []
for (const s of ['/bin/sh', '/bin/bash']) if (fs.existsSync(s)) shells.push([s, ['-c']])
if (fs.existsSync('/bin/zsh')) shells.push(['/bin/zsh', ['-f', '-c']])

describe('shellQuote', () => {
  for (const [shell, flags] of shells) {
    it(`${shell} で元の文字列のまま返り、何も実行されない`, () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shq-'))
      try {
        for (const s of samples) {
          const out = execFileSync(shell, [...flags, 'printf %s ' + shellQuote(s)], { cwd: dir }).toString()
          expect(out).toBe(s)
        }
        expect(fs.existsSync(path.join(dir, 'MARKER'))).toBe(false)
      } finally { fs.rmSync(dir, { recursive: true, force: true }) }
    })
  }
})

import { quotePathForShell } from '../src/shared/shellQuote'
describe('quotePathForShell', () => {
  it('空・制御文字は null', () => {
    for (const p of ['', 'a\nb', 'a\x00b', 'a\x1bb', 'a\x7fb', 'a\rb', 'a\tb']) expect(quotePathForShell(p), JSON.stringify(p)).toBeNull()
  })
  it('\x1f（制御文字の末尾）は null・\x20（空白）は通る', () => {
    expect(quotePathForShell('a\x1fb')).toBeNull()
    expect(quotePathForShell('a\x20b')).toBe("'a b'")
  })
  it('ほかは shellQuote と同じ', () => {
    for (const p of ['/a b', "x'y", 'd"q', 'bang!!x', '$(x)', '`x`', '日本語']) expect(quotePathForShell(p)).toBe(shellQuote(p))
  })
})
