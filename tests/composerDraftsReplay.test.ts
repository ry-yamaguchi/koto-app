import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { primeComposerDraftsMirror, resetComposerDraftsMirrorForTest } from '../src/renderer/composerDraftsMirror'
import {
  listDrafts, setDraftText, setDraftAssetChoice, clearDraft, forgetDraft, forgetIdeDraftsUnder,
  moveDraftIfEmpty, removeDraftImageAt, addDraftImage, importDraftImages, draftEpochOf, resetComposerDraftsForTest,
} from '../src/renderer/composerDrafts'
import { applyComposerDraftOps, composerDraftSnapshot, resetComposerDraftStoreForTest } from '../src/main/composerDraftStore'

// コメントを外して読む（tests/composerDraftsIpc.test.ts と同じ readCode 流儀）
const readCode = (rel: string): string =>
  fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter(line => {
      const t = line.trim()
      return !t.startsWith('//') && !t.startsWith('*')
    })
    .join('\n')

const img = (n: string) => ({ url: `data:image/png;base64,${n}`, name: `${n}.png` })

let failNext = false
let snapshotFailOnce = false
const apply = vi.fn(async (ops: unknown) => {
  if (failNext) { failNext = false; throw new Error('x') }
  applyComposerDraftOps(structuredClone(ops))
})
const snapshot = vi.fn(async () => {
  if (snapshotFailOnce) { snapshotFailOnce = false; throw new Error('x') }
  return structuredClone(composerDraftSnapshot())
})

// 鍵で並べ替えた素の値
const plain = (entries: ReadonlyArray<readonly [string, unknown]>): unknown =>
  JSON.parse(JSON.stringify([...entries].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))))
const same = (): void => { expect(plain(composerDraftSnapshot())).toEqual(plain(listDrafts())) }
const keysOf = (entries: ReadonlyArray<readonly [string, unknown]>): string[] => entries.map(e => e[0])
const tick = (): Promise<void> => new Promise(r => setTimeout(r, 0))

function installWindow(): void {
  ;(globalThis as any).window = { electronAPI: { composerDrafts: { apply, snapshot } } }
}
const resetScreenSide = (): void => {
  resetComposerDraftsForTest()
  resetComposerDraftsMirrorForTest()
}

beforeEach(() => {
  failNext = false
  snapshotFailOnce = false
  apply.mockClear()
  snapshot.mockClear()
  resetScreenSide()
  resetComposerDraftStoreForTest()
  installWindow()
})
afterEach(() => {
  delete (globalThis as any).window
  vi.useRealTimers()
})

