import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  draftMirrorOpsBetween, primeComposerDraftsMirror, resetComposerDraftsMirrorForTest, DRAFT_SNAPSHOT_TIMEOUT_MS,
} from '../src/renderer/composerDraftsMirror'
import {
  EMPTY_DRAFT, getDraft, listDrafts, setDraftText, clearDraft, forgetDraft, forgetIdeDraftsUnder,
  moveDraftIfEmpty, removeDraftImageAt, addDraftImage, draftEpochOf, resetComposerDraftsForTest,
} from '../src/renderer/composerDrafts'
import type { ComposerDraft } from '../src/shared/composerDraftShape'

// 前例 tests/usageMirror.test.ts の偽の window。送り手（main 側の apply・snapshot）は vi.fn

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
const walkSrc = (dirRel = 'src', out: string[] = []): string[] => {
  for (const ent of fs.readdirSync(path.join(__dirname, '..', dirRel), { withFileTypes: true })) {
    const rel = `${dirRel}/${ent.name}`
    if (ent.isDirectory()) walkSrc(rel, out)
    else if (/\.(ts|tsx)$/.test(ent.name)) out.push(rel)
  }
  return out.sort()
}

const img = (n: string) => ({ url: `data:image/png;base64,${n}`, name: `${n}.png` })
const d: ComposerDraft = { text: 'a', images: [], assetChoice: null }
const d2: ComposerDraft = { text: 'b', images: [img('1')], assetChoice: null }

type Snap = () => Promise<unknown>
function installWindow(snapshot: Snap, apply: ReturnType<typeof vi.fn> = vi.fn(async () => {})) {
  const snap = vi.fn(snapshot)
  ;(globalThis as any).window = { electronAPI: { composerDrafts: { apply, snapshot: snap } } }
  return { apply, snapshot: snap }
}
const tick = (): Promise<void> => new Promise(r => setTimeout(r, 0))

beforeEach(() => {
  resetComposerDraftsForTest()
  resetComposerDraftsMirrorForTest()
})
afterEach(() => {
  delete (globalThis as any).window
  vi.useRealTimers()
})

