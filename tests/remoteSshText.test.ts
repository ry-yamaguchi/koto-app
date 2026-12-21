import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { friendlySshError, sshConnectFailureText, sshTransportFailureText, sshKeyPathOf } from '../src/main/remoteSshText'
import { splitFailureDetail } from '../src/shared/failureDetail'
import {
  SSH_AUTH_FAILED_TEXT,
  SSH_KEY_GUIDE_TITLE,
  SSH_KEY_PERMISSION_CMD_TEXT,
  SSH_KEY_PERMISSION_TEXT,
  keyChmodCommandOf,
} from '../src/shared/serverEdit'

// ssh の失敗の文（鍵認証・鍵の権限）の振る舞い。実測の stderr の形で固定する。

const BANNER = '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@'
const permStderr = (keyPath: string): string => [
  BANNER,
  '@         WARNING: UNPROTECTED PRIVATE KEY FILE!          @',
  BANNER,
  `Permissions 0644 for '${keyPath}' are too open.`,
  'It is required that your private key files are NOT accessible by others.',
  'This private key will be ignored.',
  `Load key "${keyPath}": bad permissions`,
  'user1@h: Permission denied (publickey).',
].join('\n')

const textOf = (m: string): string => splitFailureDetail(m).text
const detailOf = (m: string): string => splitFailureDetail(m).detail

describe('鍵認証の失敗', () => {
  for (const s of [
    'user1@example.sakura.ne.jp: Permission denied (publickey,password,keyboard-interactive).',
    'Permission denied (publickey).',
  ]) {
    it(`${s.slice(-40)} は SSH_AUTH_FAILED_TEXT で始まる`, () => {
      expect(textOf(friendlySshError(s)).startsWith(SSH_AUTH_FAILED_TEXT)).toBe(true)
    })
  }

  it('鍵認証の文は 🔰 の題を名指す', () => {
    expect(SSH_AUTH_FAILED_TEXT).toContain(SSH_KEY_GUIDE_TITLE)
  })
})

describe('鍵の権限の失敗', () => {
  it('実測の形（Permission denied (publickey) が続く）でも鍵認証でなく権限の文になる', () => {
    expect(textOf(friendlySshError(permStderr('/x/.ssh/id_ecdsa'))).startsWith(SSH_KEY_PERMISSION_TEXT)).toBe(true)
  })

  it('bad permissions の行だけでも権限の文', () => {
    expect(textOf(friendlySshError('Load key "/x/k": bad permissions')).startsWith(SSH_KEY_PERMISSION_TEXT)).toBe(true)
  })

  it('長い鍵のパス: 詳細の行がパスを丸ごと含み、@ の飾りの行を含まない', () => {
    const p = '/opt/keys/' + 'k'.repeat(70)
    expect(p.length).toBe(80)
    const m = friendlySshError(permStderr(p))
    expect(detailOf(m)).toContain(p)
    expect(detailOf(m)).not.toContain('@@@@')
  })

  it('詳細は @ だけの飾りの行を落とし、文の行（WARNING・Load key）は残す', () => {
    const m = friendlySshError(permStderr('/x/.ssh/id_ecdsa'))
    expect(detailOf(m)).toContain('WARNING: UNPROTECTED PRIVATE KEY FILE!')
    expect(detailOf(m)).toContain('Load key "/x/.ssh/id_ecdsa"')
  })

  it('文の定数は chmod 600 と「🔌 接続テスト」を含み、コマンドの文は「詳細」を含まない', () => {
    expect(SSH_KEY_PERMISSION_TEXT).toContain('chmod 600')
    expect(SSH_KEY_PERMISSION_TEXT).toContain('「🔌 接続テスト」')
    expect(SSH_KEY_PERMISSION_CMD_TEXT).toContain('chmod')
    expect(SSH_KEY_PERMISSION_CMD_TEXT).toContain('「🔌 接続テスト」')
    expect(SSH_KEY_PERMISSION_CMD_TEXT).not.toContain('詳細')
  })
})

