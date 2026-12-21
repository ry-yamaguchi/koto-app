import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { readForAiCheckFs } from '../src/main/aiCheckRead'
import { AI_CHECK_READ_LIMIT_BYTES } from '../src/shared/aiCheckLimits'
import { WRITE_CHECK_READ_LIMIT_BYTES } from '../src/shared/writeCheckLimits'

let base = ''
let dir = ''
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-check-read-')))
  dir = path.join(base, 'proj')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(base, 'outside.txt'), 'secret')
})
afterEach(() => { fs.rmSync(base, { recursive: true, force: true }) })

describe('T6m readForAiCheckFs（本物のフォルダで読む）', () => {
  it('ふつうの文字は text と bytes', () => {
    fs.writeFileSync(path.join(dir, 'a.html'), '<p>x</p>')
    expect(readForAiCheckFs(dir, 'a.html')).toEqual({ state: 'text', content: '<p>x</p>', bytes: 8 })
  })
  it('先頭に NUL のある b.php は binary', () => {
    fs.writeFileSync(path.join(dir, 'b.php'), Buffer.from('<?php\0echo 1;'))
    expect(readForAiCheckFs(dir, 'b.php')).toEqual({ state: 'binary' })
  })
  it('UTF-16LE の c.html は binary', () => {
    fs.writeFileSync(path.join(dir, 'c.html'), Buffer.from([0xff, 0xfe, 0x3c, 0, 0x70, 0, 0x3e, 0]))
    expect(readForAiCheckFs(dir, 'c.html')).toEqual({ state: 'binary' })
  })
  it('先頭 8,192 バイトより後ろの NUL は text（Koto の点検と同じ境目）', () => {
    fs.writeFileSync(path.join(dir, 'd.txt'), Buffer.concat([Buffer.alloc(8192, 0x61), Buffer.from([0])]))
    expect(readForAiCheckFs(dir, 'd.txt').state).toBe('text')
  })
  it('上限を1バイト超える e.ts は too-large', () => {
    const f = path.join(dir, 'e.ts')
    fs.writeFileSync(f, '')
    fs.truncateSync(f, AI_CHECK_READ_LIMIT_BYTES + 1)
    expect(readForAiCheckFs(dir, 'e.ts')).toEqual({ state: 'too-large' })
  })
  it('無ければ missing・外を指すリンクは unreadable', () => {
    expect(readForAiCheckFs(dir, 'none.php')).toEqual({ state: 'missing' })
    fs.symlinkSync(path.join(base, 'outside.txt'), path.join(dir, 'link.txt'))
    expect(readForAiCheckFs(dir, 'link.txt')).toEqual({ state: 'unreadable' })
  })
})

describe('T6m 配線（ソースの文字列）', () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf-8')
  it('IPC の3点', () => {
    expect(read('src/main/ipc/fs.ts')).toContain("ipcMain.handle('fs:readForAiCheck', (_, root: string, rel: string) => readForAiCheckFs(root, rel))")
    expect(read('src/main/ipc/fs.ts')).not.toMatch(/fs:readForAiCheck'[^\n]*readForWriteFixFs/)
    expect(read('src/main/preload.ts')).toContain("readForAiCheck: (root: string, rel: string) => ipcRenderer.invoke('fs:readForAiCheck', root, rel),")
    expect(read('src/renderer/global.d.ts')).toContain('readForAiCheck(root: string, rel: string)')
  })
  it('securityCheck.ts は新しい口を呼び、古い口を呼ばない', () => {
    const s = read('src/renderer/securityCheck.ts')
    expect(s).toContain('window.electronAPI.fs.readForAiCheck(root, f)')
    expect(s).not.toContain('readForWriteFix')
  })
  it('読み口は readScanFileInsideDirFs を通り、readTextInsideDirFs は使わない', () => {
    const s = read('src/main/aiCheckRead.ts')
    expect(s).toContain('readScanFileInsideDirFs(')
    expect(s).not.toContain('readTextInsideDirFs')
    expect(s).toContain('readScanFileInsideDirFs(root, rel, AI_CHECK_READ_LIMIT_BYTES, PUBLISH_SCAN_SNIFF_BYTES)')
  })
  it('上限の値は 0.6.44 の読み口と同じ（変えない）', () => {
    expect(AI_CHECK_READ_LIMIT_BYTES).toBe(WRITE_CHECK_READ_LIMIT_BYTES)
    expect(AI_CHECK_READ_LIMIT_BYTES).toBe(4_000_000)
  })
})
