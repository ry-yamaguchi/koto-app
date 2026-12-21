import { describe, it, expect, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ServerEditUploadSection from '../src/renderer/components/ServerEditUploadSection'
import {
  SERVER_EDIT_DIR, ORIGIN_UNKNOWN_LABEL, REVEAL_BUTTON_LABEL, OPEN_BACKUP_DIR_LABEL, LIST_ORIGIN_UNKNOWN_NOTE,
  type FetchedFile,
} from '../src/shared/serverEdit'

// 「サーバーへアップロード」の節（取得元不明の行・T2・取得失敗の帯）と、結果の行のボタンの配線。
// 節は props を変えて描く（IPC は呼ばない）。

const noop = () => {}
const render = (files: FetchedFile[], fetchedError = '') =>
  renderToStaticMarkup(createElement(ServerEditUploadSection, { files, fetchedError, onRefresh: noop, onUpload: noop, onReveal: noop }))

const KNOWN: FetchedFile = { rel: 'www/index.html', localPath: '/x/.server-edit/www/index.html', remotePath: '/home/user1/www/index.html' }
const UNKNOWN: FetchedFile = { rel: 'www/old.html', localPath: '/x/.server-edit/www/old.html', remotePath: null }

const comp = path.join(__dirname, '..', 'src/renderer/components')
const modal = fs.readFileSync(path.join(comp, 'ServerFilesModal.tsx'), 'utf8')
const section = fs.readFileSync(path.join(comp, 'ServerEditUploadSection.tsx'), 'utf8')
const count = (src: string, s: string) => src.split(s).length - 1

describe('サーバーへアップロードの節: 行', () => {
  it('取得元不明の行: 取得元不明と Finder のボタンがあり、アップロードは無く、T2 が出る', () => {
    const h = render([UNKNOWN])
    expect(h).toContain(`${SERVER_EDIT_DIR}/www/old.html`)
    expect(h).toContain(ORIGIN_UNKNOWN_LABEL)
    expect(h).toContain('📁 Finder で表示')
    expect(h).not.toContain('>アップロード<')
    expect(h).toContain(LIST_ORIGIN_UNKNOWN_NOTE)
  })
  it('取得元の分かる行だけ: ~/ のパスとアップロードがあり、T2 と Finder は出ない', () => {
    const h = render([KNOWN])
    expect(h).toContain('~/www/index.html')
    expect(h).toContain('>アップロード<')
    expect(h).not.toContain(LIST_ORIGIN_UNKNOWN_NOTE)
    expect(h).not.toContain(REVEAL_BUTTON_LABEL)
    expect(h).not.toContain(ORIGIN_UNKNOWN_LABEL)
  })
  it('両方あるとき: 行ごとに出し分け、T2 は1回だけ', () => {
    const h = render([KNOWN, UNKNOWN])
    expect(count(h, '>アップロード<')).toBe(1)
    expect(count(h, REVEAL_BUTTON_LABEL)).toBe(1)
    expect(count(h, LIST_ORIGIN_UNKNOWN_NOTE)).toBe(1)
  })
  it('見出しと T7 が出る。空のときは空の文', () => {
    const h = render([])
    expect(h).toContain('サーバーへアップロード')
    expect(h).toContain('取得したファイル（.server-edit/ 配下）を、取得した場所へ戻します。')
    expect(h).toContain('取得済みのファイルはありません。')
    expect(h).not.toContain(LIST_ORIGIN_UNKNOWN_NOTE)
  })
  it('fetchedError があるとき: ErrorBand の文が出て、行は出ない', () => {
    const h = render([KNOWN, UNKNOWN], '一覧を読めませんでした。')
    expect(h).toContain('一覧を読めませんでした。')
    expect(h).toContain('📋 コピー')
    expect(h).not.toContain('~/www/index.html')
    expect(h).not.toContain(ORIGIN_UNKNOWN_LABEL)
    expect(h).not.toContain('>アップロード<')
    expect(h).not.toContain(LIST_ORIGIN_UNKNOWN_NOTE)
  })
})

describe('サーバーへアップロードの節: ソースの配線', () => {
  it('ServerEditUploadSection は ErrorBand を1か所だけ持つ', () => {
    expect(count(section, '<ErrorBand text={fetchedError} />')).toBe(1)
    expect(section).toContain("import ErrorBand from './ErrorBand'")
  })
  it('ServerFilesModal は節を置き、Finder を showInFolder で開く', () => {
    expect(count(modal, '<ServerEditUploadSection')).toBe(1)
    expect(modal).toContain('onReveal={p => window.electronAPI.shell.showInFolder(p)}')
    expect(modal).toContain('onRefresh={refreshFetched}')
    expect(modal).toContain('onUpload={confirmUpload}')
  })
  it('節の中身は ServerFilesModal に残っていない', () => {
    expect(modal).not.toContain('{ORIGIN_UNKNOWN_LABEL}')
    expect(modal).not.toContain('取得したファイル（')
    expect(modal).not.toContain('取得済みのファイルはありません')
    expect(modal).not.toContain('edited.map(')
  })
  it('結果の行: FailureLines は1つで、ボタンはその children に入り、同じ <p> の中で閉じる', () => {
    expect(count(modal, '<FailureLines text={notice}>')).toBe(1)
    expect(count(modal, '<FailureLines text=')).toBe(1)
    expect(modal).not.toContain('<FailureLines text={notice} />')
    const at = modal.indexOf('<FailureLines text={notice}>')
    const close = modal.indexOf('</FailureLines>', at)
    expect(close).toBeGreaterThan(at)
    expect(modal.indexOf('</p>', at)).toBeGreaterThan(close)
    const inside = modal.slice(at, close)
    expect(inside).toContain("noticeAction?.kind === 'reveal'")
    expect(inside).toContain('window.electronAPI.shell.showInFolder(noticeAction.path)')
    expect(inside).toContain('{REVEAL_BUTTON_LABEL}')
    expect(inside).toContain("noticeAction?.kind === 'backupDir'")
    expect(inside).toContain('loadList(noticeAction.dir)')
    expect(inside).toContain('{OPEN_BACKUP_DIR_LABEL}')
    expect(modal.slice(close, modal.indexOf('</p>', at))).not.toContain('<button')
  })
  it('バックアップのフォルダは backupDirOf(account, f.rel) で決め、ボタン名は共有の定数', () => {
    expect(modal).toContain('backupDirOf(account, f.rel)')
    expect(modal).toContain("showNotice(knowledgeFailureNotice('アップロード', r.message), r.backedUp ? { kind: 'backupDir', dir: backupDirOf(account, f.rel) } : null)")
    expect(modal).not.toContain('!r.backedUp')
    expect(OPEN_BACKUP_DIR_LABEL).toBe('バックアップのフォルダを開く')
    expect(REVEAL_BUTTON_LABEL).toBe('📁 Finder で表示')
  })
})

describe('結果の行: 知らせとボタンは必ず一緒に決める', () => {
  it('showNotice が知らせとボタンを一緒に書く1か所だけで、ほかから書き換えない', () => {
    expect(modal).toContain('const showNotice = (text: string, action: NoticeAction | null = null) => { setNotice(text); setNoticeAction(action) }')
    expect(count(modal, 'setNotice(')).toBe(1)
    expect(count(modal, 'setNoticeAction(')).toBe(1)
  })
})

// 要素の木から type === 'button' の要素を集める（部品に hooks が無いので、関数として直接呼んで木を得る）。
const collectButtons = (node: any, out: any[] = []): any[] => {
  if (Array.isArray(node)) { node.forEach(n => collectButtons(n, out)); return out }
  if (!node || typeof node !== 'object') return out
  if (node.type === 'button') out.push(node)
  collectButtons(node.props?.children, out)
  return out
}
const textOf = (node: any): string => {
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!node || typeof node !== 'object') return ''
  return textOf(node.props?.children)
}