describe('composerDraftsMirror（画面の送り手と戻し手）', () => {
  it('F1 draftMirrorOpsBetween の表', () => {
    const sameImages = { ...d2, text: 'b2' }
    const otherImages = { ...d2, images: [img('1'), img('2')] }
    expect(draftMirrorOpsBetween(new Map([['chat:a', d]]), [['chat:a', d]])).toEqual([])
    expect(draftMirrorOpsBetween(new Map(), [['chat:a', d]])).toEqual([{ kind: 'put', key: 'chat:a', draft: d }])
    const text = draftMirrorOpsBetween(new Map([['chat:a', d2]]), [['chat:a', sameImages]])
    expect(text).toEqual([{ kind: 'text', key: 'chat:a', text: 'b2', assetChoice: null }])
    expect('draft' in text[0]).toBe(false)
    expect(draftMirrorOpsBetween(new Map([['chat:a', d2]]), [['chat:a', otherImages]]))
      .toEqual([{ kind: 'put', key: 'chat:a', draft: otherImages }])
    expect(draftMirrorOpsBetween(new Map([['chat:a', d], ['chat:b', d2]]), [['chat:a', d]]))
      .toEqual([{ kind: 'delete', key: 'chat:b' }])
    // 並びは now の順の put・text のあとに delete
    const prev = new Map<string, ComposerDraft>([['chat:old', d], ['chat:t', d2]])
    expect(draftMirrorOpsBetween(prev, [['chat:n', d], ['chat:t', sameImages]]).map(o => `${o.kind}:${'key' in o ? o.key : ''}`))
      .toEqual(['put:chat:n', 'text:chat:t', 'delete:chat:old'])
  })

  it('F2 打鍵では画像を送らない', async () => {
    const start = { text: 'a', images: [img('1'), img('2')], assetChoice: 'app' }
    const { apply } = installWindow(async () => [
      ['ide:/p/a', start],
      ['chat:b', { text: 'b', images: [img('3')], assetChoice: null }],
    ])
    await primeComposerDraftsMirror()
    const typed = ['ab', 'abc', 'abcd', 'abcde', 'abcdef']
    for (const t of typed) setDraftText('ide:/p/a', t)
    expect(apply).toHaveBeenCalledTimes(5)
    for (let i = 0; i < 5; i++) {
      expect(apply.mock.calls[i][0]).toEqual([{ kind: 'text', key: 'ide:/p/a', text: typed[i], assetChoice: 'app' }])
      expect(JSON.stringify(apply.mock.calls[i][0])).not.toContain('data:')
    }
    expect(addDraftImage('ide:/p/a', draftEpochOf('ide:/p/a'), img('4'))).toBe(true)
    expect(apply).toHaveBeenCalledTimes(6)
    const last = apply.mock.calls[5][0]
    expect(last).toHaveLength(1)
    expect(last[0].kind).toBe('put')
    expect(last[0].key).toBe('ide:/p/a')
    expect(last[0].draft.images).toHaveLength(3)
  })

  it('F3 外す・送る', async () => {
    const { apply } = installWindow(async () => [
      ['chat:k', { text: '', images: [img('1')], assetChoice: null }],
      ['chat:k2', d],
    ])
    await primeComposerDraftsMirror()
    removeDraftImageAt('chat:k', 0)
    expect(apply).toHaveBeenLastCalledWith([{ kind: 'delete', key: 'chat:k' }])
    clearDraft('chat:k2')
    expect(apply).toHaveBeenLastCalledWith([{ kind: 'delete', key: 'chat:k2' }])
    setDraftText('chat:p', 'prov')
    apply.mockClear()
    expect(moveDraftIfEmpty('chat:p', 'chat:q')).toBe(true)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith([
      { kind: 'put', key: 'chat:q', draft: { text: 'prov', images: [], assetChoice: null } },
      { kind: 'delete', key: 'chat:p' },
    ])
  })

  it('F4 戻したものを写しへ送り返さない', async () => {
    const { apply } = installWindow(async () => [['chat:a', d], ['ide:/p/a', d2]])
    await primeComposerDraftsMirror()
    await tick()
    expect(apply).not.toHaveBeenCalled()
    expect(listDrafts()).toEqual([['chat:a', d], ['ide:/p/a', d2]])
  })

  it('F5 prime は1回だけ', async () => {
    const { snapshot } = installWindow(async () => [])
    const p1 = primeComposerDraftsMirror()
    const p2 = primeComposerDraftsMirror()
    expect(p2).toBe(p1)
    await p1
    expect(primeComposerDraftsMirror()).toBe(p1)
    expect(snapshot).toHaveBeenCalledTimes(1)
  })

  it('F6 写しにだけある鍵も捨てる', async () => {
    const { apply } = installWindow(async () => { throw new Error('x') })
    await primeComposerDraftsMirror()
    forgetDraft('chat:x')
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith([{ kind: 'delete', key: 'chat:x' }])
  })

  it('F7 捨てた鍵を二重に送らない', async () => {
    const { apply } = installWindow(async () => [['ide:/p/a', d], ['ide:/p/a/sub', d], ['ide:/p/ab', d]])
    await primeComposerDraftsMirror()
    forgetIdeDraftsUnder('/p/a')
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith([{ kind: 'forgetUnder', base: '/p/a' }])
    expect(listDrafts().map(([k]) => k)).toEqual(['ide:/p/ab'])
    setDraftText('ide:/p/ab', 'z')
    expect(apply).toHaveBeenCalledTimes(2)
    expect(apply).toHaveBeenLastCalledWith([{ kind: 'text', key: 'ide:/p/ab', text: 'z', assetChoice: null }])
  })

  it('F8 読めなくても拒まず、そのあとの書き込みは丸ごと送る', async () => {
    const { apply } = installWindow(async () => { throw new Error('x') })
    await expect(primeComposerDraftsMirror()).resolves.toBeUndefined()
    expect(listDrafts()).toEqual([])
    setDraftText('chat:a', 'a')
    expect(apply).toHaveBeenCalledWith([{ kind: 'put', key: 'chat:a', draft: { text: 'a', images: [], assetChoice: null } }])

    resetComposerDraftsForTest()
    resetComposerDraftsMirrorForTest()
    const second = installWindow(() => { throw new Error('x') })
    await expect(primeComposerDraftsMirror()).resolves.toBeUndefined()
    setDraftText('chat:a', 'a')
    expect(second.apply).toHaveBeenCalledWith([{ kind: 'put', key: 'chat:a', draft: { text: 'a', images: [], assetChoice: null } }])
  })

  it('F9 2秒で返らなければ空のまま描き、購読は始まっている', async () => {
    vi.useFakeTimers()
    expect(DRAFT_SNAPSHOT_TIMEOUT_MS).toBe(2000)
    const { apply } = installWindow(() => new Promise(() => {}))
    let done = false
    void primeComposerDraftsMirror().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(1999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toBe(true)
    setDraftText('chat:a', 'a')
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('F10 window も composerDrafts も無ければ何もしない', async () => {
    delete (globalThis as any).window
    await expect(primeComposerDraftsMirror()).resolves.toBeUndefined()
    expect(() => setDraftText('chat:a', 'a')).not.toThrow()
    resetComposerDraftsMirrorForTest()
    ;(globalThis as any).window = { electronAPI: {} }
    await expect(primeComposerDraftsMirror()).resolves.toBeUndefined()
    expect(() => setDraftText('chat:b', 'b')).not.toThrow()
    resetComposerDraftsMirrorForTest()
    ;(globalThis as any).window = {}
    await expect(primeComposerDraftsMirror()).resolves.toBeUndefined()
    expect(getDraft('chat:b').text).toBe('b')
  })

  it('F11 送るのに失敗しても続け、ソースは保存・出力を持たない', async () => {
    const rejecting = installWindow(async () => [], vi.fn(() => Promise.reject(new Error('x'))))
    await primeComposerDraftsMirror()
    expect(() => setDraftText('chat:a', 'a')).not.toThrow()
    await tick()
    expect(getDraft('chat:a').text).toBe('a')
    expect(rejecting.apply).toHaveBeenCalledTimes(1)

    resetComposerDraftsForTest()
    resetComposerDraftsMirrorForTest()
    installWindow(async () => [], vi.fn(() => { throw new Error('x') }))
    await primeComposerDraftsMirror()
    expect(() => setDraftText('chat:b', 'b')).not.toThrow()
    expect(getDraft('chat:b').text).toBe('b')

    const src = readCode('src/renderer/composerDraftsMirror.ts')
    expect(src.split('\n').filter(l => l.startsWith('import '))).toEqual([
      "import { listDrafts, restoreDrafts, subscribeComposerDrafts, setDraftForgetSink } from './composerDrafts'",
      "import { isIdeKeyUnder, type ComposerDraft, type ComposerDraftMirrorOp } from '../shared/composerDraftShape'",
    ])
    for (const w of ['localStorage', 'sessionStorage', 'indexedDB', 'console.']) expect(src).not.toContain(w)
    const holders = walkSrc().filter(f => readCode(f).includes('setDraftForgetSink('))
    expect(holders).toEqual(['src/renderer/composerDrafts.ts', 'src/renderer/composerDraftsMirror.ts'])
    expect(readCode('src/renderer/composerDrafts.ts').split('setDraftForgetSink(').length - 1).toBe(1)
    // 写しの apply・snapshot を呼ぶのは composerDraftsMirror.ts だけ（画面の置き場が正）。preload.ts は main 側・global.d.ts は型の宣言
    const callers = walkSrc()
      .filter(f => f !== 'src/main/preload.ts' && f !== 'src/renderer/global.d.ts')
      .filter(f => {
        const code = readCode(f)
        return ['electronAPI?.composerDrafts', 'electronAPI.composerDrafts', 'composerDrafts.apply(', 'composerDrafts.snapshot('].some(w => code.includes(w))
      })
    expect(callers).toEqual(['src/renderer/composerDraftsMirror.ts'])
    // 名前を替えて分解する形も拾う（import の文字列は外す）
    const mentions = walkSrc('src/renderer')
      .filter(f => f !== 'src/renderer/global.d.ts')
      .filter(f => /\bcomposerDrafts\b/.test(
        readCode(f).replace(/from\s+['"][^'"]*['"]/g, '').replace(/import\(\s*['"][^'"]*['"]\s*\)/g, ''),
      ))
    expect(mentions).toEqual(['src/renderer/composerDraftsMirror.ts'])
  })

  it('F12 拒まれたら、その鍵を丸ごと送り直す', async () => {
    const first = { text: 'a', images: [img('1')], assetChoice: null }
    for (const mode of ['reject', 'throw'] as const) {
      resetComposerDraftsForTest()
      resetComposerDraftsMirrorForTest()
      const apply = vi.fn(async () => {})
      if (mode === 'reject') apply.mockRejectedValueOnce(new Error('x'))
      else apply.mockImplementationOnce(() => { throw new Error('x') })
      installWindow(async () => [['chat:a', first], ['chat:b', d]], apply)
      await primeComposerDraftsMirror()
      setDraftText('chat:a', 'ab')
      expect(apply.mock.calls[0][0]).toEqual([{ kind: 'text', key: 'chat:a', text: 'ab', assetChoice: null }])
      await tick()
      setDraftText('chat:a', 'abc')
      expect(apply).toHaveBeenCalledTimes(2)
      expect(apply.mock.calls[1][0]).toEqual([{ kind: 'put', key: 'chat:a', draft: { text: 'abc', images: [img('1')], assetChoice: null } }])
    }
  })

  it('F13 どの道でも決着する', async () => {
    const bad = new Proxy([], {
      get: (t, p) => {
        if (p === Symbol.iterator || p === 'length') throw new Error('x')
        return Reflect.get(t, p)
      },
    })
    const { apply } = installWindow(async () => bad)
    await expect(primeComposerDraftsMirror()).resolves.toBeUndefined()
    setDraftText('chat:a', 'a')
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply.mock.calls[0][0][0].kind).toBe('put')

    resetComposerDraftsForTest()
    resetComposerDraftsMirrorForTest()
    ;(globalThis as any).window = { get electronAPI(): never { throw new Error('x') } }
    await expect(primeComposerDraftsMirror()).resolves.toBeUndefined()
  })

  const manualSnapshot = () => {
    let resolve!: (v: unknown) => void
    let reject!: (e: unknown) => void
    const promise = new Promise<unknown>((r, rj) => { resolve = r; reject = rj })
    return { promise, resolve, reject }
  }

  it('F14 時間切れの道でも購読は1回', async () => {
    vi.useFakeTimers()
    const m = manualSnapshot()
    const { apply } = installWindow(() => m.promise)
    void primeComposerDraftsMirror()
    await vi.advanceTimersByTimeAsync(2000)
    setDraftText('chat:a', 'a')
    expect(apply).toHaveBeenCalledTimes(1)
    m.resolve([])
    await vi.advanceTimersByTimeAsync(0)
    setDraftText('chat:a', 'ab')
    expect(apply).toHaveBeenCalledTimes(2)
  })

  it('F15 遅れて届いた写しは、触れていない・画面に無い鍵だけを戻す', async () => {
    vi.useFakeTimers()
    const m = manualSnapshot()
    const { apply } = installWindow(() => m.promise)
    void primeComposerDraftsMirror()
    await vi.advanceTimersByTimeAsync(2000)
    setDraftText('chat:a', 'new')
    setDraftText('chat:d', 'd')
    clearDraft('chat:d')
    forgetDraft('chat:b')
    forgetIdeDraftsUnder('/p/x')
    apply.mockClear()
    m.resolve([['chat:a', d], ['chat:b', d], ['chat:c', d], ['chat:d', d], ['ide:/p/x', d], ['ide:/p/x/y', d], ['ide:/p/xy', d], ['ide:/p/q', d2]])
    await vi.advanceTimersByTimeAsync(0)
    expect(getDraft('chat:a').text).toBe('new')
    for (const k of ['chat:b', 'chat:d', 'ide:/p/x', 'ide:/p/x/y']) expect(getDraft(k)).toBe(EMPTY_DRAFT)
    expect(getDraft('chat:c')).toEqual(d)
    expect(getDraft('ide:/p/q')).toEqual(d2)
    expect(getDraft('ide:/p/xy')).toEqual(d)
    expect(apply).toHaveBeenCalledTimes(0)
    setDraftText('chat:c', 'c2')
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply.mock.calls[0][0]).toEqual([{ kind: 'text', key: 'chat:c', text: 'c2', assetChoice: null }])
    removeDraftImageAt('ide:/p/q', 0)
    expect(apply).toHaveBeenCalledTimes(2)
    expect(apply.mock.calls[1][0]).toEqual([{ kind: 'put', key: 'ide:/p/q', draft: { text: 'b', images: [], assetChoice: null } }])
  })

  it('F16 世代で前の続きを止める', async () => {
    vi.useFakeTimers()
    const s1 = manualSnapshot()
    const w1 = installWindow(() => s1.promise)
    void primeComposerDraftsMirror()
    await vi.advanceTimersByTimeAsync(2000)
    resetComposerDraftsForTest()
    resetComposerDraftsMirrorForTest()
    const s2 = manualSnapshot()
    installWindow(() => s2.promise)
    void primeComposerDraftsMirror()
    await vi.advanceTimersByTimeAsync(2000)
    s1.resolve([['chat:z', d]])
    await vi.advanceTimersByTimeAsync(0)
    expect(getDraft('chat:z')).toBe(EMPTY_DRAFT)
    s2.resolve([['chat:y', d]])
    await vi.advanceTimersByTimeAsync(0)
    expect(getDraft('chat:y')).toEqual(d)
    expect(w1.apply).toHaveBeenCalledTimes(0)
  })

  it('F17 時間切れのあとに拒まれた鍵は、遅れた写しのあとも put から送り直す', async () => {
    vi.useFakeTimers()
    const m = manualSnapshot()
    const apply = vi.fn(async () => {})
    apply.mockRejectedValueOnce(new Error('x'))
    installWindow(() => m.promise, apply)
    void primeComposerDraftsMirror()
    await vi.advanceTimersByTimeAsync(2000)
    setDraftText('chat:a', 'a')
    await vi.advanceTimersByTimeAsync(0)
    m.resolve([['chat:a', d], ['chat:c', d]])
    await vi.advanceTimersByTimeAsync(0)
    expect(getDraft('chat:c')).toEqual(d)
    expect(apply).toHaveBeenCalledTimes(2)
    expect(apply.mock.calls[1][0]).toEqual([{ kind: 'put', key: 'chat:a', draft: { text: 'a', images: [], assetChoice: null } }])
    setDraftText('chat:a', 'ab')
    expect(apply).toHaveBeenCalledTimes(3)
    expect(apply.mock.calls[2][0]).toEqual([{ kind: 'text', key: 'chat:a', text: 'ab', assetChoice: null }])
  })

  it('F18 前の世代の拒まれた送りは、いまの世代を書き換えない', async () => {
    vi.useFakeTimers()
    let reject!: (e: unknown) => void
    const apply1 = vi.fn(() => new Promise<void>((_, rj) => { reject = rj }))
    const s1 = manualSnapshot()
    installWindow(() => s1.promise, apply1)
    void primeComposerDraftsMirror()
    await vi.advanceTimersByTimeAsync(2000)
    setDraftText('chat:a', 'a')
    expect(apply1).toHaveBeenCalledTimes(1)
    resetComposerDraftsForTest()
    resetComposerDraftsMirrorForTest()
    const s2 = manualSnapshot()
    const w2 = installWindow(() => s2.promise)
    void primeComposerDraftsMirror()
    await vi.advanceTimersByTimeAsync(2000)
    s2.resolve([['chat:a', d]])
    await vi.advanceTimersByTimeAsync(0)
    reject(new Error('x'))
    await vi.advanceTimersByTimeAsync(0)
    setDraftText('chat:a', 'ab')
    expect(w2.apply).toHaveBeenCalledTimes(1)
    expect(w2.apply.mock.calls[0][0]).toEqual([{ kind: 'text', key: 'chat:a', text: 'ab', assetChoice: null }])
  })

  it('F19 比べ合いが reset のあとに決まっても、前の prime は戻さず購読も始めない', async () => {
    const s1 = manualSnapshot()
    const w1 = installWindow(() => s1.promise)
    void primeComposerDraftsMirror()
    resetComposerDraftsForTest()
    resetComposerDraftsMirrorForTest()
    const w2 = installWindow(async () => [])
    await primeComposerDraftsMirror()
    s1.resolve([['chat:z', d]])
    await tick()
    expect(getDraft('chat:z')).toBe(EMPTY_DRAFT)
    setDraftText('chat:a', 'a')
    expect(w1.apply).toHaveBeenCalledTimes(0)
    expect(w2.apply).toHaveBeenCalledTimes(1)
    forgetDraft('chat:q')
    expect(w2.apply).toHaveBeenCalledTimes(2)
    expect(w2.apply).toHaveBeenLastCalledWith([{ kind: 'delete', key: 'chat:q' }])
  })

  it('F20 前の世代の写しが拒まれても、いまの世代の遅れた写しは戻る', async () => {
    vi.useFakeTimers()
    const s1 = manualSnapshot()
    installWindow(() => s1.promise)
    void primeComposerDraftsMirror()
    await vi.advanceTimersByTimeAsync(2000)
    resetComposerDraftsForTest()
    resetComposerDraftsMirrorForTest()
    const s2 = manualSnapshot()
    const w2 = installWindow(() => s2.promise)
    void primeComposerDraftsMirror()
    await vi.advanceTimersByTimeAsync(2000)
    s1.reject(new Error('x'))
    await vi.advanceTimersByTimeAsync(0)
    s2.resolve([['chat:y', d]])
    await vi.advanceTimersByTimeAsync(0)
    expect(getDraft('chat:y')).toEqual(d)
    expect(w2.apply).toHaveBeenCalledTimes(0)
  })

  it('F21 時間切れのあとに写しが拒まれても、続きの送りは続き、拒まれた約束を放置しない', async () => {
    const seen: unknown[] = []
    const onUR = (e: unknown) => { seen.push(e) }
    process.on('unhandledRejection', onUR)
    try {
      vi.useFakeTimers()
      const s = manualSnapshot()
      const { apply } = installWindow(() => s.promise)
      void primeComposerDraftsMirror()
      await vi.advanceTimersByTimeAsync(2000)
      setDraftText('chat:a', 'a')
      s.reject(new Error('x'))
      await vi.advanceTimersByTimeAsync(0)
      setDraftText('chat:a', 'ab')
      expect(apply).toHaveBeenCalledTimes(2)
      expect(apply.mock.calls[1][0]).toEqual([{ kind: 'text', key: 'chat:a', text: 'ab', assetChoice: null }])
      vi.useRealTimers()
      await tick()
      await tick()
      expect(seen).toHaveLength(0)
    } finally {
      process.off('unhandledRejection', onUR)
    }
  })
})
