import { describe, it, expect, beforeEach, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>())
vi.mock('electron', () => ({
  ipcMain: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => { handlers.set(ch, fn) } },
}))

import { registerComposerDraftsHandlers } from '../src/main/ipc/composerDrafts'
import { composerDraftSnapshot, resetComposerDraftStoreForTest } from '../src/main/composerDraftStore'

// コメントを外して読む（tests/appSessionsWiring.test.ts と同じ readCode 流儀）
const readCode = (rel: string): string =>
  fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter(line => {
      const t = line.trim()
      return !t.startsWith('//') && !t.startsWith('*')
    })
    .join('\n')
const count = (s: string, sub: string): number => s.split(sub).length - 1
const importLines = (s: string): string[] => s.split('\n').filter(l => l.startsWith('import '))
const blockBetween = (s: string, from: string, to: string): string => {
  const i = s.indexOf(from)
  expect(i).toBeGreaterThanOrEqual(0)
  const j = s.indexOf(to, i)
  expect(j).toBeGreaterThan(i)
  return s.slice(i, j)
}
const lines = (s: string): string[] => s.split('\n').map(l => l.trim()).filter(l => l !== '')

const img = (n: string) => ({ url: `data:image/png;base64,${n}`, name: `${n}.png` })
const d = { text: 'a', images: [], assetChoice: null }
const d2 = { text: 'b', images: [img('1')], assetChoice: null }
const opPut = (key: string, draft: unknown) => ({ kind: 'put', key, draft })
const opForget = (base: string) => ({ kind: 'forgetUnder', base })
const call = (ch: string, sender: number, ...args: unknown[]): unknown => handlers.get(ch)!({ sender: { id: sender } }, ...args)

beforeEach(() => {
  handlers.clear()
  resetComposerDraftStoreForTest()
  registerComposerDraftsHandlers()
})

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.tsx?$/.test(e.name)) out.push(p)
  }
  return out
}
const root = path.join(__dirname, '..')
const relFiles = (...dirs: string[]): string[] =>
  dirs.flatMap(dr => walk(path.join(root, dr))).map(p => path.relative(root, p).split(path.sep).join('/')).sort()