describe('サーバーへアップロードの節: ボタンを押したときの呼び先', () => {
  it('押したボタンは自分の口だけを、正しい引数で1回呼ぶ', () => {
    const onRefresh = vi.fn()
    const onUpload = vi.fn()
    const onReveal = vi.fn()
    const tree = (ServerEditUploadSection as any)({ files: [KNOWN, UNKNOWN], fetchedError: '', onRefresh, onUpload, onReveal })
    const buttons = collectButtons(tree)
    const byLabel = (label: string) => {
      const hit = buttons.filter(b => textOf(b).trim() === label)
      expect(hit.length).toBe(1)
      return hit[0]
    }
    byLabel('↻ 更新').props.onClick()
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onUpload).not.toHaveBeenCalled()
    expect(onReveal).not.toHaveBeenCalled()

    byLabel('アップロード').props.onClick()
    expect(onUpload).toHaveBeenCalledTimes(1)
    expect(onUpload.mock.calls[0][0]).toBe(KNOWN)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onReveal).not.toHaveBeenCalled()

    byLabel(REVEAL_BUTTON_LABEL).props.onClick()
    expect(onReveal).toHaveBeenCalledTimes(1)
    expect(onReveal.mock.calls[0][0]).toBe(UNKNOWN.localPath)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onUpload).toHaveBeenCalledTimes(1)
  })
})
