import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { UPLOAD_ORIGIN_UNKNOWN, BACKUP_FAILED_TEXT } from '../src/shared/serverEdit'
import { splitFailureDetail } from '../src/shared/failureDetail'

// 🗄 サーバー: 送ってよいと確かめた直後に写しを取り、scp は写しを送る（確かめてから読むまでの間の差し替えで、外のファイルを送らない）。
// remote.ts の口を偽の execFile（ssh・scp）で通し、snapshotUploadSourceFs は偽の差し替えの手（hooks）で通す。

type Call = { cmd: string; args: string[] }

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  calls: [] as Array<{ cmd: string; args: string[] }>,
  rules: [] as Array<{ kind: string; res: { exitCode?: number | null; stderr?: string; throw?: boolean } }>,
  // scp（アップロード）が呼ばれた時点の、送る元の中身
  sent: [] as Array<{ src: string; body: string | null; bytes: Buffer | null }>,
  onMkdir: null as null | (() => void),
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: any[]) => any) => { h.handlers.set(channel, fn) } },
}))
vi.mock('child_process', () => ({
  execFile: (cmd: string, args: string[], _o: unknown, cb: (err: unknown, stdout: string, stderr: string) => void) => {
    h.calls.push({ cmd, args })
    const isUp = cmd === 'scp' && args[args.length - 1].includes('@')
    const isDown = cmd === 'scp' && !isUp
    const isMkdir = cmd === 'ssh' && args.includes('mkdir')
    const kind = isUp ? 'scp-up' : isDown ? 'scp-down' : `${cmd}-${args[args.findIndex(a => a.startsWith('user1@')) + 1]}`
    const res = h.rules.find(r => r.kind === kind)?.res ?? {}
    const failed = (res.exitCode ?? 0) !== 0
    // 同期で投げる（execFile 自体が投げる失敗）
    if (res.throw) throw new Error('spawn EBADF')
    if (isDown && !failed) fs.writeFileSync(args[args.length - 1], 'remote-body')
    if (isMkdir) h.onMkdir?.()
    if (isUp) {
      const src = args[args.length - 2]
      let bytes: Buffer | null = null
      try { bytes = fs.readFileSync(src) } catch { bytes = null }
      h.sent.push({ src, body: bytes ? bytes.toString('utf-8') : null, bytes })
    }
    setImmediate(() => cb(failed ? Object.assign(new Error('x'), { code: res.exitCode ?? null, killed: false }) : null, '', res.stderr ?? ''))
  },
}))

import { registerRemoteHandlers } from '../src/main/ipc/remote'
import { snapshotUploadSourceFs } from '../src/main/serverEditSnapshot'

// 上の vi.mock('child_process') は execFile だけ。FIFO の用意と書き手には本物を使う
const realCp = await vi.importActual<typeof import('child_process')>('child_process')
registerRemoteHandlers({} as any)

const HOST = 'example.sakura.ne.jp'
const ACC = 'user1'
const call = (ch: string, ...a: any[]) => h.handlers.get(ch)!({}, ...a)
const kinds = (cs: Call[] = h.calls) => cs.map(c => (c.cmd === 'scp' ? (c.args[c.args.length - 1].includes('@') ? 'scp-up' : 'scp-down') : `ssh-${c.args[c.args.findIndex(a => a.startsWith('user1@')) + 1]}`))

let root = ''
let proj = ''
let outside = ''
let secret = ''
const local = (rel: string) => path.join(proj, '.server-edit', ...rel.split('/'))
const uploadDirs = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('koto-upload-'))

async function fetchIt(remotePath: string) {
  const r = await call('remote:download', { host: HOST, account: ACC, projectDir: proj, remotePath })
  expect(r.ok).toBe(true)
  h.calls = []
  h.sent = []
}
const upload = (rel: string) => call('remote:upload', { host: HOST, account: ACC, projectDir: proj, rel })

