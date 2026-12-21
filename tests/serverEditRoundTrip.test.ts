import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { splitFailureDetail, failureCopyText } from '../src/shared/failureDetail'
import { friendlySshError } from '../src/main/remoteSshText'
import {
  BACKUP_FAILED_TEXT,
  LOCAL_PATH_CONFLICT_TEXT,
  SERVER_FILES_LIST_NAME,
  SSH_KEY_PERMISSION_TEXT,
  UPLOAD_ORIGIN_UNKNOWN,
  backupKeptText,
  localConflictText,
  partialNameOf,
} from '../src/shared/serverEdit'
import { uploadDoneNotice } from '../src/renderer/serverFilesText'
import { isPathInProject } from '../src/renderer/projectSwitch'

// 🗄 サーバー: 取った場所へ送り返す・送ってよいと確かめられないファイルは送らない・バックアップは ~/koto-backup の下。
// 本物の remote.ts の口（ipcMain.handle に載るもの）を、偽の execFile（ssh・scp）で通す。呼ばれた要求の一覧を検査する。

type Call = { cmd: string; args: string[] }
type Res = { exitCode?: number | null; killed?: boolean; enoent?: boolean; stdout?: string; stderr?: string }

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  calls: [] as Array<{ cmd: string; args: string[] }>,
  rules: [] as Array<{ when: (c: { cmd: string; args: string[] }) => boolean; res: { exitCode?: number | null; killed?: boolean; enoent?: boolean; stdout?: string; stderr?: string } }>,
  write: (_p: string, _c: string) => {},
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: any[]) => any) => { h.handlers.set(channel, fn) } },
}))
vi.mock('child_process', () => ({
  execFile: (cmd: string, args: string[], _o: unknown, cb: (err: unknown, stdout: string, stderr: string) => void) => {
    const call = { cmd, args }
    h.calls.push(call)
    const rule = h.rules.find(r => r.when(call))
    const res = rule ? rule.res : {}
    const failed = !!res.enoent || !!res.killed || (res.exitCode ?? 0) !== 0
    // 取得の scp（最後の引数が手元のパス）が成功なら、その手元のパスに中身を書く
    if (cmd === 'scp' && !failed && !args[args.length - 1].includes('@')) h.write(args[args.length - 1], 'remote-body')
    setImmediate(() => {
      const err = failed ? Object.assign(new Error('x'), { code: res.enoent ? 'ENOENT' : (res.exitCode ?? null), killed: !!res.killed }) : null
      cb(err, res.stdout ?? '', res.stderr ?? '')
    })
  },
}))

import { registerRemoteHandlers } from '../src/main/ipc/remote'
registerRemoteHandlers({} as any)
h.write = (p, c) => fs.writeFileSync(p, c)

const HOST = 'example.sakura.ne.jp'
const ACC = 'user1'
const ARGS = { host: HOST, account: ACC }
const call = (ch: string, ...a: any[]) => h.handlers.get(ch)!({}, ...a)

/** 呼ばれた要求の種類。ssh は target（user1@host）の後ろの最初の語 */
function kindOf(c: Call): string {
  if (c.cmd === 'scp') return c.args[c.args.length - 1].includes('@') ? 'scp-up' : 'scp-down'
  const i = c.args.findIndex(a => a.startsWith(`${ACC}@`))
  return `${c.cmd}-${c.args[i + 1]}`
}
const kinds = () => h.calls.map(kindOf)
const lastArg = (c: Call) => c.args[c.args.length - 1]
const on = (kind: string, res: Res) => { h.rules.push({ when: c => kindOf(c) === kind, res }) }

let root = ''
let proj = ''
let outside = ''
const local = (rel: string) => path.join(proj, '.server-edit', ...rel.split('/'))
const recordFile = () => path.join(proj, '.sakuraide', 'server-edit.json')

const savedTmp = process.env.TMPDIR
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'koto-se-')))
  // アップロードの写しの一時のフォルダはこのテストだけの場所へ置かせる（後片付けを外す変異でも、本物の一時置き場に残さない）
  fs.mkdirSync(path.join(root, 'tmp'))
  process.env.TMPDIR = path.join(root, 'tmp')
  proj = path.join(root, 'proj')
  outside = path.join(root, 'outside')
  fs.mkdirSync(proj)
  fs.mkdirSync(outside)
  h.calls = []
  h.rules = []
})
afterEach(() => {
  if (savedTmp === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = savedTmp
  fs.rmSync(root, { recursive: true, force: true })
})

const caseInsensitive = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-se-case-'))
  try {
    fs.mkdirSync(path.join(d, 'A'))
    return fs.existsSync(path.join(d, 'a'))
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
})()

