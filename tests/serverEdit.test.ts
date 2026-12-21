import { describe, it, expect } from 'vitest'
import * as path from 'node:path'
import {
  homeAbsOf, isHomeRel, backupDirOf, backupPathOf, backupDisplayPathOf, entryMatches, parseServerEditRecord,
  partialNameOf, isPartialName, localConflictText,
  UPLOAD_ORIGIN_UNKNOWN, LIST_ORIGIN_UNKNOWN_NOTE, LOCAL_PATH_CONFLICT_TEXT, BACKUP_FAILED_TEXT, RECORD_COPY_FAILED_TEXT, backupKeptText,
  ORIGIN_UNKNOWN_LABEL, REVEAL_BUTTON_LABEL, SERVER_EDIT_DIR, REMOTE_BACKUP_DIR,
  SSH_AUTH_FAILED_TEXT, SSH_KEY_PERMISSION_TEXT, SSH_KEY_PERMISSION_CMD_TEXT, SSH_KEY_GUIDE_LEAD,
  KEY_CMD_EXISTS, KEY_CMD_BOTH, KEY_CMD_NOTFOUND, KEY_CMD_FAILED, KEY_CMD_DONE,
} from '../src/shared/serverEdit'
import { splitFailureDetail } from '../src/shared/failureDetail'
import { createSerialQueue } from '../src/shared/serialQueue'

const A = 'user1'
const ENTRY = { host: 'h.example', account: A, remotePath: '/home/user1/www/index.html', fetchedAt: '2026-12-08T00:00:00.000Z' }

describe('homeAbsOf', () => {
  it.each([
    ['~/app/x', 'app/x'],
    ['app/x', 'app/x'],
    ['/home/user1/www/x', 'www/x'],
  ])('%s は通る', (input, rel) => {
    expect(homeAbsOf(input, A)).toEqual({ abs: `/home/user1/${rel}`, homeRel: rel })
  })
  it.each(['~', '/home/user1', '/etc/x', '/home/other/x', '~/a~b', 'a/../b', './', '~/.'])('%s は投げる', (input) => {
    expect(() => homeAbsOf(input, A)).toThrow()
  })
  it('返す homeRel は isHomeRel を満たす', () => {
    expect(isHomeRel(homeAbsOf('~/a//b/./c', A).homeRel)).toBe(true)
  })
})

describe('isHomeRel', () => {
  it('正しい例', () => {
    expect(isHomeRel('www/index.html')).toBe(true)
  })
  it.each(['', '/x', 'x/', 'a//b', 'a/./b', 'a/../b', '~/x', 'a~b', 'a b', 1, null, undefined])('%s は偽', (v) => {
    expect(isHomeRel(v)).toBe(false)
  })
})

describe('バックアップの場所', () => {
  it('段のあるもの', () => {
    expect(backupDirOf(A, 'app/config.php')).toBe('/home/user1/koto-backup/app')
    expect(backupPathOf(A, 'app/config.php', 'S')).toBe('/home/user1/koto-backup/app/config.php.bak-S')
    expect(backupDisplayPathOf('app/config.php')).toBe('~/koto-backup/app/config.php.bak-…')
  })
  it('段が1つのもの', () => {
    expect(backupDirOf(A, 'index.html')).toBe('/home/user1/koto-backup')
  })
  it('フォルダは、バックアップのパスの親と同じ', () => {
    for (const rel of ['app/config.php', 'index.html', 'a/b/c.txt']) {
      expect(backupDirOf(A, rel)).toBe(path.posix.dirname(backupPathOf(A, rel, '20261208')))
    }
  })
})

describe('entryMatches', () => {
  it('合う行', () => {
    expect(entryMatches(ENTRY, 'h.example', A, 'www/index.html')).toBe(true)
  })
  it('host 違い・account 違い・remotePath 違い・undefined は偽', () => {
    expect(entryMatches(ENTRY, 'other.example', A, 'www/index.html')).toBe(false)
    expect(entryMatches({ ...ENTRY, account: 'user2' }, 'h.example', 'user2', 'www/index.html')).toBe(false)
    expect(entryMatches(ENTRY, 'h.example', 'user2', 'www/index.html')).toBe(false)
    // 記録の account だけが違う（送り先の文字列は同じ）
    expect(entryMatches({ ...ENTRY, account: 'user2' }, 'h.example', A, 'www/index.html')).toBe(false)
    expect(entryMatches(ENTRY, 'h.example', A, 'www/other.html')).toBe(false)
    expect(entryMatches(undefined, 'h.example', A, 'www/index.html')).toBe(false)
  })
})