let before: string[] = []
const savedTmp = process.env.TMPDIR
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'koto-snap-')))
  // 写しの一時のフォルダはこのテストだけの場所へ置かせる（ほかのテストの並走で数えが揺れないように）
  fs.mkdirSync(path.join(root, 'tmp'))
  process.env.TMPDIR = path.join(root, 'tmp')
  proj = path.join(root, 'proj')
  outside = path.join(root, 'outside')
  secret = path.join(outside, 'secret')
  fs.mkdirSync(proj)
  fs.mkdirSync(outside)
  fs.writeFileSync(secret, 'SECRET')
  h.calls = []
  h.rules = []
  h.sent = []
  h.onMkdir = null
  before = uploadDirs()
})
afterEach(() => {
  if (savedTmp === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = savedTmp
  fs.rmSync(root, { recursive: true, force: true })
})

describe('アップロードは写しを送る', () => {
  it('scp の送る元は os.tmpdir() の下の写しで、呼ばれた時点の中身は手元と同じ。終わると写しのフォルダは無い', async () => {
    await fetchIt('/home/user1/app/config.php')
    fs.writeFileSync(local('app/config.php'), 'edited')
    const r = await upload('app/config.php')
    expect(r.ok).toBe(true)
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0].src).not.toBe(local('app/config.php'))
    expect(h.sent[0].src.startsWith(path.join(os.tmpdir(), 'koto-upload-'))).toBe(true)
    expect(h.sent[0].body).toBe('edited')
    expect(fs.existsSync(path.dirname(h.sent[0].src))).toBe(false)
    expect(uploadDirs()).toEqual(before)
  })

  it('scp が失敗しても、mkdir が失敗しても、写しのフォルダを残さない', async () => {
    await fetchIt('/home/user1/app/config.php')
    h.rules.push({ kind: 'scp-up', res: { exitCode: 1, stderr: 'scp: /home/user1/app/config.php: Permission denied' } })
    const a = await upload('app/config.php')
    expect(a.ok).toBe(false)
    expect(h.sent).toHaveLength(1)
    expect(uploadDirs()).toEqual(before)

    h.rules = [{ kind: 'ssh-mkdir', res: { exitCode: 1, stderr: 'mkdir: cannot create directory: File exists' } }]
    h.calls = []
    h.sent = []
    const b = await upload('app/config.php')
    expect(b.ok).toBe(false)
    expect(b.message.startsWith(BACKUP_FAILED_TEXT)).toBe(true)
    expect(kinds()).toEqual(['ssh-mkdir'])
    expect(uploadDirs()).toEqual(before)
  })

  it('execFile が投げても（upload は ok:false）、写しのフォルダを残さない', async () => {
    await fetchIt('/home/user1/app/config.php')
    h.rules.push({ kind: 'ssh-mkdir', res: { throw: true } })
    const r = await upload('app/config.php')
    expect(r.ok).toBe(false)
    expect(h.sent).toHaveLength(0)
    expect(uploadDirs()).toEqual(before)
  })

  it('64KB を超えるファイルも、scp が送る写しは1バイトも欠けない', async () => {
    await fetchIt('/home/user1/app/config.php')
    const big = Buffer.alloc(3 * 64 * 1024 + 123)
    for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff
    fs.writeFileSync(local('app/config.php'), big)
    const r = await upload('app/config.php')
    expect(r.ok).toBe(true)
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0].bytes!.equals(big)).toBe(true)
    expect(uploadDirs()).toEqual(before)
  })

  it('★ mkdir の間に手元を外の秘密のファイルへのリンクへ替えても、scp が送る写しの中身は元の中身', async () => {
    await fetchIt('/home/user1/app/config.php')
    fs.writeFileSync(local('app/config.php'), 'original')
    h.onMkdir = () => {
      fs.rmSync(local('app/config.php'))
      fs.symlinkSync(secret, local('app/config.php'))
    }
    const r = await upload('app/config.php')
    expect(r.ok).toBe(true)
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0].body).toBe('original')
    expect(h.sent[0].body).not.toBe('SECRET')
    expect(uploadDirs()).toEqual(before)
  })
})