/** 取得して記録を作り、呼ばれた要求の一覧を空に戻す */
async function fetchIt(remotePath: string): Promise<any> {
  const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath })
  expect(r.ok).toBe(true)
  h.calls = []
  return r
}
function writeRecord(files: Record<string, unknown>) {
  fs.mkdirSync(path.dirname(recordFile()), { recursive: true })
  fs.writeFileSync(recordFile(), JSON.stringify({ version: 1, files }))
}
const entry = (over: Record<string, unknown> = {}) => ({ host: HOST, account: ACC, remotePath: '/home/user1/app/x.php', fetchedAt: '2026-12-08T00:00:00.000Z', ...over })
const upload = (rel: unknown, extra: Record<string, unknown> = {}) => call('remote:upload', { ...ARGS, projectDir: proj, rel, ...extra })

describe('(a) 取った場所へ送り返す', () => {
  it('★ ~/app/config.php を取ると .server-edit/app/config.php に置かれ、アップロードの scp はちょうど同じ場所へ送る', async () => {
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/app/config.php' })
    expect(r).toEqual({ ok: true, localPath: local('app/config.php'), rel: 'app/config.php', remotePath: '/home/user1/app/config.php' })
    expect(fs.readFileSync(local('app/config.php'), 'utf-8')).toBe('remote-body')
    h.calls = []

    const u = await upload('app/config.php')
    expect(u.ok).toBe(true)
    expect(kinds()).toEqual(['ssh-mkdir', 'ssh-cp', 'scp-up'])
    const [mk, cp, scp] = h.calls
    expect(mk.args.slice(-4)).toEqual(['mkdir', '-p', '--', '/home/user1/koto-backup/app'])
    expect(cp.args.slice(-5, -1)).toEqual(['cp', '-f', '--', '/home/user1/app/config.php'])
    expect(lastArg(scp)).toBe('user1@example.sakura.ne.jp:/home/user1/app/config.php')
    // scp が送る元は手元のパスでなく、確かめた直後に取った写し（os.tmpdir() の下）
    const sent = scp.args[scp.args.length - 2]
    expect(sent).not.toBe(local('app/config.php'))
    expect(sent.startsWith(path.join(os.tmpdir(), 'koto-upload-'))).toBe(true)
    expect(path.basename(sent)).toBe('config.php')
    // 1回目のアップロードの呼び出しのどの引数にも ~/www は入らない
    for (const c of h.calls) for (const a of c.args) expect(a).not.toContain('/home/user1/www')
  })

  it('★ 続けて ~/www/app/config.php を取ると別のファイルになり、送り先は /home/user1/www/app/config.php', async () => {
    await fetchIt('/home/user1/app/config.php')
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/www/app/config.php' })
    expect(r.rel).toBe('www/app/config.php')
    expect(r.localPath).toBe(local('www/app/config.php'))
    expect(fs.existsSync(local('app/config.php'))).toBe(true)
    h.calls = []
    const u = await upload('www/app/config.php')
    expect(u.ok).toBe(true)
    expect(lastArg(h.calls[h.calls.length - 1])).toBe('user1@example.sakura.ne.jp:/home/user1/www/app/config.php')
  })

  it('~ 始まり・ホーム基準の相対でも、同じ場所（ホームからの相対）に置かれる', async () => {
    const a = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '~/app/a.php' })
    const b = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: 'app/b.php' })
    expect([a.rel, b.rel]).toEqual(['app/a.php', 'app/b.php'])
  })

  it('★ 取得の scp の取得元は、どの書き方でも /home/<a>/… の絶対パス（~ は渡さない）', async () => {
    h.calls = []
    await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '~/app/a.php' })
    await call('remote:download', { ...ARGS, projectDir: proj, remotePath: 'app/b.php' })
    expect(h.calls.filter(c => c.cmd === 'scp').map(c => c.args[c.args.length - 2])).toEqual([
      'user1@example.sakura.ne.jp:/home/user1/app/a.php',
      'user1@example.sakura.ne.jp:/home/user1/app/b.php',
    ])
  })

  it('★ projectDir がリンク越しでも、開くパスは projectDir の文字列の下（isPathInProject が true）で、一覧も送信もそのまま通る', async () => {
    const link = path.join(root, 'link')
    fs.symlinkSync(proj, link)
    const r = await call('remote:download', { ...ARGS, projectDir: link, remotePath: '/home/user1/app/x.php' })
    expect(r.ok).toBe(true)
    expect(r.localPath).toBe(path.join(link, '.server-edit', 'app', 'x.php'))
    expect(isPathInProject(r.localPath, link)).toBe(true)
    const l = await call('remote:fetchedList', { ...ARGS, projectDir: link })
    expect(l.files.map((f: any) => f.localPath)).toEqual([r.localPath])
    h.calls = []
    const u = await call('remote:upload', { ...ARGS, projectDir: link, rel: 'app/x.php' })
    expect(u.ok).toBe(true)
  })

  it('取得に偽の localPath を渡しても無視され、手元は .server-edit の下にできる', async () => {
    const evil = path.join(outside, 'evil.txt')
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/app/x.php', localPath: evil })
    expect(r.ok).toBe(true)
    expect(r.localPath).toBe(local('app/x.php'))
    expect(fs.existsSync(evil)).toBe(false)
    expect(fs.readdirSync(outside)).toEqual([])
  })

  it('アップロード済みの知らせ: 場所を必ず言う', () => {
    expect(uploadDoneNotice({ backedUp: true, backupPath: '/home/user1/koto-backup/x.bak-1' })).toBe(`アップロードしました。${backupKeptText('/home/user1/koto-backup/x.bak-1')}`)
  })
})