describe('parseServerEditRecord', () => {
  it('正しい記録', () => {
    expect(parseServerEditRecord(JSON.stringify({ version: 1, files: { 'www/index.html': ENTRY } }))).toEqual({ version: 1, files: { 'www/index.html': ENTRY } })
  })
  it('壊れた JSON・version 違い・files が配列は null', () => {
    expect(parseServerEditRecord('{')).toBeNull()
    expect(parseServerEditRecord(JSON.stringify({ version: 2, files: {} }))).toBeNull()
    expect(parseServerEditRecord(JSON.stringify({ version: 1, files: [] }))).toBeNull()
    expect(parseServerEditRecord('null')).toBeNull()
  })
  it('キーが isHomeRel でない行・項目の足りない行を落とす', () => {
    const r = parseServerEditRecord(JSON.stringify({ version: 1, files: { '../x': ENTRY, '/abs': ENTRY, ok: ENTRY, bad: { host: 'h' } } }))
    expect(Object.keys(r!.files)).toEqual(['ok'])
  })
})

describe('一時の名前', () => {
  it('partialNameOf は isPartialName を満たし、ふつうの名前は満たさない', () => {
    expect(isPartialName(partialNameOf('x.php', 'deadbeef'))).toBe(true)
    expect(isPartialName('x.php')).toBe(false)
    expect(isPartialName('.x.php')).toBe(false)
  })
})

describe('画面の文の定数', () => {
  const texts = [UPLOAD_ORIGIN_UNKNOWN, LIST_ORIGIN_UNKNOWN_NOTE, localConflictText('a'), LOCAL_PATH_CONFLICT_TEXT, BACKUP_FAILED_TEXT, RECORD_COPY_FAILED_TEXT, backupKeptText('~/koto-backup/x.bak-1'),
    SSH_AUTH_FAILED_TEXT, SSH_KEY_PERMISSION_TEXT, SSH_KEY_PERMISSION_CMD_TEXT, SSH_KEY_GUIDE_LEAD,
    KEY_CMD_EXISTS, KEY_CMD_BOTH, KEY_CMD_NOTFOUND, KEY_CMD_FAILED, KEY_CMD_DONE]
  it('どれも 110 字以下', () => {
    for (const t of texts) expect(t.length).toBeLessThanOrEqual(110)
  })
  it('名前と合っている', () => {
    expect(UPLOAD_ORIGIN_UNKNOWN).toContain(ORIGIN_UNKNOWN_LABEL)
    expect(LIST_ORIGIN_UNKNOWN_NOTE).toContain(ORIGIN_UNKNOWN_LABEL)
    expect(localConflictText('a')).toContain(ORIGIN_UNKNOWN_LABEL)
    expect(localConflictText('a')).toContain(REVEAL_BUTTON_LABEL)
    expect(LOCAL_PATH_CONFLICT_TEXT).toContain(REVEAL_BUTTON_LABEL)
    expect(localConflictText('a/b').startsWith(`手元の ${SERVER_EDIT_DIR}/a/b `)).toBe(true)
    expect(BACKUP_FAILED_TEXT).toContain(`~/${REMOTE_BACKUP_DIR}`)
    expect(BACKUP_FAILED_TEXT).toContain('再度「アップロード」を押してください。')
    expect(RECORD_COPY_FAILED_TEXT).toBe('取得の記録が壊れていて写しを作れなかったため、取得していません。')
    expect(RECORD_COPY_FAILED_TEXT.split('。').filter(Boolean)).toHaveLength(1)
    expect(splitFailureDetail(RECORD_COPY_FAILED_TEXT).detail).toBe('')
  })
})

describe('createSerialQueue（shared へ移したもの）', () => {
  it('前が投げても次は走り、順に走る', async () => {
    const q = createSerialQueue()
    const order: string[] = []
    const a = q.run(async () => { order.push('a'); throw new Error('boom') })
    const b = q.run(async () => { order.push('b'); return 'ok' })
    await expect(a).rejects.toThrow('boom')
    await expect(b).resolves.toBe('ok')
    expect(order).toEqual(['a', 'b'])
  })
})