describe('画面の置き場と main の写しの通し', () => {
  it('E1 どの書き手のあとも同じ', async () => {
    await primeComposerDraftsMirror()
    const toUrl = async () => img('1').url
    const steps: Array<() => unknown> = [
      () => setDraftText('chat:a', 'a'),
      () => setDraftText('chat:a', 'ab'),
      () => importDraftImages('ide:/p/a', [{ name: 'x.png', type: 'image/png' }], toUrl),
      () => setDraftAssetChoice('ide:/p/a', 'app'),
      () => setDraftText('ide:/p/a', 'IDE'),
      () => addDraftImage('ide:/p/a', draftEpochOf('ide:/p/a'), img('2')),
      () => removeDraftImageAt('ide:/p/a', 0),
      () => setDraftText('ide:/p/a/sub', 's'),
      () => setDraftText('ide:/p/ab', 'ab'),
      () => addDraftImage('ide:/p/ab', draftEpochOf('ide:/p/ab'), img('3')),
      () => setDraftAssetChoice('ide:/p/ab', 'material'),
      () => removeDraftImageAt('ide:/p/ab', 0),
      () => {
        expect(plain(listDrafts().filter(e => e[0] === 'ide:/p/ab')))
          .toEqual([['ide:/p/ab', { text: 'ab', images: [], assetChoice: null }]])
        expect(plain(composerDraftSnapshot().filter(e => e[0] === 'ide:/p/ab')))
          .toEqual([['ide:/p/ab', { text: 'ab', images: [], assetChoice: null }]])
      },
      () => setDraftText('ide:', 'none'),
      () => setDraftText('chat:p', 'prov'),
      () => moveDraftIfEmpty('chat:p', 'chat:q'),
      () => clearDraft('chat:a'),
      () => forgetDraft('chat:q'),
      () => forgetIdeDraftsUnder('/p/a'),
    ]
    for (const step of steps) {
      await step()
      await tick()
      same()
    }
  })

  it('E2 作り直したあとに元どおり（送り返さない）', async () => {
    await primeComposerDraftsMirror()
    setDraftText('chat:a', 'a')
    setDraftText('chat:a', 'ab')
    await importDraftImages('ide:/p/a', [{ name: 'x.png', type: 'image/png' }], async () => img('1').url)
    setDraftAssetChoice('ide:/p/a', 'app')
    setDraftText('ide:/p/a', 'IDE')
    addDraftImage('ide:/p/a', draftEpochOf('ide:/p/a'), img('2'))
    removeDraftImageAt('ide:/p/a', 0)
    await tick()
    const before = plain(listDrafts())
    expect(composerDraftSnapshot().length).toBeGreaterThan(0)
    resetScreenSide()
    apply.mockClear()
    await primeComposerDraftsMirror()
    expect(plain(listDrafts())).toEqual(before)
    expect(apply).toHaveBeenCalledTimes(0)
  })

  it('E3 捨てた分は戻らない', async () => {
    await primeComposerDraftsMirror()
    setDraftText('chat:q', 'q')
    setDraftText('ide:/p/a', 'a')
    setDraftText('ide:/p/a/sub', 's')
    setDraftText('ide:/p/ab', 'ab')
    setDraftText('ide:', 'none')
    await tick()
    forgetDraft('chat:q')
    forgetIdeDraftsUnder('/p/a')
    await tick()
    resetScreenSide()
    await primeComposerDraftsMirror()
    const keys = keysOf(listDrafts())
    expect(keys).not.toContain('chat:q')
    expect(keys).not.toContain('ide:/p/a')
    expect(keys).not.toContain('ide:/p/a/sub')
    expect(keys).toContain('ide:/p/ab')
    expect(keys).toContain('ide:')
  })

  it('E4 写しを読めなかった回のあとも、捨てる操作は写しに届く', async () => {
    applyComposerDraftOps(structuredClone([
      { kind: 'put', key: 'chat:x', draft: { text: 'x', images: [], assetChoice: null } },
      { kind: 'put', key: 'ide:/p/a/y', draft: { text: 'y', images: [], assetChoice: null } },
    ]))
    expect(keysOf(composerDraftSnapshot())).toEqual(expect.arrayContaining(['chat:x', 'ide:/p/a/y']))
    snapshotFailOnce = true
    await primeComposerDraftsMirror()
    expect(listDrafts()).toEqual([])
    forgetDraft('chat:x')
    forgetIdeDraftsUnder('/p/a')
    await tick()
    const keys = keysOf(composerDraftSnapshot())
    expect(keys).not.toContain('chat:x')
    expect(keys).not.toContain('ide:/p/a/y')
  })

  it('E5 main が捨てる画像は、どちらの置き場にも入らない', async () => {
    await primeComposerDraftsMirror()
    setDraftText('chat:a', 'a')
    expect(addDraftImage('chat:a', draftEpochOf('chat:a'), { url: 'data:', name: 'x.png' })).toBe(false)
    const files = [{ name: 'a.png', type: 'image/png' }, { name: 'b.png', type: 'image/png' }]
    const n = await importDraftImages('chat:a', files, async f => (f.name === 'a.png' ? 'data:' : img('2').url))
    expect(n).toBe(1)
    await tick()
    same()
    const mine = listDrafts().find(e => e[0] === 'chat:a')![1]
    expect(mine.images).toEqual([{ url: img('2').url, name: 'b.png' }])
    setDraftText('chat:a', 'ab')
    await tick()
    same()
  })

  it('E6 拒まれた送りのあとも追いつく', async () => {
    await primeComposerDraftsMirror()
    failNext = true
    setDraftText('chat:a', 'a')
    await tick()
    expect(keysOf(composerDraftSnapshot())).not.toContain('chat:a')
    setDraftText('chat:a', 'ab')
    await tick()
    same()
    expect(composerDraftSnapshot().find(e => e[0] === 'chat:a')![1].text).toBe('ab')
  })
})

describe('main.tsx の並び', () => {
  const main = readCode('src/renderer/main.tsx')
  const count = (s: string, needle: string): number => s.split(needle).length - 1

  it('Z1 写しを読んでから描く', () => {
    expect(count(main, "void primeComposerDraftsMirror().finally(() => {\n  ReactDOM.createRoot(document.getElementById('root')!).render(")).toBe(1)
    expect(count(main, 'primeComposerDraftsMirror(')).toBe(1)
    expect(count(main, 'ReactDOM.createRoot(')).toBe(1)
    expect(count(main, '.render(')).toBe(1)
    expect(/^ReactDOM\.createRoot\(/m.test(main)).toBe(false)
    expect(main.indexOf('clearSilentOpus5Once({ projects: true })')).toBeGreaterThan(0)
    expect(main.indexOf('clearSilentOpus5Once({ projects: true })')).toBeLessThan(main.indexOf('primeComposerDraftsMirror('))
    expect(main).not.toMatch(/^\s*await /m)
  })

  it('Z2 import は1回', () => {
    expect(count(main, "import { primeComposerDraftsMirror } from './composerDraftsMirror'")).toBe(1)
  })
})
