// 本物のシェルで、組み立てたコマンドを動かす（rsync だけ偽物。本物の rsync・ssh は呼ばない）。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildRentalPublishCommand, armRentalPublishDone, handleKotoOsc, clearRentalPendingForTest } from '../src/renderer/rentalPublish'
import { rentalPublishPatch } from '../src/renderer/projectMeta'

const shells = [
  { name: 'sh', path: '/bin/sh', ok: existsSync('/bin/sh') },
  { name: 'bash', path: '/bin/bash', ok: existsSync('/bin/bash') },
  { name: 'zsh', path: '/bin/zsh', ok: existsSync('/bin/zsh') },
]

let tmp: string, root: string, proj: string, bin: string, log: string
beforeEach(() => {
  clearRentalPendingForTest()
  tmp = mkdtempSync(join(tmpdir(), 'koto-rental-'))
  proj = join(tmp, 'proj'); root = join(proj, 'public'); bin = join(tmp, 'bin'); log = join(tmp, 'rsync.log')
  mkdirSync(root, { recursive: true }); mkdirSync(join(proj, 'app')); mkdirSync(bin)
  writeFileSync(join(bin, 'rsync'),
    '#!/bin/sh\necho "$*" >> "$RSYNC_LOG"\ncase "$*" in\n  *"/www/"*) exit "${FAIL_WWW:-0}";;\n  *"/app/"*) exit "${FAIL_APP:-0}";;\nesac\nexit 0\n')
  chmodSync(join(bin, 'rsync'), 0o755)
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const A = { account: 'acc', host: 'acc.example.invalid' }

function run(shell: string, o: { withApp: boolean; failWww?: string; failApp?: string; rootDir?: string; projDir?: string }) {
  const publishedAt = '2026-12-03T00:00:00.000Z'
  const armed = armRentalPublishDone({ projectDir: o.projDir ?? proj, ...A, publishedAt })
  const cmd = buildRentalPublishCommand({ root: o.rootDir ?? root, projectDir: o.projDir ?? proj, ...A, withApp: o.withApp, doneSnippet: armed.snippet, failSnippet: armed.failSnippet }) as string
  // zsh は -f で ~/.zshenv などを読ませない（そこで PATH の前に本物の rsync を足していると、偽物より先に呼ばれる）
  const r = spawnSync(shell, shell.endsWith('zsh') ? ['-f', '-c', cmd] : ['-c', cmd], {
    env: { PATH: `${bin}:/usr/bin:/bin`, RSYNC_LOG: log, FAIL_WWW: o.failWww ?? '0', FAIL_APP: o.failApp ?? '0' },
    cwd: tmp,
  })
  return { cmd, out: r.stdout.toString('latin1'), publishedAt }
}
const OSC_RE = /\x1b\]7739;(koto-rental-done;[0-9a-f]{32})\x07/g
const signals = (out: string) => [...out.matchAll(OSC_RE)].map(m => m[1])
const FAIL_OSC_RE = /\x1b\]7739;(koto-rental-failed;[0-9a-f]{32})\x07/g
const failSignals = (out: string) => [...out.matchAll(FAIL_OSC_RE)].map(m => m[1])

for (const sh of shells) {
  describe(`本物のシェルで動かす: ${sh.name}`, () => {
    it.skipIf(!sh.ok)('rsync が全部成功 → 合図がちょうど1回出て、記録が1回書かれる', async () => {
      const r = run(sh.path, { withApp: true })
      expect(r.cmd).not.toMatch(/[\x1b\x07]/)
      expect(r.cmd).not.toContain('$?')
      expect(failSignals(r.out)).toHaveLength(0)
      const sig = signals(r.out)
      expect(sig).toHaveLength(1)
      const merge = vi.fn(async () => ({}))
      expect(await handleKotoOsc(sig[0], { merge, notify: () => {} })).toBe(true)
      expect(merge).toHaveBeenCalledTimes(1)
      expect(merge).toHaveBeenCalledWith(proj, rentalPublishPatch({ ...A, publishedAt: r.publishedAt }))
      const calls = readFileSync(log, 'utf-8').trim().split('\n')
      expect(calls).toHaveLength(2)
      expect(calls[0]).toContain(':/home/acc/www/')
      expect(calls[1]).toContain(':/home/acc/app/')
    })

    it.skipIf(!sh.ok)('withApp でなければ www だけ送る', () => {
      const r = run(sh.path, { withApp: false })
      expect(signals(r.out)).toHaveLength(1)
      expect(readFileSync(log, 'utf-8').trim().split('\n')).toHaveLength(1)
    })

    it.skipIf(!sh.ok)('www の rsync が失敗 → 合図なし・記録なし', () => {
      const r = run(sh.path, { withApp: true, failWww: '23' })
      expect(signals(r.out)).toHaveLength(0)
      expect(failSignals(r.out)).toHaveLength(1)
    })

    it.skipIf(!sh.ok)('app の rsync だけ失敗 → 合図なし', () => {
      const r = run(sh.path, { withApp: true, failApp: '23' })
      expect(signals(r.out)).toHaveLength(0)
      expect(failSignals(r.out)).toHaveLength(1)
      expect(readFileSync(log, 'utf-8').trim().split('\n')).toHaveLength(2)
    })

    it.skipIf(!sh.ok)('root が無い（cd 失敗）→ 合図なし・rsync も呼ばない', () => {
      const r = run(sh.path, { withApp: true, rootDir: join(tmp, 'nothing') })
      expect(signals(r.out)).toHaveLength(0)
      expect(failSignals(r.out)).toHaveLength(1)
      expect(existsSync(log)).toBe(false)
    })
  })
}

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

