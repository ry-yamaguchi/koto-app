import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { splitFailureDetail } from '../src/shared/failureDetail'
import { SSH_AUTH_FAILED_TEXT, SSH_KEY_PERMISSION_CMD_TEXT, SSH_KEY_PERMISSION_TEXT } from '../src/shared/serverEdit'

// サーバーのファイル（ssh/scp）とさくらのVPS（ssh/ssh-keyscan）。回線が途中で切れた・経路が無い・時間切れの失敗が、
// 英語の stderr のままではなく日本語の文＋最後の行の詳細（stderr の原文）で返ること。
// 手元のファイルの失敗（取得先フォルダを作れない）も同じ。

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  stderr: '',
  killed: false,
  spawnStderr: '',
  spawnTimeout: false,
  /** コマンドごとの出力（無ければ spawnStderr だけを返して失敗する）。 */
  script: null as null | ((cmd: string) => { stdout?: string; stderr?: string; code?: number } | null),
  /** execFile（ssh・scp）の台本。null なら、いつも h.stderr で失敗する。 */
  exec: null as null | ((cmd: string, args: string[]) => { exitCode?: number; stderr?: string; write?: string }),
  calls: [] as Array<{ cmd: string; args: string[] }>,
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: any[]) => any) => { h.handlers.set(channel, fn) } },
}))
vi.mock('child_process', () => ({
  execFile: (c: string, a: string[], _o: unknown, cb: (err: unknown, stdout: string, stderr: string) => void) => {
    h.calls.push({ cmd: c, args: a })
    if (h.exec) {
      const out = h.exec(c, a)
      if (out.write !== undefined) fs.writeFileSync(a[a.length - 1], out.write)
      const failed = (out.exitCode ?? 0) !== 0
      cb(failed ? Object.assign(new Error('Command failed'), { code: out.exitCode }) : null, '', out.stderr ?? '')
      return
    }
    cb(Object.assign(new Error('Command failed'), { code: 255, killed: h.killed }), '', h.stderr)
  },
  spawn: (cmd: string) => {
    const scripted = h.script?.(cmd) ?? null
    const child: any = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.stdin = { write() {}, end() {} }
    child.kill = () => { setImmediate(() => child.emit('close', null)) }
    setImmediate(() => {
      if (h.spawnTimeout) return
      const out = scripted ?? { stderr: h.spawnStderr, code: 255 }
      if (out.stdout) child.stdout.emit('data', Buffer.from(out.stdout))
      if (out.stderr) child.stderr.emit('data', Buffer.from(out.stderr))
      child.emit('close', out.code ?? 0)
    })
    return child
  },
}))

import { registerRemoteHandlers } from '../src/main/ipc/remote'
import { registerVpsHandlers } from '../src/main/ipc/vps'
registerRemoteHandlers({} as any)
registerVpsHandlers({} as any)

const call = (ch: string, ...a: any[]) => h.handlers.get(ch)!({}, ...a)
const ARGS = { host: 'example.sakura.ne.jp', account: 'user1' }

beforeEach(() => { h.stderr = ''; h.killed = false; h.spawnStderr = ''; h.spawnTimeout = false; h.script = null; h.exec = null; h.calls = [] })