describe('鍵の文にならない失敗', () => {
  it('ホームの中の ls の Permission denied は原文のまま', () => {
    const s = 'ls: /home/user1/www/x: Permission denied'
    expect(friendlySshError(s)).toBe(s)
    const s2 = 'scp: /home/user1/app/config.php: Permission denied'
    expect(friendlySshError(s2)).toBe(s2)
  })

  it('password.txt を含む No such file は「見つかりませんでした」', () => {
    const m = friendlySshError('ls: /home/user1/www/password.txt: No such file or directory')
    expect(textOf(m)).toBe('指定したファイルまたはフォルダが見つかりませんでした。')
  })

  it('鍵情報・接続拒否は「サーバー」の文', () => {
    expect(textOf(friendlySshError('Host key verification failed.')).startsWith('サーバーの鍵情報の確認でエラーになりました。')).toBe(true)
    expect(textOf(friendlySshError('ssh: connect to host h port 22: Connection refused')).startsWith('サーバーに接続できませんでした（タイムアウト/接続拒否）。')).toBe(true)
  })

  it('sshTransportFailureText は no such file に null、接続の失敗には文を返す', () => {
    expect(sshTransportFailureText('ls: x: No such file or directory')).toBeNull()
    expect(sshTransportFailureText('Permission denied (publickey).')).not.toBeNull()
    expect(sshConnectFailureText('something unexpected')).toBeNull()
  })
})

describe('鍵のパス（T10a）', () => {
  it('sshKeyPathOf は Load key の行から取る（空白を含むパスも）', () => {
    expect(sshKeyPathOf(permStderr('/x/.ssh/id_ecdsa'))).toBe('/x/.ssh/id_ecdsa')
    expect(sshKeyPathOf(permStderr('/Users/a b/.ssh/id_ecdsa'))).toBe('/Users/a b/.ssh/id_ecdsa')
  })

  it('取れない形は null', () => {
    expect(sshKeyPathOf('Load key "id_ecdsa": bad permissions')).toBeNull()
    expect(sshKeyPathOf('Load key "/x/a\u0007b": bad permissions')).toBeNull()
    expect(sshKeyPathOf('Load key "/x/k": invalid format')).toBeNull()
    expect(sshKeyPathOf([BANNER, "Permissions 0644 for '/x/k' are too open.", 'This private key will be ignored.'].join('\n'))).toBeNull()
    expect(sshKeyPathOf('Permission denied (publickey).')).toBeNull()
  })

  it('keyCommandShown: true で SSH_KEY_PERMISSION_CMD_TEXT・なしで SSH_KEY_PERMISSION_TEXT', () => {
    const s = permStderr('/x/.ssh/id_ecdsa')
    expect(textOf(friendlySshError(s, { keyCommandShown: true })).startsWith(SSH_KEY_PERMISSION_CMD_TEXT)).toBe(true)
    expect(textOf(friendlySshError(s)).startsWith(SSH_KEY_PERMISSION_TEXT)).toBe(true)
  })

  it('Load key の行が無ければ keyCommandShown: true でも SSH_KEY_PERMISSION_TEXT', () => {
    const s = [BANNER, '@         WARNING: UNPROTECTED PRIVATE KEY FILE!          @', "Permissions 0644 for '/x/k' are too open.", 'user1@h: Permission denied (publickey).'].join('\n')
    expect(textOf(friendlySshError(s, { keyCommandShown: true })).startsWith(SSH_KEY_PERMISSION_TEXT)).toBe(true)
  })

  it('keyChmodCommandOf: 引用符を含むパスは囲まれ、囲めないものは null', () => {
    expect(keyChmodCommandOf("/tmp/it's a key")).toBe("chmod 600 '/tmp/it'\\''s a key'")
    expect(keyChmodCommandOf('id_ecdsa')).toBeNull()
    expect(keyChmodCommandOf('/x/a\nb')).toBeNull()
    expect(keyChmodCommandOf('')).toBeNull()
  })

  it('keyChmodCommandOf のコマンドを実際に走らせると、そのファイルだけ権限が 600 になる', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-key-'))
    try {
      const key = path.join(dir, "my 'key")
      const other = path.join(dir, 'other')
      fs.writeFileSync(key, 'k'); fs.writeFileSync(other, 'o')
      fs.chmodSync(key, 0o644); fs.chmodSync(other, 0o644)
      const r = spawnSync('/bin/sh', ['-c', keyChmodCommandOf(key)!])
      expect(r.status).toBe(0)
      expect(fs.statSync(key).mode & 0o777).toBe(0o600)
      expect(fs.statSync(other).mode & 0o777).toBe(0o644)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
})