// ── 危ないフォルダ名（C3）。$(…)・`…`・!・" がシェルに読まれないこと ──
const NAMES: Array<[string, (mark: string) => string]> = [
  ['a b', () => 'a b'],
  ["x'y", () => "x'y"],
  ['d"q', () => 'd"q'],
  ['bang!!x', () => 'bang!!x'],
  ['sub$(touch)', m => `sub$(touch ${m})`],
  ['backtick', m => `bt\`touch ${m}\``],
  ['日本語', () => '日本語のフォルダ'],
]
for (const sh of shells) {
  describe(`危ないフォルダ名: ${sh.name}`, () => {
    for (const [label, mk] of NAMES) {
      it.skipIf(!sh.ok)(`${label}: 印が作られず、偽の rsync が正しいパスを受ける`, () => {
        const pdir = join(tmp, mk('KOTO_MARK'))
        const rdir = join(pdir, 'public')
        mkdirSync(join(pdir, 'app'), { recursive: true }); mkdirSync(rdir, { recursive: true })
        const r = run(sh.path, { withApp: true, rootDir: rdir, projDir: pdir })
        expect(findNamed(tmp, 'KOTO_MARK')).toEqual([])
        expect(signals(r.out)).toHaveLength(1)
        const calls = readFileSync(log, 'utf-8').trim().split('\n')
        expect(calls).toHaveLength(2)
        expect(calls[1]).toContain(`${pdir}/app/`)
      })
    }
    it.skipIf(!sh.ok)('改行・制御文字入りのパスは組み立てず null', () => {
      const ar = armRentalPublishDone({ projectDir: proj, ...A, publishedAt: 'x' })
      const snip = ar.snippet, failSnippet = ar.failSnippet
      expect(buildRentalPublishCommand({ root: 'a\nb', projectDir: proj, ...A, withApp: false, doneSnippet: snip, failSnippet })).toBeNull()
      expect(buildRentalPublishCommand({ root, projectDir: 'a\x1bb', ...A, withApp: true, doneSnippet: snip, failSnippet })).toBeNull()
    })
  })
}

describe('コマンドの末尾の並び（P-177）', () => {
  it('… && echo … && <done> || <fail> の順で、$? を使わない', () => {
    const a = armRentalPublishDone({ projectDir: proj, ...A, publishedAt: 'x' })
    const cmd = buildRentalPublishCommand({ root, projectDir: proj, ...A, withApp: true, doneSnippet: a.snippet, failSnippet: a.failSnippet }) as string
    expect(cmd.endsWith(` && echo '==> 公開完了: https://${A.host}/' && ${a.snippet} || ${a.failSnippet}`)).toBe(true)
    expect(cmd).not.toContain('$?')
    expect(a.failSnippet).toMatch(/^printf '\\033\]7739;koto-rental-failed;[0-9a-f]{32}\\007'$/)
    // done の行より前の並び（cd → rsync www → rsync app → echo）は変わらない
    const idx = ['cd ', 'rsync -avz', "/app/\"", "echo '==> 公開完了"].map(t => cmd.indexOf(t))
    expect([...idx].sort((x, y) => x - y)).toEqual(idx)
  })
})
