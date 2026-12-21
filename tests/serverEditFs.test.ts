import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  downloadToServerEditFs, withServerEditLock, checkLocalDirsFs, trustedSourceFs, listFetchedFs, resolveUploadSourceFs,
  readRecordFs, writeRecordFs, recordPathOf, type DownloadArgs,
} from '../src/main/serverEditFs'
import { UPLOAD_ORIGIN_UNKNOWN, LOCAL_PATH_CONFLICT_TEXT, RECORD_COPY_FAILED_TEXT, localConflictText, isPartialName } from '../src/shared/serverEdit'

// readFileState を1回だけ unreadable と答えさせる（読み直しは本物）
const fake = vi.hoisted(() => ({ unreadableOnce: false }))
vi.mock('../src/main/chatStore/brokenCopy', async () => {
  const actual = await vi.importActual<typeof import('../src/main/chatStore/brokenCopy')>('../src/main/chatStore/brokenCopy')
  return {
    ...actual,
    readFileState: (p: string) => {
      if (fake.unreadableOnce) {
        fake.unreadableOnce = false
        return { kind: 'unreadable' as const }
      }
      return actual.readFileState(p)
    },
  }
})

const HOST = 'example.sakura.ne.jp'
const ACC = 'user1'
let root = ''
let proj = ''
let outside = ''

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'koto-sef-')))
  proj = path.join(root, 'proj')
  outside = path.join(root, 'outside')
  fs.mkdirSync(proj)
  fs.mkdirSync(outside)
})
afterEach(() => {
  fake.unreadableOnce = false
  // 無ければよい
  try { fs.chmodSync(path.join(proj, '.sakuraide', 'server-edit.json'), 0o600) } catch {}
  try { fs.chmodSync(path.join(proj, '.sakuraide'), 0o700) } catch {}
  try { fs.chmodSync(proj, 0o700) } catch {}
  try { fs.chmodSync(path.join(proj, '.server-edit', 'www'), 0o700) } catch {}
  fs.rmSync(root, { recursive: true, force: true })
})

const caseInsensitive = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-sef-case-'))
  try {
    fs.mkdirSync(path.join(d, 'A'))
    return fs.existsSync(path.join(d, 'a'))
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
})()
const isRoot = process.getuid?.() === 0

function args(homeRel: string, over: Partial<DownloadArgs> = {}): DownloadArgs {
  return {
    projectDir: proj, host: HOST, account: ACC, abs: `/home/${ACC}/${homeRel}`, homeRel, now: new Date(2026, 11, 8, 1, 2, 3),
    fetch: async (tmp) => { fs.writeFileSync(tmp, 'body'); return { ok: true } },
    ...over,
  }
}