describe('composerDrafts の IPC の受け口', () => {
  it('Q1 送り手で分けない（作り直したウィンドウからも同じ写しを読める。読んでも消えない）', () => {
    expect(call('composerDrafts:apply', 1, structuredClone([opPut('chat:a', d)]))).toBeUndefined()
    expect(call('composerDrafts:snapshot', 2)).toEqual([['chat:a', d]])
    expect(call('composerDrafts:snapshot', 3)).toEqual([['chat:a', d]])
  })

  it('Q2 形の違う入力で投げず、写しは変わらない', () => {
    call('composerDrafts:apply', 1, structuredClone([opPut('ide:/p/a', d), opPut('ide:/p/b/x', d2), opPut('chat:a', d)]))
    const before = composerDraftSnapshot()
    const inputs: unknown[] = [
      undefined, null, 'x', {},
      [opPut('x:1', d)],
      [opPut('chat:z', { text: 'a', images: [{ url: 'http://x', name: 'a' }], assetChoice: null })],
      [{ kind: 'text', key: 'chat:a', text: 1, assetChoice: null }],
      [opForget('')],
    ]
    for (const input of inputs) {
      expect(() => call('composerDrafts:apply', 1, structuredClone(input))).not.toThrow()
      expect(call('composerDrafts:apply', 1, structuredClone(input))).toBeUndefined()
      expect(composerDraftSnapshot()).toEqual(before)
    }
  })

  it('Q3 3点セット（main の受け口・preload・global.d.ts・index.ts）', () => {
    const ipc = readCode('src/main/ipc/composerDrafts.ts')
    expect(count(ipc, "ipcMain.handle('composerDrafts:apply', (_e, ops: unknown) => { applyComposerDraftOps(ops) })")).toBe(1)
    expect(count(ipc, "ipcMain.handle('composerDrafts:snapshot', () => composerDraftSnapshot())")).toBe(1)

    expect(count(ipc, 'ipcMain.')).toBe(2)

    const pre = readCode('src/main/preload.ts')
    expect(count(pre, "'composerDrafts:")).toBe(2)
    const preBlock = blockBetween(pre, '  composerDrafts: {', '\n  },')
    expect(count(preBlock, "apply: (ops: readonly ComposerDraftMirrorOp[]) => ipcRenderer.invoke('composerDrafts:apply', ops),")).toBe(1)
    expect(count(preBlock, "snapshot: () => ipcRenderer.invoke('composerDrafts:snapshot'),")).toBe(1)
    expect(count(pre, "import type { ComposerDraftMirrorOp } from '../shared/composerDraftShape'")).toBe(1)

    const gd = readCode('src/renderer/global.d.ts')
    const gdBlock = blockBetween(gd, '    composerDrafts: {', '\n    }\n')
    expect(count(gdBlock, 'apply(ops: readonly ComposerDraftMirrorOpShape[]): Promise<void>')).toBe(1)
    expect(count(gdBlock, 'snapshot(): Promise<Array<[string, ComposerDraftShape]>>')).toBe(1)
    expect(count(gd, "type ComposerDraftShape = import('../shared/composerDraftShape').ComposerDraft\n")).toBe(1)
    expect(count(gd, "type ComposerDraftMirrorOpShape = import('../shared/composerDraftShape').ComposerDraftMirrorOp\n")).toBe(1)
    expect(gd).not.toMatch(/^import /m)

    const idx = readCode('src/main/ipc/index.ts')
    expect(count(idx, "import { registerComposerDraftsHandlers } from './composerDrafts'")).toBe(1)
    const body = idx.slice(idx.indexOf('export function registerAllHandlers'))
    expect(count(body, '  registerComposerDraftsHandlers()\n')).toBe(1)
  })

  it('Q4 保存しない・中身を出さない・画面の終わりで消さない', () => {
    const store = readCode('src/main/composerDraftStore.ts')
    expect(importLines(store)).toEqual([
      "import { sanitizeMirrorOp, sanitizeComposerDraft, isIdeKeyUnder, type ComposerDraft } from '../shared/composerDraftShape'",
    ])
    for (const bad of ['console.', 'localStorage', 'require(', 'import(', 'process.', 'throw ', 'Error(']) expect(store).not.toContain(bad)

    const ipc = readCode('src/main/ipc/composerDrafts.ts')
    expect(importLines(ipc)).toEqual([
      "import { ipcMain } from 'electron'",
      "import { applyComposerDraftOps, composerDraftSnapshot } from '../composerDraftStore'",
    ])
    for (const bad of ['require(', 'import(', 'console.', 'process.', 'throw ', 'Error(', '.on(', '.once(', '.send(', 'sendToWindow', 'webContents']) expect(ipc).not.toContain(bad)

    const importers = relFiles('src/main', 'src/shared', 'src/renderer')
      .filter(f => /from '[^']*\/composerDraftStore'/.test(readCode(f)))
    expect(importers).toEqual(['src/main/ipc/composerDrafts.ts'])

    expect(readCode('src/main/main.ts')).not.toMatch(/composerdraft/i)

    const pre = readCode('src/main/preload.ts')
    const block = blockBetween(pre, '  composerDrafts: {', '\n  },')
    expect(lines(block).slice(1)).toEqual([
      "apply: (ops: readonly ComposerDraftMirrorOp[]) => ipcRenderer.invoke('composerDrafts:apply', ops),",
      "snapshot: () => ipcRenderer.invoke('composerDrafts:snapshot'),",
    ])
    expect(pre).not.toContain("ipcRenderer.on('composerDrafts")
  })

  it('Q5 写しを1つにする前提（2つ目の preload つきのウィンドウを作るなら、写しを分ける設計が要る・composerDraftStore.ts）', () => {
    const mainFiles = relFiles('src/main')
    const codes = new Map(mainFiles.map(f => [f, readCode(f)]))
    const preloadHits = mainFiles.filter(f => count(codes.get(f)!, 'preload:') > 0)
    expect(preloadHits).toEqual(['src/main/main.ts'])
    expect(count(codes.get('src/main/main.ts')!, 'preload:')).toBe(1)
    for (const f of mainFiles) {
      expect(count(codes.get(f)!, 'setPreloads(')).toBe(0)
      expect(count(codes.get(f)!, 'registerPreloadScript(')).toBe(0)
    }
    const bw: string[] = []
    for (const f of mainFiles) {
      for (const l of codes.get(f)!.split('\n')) if (l.includes('new BrowserWindow(')) bw.push(`${f}: ${l}`)
    }
    expect(bw).toEqual([
      'src/main/main.ts:   mainWindow = new BrowserWindow({',
      'src/main/main.ts:   const win = new BrowserWindow({',
    ])
    const m = codes.get('src/main/main.ts')!
    expect(count(m, 'createWindow(')).toBe(3)
    expect(count(m, 'function createWindow() {')).toBe(1)
    expect(count(m, '  applyCSP(); buildMenu(); setDockIcon(); createWindow(); runClaudeBinarySmokeCheckIfRequested()')).toBe(1)
    expect(count(m, '  if (BrowserWindow.getAllWindows().length === 0) createWindow()')).toBe(1)
  })
})
