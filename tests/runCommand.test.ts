// 【試す】のコマンドの組み立てを本物のシェルで確かめる（実行するのは cd と偽のコマンドだけ。npm・node・python3・php は本物を走らせない）
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildRunCommand } from '../src/renderer/runCommand'
import type { RunPlan } from '../src/renderer/runPlan'

const shells = [
  { name: 'bash', path: '/bin/bash' },
  { name: 'zsh', path: '/bin/zsh' },
].filter(s => existsSync(s.path))

let tmp: string, bin: string, log: string
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'koto-run-'))
  bin = join(tmp, 'bin'); log = join(tmp, 'calls.log')
  mkdirSync(bin)
  for (const c of ['npm', 'node', 'python3', 'php']) {
    writeFileSync(join(bin, c), '#!/bin/sh\necho "$(pwd)|' + c + ' $*" >> "$CALL_LOG"\n')
    chmodSync(join(bin, c), 0o755)
  }
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

// 印（KOTO_MARK）を、tmp の下の全部のフォルダから探す（シェルの cwd がどこでも捕まえる）
function findNamed(dir: string, name: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.name === name) out.push(p)
    if (e.isDirectory()) out.push(...findNamed(p, name))
  }
  return out
}

const names: Array<[string, (m: string) => string]> = [
  ['a b', () => 'a b'],
  ["x'y", () => "x'y"],
  ['d"q', () => 'd"q'],
  ['bang!!x', () => 'bang!!x'],
  ['sub$(…)', m => `sub$(touch ${m})`],
  ['backtick', m => `bt\`touch ${m}\``],
  ['日本語', () => '日本語'],
]
const plans: RunPlan[] = [
  { kind: 'node-server', needsInstall: true },
  { kind: 'node-server', needsInstall: false },
  { kind: 'python', entry: 'main.py' },
  { kind: 'npm-start', needsInstall: true },
  { kind: 'php', docroot: 'publish' },
  { kind: 'php', docroot: 'root' },
]

describe('buildRunCommand', () => {
  it('形（通常のパス）', () => {
    expect(buildRunCommand({ kind: 'node-server', needsInstall: true }, '/p')).toBe("cd '/p' && npm install && node server.js")
    expect(buildRunCommand({ kind: 'python', entry: 'app.py' }, '/p')).toBe("cd '/p' && python3 'app.py'")
    expect(buildRunCommand({ kind: 'php', docroot: 'publish' }, '/p')).toBe("cd '/p' && php -S 127.0.0.1:8000 -t 'public'")
    expect(buildRunCommand({ kind: 'php', docroot: 'root' }, '/p')).toBe("cd '/p' && php -S 127.0.0.1:8000")
  })
  it('制御文字・空は null。コマンドを持たない計画も null', () => {
    expect(buildRunCommand({ kind: 'npm-start', needsInstall: false }, 'a\nb')).toBeNull()
    expect(buildRunCommand({ kind: 'npm-start', needsInstall: false }, '')).toBeNull()
    expect(buildRunCommand({ kind: 'none' }, '/p')).toBeNull()
    expect(buildRunCommand({ kind: 'open', rel: 'index.html' }, '/p')).toBeNull()
  })
  for (const sh of shells) {
    for (const [label, mk] of names) {
      it(`${sh.name} ${label}: 印が作られず、偽のコマンドが正しいフォルダで呼ばれる`, () => {
        const dir = join(tmp, mk('KOTO_MARK'))
        mkdirSync(dir)
        for (const plan of plans) {
          const cmd = buildRunCommand(plan, dir) as string
          const r = spawnSync(sh.path, sh.path.endsWith('zsh') ? ['-f', '-c', cmd] : ['-c', cmd], {
            env: { PATH: `${bin}:/usr/bin:/bin`, CALL_LOG: log }, cwd: tmp,
          })
          expect(r.status, cmd).toBe(0)
        }
        expect(findNamed(tmp, 'KOTO_MARK')).toEqual([])
        const lines = readFileSync(log, 'utf-8').trim().split('\n')
        expect(lines.length).toBeGreaterThanOrEqual(plans.length)
        // 偽のコマンドは cd した先で呼ばれる（pwd は realpath になりうるので末尾の名前で見る）
        for (const l of lines) expect(l.startsWith('/')).toBe(true)
        expect(lines.every(l => l.split('|')[0].endsWith(dir.split('/').pop() as string))).toBe(true)
      })
    }
  }
})