describe('取得と記録', () => {
  it('取得すると手元に置かれ、記録を読み直せる', async () => {
    const r = await downloadToServerEditFs(args('www/index.html'))
    expect(r).toEqual({ ok: true, localPath: path.join(proj, '.server-edit/www/index.html'), rel: 'www/index.html', remotePath: '/home/user1/www/index.html' })
    expect(fs.readFileSync(path.join(proj, '.server-edit/www/index.html'), 'utf-8')).toBe('body')
    const rec = readRecordFs(proj)
    expect(rec.kind === 'ok' && rec.record.files['www/index.html'].remotePath).toBe('/home/user1/www/index.html')
    expect(fs.readdirSync(path.join(proj, '.server-edit/www')).filter(isPartialName)).toEqual([])
  })
  it('fetch には一時の名前が渡り、その間は本来の場所に何も無い', async () => {
    const seen: string[] = []
    const local = path.join(proj, '.server-edit/www/a.html')
    const r = await downloadToServerEditFs(args('www/a.html', {
      fetch: async (tmp) => { seen.push(tmp); expect(fs.existsSync(local)).toBe(false); fs.writeFileSync(tmp, 'x'); return { ok: true } },
    }))
    expect(r.ok).toBe(true)
    expect(seen).toHaveLength(1)
    expect(seen[0]).not.toBe(local)
    expect(isPartialName(path.basename(seen[0]))).toBe(true)
  })
  it('fetch が失敗を返すと、一時のファイルを消し、記録も本体も作らない', async () => {
    const r = await downloadToServerEditFs(args('www/a.html', {
      fetch: async (tmp) => { fs.writeFileSync(tmp, 'half'); return { ok: false, message: '失敗です' } },
    }))
    expect(r).toEqual({ ok: false, message: '失敗です' })
    expect(fs.readdirSync(path.join(proj, '.server-edit/www'))).toEqual([])
    expect(fs.existsSync(recordPathOf(proj))).toBe(false)
  })
  it('壊れた記録は写しを作って、取得は通る', async () => {
    fs.mkdirSync(path.join(proj, '.sakuraide'))
    fs.writeFileSync(recordPathOf(proj), '{')
    const r = await downloadToServerEditFs(args('www/a.html'))
    expect(r.ok).toBe(true)
    expect(fs.readdirSync(path.join(proj, '.sakuraide')).some((n) => n.startsWith('server-edit.json.broken-'))).toBe(true)
    expect(readRecordFs(proj).kind).toBe('ok')
  })
  it.skipIf(isRoot)('読めない記録は、fetch を呼ばず、記録のバイト列も変えない', async () => {
    fs.mkdirSync(path.join(proj, '.sakuraide'))
    fs.writeFileSync(recordPathOf(proj), '{"version":1,"files":{}}')
    fs.chmodSync(recordPathOf(proj), 0o000)
    let called = 0
    const r = await downloadToServerEditFs(args('www/a.html', { fetch: async () => { called++; return { ok: true } } }))
    expect(r.ok).toBe(false)
    expect(called).toBe(0)
    fs.chmodSync(recordPathOf(proj), 0o600)
    expect(fs.readFileSync(recordPathOf(proj), 'utf-8')).toBe('{"version":1,"files":{}}')
  })
  it('読めないと答えられても、読み直しで読めれば、起きていない EACCES を作らず読めた中身で判断する', () => {
    fs.mkdirSync(path.join(proj, '.sakuraide'))
    fs.writeFileSync(recordPathOf(proj), '{"version":1,"files":{}}')
    fake.unreadableOnce = true
    expect(readRecordFs(proj)).toEqual({ kind: 'ok', record: { version: 1, files: {} } })
    fs.writeFileSync(recordPathOf(proj), 'not json')
    fake.unreadableOnce = true
    const r = readRecordFs(proj)
    expect(r.kind).toBe('broken')
    if (r.kind === 'broken') expect(r.bytes.toString('utf-8')).toBe('not json')
  })
  it('読めないと答えられ、読み直しも失敗したら、その本物の失敗（作った原文でない）を持つ', () => {
    fs.mkdirSync(path.join(proj, '.sakuraide'))
    // 記録の場所がフォルダ: 読み直しは EISDIR
    fs.mkdirSync(recordPathOf(proj))
    fake.unreadableOnce = true
    const r = readRecordFs(proj)
    expect(r.kind).toBe('unreadable')
    if (r.kind === 'unreadable') {
      expect((r.error as NodeJS.ErrnoException).code).toBe('EISDIR')
      expect(String((r.error as Error).message)).not.toContain('EACCES')
    }
  })
  it('isHomeRel でない rel は投げる', async () => {
    await expect(downloadToServerEditFs(args('../x'))).rejects.toThrow('リモートパスに使えない文字が含まれています')
  })
  it('取得元不明のファイルが手元にあれば、上書きしない', async () => {
    fs.mkdirSync(path.join(proj, '.server-edit/www'), { recursive: true })
    const p = path.join(proj, '.server-edit/www/a.html')
    fs.writeFileSync(p, 'mine')
    let called = 0
    const r = await downloadToServerEditFs(args('www/a.html', { fetch: async () => { called++; return { ok: true } } }))
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.revealPath).toBe(p)
    expect(r.ok === false && r.message).toBe(localConflictText('www/a.html'))
    expect(called).toBe(0)
    expect(fs.readFileSync(p, 'utf-8')).toBe('mine')
  })
  it('取得元の記録があっても、手元がハードリンクなら取得し直さない', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    const local = path.join(proj, '.server-edit/www/a.html')
    const twin = path.join(outside, 'twin')
    fs.linkSync(local, twin)
    let called = 0
    const r = await downloadToServerEditFs(args('www/a.html', { fetch: async (t) => { called++; fs.writeFileSync(t, 'new'); return { ok: true } } }))
    expect(r).toEqual({ ok: false, message: localConflictText('www/a.html'), revealPath: local })
    expect(called).toBe(0)
    expect(fs.readFileSync(twin, 'utf-8')).toBe('body')
  })
  it('壊れた記録の写しを作れなければ、fetch を呼ばず、記録も変えない', async () => {
    fs.mkdirSync(path.join(proj, '.sakuraide'))
    fs.writeFileSync(recordPathOf(proj), '{')
    const stamp = '20261208-010203'
    for (let n = 1; n <= 50; n++) {
      const name = n === 1 ? `server-edit.json.broken-${stamp}` : `server-edit.json.broken-${stamp}-${n}`
      fs.writeFileSync(path.join(proj, '.sakuraide', name), `other${n}`)
    }
    let called = 0
    const r = await downloadToServerEditFs(args('www/a.html', { fetch: async (t) => { called++; fs.writeFileSync(t, 'x'); return { ok: true } } }))
    expect(r).toEqual({ ok: false, message: RECORD_COPY_FAILED_TEXT })
    expect(r.ok === false && r.message).not.toContain('EACCES')
    expect(called).toBe(0)
    expect(fs.readFileSync(recordPathOf(proj), 'utf-8')).toBe('{')
    // 書く側（writeRecordFs）の同じ枝も、作った原文でなく決まった文で投げる
    const read = readRecordFs(proj)
    expect(read.kind).toBe('broken')
    expect(() => writeRecordFs(proj, read, { version: 1, files: {} }, new Date(2026, 11, 8, 1, 2, 3))).toThrow(RECORD_COPY_FAILED_TEXT)
    expect(fs.readFileSync(recordPathOf(proj), 'utf-8')).toBe('{')
  })
  it.skipIf(isRoot)('記録を書けなければ、手元のファイルを置かない（記録を先に書く）', async () => {
    const r = await downloadToServerEditFs(args('www/a.html', {
      fetch: async (t) => {
        fs.writeFileSync(t, 'x')
        fs.mkdirSync(path.join(proj, '.sakuraide'))
        fs.chmodSync(path.join(proj, '.sakuraide'), 0o500)
        return { ok: true }
      },
    }))
    expect(r.ok).toBe(false)
    expect(fs.existsSync(path.join(proj, '.server-edit/www/a.html'))).toBe(false)
    expect(fs.readdirSync(path.join(proj, '.server-edit/www'))).toEqual([])
  })
  it('取得の途中で親の段がリンクに替わったら、置き換えず、記録も書かない', async () => {
    const r = await downloadToServerEditFs(args('www/a.html', {
      fetch: async (tmp) => {
        fs.writeFileSync(tmp, 'x')
        fs.renameSync(path.join(proj, '.server-edit/www'), path.join(proj, '.server-edit/www-old'))
        fs.symlinkSync(outside, path.join(proj, '.server-edit/www'))
        return { ok: true }
      },
    }))
    expect(r).toMatchObject({ ok: false, message: LOCAL_PATH_CONFLICT_TEXT, revealPath: path.join(proj, '.server-edit/www') })
    expect(fs.existsSync(recordPathOf(proj))).toBe(false)
    expect(fs.readdirSync(outside)).toEqual([])
  })
  it('取得元の記録があるファイルは、取得し直せる', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    const r = await downloadToServerEditFs(args('www/a.html', { fetch: async (t) => { fs.writeFileSync(t, 'new'); return { ok: true } } }))
    expect(r.ok).toBe(true)
    expect(fs.readFileSync(path.join(proj, '.server-edit/www/a.html'), 'utf-8')).toBe('new')
  })
})