describe('snapshotUploadSourceFs（確かめと開くの間の差し替え）', () => {
  async function prepared() {
    await fetchIt('/home/user1/app/config.php')
    fs.writeFileSync(local('app/config.php'), 'original')
    h.calls = []
  }
  const snap = (hooks = {}) => snapshotUploadSourceFs(proj, HOST, ACC, 'app/config.php', hooks)

  it('ふつうは写しを返し、権限は元と同じで、cleanup で消える', async () => {
    await prepared()
    fs.chmodSync(local('app/config.php'), 0o640)
    const s = snap()
    expect(s.ok).toBe(true)
    if (!s.ok) return
    expect(s.remotePath).toBe('/home/user1/app/config.php')
    expect(fs.readFileSync(s.copyPath, 'utf-8')).toBe('original')
    expect(fs.statSync(s.copyPath).mode & 0o777).toBe(0o640)
    s.cleanup()
    expect(fs.existsSync(path.dirname(s.copyPath))).toBe(false)
    s.cleanup()
  })

  it('64KB を超えるファイルの写しも、元と同じ中身になる', async () => {
    await prepared()
    const big = Buffer.alloc(3 * 64 * 1024 + 123)
    for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff
    fs.writeFileSync(local('app/config.php'), big)
    const s = snap()
    expect(s.ok).toBe(true)
    if (!s.ok) return
    expect(fs.readFileSync(s.copyPath).equals(big)).toBe(true)
    s.cleanup()
  })

  // root は権限を無視して消せるので、消せない形を作れない
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0
  it.skipIf(isRoot)('cleanup は、消せなくても投げない（後片付けの失敗で、済んだ結果を置き換えない）', async () => {
    await prepared()
    const s = snap()
    expect(s.ok).toBe(true)
    if (!s.ok) return
    const dir = path.dirname(s.copyPath)
    const parent = path.dirname(dir)
    fs.chmodSync(parent, 0o500)
    try {
      expect(() => s.cleanup()).not.toThrow()
      expect(fs.existsSync(dir)).toBe(true)
    } finally {
      fs.chmodSync(parent, 0o755)
    }
    s.cleanup()
    expect(fs.existsSync(dir)).toBe(false)
  })

  // root は権限を無視して開けるので、読めない形を作れない
  it.skipIf(isRoot)('開く段がリンク以外で失敗したら、取得元不明でなく本当の原文を返す（取得し直しで編集を失わせない）', async () => {
    await prepared()
    fs.chmodSync(local('app/config.php'), 0o000)
    try {
      const s = snap()
      expect(s.ok).toBe(false)
      if (s.ok) return
      expect(s.message).not.toBe(UPLOAD_ORIGIN_UNKNOWN)
      expect(s.message).not.toContain(UPLOAD_ORIGIN_UNKNOWN)
      expect(splitFailureDetail(s.message).detail).toContain('EACCES')
      expect(uploadDirs()).toEqual(before)
    } finally {
      fs.chmodSync(local('app/config.php'), 0o644)
    }
  })

  it('★ beforeOpen で手元をシンボリックリンクに替える → UPLOAD_ORIGIN_UNKNOWN・写しを作らない・ssh も scp も 0 件', async () => {
    await prepared()
    const s = snap({
      beforeOpen: () => {
        fs.rmSync(local('app/config.php'))
        fs.symlinkSync(secret, local('app/config.php'))
      },
    })
    expect(s).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(h.calls).toHaveLength(0)
    expect(uploadDirs()).toEqual(before)
  })

  it('★ beforeOpen で手元を外の秘密のファイルとのハードリンクに替える → 同じ', async () => {
    await prepared()
    const s = snap({
      beforeOpen: () => {
        fs.rmSync(local('app/config.php'))
        fs.linkSync(secret, local('app/config.php'))
        fs.linkSync(secret, path.join(outside, 'secret2'))
      },
    })
    expect(s).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(h.calls).toHaveLength(0)
    expect(uploadDirs()).toEqual(before)
  })

  it('★ afterOpen で手元を別のファイルに rename で入れ替える → 同じ（開いたファイルが確かめたファイルでない）', async () => {
    await prepared()
    const s = snap({
      afterOpen: () => {
        const other = path.join(path.dirname(local('app/config.php')), 'other.tmp')
        fs.writeFileSync(other, 'swapped')
        fs.renameSync(other, local('app/config.php'))
      },
    })
    expect(s).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(h.calls).toHaveLength(0)
    expect(uploadDirs()).toEqual(before)
  })

  // 確かめ直し（2回目の resolve と dev・ino の比べ）が通る形にそろえても、開く段そのものが断ることを固定する（各段が単独で効く）
  it('★ リンクは開かない（O_NOFOLLOW）: 開いたあとに確かめ直しが通る形へ戻しても断る', async () => {
    await prepared()
    const target = path.join(outside, 'target')
    fs.writeFileSync(target, 'T')
    const s = snap({
      beforeOpen: () => {
        fs.rmSync(local('app/config.php'))
        fs.symlinkSync(target, local('app/config.php'))
      },
      afterOpen: () => {
        fs.rmSync(local('app/config.php'))
        fs.renameSync(target, local('app/config.php'))
      },
    })
    expect(s).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(h.calls).toHaveLength(0)
    expect(uploadDirs()).toEqual(before)
  })

  it('★ 開いたファイルのリンク数が1でなければ断る（fstat）: 開いたあとに外の名前を消して確かめ直しが通る形へ戻しても断る', async () => {
    await prepared()
    const twin = path.join(outside, 'twin')
    const s = snap({
      beforeOpen: () => {
        fs.rmSync(local('app/config.php'))
        fs.writeFileSync(twin, 'T')
        fs.linkSync(twin, local('app/config.php'))
      },
      afterOpen: () => {
        fs.rmSync(twin)
      },
    })
    expect(s).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(h.calls).toHaveLength(0)
    expect(uploadDirs()).toEqual(before)
  })

  it('★ 確かめたあとに FIFO へ替えられても、書き手を待って止まらず、すぐ UPLOAD_ORIGIN_UNKNOWN（O_NONBLOCK）', async () => {
    await prepared()
    const fifo = local('app/config.php')
    let writer: ReturnType<typeof realCp.spawn> | null = null
    let t0 = 0
    try {
      const s = snap({
        beforeOpen: () => {
          fs.rmSync(fifo)
          realCp.execFileSync('mkfifo', [fifo])
          // 2秒後に書き込み用に開く別のプロセス（旗が無いと、開くのがその2秒後まで戻らない）
          writer = realCp.spawn(process.execPath, ['-e', "setTimeout(() => require('fs').openSync(process.argv[1], 'w'), 2000)", fifo], { stdio: 'ignore' })
          // 計測は open からの戻りだけ（mkfifo と spawn の時間は入れない）
          t0 = Date.now()
        },
      })
      const took = Date.now() - t0
      expect(s).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
      expect(took).toBeLessThan(1000)
      expect(h.calls).toHaveLength(0)
      expect(uploadDirs()).toEqual(before)
    } finally {
      // 読み手のいない書き手は待ち続けるので、必ず止める
      const w = writer as ReturnType<typeof realCp.spawn> | null
      if (w) w.kill('SIGKILL')
    }
  })

  it('記録に合わないファイルは、hooks を呼ぶ前に UPLOAD_ORIGIN_UNKNOWN', async () => {
    await prepared()
    fs.writeFileSync(local('app/x.php'), 'mine')
    let called = 0
    const s = snapshotUploadSourceFs(proj, HOST, ACC, 'app/x.php', { beforeOpen: () => { called++ } })
    expect(s).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(called).toBe(0)
  })
})
