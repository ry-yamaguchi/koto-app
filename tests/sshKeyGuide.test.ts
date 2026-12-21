import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { spawnSync } from 'child_process'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ServerFilesModal from '../src/renderer/components/ServerFilesModal'
import { SshKeyChmodRow } from '../src/renderer/components/SshKeyGuide'
import {
  SERVER_FILES_TITLE, SSH_KEY_GUIDE_TITLE, SSH_KEY_HELP_URL, SSH_KEY_INSTALL_COMMAND,
  KEY_CMD_EXISTS, KEY_CMD_BOTH, KEY_CMD_NOTFOUND, KEY_CMD_FAILED, KEY_CMD_DONE,
} from '../src/shared/serverEdit'

// ── 🔰 SSH鍵の登録手順: 画面・鍵を置くコマンド（本物の sh で走らせる）・鍵の権限を直す行・呼び名 ──
// コマンドは、必ず fs.realpathSync(os.tmpdir()) の下の使い捨ての HOME で走らせる（本物の HOME を触らない）。

const root = path.join(__dirname, '..', 'src')
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const noop = () => {}
const render = (meta: unknown) => renderToStaticMarkup(createElement(ServerFilesModal, { open: true, onClose: noop, projectDir: '/tmp/ws/p', meta } as any))

describe('画面: 設定済みのときだけ 🔰 が出る', () => {
  it('設定済み: 題・リンク・コマンド・コピーのボタンがある', () => {
    const h = render({ target: 'sakura-rental', publish: { host: 'example.sakura.ne.jp', account: 'user1' } })
    expect(h).toContain(SSH_KEY_GUIDE_TITLE)
    expect(h.indexOf(SSH_KEY_GUIDE_TITLE)).toBeGreaterThan(-1)
    expect(h.indexOf(SSH_KEY_GUIDE_TITLE)).toBeLessThan(h.indexOf('🔌 接続テスト'))
    expect(h).toContain(`href="${SSH_KEY_HELP_URL}"`)
    expect(h).toContain('href="https://help.sakura.ad.jp/rs/2804/"')
    expect(h).toContain(esc(SSH_KEY_INSTALL_COMMAND))
    expect(h).toContain('📋 コピー')
  })
  it('未設定: 出ない', () => {
    const h = render({})
    expect(h).not.toContain(SSH_KEY_GUIDE_TITLE)
    expect(h).not.toContain('https://help.sakura.ad.jp/rs/2804/')
    expect(h).not.toContain('📋 コピー')
  })
  it('見出しは SERVER_FILES_TITLE（🗄 サーバーのファイル）', () => {
    expect(SERVER_FILES_TITLE).toBe('🗄 サーバーのファイル')
    expect(render({})).toContain(`>${SERVER_FILES_TITLE}</h2>`)
  })
})

describe('鍵を置くコマンドの文', () => {
  const KEY_CMDS = { KEY_CMD_EXISTS, KEY_CMD_BOTH, KEY_CMD_NOTFOUND, KEY_CMD_FAILED, KEY_CMD_DONE }
  for (const [name, text] of Object.entries(KEY_CMDS)) {
    it(`${name} は、コマンドの引用を壊す字（' " $ \` \\ !）を含まない`, () => {
      expect(text).not.toMatch(/['"$`\\!]/)
    })
  }
  it('KEY_CMD_EXISTS は .pub を名指ししない（このコマンドは .pub を作らない）', () => {
    expect(KEY_CMD_EXISTS).not.toContain('.pub')
  })
})

// ── コマンドを実際に走らせる ──────────────────────────────────────────────────
type Snap = Record<string, string>
function snapshot(home: string): Snap {
  const out: Snap = {}
  const walk = (dir: string) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, name)
      const st = fs.lstatSync(p)
      const rel = path.relative(home, p)
      const mode = (st.mode & 0o777).toString(8)
      if (st.isSymbolicLink()) out[rel] = `link:${fs.readlinkSync(p)}`
      else if (st.isDirectory()) { out[rel] = `dir:${mode}`; walk(p) }
      else out[rel] = `file:${mode}:${fs.readFileSync(p, 'utf8')}`
    }
  }
  walk(home)
  return out
}
const modeOf = (p: string) => (fs.statSync(p).mode & 0o777).toString(8)