describe('手元のフォルダの段の守り', () => {
  it('外へのリンクは断り、その段を返す', () => {
    fs.mkdirSync(path.join(proj, '.server-edit'))
    fs.symlinkSync(outside, path.join(proj, '.server-edit/www'))
    expect(checkLocalDirsFs(proj, ['www'])).toEqual({ ok: false, revealPath: path.join(proj, '.server-edit/www') })
  })
  it('壊れたリンクは断る', () => {
    fs.mkdirSync(path.join(proj, '.server-edit'))
    fs.symlinkSync(path.join(root, 'nothing'), path.join(proj, '.server-edit/www'))
    expect(checkLocalDirsFs(proj, ['www'])).toEqual({ ok: false, revealPath: path.join(proj, '.server-edit/www') })
  })
  it('フォルダの段にファイルがあれば断る', () => {
    fs.mkdirSync(path.join(proj, '.server-edit'))
    fs.writeFileSync(path.join(proj, '.server-edit/www'), 'file')
    expect(checkLocalDirsFs(proj, ['www'])).toEqual({ ok: false, revealPath: path.join(proj, '.server-edit/www') })
  })
  it.skipIf(!caseInsensitive)('大文字と小文字だけ違う段は断る', () => {
    fs.mkdirSync(path.join(proj, '.server-edit/WWW'), { recursive: true })
    const r = checkLocalDirsFs(proj, ['www'])
    expect(r.ok).toBe(false)
    // 大文字と小文字を区別しない FS では、同じフォルダを指す（綴りはどちらでもよい）
    expect(r.ok === false && r.revealPath.toLowerCase()).toBe(path.join(proj, '.server-edit/www').toLowerCase())
  })
  it.skipIf(!caseInsensitive)('大文字と小文字だけ違う段へは取得しない', async () => {
    fs.mkdirSync(path.join(proj, '.server-edit/WWW'), { recursive: true })
    let called = 0
    const r = await downloadToServerEditFs(args('www/a.html', { fetch: async () => { called++; return { ok: true } } }))
    expect(r).toMatchObject({ ok: false, message: LOCAL_PATH_CONFLICT_TEXT })
    expect(called).toBe(0)
  })
  it('段がまだ無い・ふつうの段は ok', () => {
    expect(checkLocalDirsFs(proj, ['a', 'b'])).toEqual({ ok: true })
    fs.mkdirSync(path.join(proj, '.server-edit/a'), { recursive: true })
    expect(checkLocalDirsFs(proj, ['a', 'b'])).toEqual({ ok: true })
  })
  it('リンクの下へ取得すると、外にフォルダを作らず、fetch も呼ばない', async () => {
    fs.mkdirSync(path.join(proj, '.server-edit'))
    fs.symlinkSync(outside, path.join(proj, '.server-edit/sub'))
    let called = 0
    const r = await downloadToServerEditFs(args('sub/deep/x.txt', { fetch: async () => { called++; return { ok: true } } }))
    expect(r).toMatchObject({ ok: false, message: LOCAL_PATH_CONFLICT_TEXT, revealPath: path.join(proj, '.server-edit/sub') })
    expect(called).toBe(0)
    expect(fs.readdirSync(outside)).toEqual([])
  })
  it('壊れたリンクの段へも取得しない', async () => {
    fs.mkdirSync(path.join(proj, '.server-edit'))
    fs.symlinkSync(path.join(outside, 'later'), path.join(proj, '.server-edit/sub'))
    const r = await downloadToServerEditFs(args('sub/x.txt'))
    expect(r.ok).toBe(false)
    expect(fs.existsSync(path.join(outside, 'later'))).toBe(false)
  })
})

