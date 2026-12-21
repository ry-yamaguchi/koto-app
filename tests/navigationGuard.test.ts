import { describe, it, expect, vi } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import * as path from 'path'
import { DEV_SERVER_URL, decideNavigation, guardNavigation, guardWindowOpen, isDevRun, ownPageUrl, rendererPageOf } from '../src/main/navigationGuard'
import type { NavigationVerdict } from '../src/main/navigationGuard'

const codeOnly = (src: string) => src.split('\n').filter(l => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*')).join('\n')
const count = (hay: string, needle: string) => hay.split(needle).length - 1
// 行まるごと（字下げを含めて）一致する行の数。条件の中へ入れたり行末へ足したりした形を数えない
const lineCount = (src: string, s: string) => src.split('\n').filter(l => l === s).length

const IDX = '/Applications/Koto.app/Contents/Resources/app.asar/dist/renderer/index.html'
const OWN = rendererPageOf(false, IDX)
const DEV = rendererPageOf(true, IDX)
const href = pathToFileURL(IDX).href

type Row = [string, unknown, NavigationVerdict, NavigationVerdict]
const ROWS: Row[] = [
  ['href', href, 'allow', 'block'],
  ['href#x', href + '#x', 'allow', 'block'],
  ['href?a=1', href + '?a=1', 'allow', 'block'],
  ['href?a=1#x', href + '?a=1#x', 'allow', 'block'],
  ['file://localhost', 'file://localhost' + pathToFileURL(IDX).pathname, 'allow', 'block'],
  ['../ で同じファイル', href.replace('renderer/index.html', 'renderer/../renderer/index.html'), 'allow', 'block'],
  ['%2e%2e で同じファイル', href.replace('renderer/index.html', 'renderer/%2e%2e/renderer/index.html'), 'allow', 'block'],
  ['index%2Ehtml', href.replace('index.html', 'index%2Ehtml'), 'allow', 'block'],
  ['other.html', href.replace('index.html', 'other.html'), 'block', 'block'],
  ['index.html.evil', pathToFileURL(IDX + '.evil').href, 'block', 'block'],
  ['href/', href + '/', 'block', 'block'],
  ['koto.app', href.replace('Koto.app', 'koto.app'), 'block', 'block'],
  ['preload.js', href.replace('renderer/index.html', 'renderer/../main/preload.js'), 'block', 'block'],
  ['evil.html', pathToFileURL('/tmp/p/evil.html').href, 'block', 'block'],
  ['file://host', 'file://host' + pathToFileURL(IDX).pathname, 'block', 'block'],
  ['a%2Fb.html', href.replace('index.html', 'a%2Fb.html'), 'block', 'block'],
  ['https', 'https://example.com/', 'external', 'external'],
  ['http', 'http://example.com/', 'external', 'external'],
  ['HTTPS 大文字', 'HTTPS://EXAMPLE.COM/', 'external', 'external'],
  ['5173', 'http://localhost:5173', 'external', 'allow'],
  ['5173/', 'http://localhost:5173/', 'external', 'allow'],
  ['5173/index.html', 'http://localhost:5173/index.html', 'external', 'allow'],
  ['5173/#x', 'http://localhost:5173/#x', 'external', 'allow'],
  ['5173/?t=1', 'http://localhost:5173/?t=1', 'external', 'allow'],
  ['5173/src/main.tsx', 'http://localhost:5173/src/main.tsx', 'external', 'block'],
  ['5173/src/index.html', 'http://localhost:5173/src/index.html', 'external', 'block'],
  ['user@5173', 'http://user@localhost:5173/', 'external', 'block'],
  ['pw@5173', 'http://:pw@localhost:5173/', 'external', 'block'],
  ['51730', 'http://localhost:51730/', 'external', 'external'],
  ['@evil', 'http://localhost:5173@evil.example/', 'external', 'external'],
  ['https 5173', 'https://localhost:5173/', 'external', 'external'],
  ['127.0.0.1', 'http://127.0.0.1:5173/', 'external', 'external'],
  ['javascript:', 'javascript:alert(1)', 'block', 'block'],
  ['data:', 'data:text/html,x', 'block', 'block'],
  ['blob:', 'blob:file:///x', 'block', 'block'],
  ['about:blank', 'about:blank', 'block', 'block'],
  ['about:srcdoc', 'about:srcdoc', 'block', 'block'],
  ['chrome:', 'chrome://settings', 'block', 'block'],
  ['devtools:', 'devtools://devtools/x', 'block', 'block'],
  ['mailto:', 'mailto:a@example.com', 'block', 'block'],
  ['smb:', 'smb://x/y', 'block', 'block'],
  ['ftp:', 'ftp://x/y', 'block', 'block'],
  ['空', '', 'block', 'block'],
  ['not a url', 'not a url', 'block', 'block'],
  ['空白', ' ', 'block', 'block'],
  ['undefined', undefined, 'block', 'block'],
  ['null', null, 'block', 'block'],
  ['数', 1, 'block', 'block'],
  ['オブジェクト', {}, 'block', 'block'],
]

describe('NV1 decideNavigation: 製品の版（OWN）', () => {
  for (const [label, url, want] of ROWS.map(r => [r[0], r[1], r[2]] as const)) {
    it(`${label} は ${want}`, () => {
      expect(decideNavigation(url, OWN), label).toBe(want)
    })
  }
})

describe('NV2 decideNavigation: 開発の版（DEV）', () => {
  for (const [label, url, , want] of ROWS) {
    it(`${label} は ${want}`, () => {
      expect(decideNavigation(url, DEV), label).toBe(want)
    })
  }
})

describe('NV3 空白・日本語・記号を含むパスと、own の側の正規化', () => {
  const IDX2 = "/Applications/Koto 2.app/日本語 {x} ^'/index.html"
  const OWN2 = rendererPageOf(false, IDX2)
  it('自分の URL は allow、同じフォルダの other.html は block', () => {
    expect(decideNavigation(pathToFileURL(IDX2).href, OWN2)).toBe('allow')
    expect(decideNavigation(pathToFileURL(IDX2).href.replace('index.html', 'other.html'), OWN2)).toBe('block')
  })
  it('own の側の ../ は正規化される', () => {
    const own = rendererPageOf(false, '/a/b/../b/index.html')
    expect(decideNavigation(pathToFileURL('/a/b/index.html').href, own)).toBe('allow')
  })
})

describe('NV4 rendererPageOf・isDevRun・DEV_SERVER_URL', () => {
  it('rendererPageOf', () => {
    expect(rendererPageOf(false, IDX)).toEqual({ kind: 'file', path: IDX })
    expect(rendererPageOf(true, IDX)).toEqual({ kind: 'dev', origin: 'http://localhost:5173' })
  })
  it('DEV_SERVER_URL', () => {
    expect(DEV_SERVER_URL).toBe('http://localhost:5173')
  })
  it('isDevRun は配布した版を開発の版にしない', () => {
    expect(isDevRun(false, 'development')).toBe(true)
    expect(isDevRun(true, 'development')).toBe(false)
    expect(isDevRun(false, 'production')).toBe(false)
    expect(isDevRun(false, undefined)).toBe(false)
    expect(isDevRun(true, undefined)).toBe(false)
  })
})

describe('NV6 navigationGuard.ts のソース', () => {
  const src = codeOnly(readFileSync(join(__dirname, '..', 'src/main/navigationGuard.ts'), 'utf-8'))
  it("electron を import せず、require(・startsWith(・console.・'http:'・'https:' が無い", () => {
    expect(src).not.toMatch(/from\s*['"]electron['"]/)
    expect(src).not.toMatch(/import\s*\(\s*['"]electron['"]/)
    expect(src).not.toContain('require(')
    expect(src).not.toContain('startsWith(')
    expect(src).not.toContain('console.')
    expect(src).not.toContain("'http:'")
    expect(src).not.toContain("'https:'")
    expect(src).not.toMatch(/https\?/)
    expect(src).not.toContain('.test(')
  })
  it('http(s) の判断は webUrl.ts にまかせる（import はちょうど1回）', () => {
    expect(count(src, "import { webUrlOf } from '../shared/webUrl'")).toBe(1)
  })
})

describe('NV7 URL の側を正規化しない', () => {
  it('末尾の / を通さない', () => {
    expect(decideNavigation(href + '/', OWN)).toBe('block')
  })
})

describe('NV9 読み込む URL の往復', () => {
  const PATHS = [IDX, '/tmp/p/app 100%/index.html', '/tmp/p/app a%41b/index.html', "/tmp/p/日本語 {x} ^' #q/index.html", '/a/b/../b/index.html']
  for (const p of PATHS) {
    it(`往復する: ${p}`, () => {
      const own = rendererPageOf(false, p)
      const url = ownPageUrl(own)
      expect(decideNavigation(url, own)).toBe('allow')
      expect(fileURLToPath(url)).toBe(path.resolve(p))
    })
  }
  it('% は %25、# は %23 に直る', () => {
    expect(ownPageUrl(rendererPageOf(false, '/tmp/p/app 100%/index.html'))).toContain('%25')
    expect(ownPageUrl(rendererPageOf(false, "/tmp/p/日本語 {x} ^' #q/index.html"))).toContain('%23')
  })
  it('開発の版の URL', () => {
    expect(ownPageUrl(DEV)).toBe('http://localhost:5173/')
    expect(decideNavigation(ownPageUrl(DEV), DEV)).toBe('allow')
  })
  it('対照: loadFile の作り方の URL は block（読み込みを ownPageUrl にした理由）', () => {
    const p1 = '/tmp/p/app 100%/index.html'
    const p2 = '/tmp/p/app a%41b/index.html'
    expect(decideNavigation('file:///tmp/p/app%20100%/index.html', rendererPageOf(false, p1))).toBe('block')
    expect(decideNavigation('file:///tmp/p/app%20a%41b/index.html', rendererPageOf(false, p2))).toBe('block')
  })
})

describe('NV5 guardNavigation の当て方', () => {
  const run = (url: unknown, own = OWN) => {
    const preventDefault = vi.fn()
    const openExternal = vi.fn()
    const verdict = guardNavigation({ url: url as string, preventDefault }, own, openExternal)
    return { verdict, preventDefault, openExternal }
  }
  it('自分の画面は通す（止めない・開かない）', () => {
    const r = run(href)
    expect(r.verdict).toBe('allow')
    expect(r.preventDefault).toHaveBeenCalledTimes(0)
    expect(r.openExternal).toHaveBeenCalledTimes(0)
  })
  it('https は止めて既定のブラウザで1回開く', () => {
    const r = run('https://example.com/')
    expect(r.verdict).toBe('external')
    expect(r.preventDefault).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledWith('https://example.com/')
  })
  it('開く URL は確かめた値（正規化した href）で渡す', () => {
    const r = run('HTTPS://EXAMPLE.COM/')
    expect(r.verdict).toBe('external')
    expect(r.preventDefault).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledWith('https://example.com/')
  })
  it('大文字のパスと前後の空白も、正規化した href で渡す（小文字にしただけではない）', () => {
    const r = run(' HTTPS://EXAMPLE.COM/A?Q=B ')
    expect(r.verdict).toBe('external')
    expect(r.preventDefault).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledWith('https://example.com/A?Q=B')
  })
  it('開発の版: 自分の origin のほかのパスは止めて開かない', () => {
    const r = run('http://localhost:5173/src/main.tsx', DEV)
    expect(r.verdict).toBe('block')
    expect(r.preventDefault).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledTimes(0)
  })
  it('開発の版: ほかの https は止めて既定のブラウザで1回開く', () => {
    const r = run('https://example.com/', DEV)
    expect(r.verdict).toBe('external')
    expect(r.preventDefault).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledTimes(1)
  })
  it('開発の版: 自分の画面は通す', () => {
    const r = run('http://localhost:5173/', DEV)
    expect(r.verdict).toBe('allow')
    expect(r.preventDefault).toHaveBeenCalledTimes(0)
    expect(r.openExternal).toHaveBeenCalledTimes(0)
  })
  it('ほかのファイルは止めて開かない', () => {
    const r = run(pathToFileURL('/tmp/p/evil.html').href)
    expect(r.verdict).toBe('block')
    expect(r.preventDefault).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledTimes(0)
  })
  it('javascript: は止めて開かない', () => {
    const r = run('javascript:alert(1)')
    expect(r.verdict).toBe('block')
    expect(r.preventDefault).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledTimes(0)
  })
  it('url が無い出来事は止めて開かない', () => {
    const r = run(undefined)
    expect(r.verdict).toBe('block')
    expect(r.preventDefault).toHaveBeenCalledTimes(1)
    expect(r.openExternal).toHaveBeenCalledTimes(0)
  })
})

describe('NV8 guardWindowOpen の表', () => {
  const OPEN: [string, unknown, string][] = [
    ['https', 'https://example.com/', 'https://example.com/'],
    ['http', 'http://example.com/', 'http://example.com/'],
    ['開発のサーバー', 'http://localhost:5173/', 'http://localhost:5173/'],
    ['大文字', 'HTTPS://EXAMPLE.COM/', 'https://example.com/'],
    ['大文字のパスと前後の空白', ' HTTPS://EXAMPLE.COM/A?Q=B ', 'https://example.com/A?Q=B'],
  ]
  const NOT_OPEN: [string, unknown][] = [
    ['file', pathToFileURL('/tmp/p/x.html').href],
    ['解析できない http', 'http://'],
    ['httpx:', 'httpx://a'],
    ['名前に http を含むファイル', pathToFileURL('/tmp/p/http.html').href],
    ['javascript:', 'javascript:alert(1)'],
    ['about:blank', 'about:blank'],
    ['data:', 'data:text/html,x'],
    ['空', ''],
    ['undefined', undefined],
    ['null', null],
    ['数', 1],
  ]
  for (const [label, url, want] of OPEN) {
    it(`${label} は deny を返し、既定のブラウザで1回開く`, () => {
      const open = vi.fn()
      expect(guardWindowOpen(url, open)).toEqual({ action: 'deny' })
      expect(open).toHaveBeenCalledTimes(1)
      expect(open).toHaveBeenCalledWith(want)
    })
  }
  for (const [label, url] of NOT_OPEN) {
    it(`${label} は deny を返し、開かない`, () => {
      const open = vi.fn()
      expect(guardWindowOpen(url, open)).toEqual({ action: 'deny' })
      expect(open).toHaveBeenCalledTimes(0)
    })
  }
})

describe('main.ts の配線（P230-a3）', () => {
  const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf-8')
  // ブロックコメントで守りの行を挟んで外す形を、数に入れない（all には当てない。web.ts の文字列 '*/*;q=0.5' を始まりと読むため）
  const main = codeOnly(read('src/main/main.ts').replace(/\/\*[\s\S]*?\*\//g, ''))
  const files: string[] = []
  const walk = (d: string) => { for (const e of readdirSync(join(__dirname, '..', d), { withFileTypes: true })) e.isDirectory() ? walk(`${d}/${e.name}`) : files.push(`${d}/${e.name}`) }
  walk('src/main')
  const all = files.filter(f => f.endsWith('.ts')).map(f => codeOnly(read(f))).join('\n')
  const WC = 'const wc = mainWindow.webContents'
  const DOC = 'function openDocWindowAbs('

  it('NW1 import がちょうど1回', () => {
    expect(count(main, "import { guardNavigation, guardWindowOpen, isDevRun, ownPageUrl, rendererPageOf } from './navigationGuard'")).toBe(1)
  })

  it('NW2 開発の版の判断と、読み込む URL と守る先が同じ値から作られる', () => {
    for (const s of [
      'const IS_DEV = isDevRun(app.isPackaged, process.env.NODE_ENV)',
      "const RENDERER_PAGE = rendererPageOf(IS_DEV, path.join(__dirname, '../renderer/index.html'))",
      'const openInBrowser = (url: string) => shell.openExternal(url)',
      '  mainWindow.loadURL(ownPageUrl(RENDERER_PAGE))',
      '  if (IS_DEV) return',
      '  const isDev = IS_DEV',
      "  const page = { kind: 'file', path: absPath } as const",
      '  win.loadURL(ownPageUrl(page))',
    ]) expect(lineCount(main, s), s).toBe(1)
    expect(count(main, 'process.env.NODE_ENV')).toBe(1)
    expect(count(main, "'../renderer/index.html'")).toBe(1)
    expect(count(main, "'http://localhost:5173'")).toBe(0)
    expect(count(main, '.loadFile(')).toBe(0)
    const create = main.indexOf('function createWindow()')
    expect(create).toBeGreaterThan(0)
    for (const s of ['const IS_DEV =', 'const RENDERER_PAGE =', 'const openInBrowser =']) {
      const at = main.indexOf(s)
      expect(at, s).toBeGreaterThan(0)
      expect(at, s).toBeLessThan(create)
    }
  })

  it('NW3 2つの画面の will-navigate が決まった場所に1つずつ', () => {
    const a = "  wc.on('will-navigate', (e) => { guardNavigation(e, RENDERER_PAGE, openInBrowser) })"
    expect(count(main, a)).toBe(1)
    expect(lineCount(main, a)).toBe(1)
    const at = main.indexOf(a)
    expect(at).toBeGreaterThan(main.indexOf(WC))
    expect(at).toBeLessThan(main.indexOf("wc.on('will-attach-webview'"))
    expect(at).toBeLessThan(main.indexOf("  mainWindow.on('close', (e) => closeGuard.onClose(e))"))
    expect(main.slice(main.indexOf('function createWindow()'), main.indexOf(a))).not.toMatch(/\breturn\b/)
    const b = "  win.webContents.on('will-navigate', (e) => { guardNavigation(e, page, openInBrowser) })"
    expect(count(main, b)).toBe(1)
    expect(lineCount(main, b)).toBe(1)
    expect(main.indexOf(b)).toBeGreaterThan(main.indexOf(DOC))
    expect(main.slice(main.indexOf('const win = new BrowserWindow({'), main.indexOf(b))).not.toMatch(/\breturn\b/)
  })

  it('NW4 画面の数と守りの数が同じ', () => {
    expect(count(all, 'new BrowserWindow(')).toBe(2)
    expect(count(all, 'navigateOnDragDrop: false,')).toBe(2)
    expect(count(all, 'guardNavigation(e,')).toBe(2)
    expect(count(all, ".on('will-navigate'")).toBe(2)
    expect(count(all, 'guardWindowOpen(url,')).toBe(2)
    expect(count(all, 'setWindowOpenHandler(')).toBe(2)
    expect(count(all, 'navigateOnDragDrop: true')).toBe(0)
    expect(lineCount(main, '      navigateOnDragDrop: false,')).toBe(2)
    expect(count(all, 'new WebContentsView(')).toBe(0)
    expect(count(all, 'new BrowserView(')).toBe(0)
    for (const s of ['mainWindow = new BrowserWindow({', 'const win = new BrowserWindow({']) {
      const at = main.indexOf(s)
      expect(at, s).toBeGreaterThan(0)
      const end = main.indexOf('\n  })\n', at)
      expect(main.slice(at, end), s).toContain('navigateOnDragDrop: false,')
    }
  })

  it('NW5 直す前の形が無い', () => {
    for (const s of ["startsWith('file://')", "url.startsWith('http://localhost:5173')", "on('will-navigate', (e, url)", 'const internal = isDev ?']) {
      expect(all, s).not.toContain(s)
    }
  })

  it('NW6 新しいウィンドウの答えは navigationGuard.ts の1か所', () => {
    const a = "  wc.setWindowOpenHandler(({ url }) => guardWindowOpen(url, openInBrowser))"
    expect(count(main, a)).toBe(1)
    expect(lineCount(main, a)).toBe(1)
    expect(main.indexOf(a)).toBeGreaterThan(main.indexOf(WC))
    const b = "  win.webContents.setWindowOpenHandler(({ url }) => guardWindowOpen(url, openInBrowser))"
    expect(count(main, b)).toBe(1)
    expect(lineCount(main, b)).toBe(1)
    expect(main.indexOf(b)).toBeGreaterThan(main.indexOf(DOC))
    expect(count(main, "action: 'deny'")).toBe(0)
    expect(count(main, "action: 'allow'")).toBe(0)
    expect(count(main, "wc.on('will-attach-webview', (e) => e.preventDefault())")).toBe(1)
  })

  it('NW7 main.ts に URL の判断を持ち込まない', () => {
    for (const s of ['https?:', '.test(url)', 'fileURLToPath', 'pathToFileURL', 'protocol ===']) {
      expect(main, s).not.toContain(s)
    }
  })

  it('NW8 crashGuard.test.ts の範囲が空にならない（loadURL が crashWc より後ろに1回）', () => {
    expect(count(main, 'mainWindow.loadURL(')).toBe(1)
    const crash = main.indexOf('const crashWc = mainWindow.webContents')
    const load = main.indexOf('mainWindow.loadURL(')
    expect(crash).toBeGreaterThan(0)
    expect(load).toBeGreaterThan(crash)
    expect(main.slice(crash, load)).toContain("crashWc.on('did-fail-load'")
  })
})