describe('サーバーのファイル（remote:*）', () => {
  const NETWORK: Array<[string, string, string]> = [
    ['経路が無い', 'ssh: connect to host example.sakura.ne.jp port 22: Network is unreachable', 'インターネットに接続できませんでした'],
    ['ホストへの経路が無い', 'ssh: connect to host example.sakura.ne.jp port 22: No route to host', 'インターネットに接続できませんでした'],
    ['相手に切られた', 'Connection reset by 203.0.113.9 port 22', '通信が途中で切れました'],
    ['相手が閉じた', 'Connection closed by 203.0.113.9 port 22', '通信が途中で切れました'],
  ]
  for (const [name, stderr, head] of NETWORK) {
    it(`★ remote:test（読み取り）${name}: 日本語の文＋詳細に stderr`, async () => {
      h.stderr = stderr
      const r = await call('remote:test', ARGS)
      const { text, detail } = splitFailureDetail(r.message)
      expect(text).toContain(head)
      expect(detail).toContain(stderr)
      expect(r.message.endsWith(detail)).toBe(true)
    })
  }

  it('★ 時間切れで止めた（stderr が空）remote:list: 「操作に失敗しました。」ではなく時間切れの文', async () => {
    h.killed = true
    const r = await call('remote:list', ARGS)
    expect(splitFailureDetail(r.message).text).toContain('時間内に返事がありませんでした')
  })

  it('★ remote:upload（書き込み）の途中で切れたら「済んだか確認できていません」。バックアップの場所は詳細の行に入る', async () => {
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-up-'))
    try {
      // 先に取得して、取得元の記録を作る（取得の scp は成功させ、手元に書く）。ssh は成功、アップロードの scp だけ失敗する
      let uploading = false
      h.exec = (cmd, args) => {
        if (cmd === 'scp' && !uploading) return { write: 'body' }
        if (cmd === 'scp') return { exitCode: 255, stderr: 'client_loop: send disconnect: Broken pipe' }
        return {}
      }
      const dl = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/www/index.html' })
      expect(dl.ok).toBe(true)
      uploading = true
      const r = await call('remote:upload', { ...ARGS, projectDir: proj, rel: 'www/index.html' })
      expect(r.ok).toBe(false)
      expect(r.backedUp).toBe(true)
      const { text, detail } = splitFailureDetail(r.message)
      expect(text).toContain('確認できていません')
      expect(text).toContain('サーバーのファイル一覧')
      expect(text).not.toContain('バックアップ')
      expect(detail).toContain('バックアップ: ')
      expect(detail).toContain(r.backupPath)
      expect(detail).toContain('Broken pipe')
    } finally { fs.rmSync(proj, { recursive: true, force: true }) }
  })

  it('個別の文（鍵認証・名前が引けない）', async () => {
    h.stderr = 'user1@example.sakura.ne.jp: Permission denied (publickey).'
    expect(splitFailureDetail((await call('remote:test', ARGS)).message).text).toMatch(/^鍵認証で接続できませんでした。/)
    h.stderr = 'ssh: Could not resolve hostname x: nodename nor servname provided'
    expect(splitFailureDetail((await call('remote:test', ARGS)).message).text).toMatch(/^ホスト名を解決できませんでした。/)
  })

  const KEY_PERM_STDERR = [
    '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
    '@         WARNING: UNPROTECTED PRIVATE KEY FILE!          @',
    '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
    "Permissions 0644 for '/x/.ssh/id_ecdsa' are too open.",
    'It is required that your private key files are NOT accessible by others.',
    'This private key will be ignored.',
    'Load key "/x/.ssh/id_ecdsa": bad permissions',
    'user1@h: Permission denied (publickey).',
  ].join('\n')

  it('★ 鍵の権限の誤り: remote:test・remote:list は keyPath を返し、文は SSH_KEY_PERMISSION_CMD_TEXT', async () => {
    h.stderr = KEY_PERM_STDERR
    for (const [ch, a] of [['remote:test', ARGS], ['remote:list', { ...ARGS, path: '/home/user1/www' }]] as const) {
      const r = await call(ch, a)
      expect(r.ok).toBe(false)
      expect(r.keyPath).toBe('/x/.ssh/id_ecdsa')
      expect(splitFailureDetail(r.message).text.startsWith(SSH_KEY_PERMISSION_CMD_TEXT)).toBe(true)
    }
  })

  it('★ 鍵の権限の誤りでも鍵のパスが取れないとき・鍵認証だけのときは keyPath を付けない', async () => {
    h.stderr = 'Load key "id_ecdsa": bad permissions'
    const r1 = await call('remote:test', ARGS)
    expect('keyPath' in r1).toBe(false)
    expect(splitFailureDetail(r1.message).text.startsWith(SSH_KEY_PERMISSION_TEXT)).toBe(true)
    h.stderr = 'user1@h: Permission denied (publickey).'
    const r2 = await call('remote:list', ARGS)
    expect('keyPath' in r2).toBe(false)
    expect(splitFailureDetail(r2.message).text.startsWith(SSH_AUTH_FAILED_TEXT)).toBe(true)
  })

  it('見分けられない stderr は今までどおり原文のまま', async () => {
    h.stderr = 'something unexpected'
    expect((await call('remote:test', ARGS)).message).toBe('something unexpected')
  })

  it('★ remote:download: 取得先のフォルダを作れない手元の失敗は日本語の文＋詳細（EACCES を英語のまま出さない）。ssh・scp は呼ばない', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-dl-'))
    fs.chmodSync(root, 0o500)
    try {
      h.exec = () => ({})
      const r = await call('remote:download', { ...ARGS, projectDir: root, remotePath: '/home/user1/www/a.html' })
      const { text, detail } = splitFailureDetail(r.message)
      expect(text).not.toMatch(/^EACCES/)
      expect(text).toContain('書き込めません')
      expect(detail).toContain('EACCES')
      expect(h.calls).toEqual([])
    } finally { fs.chmodSync(root, 0o700); fs.rmSync(root, { recursive: true, force: true }) }
  })
})