describe('送ってよいかの判断', () => {
  it('取得したファイルは信じる。記録の送り先を返す', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    const read = readRecordFs(proj)
    if (read.kind !== 'ok') throw new Error('x')
    expect(trustedSourceFs(proj, read.record, HOST, ACC, 'www/a.html')).toMatchObject({ ok: true, remotePath: '/home/user1/www/a.html' })
    expect(resolveUploadSourceFs(proj, HOST, ACC, 'www/a.html')).toMatchObject({ ok: true, remotePath: '/home/user1/www/a.html' })
  })
  it('別の host・別の account・記録の無い rel は取得元不明', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    fs.writeFileSync(path.join(proj, '.server-edit/www/b.html'), 'b')
    expect(resolveUploadSourceFs(proj, 'other.example', ACC, 'www/a.html')).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(resolveUploadSourceFs(proj, HOST, 'user2', 'www/a.html')).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(resolveUploadSourceFs(proj, HOST, ACC, 'www/b.html')).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(resolveUploadSourceFs(proj, HOST, ACC, '../x')).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
  })
  it('ファイルが消えていれば元が見つからない（取得元不明ではない）', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    fs.rmSync(path.join(proj, '.server-edit/www/a.html'))
    const r = resolveUploadSourceFs(proj, HOST, ACC, 'www/a.html')
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.message).not.toBe(UPLOAD_ORIGIN_UNKNOWN)
  })
  it('壊れた記録では送らない', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    fs.writeFileSync(recordPathOf(proj), '{')
    expect(resolveUploadSourceFs(proj, HOST, ACC, 'www/a.html')).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
  })
  it('シンボリックリンクに替えられたファイルは信じない', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    const p = path.join(proj, '.server-edit/www/a.html')
    fs.writeFileSync(path.join(outside, 'secret'), 's')
    fs.rmSync(p)
    fs.symlinkSync(path.join(outside, 'secret'), p)
    expect(resolveUploadSourceFs(proj, HOST, ACC, 'www/a.html')).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
    expect(listFetchedFs(proj, HOST, ACC)).toEqual([])
  })
  it('ハードリンクは信じない', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    fs.linkSync(path.join(proj, '.server-edit/www/a.html'), path.join(outside, 'twin'))
    expect(resolveUploadSourceFs(proj, HOST, ACC, 'www/a.html')).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
  })
  it('記録を書き換えて別の送り先にしても、rel から外へは動かない', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    const rec = JSON.parse(fs.readFileSync(recordPathOf(proj), 'utf-8'))
    rec.files['www/a.html'].remotePath = '/home/user1/.ssh/authorized_keys'
    fs.writeFileSync(recordPathOf(proj), JSON.stringify(rec))
    expect(resolveUploadSourceFs(proj, HOST, ACC, 'www/a.html')).toEqual({ ok: false, message: UPLOAD_ORIGIN_UNKNOWN })
  })
})