describe('(b) 送ってよいと確かめられないファイルは送らない', () => {
  async function expectRefused(rel: unknown, extra: Record<string, unknown> = {}) {
    h.calls = []
    const r = await upload(rel, extra)
    expect(r).toEqual({ ok: false, backedUp: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(h.calls).toEqual([])
  }

  it('★ 記録なしで手で置いたファイルは送らず、一覧では取得元不明（remotePath が null）', async () => {
    fs.mkdirSync(path.dirname(local('app/x.php')), { recursive: true })
    fs.writeFileSync(local('app/x.php'), 'hand')
    await expectRefused('app/x.php')
    const l = await call('remote:fetchedList', { ...ARGS, projectDir: proj })
    expect(l).toEqual({ ok: true, files: [{ rel: 'app/x.php', localPath: local('app/x.php'), remotePath: null }] })
  })

  const BAD_ENTRIES: Array<[string, Record<string, unknown>]> = [
    ['別の host', { host: 'other.sakura.ne.jp' }],
    ['別の account', { account: 'user2', remotePath: '/home/user2/app/x.php' }],
    ['別の account（remotePath は合っている）', { account: 'user2' }],
    ['remotePath が rel と合わない', { remotePath: '/home/user1/www/x.php' }],
  ]
  for (const [name, over] of BAD_ENTRIES) {
    it(`★ 記録が ${name}: 送らず、一覧も取得元不明`, async () => {
      fs.mkdirSync(path.dirname(local('app/x.php')), { recursive: true })
      fs.writeFileSync(local('app/x.php'), 'hand')
      writeRecord({ 'app/x.php': entry(over) })
      await expectRefused('app/x.php')
      const l = await call('remote:fetchedList', { ...ARGS, projectDir: proj })
      expect(l.files[0].remotePath).toBeNull()
    })
  }

  it('★ 記録の version が違う（読めない形）なら、中身の項目が合っていても送らない', async () => {
    await fetchIt('/home/user1/app/x.php')
    fs.writeFileSync(recordFile(), JSON.stringify({ version: 2, files: { 'app/x.php': entry() } }))
    await expectRefused('app/x.php')
  })

  it('★ rel に .. を含む・rel が無い旧い形の引数（remotePath・localPath だけ）は送らない', async () => {
    await fetchIt('/home/user1/app/x.php')
    await expectRefused('../outside/x')
    await expectRefused('app/../app/x.php')
    await expectRefused(undefined, { remotePath: '/home/user1/app/x.php', localPath: local('app/x.php') })
  })

  it('★ 手元のファイルがシンボリックリンク・ハードリンクなら送らず、一覧も取得元不明', async () => {
    await fetchIt('/home/user1/app/x.php')
    fs.writeFileSync(path.join(outside, 'real.php'), 'outside')
    fs.rmSync(local('app/x.php'))
    fs.symlinkSync(path.join(outside, 'real.php'), local('app/x.php'))
    await expectRefused('app/x.php')
    expect((await call('remote:fetchedList', { ...ARGS, projectDir: proj })).files).toEqual([])

    fs.rmSync(local('app/x.php'))
    fs.writeFileSync(local('app/x.php'), 'plain')
    fs.linkSync(local('app/x.php'), path.join(outside, 'hard.php'))
    await expectRefused('app/x.php')
    const l = await call('remote:fetchedList', { ...ARGS, projectDir: proj })
    expect(l.files.map((f: any) => [f.rel, f.remotePath])).toEqual([['app/x.php', null]])
  })

  it('★ 記録が壊れていれば送らない', async () => {
    await fetchIt('/home/user1/app/x.php')
    fs.writeFileSync(recordFile(), '{')
    await expectRefused('app/x.php')
    expect((await call('remote:fetchedList', { ...ARGS, projectDir: proj })).files.map((f: any) => f.remotePath)).toEqual([null])
  })

  it('★ rel と偽の remotePath を両方渡しても、scp の送り先は記録の /home/user1/app/config.php', async () => {
    await fetchIt('/home/user1/app/config.php')
    const r = await upload('app/config.php', { remotePath: '/home/user1/www/evil.php', localPath: path.join(outside, 'e.php') })
    expect(r.ok).toBe(true)
    const scp = h.calls.find(c => kindOf(c) === 'scp-up')!
    expect(lastArg(scp)).toBe('user1@example.sakura.ne.jp:/home/user1/app/config.php')
    expect(JSON.stringify(h.calls)).not.toContain('evil')
  })

  it('取得の記録が無い（取得前）の手元のファイルを、手元が消えたあとに送ろうとしても送らない', async () => {
    await fetchIt('/home/user1/app/x.php')
    fs.rmSync(local('app/x.php'))
    h.calls = []
    const r = await upload('app/x.php')
    expect(r.ok).toBe(false)
    expect(h.calls).toEqual([])
  })
})

describe('(c) バックアップは ~/koto-backup の下・確かめられなければ送らない', () => {
  beforeEach(async () => { await fetchIt('/home/user1/app/config.php') })

  it('★ cp の最後の引数は ~/koto-backup/app/config.php.bak-… で、返り値の backupPath と同じ。~/www の下に .bak- は無い。要求の順は mkdir → cp → scp', async () => {
    const r = await upload('app/config.php')
    expect(r.ok).toBe(true)
    expect(r.backedUp).toBe(true)
    expect(r.remotePath).toBe('/home/user1/app/config.php')
    const cp = h.calls.find(c => kindOf(c) === 'ssh-cp')!
    expect(lastArg(cp)).toMatch(/^\/home\/user1\/koto-backup\/app\/config\.php\.bak-[0-9TZ-]+$/)
    expect(lastArg(cp)).toBe(r.backupPath)
    for (const c of h.calls) for (const a of c.args) if (a.includes('.bak-')) expect(a.startsWith('/home/user1/www')).toBe(false)
    expect(kinds()).toEqual(['ssh-mkdir', 'ssh-cp', 'scp-up'])
  })

  it('★ cp が失敗し、test -e が 0（元のファイルがある）: 送らない。文の頭は BACKUP_FAILED_TEXT', async () => {
    on('ssh-cp', { exitCode: 1, stderr: 'cp: cannot create regular file: Permission denied' })
    on('ssh-test', { exitCode: 0 })
    const r = await upload('app/config.php')
    expect(r.ok).toBe(false)
    expect(r.backedUp).toBe(false)
    expect(splitFailureDetail(r.message).text).toBe(BACKUP_FAILED_TEXT)
    expect(splitFailureDetail(r.message).detail).toContain('Permission denied')
    expect(kinds()).toEqual(['ssh-mkdir', 'ssh-cp', 'ssh-test'])
  })

  it('★ cp が失敗し、test -e が 1（元のファイルが無いと確かめられた）: 送り、backedUp は false', async () => {
    on('ssh-cp', { exitCode: 1, stderr: 'cp: No such file or directory' })
    on('ssh-test', { exitCode: 1 })
    const r = await upload('app/config.php')
    expect(r).toEqual({ ok: true, backedUp: false, remotePath: '/home/user1/app/config.php' })
    expect(kinds()).toEqual(['ssh-mkdir', 'ssh-cp', 'ssh-test', 'scp-up'])
    const t = h.calls.find(c => kindOf(c) === 'ssh-test')!
    expect(t.args.slice(-2)).toEqual(['-e', '/home/user1/app/config.php'])
  })

  const UNKNOWN: Array<[string, Res]> = [
    ['255', { exitCode: 255, stderr: 'ssh: connect to host x port 22: Connection refused' }],
    ['時間切れ（exitCode は null）', { killed: true }],
    ['時間切れ（止められたあと終了コード 1 で終わった）', { killed: true, exitCode: 1 }],
    ['ssh が無い（ENOENT）', { enoent: true }],
  ]
  for (const [name, res] of UNKNOWN) {
    it(`★ cp が失敗し、test -e が ${name}: 「無い」と読まず、scp を呼ばない`, async () => {
      on('ssh-cp', { exitCode: 1, stderr: 'cp: failed' })
      on('ssh-test', res)
      const r = await upload('app/config.php')
      expect(r.ok).toBe(false)
      expect(r.backedUp).toBe(false)
      expect(kinds()).not.toContain('scp-up')
    })
  }

  it('★ mkdir が失敗: scp も cp も呼ばず、文の頭は BACKUP_FAILED_TEXT', async () => {
    on('ssh-mkdir', { exitCode: 1, stderr: 'mkdir: /home/user1/koto-backup: File exists' })
    const r = await upload('app/config.php')
    expect(r.ok).toBe(false)
    expect(splitFailureDetail(r.message).text).toBe(BACKUP_FAILED_TEXT)
    expect(kinds()).toEqual(['ssh-mkdir'])
  })

  it('★ mkdir の ssh が鍵の権限で失敗: scp を呼ばず、文は T10b（鍵のパスは返さない）', async () => {
    on('ssh-mkdir', {
      exitCode: 255,
      stderr: [
        '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
        '@         WARNING: UNPROTECTED PRIVATE KEY FILE!          @',
        '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
        "Permissions 0644 for '/x/.ssh/id_ecdsa' are too open.",
        'Load key "/x/.ssh/id_ecdsa": bad permissions',
        'user1@h: Permission denied (publickey).',
      ].join('\n'),
    })
    const r = await upload('app/config.php')
    expect(r.ok).toBe(false)
    expect(r.message.startsWith(SSH_KEY_PERMISSION_TEXT)).toBe(true)
    expect('keyPath' in r).toBe(false)
    expect(kinds()).toEqual(['ssh-mkdir'])
  })

  it('★ cp 成功・scp が回線断（Broken pipe）: backedUp は true。文は共有の文のまま、バックアップの場所は詳細の行にだけ入る', async () => {
    const stderr = 'client_loop: send disconnect: Broken pipe'
    on('scp-up', { exitCode: 255, stderr })
    const r = await upload('app/config.php')
    expect(r.ok).toBe(false)
    expect(r.backedUp).toBe(true)
    const cp = h.calls.find(c => kindOf(c) === 'ssh-cp')!
    expect(r.backupPath).toBe(lastArg(cp))
    const { text, detail } = splitFailureDetail(r.message)
    expect(text).toBe(splitFailureDetail(friendlySshError(stderr, { checkAt: SERVER_FILES_LIST_NAME })).text)
    expect(text.startsWith('通信が途中で切れました。')).toBe(true)
    expect(text).not.toContain('元のファイルは')
    expect(detail.startsWith(`バックアップ: ${r.backupPath}`)).toBe(true)
    expect(detail).toContain('Broken pipe')
  })

  it('★ cp 成功・scp が原文のままの枝（Permission denied）: 文は原文そのもの（日本語が直結しない）。場所は詳細と 📋 コピーに残る', async () => {
    on('scp-up', { exitCode: 1, stderr: 'scp: /home/user1/app/config.php: Permission denied' })
    const r = await upload('app/config.php')
    expect(r.backedUp).toBe(true)
    const { text, detail } = splitFailureDetail(r.message)
    expect(text).toBe('scp: /home/user1/app/config.php: Permission denied')
    expect(detail.startsWith('バックアップ: /home/user1/koto-backup/app/config.php.bak-')).toBe(true)
    expect(failureCopyText(r.message, { at: new Date() })).toContain(r.backupPath)
  })

  it('scp が失敗して、バックアップも無かった（元のファイルが無い）回は backedUp:false で、場所を付けない', async () => {
    on('ssh-cp', { exitCode: 1, stderr: 'cp: No such file or directory' })
    on('ssh-test', { exitCode: 1 })
    on('scp-up', { exitCode: 1, stderr: 'scp: /home/user1/app/config.php: Permission denied' })
    const r = await upload('app/config.php')
    expect(r).toEqual({ ok: false, backedUp: false, message: 'scp: /home/user1/app/config.php: Permission denied' })
  })
})

describe('(d) 取得の衝突・リンク・半端なファイル', () => {
  it.skipIf(process.getuid?.() === 0)('★ 取得済みの一覧が読めない（中のフォルダが 0o000）: ok:false で返り、空の一覧にしない。文の頭に EACCES は出ず、詳細に残る', async () => {
    await fetchIt('/home/user1/www/a.html')
    const dir = path.join(proj, '.server-edit', 'www')
    fs.chmodSync(dir, 0o000)
    try {
      const r = await call('remote:fetchedList', { ...ARGS, projectDir: proj })
      expect(r.ok).toBe(false)
      expect(splitFailureDetail(r.message).text.startsWith('EACCES')).toBe(false)
      expect(splitFailureDetail(r.message).detail).toContain('EACCES')
    } finally {
      fs.chmodSync(dir, 0o700)
    }
  })

  it.skipIf(process.getuid?.() === 0)('★ 取得済みの中のフォルダが 0o400（開けるが中を調べられない）: ok:false で返り、一覧から黙って消さない。詳細に EACCES', async () => {
    await fetchIt('/home/user1/www/a.html')
    const dir = path.join(proj, '.server-edit', 'www')
    fs.chmodSync(dir, 0o400)
    try {
      const r = await call('remote:fetchedList', { ...ARGS, projectDir: proj })
      expect(r.ok).toBe(false)
      expect(splitFailureDetail(r.message).detail).toContain('EACCES')
    } finally {
      fs.chmodSync(dir, 0o700)
    }
  })

  it('★ 手で置いた .server-edit/app/x.php を取得しようとすると、T4a で断り、要求は0件・中身は変わらない', async () => {
    fs.mkdirSync(path.dirname(local('app/x.php')), { recursive: true })
    fs.writeFileSync(local('app/x.php'), 'hand')
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/app/x.php' })
    expect(r).toEqual({ ok: false, message: localConflictText('app/x.php'), revealPath: local('app/x.php') })
    expect(h.calls).toEqual([])
    expect(fs.readFileSync(local('app/x.php'), 'utf-8')).toBe('hand')
  })

  it('★ 手元が別のサーバー・別のアカウントから取ったものなら、同じ rel の取得は T4a で断る（手元・記録は変わらず、要求は0件）', async () => {
    await fetchIt('/home/user1/app/x.php')
    fs.writeFileSync(local('app/x.php'), 'edited')
    const before = fs.readFileSync(recordFile())
    const others = [
      { host: 'other.sakura.ne.jp', account: 'user1', remotePath: '/home/user1/app/x.php' },
      { host: HOST, account: 'user2', remotePath: '/home/user2/app/x.php' },
    ]
    for (const o of others) {
      const r = await call('remote:download', { ...o, projectDir: proj })
      expect(r).toEqual({ ok: false, message: localConflictText('app/x.php'), revealPath: local('app/x.php') })
      expect(h.calls).toEqual([])
      expect(fs.readFileSync(local('app/x.php'), 'utf-8')).toBe('edited')
      expect(fs.readFileSync(recordFile()).equals(before)).toBe(true)
    }
  })

  it('記録の合う再取得は上書きする（scp を1回呼ぶ）', async () => {
    await fetchIt('/home/user1/app/x.php')
    fs.writeFileSync(local('app/x.php'), 'edited')
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/app/x.php' })
    expect(r.ok).toBe(true)
    expect(kinds()).toEqual(['scp-down'])
    expect(fs.readFileSync(local('app/x.php'), 'utf-8')).toBe('remote-body')
  })

  it.skipIf(!caseInsensitive)('★ 大文字と小文字だけ違う名前: Index.html → index.html → Index.html で T4b になり、scp を呼ばない', async () => {
    await fetchIt('/home/user1/www/Index.html')
    fs.rmSync(local('www/Index.html'))
    await fetchIt('/home/user1/www/index.html')
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/www/Index.html' })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(LOCAL_PATH_CONFLICT_TEXT)
    expect(h.calls).toEqual([])
  })

  it.skipIf(!caseInsensitive)('★ フォルダの段の大文字と小文字（.server-edit/WWW があるときに www/x）も T4b', async () => {
    fs.mkdirSync(path.join(proj, '.server-edit', 'WWW'), { recursive: true })
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/www/x.html' })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(LOCAL_PATH_CONFLICT_TEXT)
    expect(h.calls).toEqual([])
  })

  it('★ .server-edit そのものが外へのリンク: 取得は T4b・scp を呼ばず外に何もできない。アップロードも要求0件', async () => {
    fs.symlinkSync(outside, path.join(proj, '.server-edit'))
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/app/x.php' })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(LOCAL_PATH_CONFLICT_TEXT)
    expect(h.calls).toEqual([])
    expect(fs.readdirSync(outside)).toEqual([])
    writeRecord({ 'app/x.php': entry() })
    expect(await upload('app/x.php')).toEqual({ ok: false, backedUp: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(h.calls).toEqual([])
  })

  it('★ .server-edit/app が外へのリンク: 取得は T4b・外に何もできない。アップロードも要求0件', async () => {
    await fetchIt('/home/user1/app/x.php')
    fs.renameSync(path.join(proj, '.server-edit', 'app'), path.join(outside, 'app'))
    fs.symlinkSync(path.join(outside, 'app'), path.join(proj, '.server-edit', 'app'))
    const before = fs.readdirSync(path.join(outside, 'app'))
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/app/y.php' })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(LOCAL_PATH_CONFLICT_TEXT)
    expect(h.calls).toEqual([])
    expect(fs.readdirSync(path.join(outside, 'app'))).toEqual(before)
    expect(await upload('app/x.php')).toEqual({ ok: false, backedUp: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(h.calls).toEqual([])
  })

  it('★ 壊れたリンク（無い先を指す）: 取得は T4b（英語の文ではない）・scp を呼ばず外に何もできない', async () => {
    fs.mkdirSync(path.join(proj, '.server-edit'))
    const gone = path.join(outside, 'nope')
    fs.symlinkSync(gone, path.join(proj, '.server-edit', 'app'))
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/app/x.php' })
    expect(r.ok).toBe(false)
    expect(r.message).toBe(LOCAL_PATH_CONFLICT_TEXT)
    expect(h.calls).toEqual([])
    expect(fs.existsSync(gone)).toBe(false)
  })

  it('★ 取得の scp が失敗: 手元に本体も一時のファイルも残らず、記録も書かれない', async () => {
    on('scp-down', { exitCode: 1, stderr: 'scp: /home/user1/app/x.php: No such file or directory' })
    const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/app/x.php' })
    expect(r.ok).toBe(false)
    expect(fs.existsSync(local('app/x.php'))).toBe(false)
    expect(fs.readdirSync(path.join(proj, '.server-edit', 'app'))).toEqual([])
    expect(fs.existsSync(recordFile())).toBe(false)
  })

  it('★ 取得は一時の名前へ受ける（scp の最後の引数は一時のファイル。本体へ直接書かない）', async () => {
    await call('remote:download', { ...ARGS, projectDir: proj, remotePath: '/home/user1/app/x.php' })
    const scp = h.calls[0]
    expect(path.dirname(lastArg(scp))).toBe(path.dirname(local('app/x.php')))
    expect(path.basename(lastArg(scp))).toMatch(/^\.x\.php\.koto-part-[0-9a-f]{8}$/)
    expect(lastArg(scp)).not.toBe(local('app/x.php'))
  })

  it('一時の名前のファイルと .DS_Store は取得済みの一覧に出ない', async () => {
    await fetchIt('/home/user1/www/a.html')
    fs.writeFileSync(path.join(proj, '.server-edit', 'www', partialNameOf('a.html', 'deadbeef')), 'x')
    fs.writeFileSync(path.join(proj, '.server-edit', 'www', '.DS_Store'), 'x')
    const l = await call('remote:fetchedList', { ...ARGS, projectDir: proj })
    expect(l.files.map((f: any) => f.rel)).toEqual(['www/a.html'])
    expect(l.files[0].remotePath).toBe('/home/user1/www/a.html')
  })

  it('.server-edit が無ければ一覧は空', async () => {
    expect(await call('remote:fetchedList', { ...ARGS, projectDir: proj })).toEqual({ ok: true, files: [] })
  })
})

describe('(e) 入口の検証', () => {
  const BAD: Array<[string, { host: string; account: string }]> = [
    ['host の先頭が -', { host: '-oProxyCommand=x', account: ACC }],
    ['host の先頭が -（使える文字だけでできている）', { host: '-v', account: ACC }],
    ['account の先頭が -', { host: HOST, account: '-F' }],
    ['account が ..', { host: HOST, account: '..' }],
    ['account が .', { host: HOST, account: '.' }],
  ]
  for (const [name, a] of BAD) {
    it(`★ ${name}: どの口も要求を1件も出さずに断る`, async () => {
      expect((await call('remote:test', a)).ok).toBe(false)
      expect((await call('remote:list', { ...a, path: '/home/user1/www' })).ok).toBe(false)
      expect((await call('remote:download', { ...a, projectDir: proj, remotePath: '/home/user1/www/x' })).ok).toBe(false)
      expect(await call('remote:upload', { ...a, projectDir: proj, rel: 'www/x' })).toMatchObject({ ok: false, backedUp: false })
      expect((await call('remote:fetchedList', { ...a, projectDir: proj })).ok).toBe(false)
      expect(h.calls).toEqual([])
    })
  }

  it('取得のパス: ホームの外・.. ・段の中の ~ ・ホーム自体は断る（要求0件）', async () => {
    for (const p of ['/etc/passwd', '/home/other/x', '~/a/../b', '~/a~b', '~', '/home/user1']) {
      const r = await call('remote:download', { ...ARGS, projectDir: proj, remotePath: p })
      expect(r.ok, p).toBe(false)
    }
    expect(h.calls).toEqual([])
  })

  it('projectDir が無い・相対パス・存在しない: どの口も要求0件で断る', async () => {
    for (const dir of ['', 'relative/dir', path.join(root, 'no-such')]) {
      expect((await call('remote:download', { ...ARGS, projectDir: dir, remotePath: '/home/user1/www/x' })).ok).toBe(false)
      expect((await call('remote:upload', { ...ARGS, projectDir: dir, rel: 'www/x' })).ok).toBe(false)
      expect((await call('remote:fetchedList', { ...ARGS, projectDir: dir })).ok).toBe(false)
    }
    expect(h.calls).toEqual([])
  })
})

describe('配線（掟6: main の受け口・preload・global.d.ts の3点セット）', () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf-8')

  it('★ remote の5つの口が main に登録され、preload が同じ名前と同じ引数の形で呼ぶ', () => {
    expect([...h.handlers.keys()].filter(k => k.startsWith('remote:')).sort()).toEqual(
      ['remote:download', 'remote:fetchedList', 'remote:list', 'remote:test', 'remote:upload'],
    )
    const pre = read('src/main/preload.ts')
    expect(pre).toContain("ipcRenderer.invoke('remote:download', { host, account, projectDir, remotePath })")
    expect(pre).toContain("ipcRenderer.invoke('remote:upload', { host, account, projectDir, rel })")
    expect(pre).toContain("ipcRenderer.invoke('remote:fetchedList', { host, account, projectDir })")
    expect(pre).not.toContain("{ host, account, remotePath, localPath }")
  })

  it('★ global.d.ts の remote は RemoteApi（shared）の1行で、旧い6行の型は残っていない', () => {
    const d = read('src/renderer/global.d.ts')
    expect(d).toContain("type RemoteApiShape = import('../shared/serverEdit').RemoteApi")
    expect(d).toContain('    remote: RemoteApiShape\n')
    expect(d).not.toContain('download(host: string, account: string, remotePath: string, localPath: string)')
    expect(d).not.toContain('upload(host: string, account: string, remotePath: string, localPath: string)')
  })

  it('★ ServerFilesModal は新しい呼び方（projectDir と remotePath・rel）で呼び、取得済みの一覧は main から取る。手元の置き場を自分で歩かない', () => {
    const m = read('src/renderer/components/ServerFilesModal.tsx')
    expect(m).toContain('window.electronAPI.remote.download(host, account, projectDir, joinRemote(cwd, name))')
    expect(m).toContain('window.electronAPI.remote.upload(host, account, projectDir, f.rel)')
    expect(m).toContain('window.electronAPI.remote.fetchedList(host, account, projectDir)')
    expect(m).not.toContain('remoteRelForLocal')
    expect(m).not.toContain('remotePathForEdited')
    expect(m).not.toContain('refreshEdited')
    expect(m).not.toContain('electronAPI.fs.readDir')
    // 一覧の失敗は原文のまま画面に出す（黙って空にしない）
    expect(m).toContain('setFetchedError(r.message)')
    // 手元に別の取得元がある回の文は前置きなしで出す（3文に戻さない）
    expect(m).toContain("showNotice(r.message, { kind: 'reveal', path: r.revealPath })")
    expect(m).not.toContain("knowledgeFailureNotice('取得', r.message), {")
    // 取得したファイルはパス（localPath）で開く
    expect(m).toContain("new CustomEvent('sakura:open-file', { detail: r.localPath })")
    // 上書きの確認は、送り先とバックアップの場所を正しく言う
    expect(m).toContain('<span className="font-mono text-ink break-all">{pendingUpload.remotePath}</span>')
    expect(m).toContain('<span className="font-mono text-ink break-all">{backupDisplayPathOf(pendingUpload.rel)}</span>')
    expect(m).not.toContain('.bak-…')
  })
})