describe('さくらのVPS（vps:*）', () => {
  const KEYLINE = 'vps.example.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'
  const key = "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----"

  it('★ vps:scanHostKey: 経路が無い stderr は日本語の文＋詳細', async () => {
    h.spawnStderr = 'connect (vps.example.com): Network is unreachable'
    const r = await call('vps:scanHostKey', 'vps.example.com', 22)
    expect(r.ok).toBe(false)
    const { text, detail } = splitFailureDetail(r.message)
    expect(text).toContain('インターネットに接続できませんでした')
    expect(detail).toContain('Network is unreachable')
  })

  it('★ vps:scanHostKey: 回線以外の失敗は、今までの文に stderr を詳細として添える', async () => {
    h.spawnStderr = 'getaddrinfo vps.example.com: nodename nor servname provided, or not known'
    const r = await call('vps:scanHostKey', 'vps.example.com', 22)
    const { text, detail } = splitFailureDetail(r.message)
    expect(text).toMatch(/^ホスト鍵を取得できませんでした/)
    expect(detail).toContain('nodename nor servname')
  })

  const FP = 'SHA256:abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN012'
  /** keyscan と ssh-keygen は成功し、最後の ssh だけが指定の stderr で失敗する。 */
  const sshFails = (stderr: string) => {
    h.script = cmd => cmd === 'ssh-keyscan' ? { stdout: `${KEYLINE}\n`, code: 0 }
      : cmd === 'ssh-keygen' ? { stdout: `256 ${FP} vps.example.com (ED25519)\n`, code: 0 }
        : { stderr, code: 255 }
  }

  it('★ vps:testConnection（読み取り）: 途中で切れた ssh は切れた文＋詳細', async () => {
    sshFails('Connection reset by 203.0.113.9 port 22')
    const r = await call('vps:testConnection', 'vps.example.com', 22, 'deploy', key, FP)
    expect(r.ok).toBe(false)
    const { text, detail } = splitFailureDetail(r.message)
    expect(text).toContain('通信が途中で切れました')
    expect(detail).toContain('Connection reset by')
    expect(r.message.endsWith(detail)).toBe(true)
  })

  it('★ vps:hardenSshd（書き込み）: 同じ切れ方でも「済んだか確認できていません」', async () => {
    sshFails('Connection closed by 203.0.113.9 port 22')
    const r = await call('vps:hardenSshd', 'vps.example.com', 22, 'deploy', key, FP)
    expect(splitFailureDetail(r.message).text).toContain('確認できていません')
    expect(splitFailureDetail(r.message).detail).toContain('Connection closed by')
  })

  it('従来の個別の文（接続拒否）にも詳細が付く', async () => {
    sshFails('ssh: connect to host vps.example.com port 22: Connection refused')
    const r = await call('vps:testConnection', 'vps.example.com', 22, 'deploy', key, FP)
    const { text, detail } = splitFailureDetail(r.message)
    expect(text).toMatch(/^接続を拒否されました/)
    expect(detail).toContain('Connection refused')
  })

  it('見分けられない ssh の stderr は今までどおり原文のまま', async () => {
    sshFails('something unexpected')
    expect((await call('vps:testConnection', 'vps.example.com', 22, 'deploy', key, FP)).message).toBe('something unexpected')
  })
})