function withHome(setup: (home: string) => void, check: (home: string, r: { status: number | null; stdout: string; stderr: string }, before: Snap) => void) {
  const base = fs.realpathSync(os.tmpdir())
  const home = fs.mkdtempSync(path.join(base, 'koto-keycmd-'))
  try {
    // 本物の HOME を触らないための関所: 使い捨ての HOME が realpath(tmpdir) の下にあること
    expect(fs.realpathSync(home).startsWith(base + path.sep)).toBe(true)
    setup(home)
    const before = snapshot(home)
    const r = spawnSync('/bin/sh', ['-c', SSH_KEY_INSTALL_COMMAND], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf-8' })
    check(home, { status: r.status, stdout: r.stdout, stderr: r.stderr }, before)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
}
const dl = (home: string, name: string, body = 'KEY') => {
  fs.mkdirSync(path.join(home, 'Downloads'), { recursive: true })
  fs.writeFileSync(path.join(home, 'Downloads', name), body, { mode: 0o644 })
}
const say = (r: { stdout: string }, text: string) => expect(r.stdout.trim()).toBe(text)

describe('鍵を置くコマンド: 本物の sh で13の場合', () => {
  it('id_ecdsa.pem だけ: 移る。~/.ssh は 700・鍵は 600', () => {
    withHome(h => dl(h, 'id_ecdsa.pem', 'PEM'), (h, r) => {
      expect(r.status).toBe(0); say(r, KEY_CMD_DONE)
      expect(fs.readFileSync(path.join(h, '.ssh/id_ecdsa'), 'utf8')).toBe('PEM')
      expect(modeOf(path.join(h, '.ssh'))).toBe('700')
      expect(modeOf(path.join(h, '.ssh/id_ecdsa'))).toBe('600')
      expect(fs.existsSync(path.join(h, 'Downloads/id_ecdsa.pem'))).toBe(false)
    })
  })
  it('id_ecdsa（拡張子なし）だけ: 移る', () => {
    withHome(h => dl(h, 'id_ecdsa', 'RAW'), (h, r) => {
      expect(r.status).toBe(0); say(r, KEY_CMD_DONE)
      expect(fs.readFileSync(path.join(h, '.ssh/id_ecdsa'), 'utf8')).toBe('RAW')
      expect(modeOf(path.join(h, '.ssh/id_ecdsa'))).toBe('600')
    })
  })
  it('~/.ssh/id_ecdsa がすでにある: 止まる。既存の鍵の中身も権限も、ダウンロードの鍵も変わらない', () => {
    withHome(h => {
      fs.mkdirSync(path.join(h, '.ssh'), { mode: 0o700 })
      fs.writeFileSync(path.join(h, '.ssh/id_ecdsa'), 'OLD', { mode: 0o640 })
      dl(h, 'id_ecdsa.pem', 'NEW')
    }, (h, r, before) => {
      expect(r.status).toBe(1); say(r, KEY_CMD_EXISTS)
      expect(snapshot(h)).toEqual(before)
      expect(fs.readFileSync(path.join(h, '.ssh/id_ecdsa'), 'utf8')).toBe('OLD')
      expect(modeOf(path.join(h, '.ssh/id_ecdsa'))).toBe('640')
    })
  })
  it('どちらも無い: 止まる（NOTFOUND）。何も変わらない', () => {
    withHome(h => fs.mkdirSync(path.join(h, 'Downloads')), (h, r, before) => {
      expect(r.status).toBe(1); say(r, KEY_CMD_NOTFOUND)
      expect(snapshot(h)).toEqual(before)
    })
  })
  it('「ダウンロード」フォルダが無い: 止まる（NOTFOUND）。何も変わらない', () => {
    withHome(() => {}, (h, r, before) => {
      expect(r.status).toBe(1); say(r, KEY_CMD_NOTFOUND)
      expect(snapshot(h)).toEqual(before)
      expect(fs.existsSync(path.join(h, '.ssh'))).toBe(false)
    })
  })
  it('id_ecdsa.pem と id_ecdsa の両方: 止まる（BOTH）。どちらも動かない', () => {
    withHome(h => { dl(h, 'id_ecdsa.pem', 'A'); dl(h, 'id_ecdsa', 'B') }, (h, r, before) => {
      expect(r.status).toBe(1); say(r, KEY_CMD_BOTH)
      expect(snapshot(h)).toEqual(before)
    })
  })
  it('id_ecdsa.pem と id_ecdsa (1).pem（古い鍵が置かれない）: 止まる（BOTH）', () => {
    withHome(h => { dl(h, 'id_ecdsa.pem', 'OLD'); dl(h, 'id_ecdsa (1).pem', 'NEW') }, (h, r, before) => {
      expect(r.status).toBe(1); say(r, KEY_CMD_BOTH)
      expect(snapshot(h)).toEqual(before)
      expect(fs.existsSync(path.join(h, '.ssh/id_ecdsa'))).toBe(false)
    })
  })
  it('id_ecdsa.pem と id_ecdsa-2.pem: 止まる（BOTH）', () => {
    withHome(h => { dl(h, 'id_ecdsa.pem', 'OLD'); dl(h, 'id_ecdsa-2.pem', 'NEW') }, (h, r, before) => {
      expect(r.status).toBe(1); say(r, KEY_CMD_BOTH)
      expect(snapshot(h)).toEqual(before)
    })
  })
  it('id_ecdsa.pem と id_ecdsa.pub: 移る（.pub は数えない）。.pub は残る', () => {
    withHome(h => { dl(h, 'id_ecdsa.pem', 'PEM'); dl(h, 'id_ecdsa.pub', 'PUB') }, (h, r) => {
      expect(r.status).toBe(0); say(r, KEY_CMD_DONE)
      expect(fs.readFileSync(path.join(h, '.ssh/id_ecdsa'), 'utf8')).toBe('PEM')
      expect(fs.readFileSync(path.join(h, 'Downloads/id_ecdsa.pub'), 'utf8')).toBe('PUB')
    })
  })
  it('id_ecdsa (1).pem だけ: 止まる（NOTFOUND）。何も変わらない', () => {
    withHome(h => dl(h, 'id_ecdsa (1).pem'), (h, r, before) => {
      expect(r.status).toBe(1); say(r, KEY_CMD_NOTFOUND)
      expect(snapshot(h)).toEqual(before)
    })
  })
  it('~/.ssh/id_ecdsa が壊れたリンク: 「すでにある」で止まる', () => {
    withHome(h => {
      fs.mkdirSync(path.join(h, '.ssh'), { mode: 0o700 })
      fs.symlinkSync('/nonexistent-koto-target', path.join(h, '.ssh/id_ecdsa'))
      dl(h, 'id_ecdsa.pem')
    }, (h, r, before) => {
      expect(r.status).toBe(1); say(r, KEY_CMD_EXISTS)
      expect(snapshot(h)).toEqual(before)
    })
  })
  it('~/.ssh がファイル: mkdir の失敗で止まる（FAILED）。何も変わらない', () => {
    withHome(h => { fs.writeFileSync(path.join(h, '.ssh'), 'not a dir'); dl(h, 'id_ecdsa.pem') }, (h, r, before) => {
      expect(r.status).toBe(1)
      expect(r.stdout.trim().split('\n').pop()).toBe(KEY_CMD_FAILED)
      expect(snapshot(h)).toEqual(before)
    })
  })
  it('~/.ssh がすでにある（755）: 755 のまま（作るときだけ 700）', () => {
    withHome(h => { fs.mkdirSync(path.join(h, '.ssh')); fs.chmodSync(path.join(h, '.ssh'), 0o755); dl(h, 'id_ecdsa.pem', 'PEM') }, (h, r) => {
      expect(r.status).toBe(0); say(r, KEY_CMD_DONE)
      expect(modeOf(path.join(h, '.ssh'))).toBe('755')
      expect(modeOf(path.join(h, '.ssh/id_ecdsa'))).toBe('600')
    })
  })
})

describe('SshKeyChmodRow（鍵の権限を直すコマンドの行・T10a）', () => {
  it('空白のあるパス: 囲んだコマンドと 📋 コピーが出る', () => {
    const h = renderToStaticMarkup(createElement(SshKeyChmodRow, { keyPath: '/Users/a b/.ssh/id_ecdsa' }))
    expect(h).toContain('chmod 600 &#x27;/Users/a b/.ssh/id_ecdsa&#x27;')
    expect(h).toContain('📋 コピー')
  })
  it('/ で始まらないパスは何も描かない', () => {
    expect(renderToStaticMarkup(createElement(SshKeyChmodRow, { keyPath: 'id_ecdsa' }))).toBe('')
  })
})

describe('配線と表記（ソース）', () => {
  const modal = read('renderer/components/ServerFilesModal.tsx')
  const count = (s: string, sub: string) => s.split(sub).length - 1
  it('ServerFilesModal: SshKeyChmodRow は接続テストの帯の下と一覧の帯の下に1つずつ。鍵のパスは remote の返り値から覚える', () => {
    expect(count(modal, '<SshKeyChmodRow keyPath={connKeyPath} />')).toBe(1)
    expect(count(modal, '<SshKeyChmodRow keyPath={listKeyPath} />')).toBe(1)
    expect(count(modal, "setConnKeyPath(r.keyPath ?? '')")).toBe(1)
    expect(count(modal, "setListKeyPath(r.keyPath ?? '')")).toBe(1)
    expect(count(modal, '<SshKeyGuide />')).toBe(1)
    // 条件と置き場所（帯の直下）
    expect(modal).toMatch(/<ErrorBand text=\{connMsg\} \/>\s*\{connKeyPath && <SshKeyChmodRow keyPath=\{connKeyPath\} \/>\}/)
    expect(modal).toMatch(/<ErrorBand text=\{listError\} \/>\s*\{listKeyPath && <SshKeyChmodRow keyPath=\{listKeyPath\} \/>\}/)
    // 鍵のパスは失敗の枝だけで覚える
    expect(count(modal, "else { setConn('ng'); setConnMsg(r.message ?? 'SSHで接続できませんでした。'); setConnKeyPath(r.keyPath ?? '') }")).toBe(1)
    expect(modal).toMatch(/setListError\(r\.message \?\? '一覧を取得できませんでした。'\)\s*\n\s*setListKeyPath\(r\.keyPath \?\? ''\)/)
    expect(modal).not.toMatch(/setConn\('ok'\)[^}]*setConnKeyPath\(r\.keyPath/)
    expect(modal).not.toContain('窓')
  })
  it('WorkflowBar: ボタン名とツールチップは serverEdit の名前を使い、古い名前を書かない', () => {
    const s = read('renderer/components/WorkflowBar.tsx')
    expect(s).toContain('>{SERVER_BUTTON_LABEL}</button>')
    expect(s).toContain('title={SERVER_BUTTON_TITLE}')
    expect(s).not.toContain('>🗄 サーバ<')
  })
  it('PublishModal: FirstTimeGuide は ui から import し、自前の定義を持たない。src のどこにも「初めての準備」が無い', () => {
    const s = read('renderer/components/PublishModal.tsx')
    expect(s).not.toContain('function FirstTimeGuide')
    expect(s).toContain("from '../ui/FirstTimeGuide'")
    const all: string[] = []
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(e.name)) all.push(p)
      }
    }
    walk(root)
    expect(all.filter(p => fs.readFileSync(p, 'utf8').includes('初めての準備'))).toEqual([])
  })
  it('FirstTimeGuide の定義は ui の1か所だけ', () => {
    expect(read('renderer/ui/FirstTimeGuide.tsx')).toContain('export default function FirstTimeGuide')
  })

  // コメントを除いた文字列に、「レンタルサーバ」以外の「サーバ」（長音なし）が無い。
  const FILES = [
    'renderer/components/ServerFilesModal.tsx',
    'renderer/components/SshKeyGuide.tsx',
    'renderer/components/ServerEditUploadSection.tsx',
    'renderer/serverFilesText.ts',
    'shared/serverEdit.ts',
    'main/remoteSshText.ts',
  ]
  const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  for (const f of FILES) {
    it(`${f}: コメントを除いて「サーバ」（長音なし）が無い`, () => {
      const body = stripComments(read(f)).replace(/レンタルサーバ/g, '')
      expect(body.match(/.{0,12}サーバ(?!ー).{0,12}/g) ?? []).toEqual([])
    })
  }
})