describe('一覧', () => {
  it('取得元あり・不明・.DS_Store・一時のファイルを分ける。リンクは飛ばす', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    await downloadToServerEditFs(args('app/c.php'))
    fs.writeFileSync(path.join(proj, '.server-edit/www/mine.txt'), 'm')
    fs.writeFileSync(path.join(proj, '.server-edit/www/.DS_Store'), '')
    fs.writeFileSync(path.join(proj, '.server-edit/www/.x.koto-part-deadbeef'), '')
    fs.symlinkSync(outside, path.join(proj, '.server-edit/lnk'))
    const list = listFetchedFs(proj, HOST, ACC)
    expect(list.map((f) => [f.rel, f.remotePath])).toEqual([
      ['app/c.php', '/home/user1/app/c.php'],
      ['www/a.html', '/home/user1/www/a.html'],
      ['www/mine.txt', null],
    ])
  })
  it('.server-edit が無い・リンクなら空', () => {
    expect(listFetchedFs(proj, HOST, ACC)).toEqual([])
    fs.symlinkSync(outside, path.join(proj, '.server-edit'))
    expect(listFetchedFs(proj, HOST, ACC)).toEqual([])
  })
  it('別の接続・ハードリンクになったファイルは、一覧でも取得元不明（判断は1か所）', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    await downloadToServerEditFs(args('www/b.html'))
    expect(listFetchedFs(proj, 'other.example', ACC).map((f) => f.remotePath)).toEqual([null, null])
    fs.linkSync(path.join(proj, '.server-edit/www/b.html'), path.join(outside, 'twin'))
    expect(listFetchedFs(proj, HOST, ACC).map((f) => [f.rel, f.remotePath])).toEqual([
      ['www/a.html', '/home/user1/www/a.html'],
      ['www/b.html', null],
    ])
  })
  it.skipIf(isRoot)('中のフォルダが読めなければ、「無い」とせず投げる', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    fs.chmodSync(path.join(proj, '.server-edit/www'), 0o000)
    expect(() => listFetchedFs(proj, HOST, ACC)).toThrow()
  })
  it.skipIf(isRoot)('.server-edit を調べられなければ、「無い」とせず投げる', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    fs.chmodSync(proj, 0o600)
    expect(() => listFetchedFs(proj, HOST, ACC)).toThrow()
  })
  it('記録が壊れていれば、全部取得元不明', async () => {
    await downloadToServerEditFs(args('www/a.html'))
    fs.writeFileSync(recordPathOf(proj), '{')
    expect(listFetchedFs(proj, HOST, ACC).map((f) => f.remotePath)).toEqual([null])
  })
})

describe('直列の列', () => {
  it('投げた仕事のあとも次の仕事は走る', async () => {
    await expect(withServerEditLock(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    await expect(withServerEditLock(async () => 'ok')).resolves.toBe('ok')
  })
  it('fetch が投げても一時のファイルは残らず、次の取得は通る', async () => {
    await expect(downloadToServerEditFs(args('www/a.html', {
      fetch: async (tmp) => { fs.writeFileSync(tmp, 'half'); throw new Error('boom') },
    }))).rejects.toThrow('boom')
    expect(fs.readdirSync(path.join(proj, '.server-edit/www'))).toEqual([])
    let called = 0
    const r = await downloadToServerEditFs(args('www/b.html', { fetch: async (t) => { called++; fs.writeFileSync(t, 'b'); return { ok: true } } }))
    expect(called).toBe(1)
    expect(r.ok).toBe(true)
  })
  it('1回目が終わる前に2回目を呼んでも、2回目の fetch は1回目が終わってから', async () => {
    const log: string[] = []
    let release: () => void = () => {}
    const gate = new Promise<void>((res) => { release = res })
    const p1 = downloadToServerEditFs(args('www/a.html', {
      fetch: async (t) => { log.push('start1'); await gate; fs.writeFileSync(t, 'a'); log.push('end1'); return { ok: true } },
    }))
    const p2 = downloadToServerEditFs(args('www/b.html', {
      fetch: async (t) => { log.push('start2'); fs.writeFileSync(t, 'b'); log.push('end2'); return { ok: true } },
    }))
    await new Promise((r) => setTimeout(r, 30))
    expect(log).toEqual(['start1'])
    release()
    await Promise.all([p1, p2])
    expect(log).toEqual(['start1', 'end1', 'start2', 'end2'])
  })
})
