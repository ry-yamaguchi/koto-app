import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  EMPTY_DRAFT, chatDraftKey, ideDraftKey, getDraft, subscribeComposerDrafts,
  setDraftText, setDraftAssetChoice, removeDraftImageAt, clearDraft, forgetDraft,
  forgetIdeDraftsUnder, moveDraftIfEmpty, draftEpochOf, addDraftImage, fitComposerHeight,
  resetComposerDraftsForTest, listDrafts, restoreDrafts, setDraftForgetSink, importDraftImages,
} from '../src/renderer/composerDrafts'

const img = (n: string) => ({ url: `data:image/png;base64,${n}`, name: `${n}.png` })

// 知らせの回数を数える購読者を付ける（外すのは unsub）
function counter() {
  let n = 0
  const unsub = subscribeComposerDrafts(() => { n++ })
  return { count: () => n, unsub }
}

beforeEach(() => { resetComposerDraftsForTest() })

describe('鍵', () => {
  it('K1 チャットとIDEモードは混ざらず、末尾の区切りは同じ鍵になる', () => {
    expect(chatDraftKey('s1')).toBe('chat:s1')
    expect(chatDraftKey('s1')).not.toBe(chatDraftKey('s2'))
    expect(ideDraftKey('/p/a')).toBe(ideDraftKey('/p/a/'))
    expect(ideDraftKey(null)).toBe(ideDraftKey(undefined))
    expect(ideDraftKey('')).toBe(ideDraftKey(null))
    expect(ideDraftKey('/p/a')).not.toBe(ideDraftKey(null))
    expect(ideDraftKey('/')).toBe('ide:/')
    setDraftText(chatDraftKey('/p/a'), 'x')
    expect(getDraft(ideDraftKey('/p/a'))).toBe(EMPTY_DRAFT)
  })
})

describe('下書きの置き場', () => {
  it('D1 鍵ごとに分かれる', () => {
    const A = chatDraftKey('a'); const B = chatDraftKey('b')
    setDraftText(A, 'あ')
    expect(getDraft(B)).toBe(EMPTY_DRAFT)
    expect(getDraft(A).text).toBe('あ')
  })
  it('D1 プロジェクトごとにも分かれる', () => {
    setDraftText(ideDraftKey('/p/a'), 'あ')
    expect(getDraft(ideDraftKey('/p/b'))).toBe(EMPTY_DRAFT)
    expect(getDraft(ideDraftKey('/p/a')).text).toBe('あ')
  })
  it('D2 画像が無くなったら印も外れ、画像の無い鍵には印が付かない', () => {
    const A = ideDraftKey('/p/a')
    addDraftImage(A, draftEpochOf(A), img('1'))
    addDraftImage(A, draftEpochOf(A), img('2'))
    setDraftAssetChoice(A, 'app')
    expect(getDraft(A).assetChoice).toBe('app')
    removeDraftImageAt(A, 0)
    expect(getDraft(A).assetChoice).toBe('app')
    removeDraftImageAt(A, 0)
    expect(getDraft(A).assetChoice).toBeNull()
    const B = ideDraftKey('/p/b')
    setDraftAssetChoice(B, 'app')
    expect(getDraft(B)).toBe(EMPTY_DRAFT)
  })
  it('D2 文が残っていても、画像が0枚になったら印は外れる', () => {
    const A = ideDraftKey('/p/a')
    setDraftText(A, '文')
    addDraftImage(A, draftEpochOf(A), img('1'))
    setDraftAssetChoice(A, 'material')
    removeDraftImageAt(A, 0)
    expect(getDraft(A).text).toBe('文')
    expect(getDraft(A).assetChoice).toBeNull()
    addDraftImage(A, draftEpochOf(A), img('2'))
    expect(getDraft(A).assetChoice).toBeNull()
  })
  it('D3 送信で空になるのはその鍵だけ', () => {
    const A = chatDraftKey('a'); const B = chatDraftKey('b')
    setDraftText(A, 'a'); addDraftImage(A, draftEpochOf(A), img('1'))
    setDraftText(B, 'b'); addDraftImage(B, draftEpochOf(B), img('2'))
    clearDraft(A)
    expect(getDraft(A)).toBe(EMPTY_DRAFT)
    expect(getDraft(B).text).toBe('b')
    expect(getDraft(B).images).toHaveLength(1)
  })
  it('D4 世代: 捨てた鍵へは古い世代の画像が入らず、送信では世代が変わらない', () => {
    const A = chatDraftKey('a')
    const e = draftEpochOf(A)
    forgetDraft(A)
    expect(addDraftImage(A, e, img('1'))).toBe(false)
    expect(getDraft(A)).toBe(EMPTY_DRAFT)
    expect(addDraftImage(A, draftEpochOf(A), img('1'))).toBe(true)
    expect(getDraft(A).images).toHaveLength(1)
    const e2 = draftEpochOf(A)
    clearDraft(A)
    expect(addDraftImage(A, e2, img('2'))).toBe(true)
    expect(getDraft(A).images).toHaveLength(1)
  })
  it('D5 プロジェクトの削除はその下まで捨て、似た名前・チャット・プロジェクトなしは残す', () => {
    const keys = ['/p/a', '/p/a/sub', '/p/ab'].map(ideDraftKey)
    for (const k of keys) setDraftText(k, 'x')
    setDraftText('chat:x', 'x')
    setDraftText(ideDraftKey(null), 'x')
    const pending = ideDraftKey('/p/a/sub2')
    const e = draftEpochOf(pending)
    forgetIdeDraftsUnder('/p/a/')
    expect(getDraft(keys[0])).toBe(EMPTY_DRAFT)
    expect(getDraft(keys[1])).toBe(EMPTY_DRAFT)
    expect(getDraft(keys[2]).text).toBe('x')
    expect(getDraft('chat:x').text).toBe('x')
    expect(getDraft(ideDraftKey(null)).text).toBe('x')
    expect(addDraftImage(pending, e, img('1'))).toBe(false)
  })
  it('D6 変えていない鍵の答えは同じもの', () => {
    const A = chatDraftKey('a'); const B = chatDraftKey('b')
    setDraftText(B, 'b')
    const b1 = getDraft(B)
    expect(getDraft(B)).toBe(b1)
    const a1 = getDraft(A)
    setDraftText(A, 'a')
    expect(getDraft(B)).toBe(b1)
    expect(getDraft(A)).not.toBe(a1)
  })
  it('D7 知らせは答えが変わったときだけ・1回の呼び出しにつき多くて1回', () => {
    const A = chatDraftKey('a'); const B = chatDraftKey('b'); const C = chatDraftKey('c')
    const c = counter()
    const expectDelta = (n: number, fn: () => unknown) => {
      const before = c.count(); fn(); expect(c.count() - before).toBe(n)
    }
    expectDelta(1, () => setDraftText(A, 'x'))
    expectDelta(0, () => setDraftText(A, 'x'))
    expectDelta(1, () => addDraftImage(A, draftEpochOf(A), img('1')))
    expectDelta(1, () => setDraftAssetChoice(A, 'app'))
    expectDelta(0, () => setDraftAssetChoice(B, 'app'))
    expectDelta(0, () => addDraftImage(A, 999, img('2')))
    expectDelta(0, () => removeDraftImageAt(A, 99))
    expectDelta(1, () => removeDraftImageAt(A, 0))
    expectDelta(1, () => clearDraft(A))
    expectDelta(0, () => clearDraft(C))
    setDraftText(A, 'x')
    expectDelta(1, () => forgetDraft(A))
    expectDelta(0, () => forgetDraft(C))
    setDraftText(ideDraftKey('/p/a'), 'x'); setDraftText(ideDraftKey('/p/a/sub'), 'y')
    expectDelta(1, () => forgetIdeDraftsUnder('/p/a'))
    setDraftText(A, 'x')
    expectDelta(1, () => moveDraftIfEmpty(A, B))
    expectDelta(0, () => forgetIdeDraftsUnder('/p/zzz'))
    draftEpochOf(ideDraftKey('/p/zzz/x'))
    expectDelta(0, () => forgetIdeDraftsUnder('/p/zzz'))
    const P = chatDraftKey('p')
    addDraftImage(P, draftEpochOf(P), img('1')); setDraftAssetChoice(P, 'app')
    expectDelta(0, () => setDraftAssetChoice(P, 'app'))
    const F = chatDraftKey('F'); const T = chatDraftKey('T')
    setDraftText(F, 'f'); setDraftText(T, 't')
    expectDelta(1, () => moveDraftIfEmpty(F, T))
    expectDelta(0, () => moveDraftIfEmpty(C, chatDraftKey('d')))
    c.unsub()
  })
  it('D7 投げる購読者がいても、ほかの購読者は呼ばれる', () => {
    const A = chatDraftKey('a')
    const un1 = subscribeComposerDrafts(() => { throw new Error('boom') })
    const c = counter()
    expect(() => setDraftText(A, 'x')).not.toThrow()
    expect(c.count()).toBe(1)
    un1(); c.unsub()
  })
  it('D10 空になった鍵は外れ、EMPTY_DRAFT が返る', () => {
    const A = chatDraftKey('a')
    setDraftText(A, 'x'); setDraftText(A, '')
    expect(getDraft(A)).toBe(EMPTY_DRAFT)
    const B = chatDraftKey('b')
    addDraftImage(B, draftEpochOf(B), img('1'))
    removeDraftImageAt(B, 0)
    expect(getDraft(B)).toBe(EMPTY_DRAFT)
    const from = chatDraftKey('from'); const to = chatDraftKey('to')
    setDraftText(to, 'x'); setDraftText(to, ''); setDraftText(from, 'f')
    expect(moveDraftIfEmpty(from, to)).toBe(true)
    expect(getDraft(to).text).toBe('f')
  })
  it('D8 forgetDraft は中身を外す', () => {
    const A = chatDraftKey('a')
    setDraftText(A, 'x'); addDraftImage(A, draftEpochOf(A), img('1'))
    forgetDraft(A)
    expect(getDraft(A)).toBe(EMPTY_DRAFT)
  })
  it('D9 moveDraftIfEmpty', () => {
    const from = chatDraftKey('from'); const to = chatDraftKey('to')
    setDraftText(from, 'f'); addDraftImage(from, draftEpochOf(from), img('1'))
    const e = draftEpochOf(from)
    expect(moveDraftIfEmpty(from, to)).toBe(true)
    expect(getDraft(to).text).toBe('f')
    expect(getDraft(to).images).toHaveLength(1)
    expect(getDraft(from)).toBe(EMPTY_DRAFT)
    expect(addDraftImage(from, e, img('2'))).toBe(false)

    const f2 = chatDraftKey('f2'); const t2 = chatDraftKey('t2')
    setDraftText(f2, 'F'); setDraftText(t2, 'T')
    expect(moveDraftIfEmpty(f2, t2)).toBe(false)
    expect(getDraft(t2).text).toBe('T')
    expect(getDraft(f2)).toBe(EMPTY_DRAFT)

    const t3 = chatDraftKey('t3'); setDraftText(t3, 'keep')
    expect(moveDraftIfEmpty(chatDraftKey('none'), t3)).toBe(false)
    expect(getDraft(t3).text).toBe('keep')

    const a = chatDraftKey('a'); setDraftText(a, 'same')
    expect(moveDraftIfEmpty(a, a)).toBe(false)
    expect(getDraft(a).text).toBe('same')
  })
})

describe('入力欄の高さ', () => {
  it('H1 隠れて測れないときは高さを空に戻す', () => {
    const el = (h: number) => ({ style: { height: 'x' }, scrollHeight: h })
    const a = el(0); fitComposerHeight(a); expect(a.style.height).toBe('')
    const b = el(50); fitComposerHeight(b); expect(b.style.height).toBe('50px')
    const c = el(500); fitComposerHeight(c); expect(c.style.height).toBe('200px')
  })
})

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
const count = (s: string, sub: string): number => s.split(sub).length - 1
const good = { text: 'g', images: [], assetChoice: null }

describe('main の写しから戻す・捨てる口の送り先・一覧', () => {
  afterEach(() => setDraftForgetSink(null))

  it('L1 戻すのは画面に無い鍵だけ', () => {
    setDraftText('chat:a', 'a')
    const before = getDraft('chat:a')
    const n = restoreDrafts([
      ['chat:a', { text: 'x', images: [], assetChoice: null }],
      ['chat:b', { text: 'b', images: [img('1')], assetChoice: null }],
    ])
    expect(n).toBe(1)
    expect(getDraft('chat:a')).toBe(before)
    expect(getDraft('chat:b').text).toBe('b')
    expect(getDraft('chat:b').images).toHaveLength(1)
  })

  it('L2 形の違うものは捨てる', () => {
    expect(restoreDrafts(undefined)).toBe(0)
    expect(restoreDrafts('x')).toBe(0)
    expect(restoreDrafts({})).toBe(0)
    const input = { text: 'e', images: [], assetChoice: null }
    const n = restoreDrafts([
      ['x:1', good], ['chat:c'], 'y', ['chat:f', good, 'extra'],
      ['chat:d', { text: '', images: [], assetChoice: null }],
      ['ide:/p', { text: 'a', images: [], assetChoice: 'app' }],
      ['chat:e', input],
    ])
    expect(n).toBe(1)
    expect(listDrafts().map(([k]) => k)).toEqual(['chat:e'])
    expect(getDraft('chat:e')).toEqual(input)
    expect(getDraft('chat:e')).not.toBe(input)
  })

  it('L3 知らせ: 埋めた鍵があれば1回、無ければ0回', () => {
    const c = counter()
    restoreDrafts([['chat:a', good], ['chat:b', good]])
    expect(c.count()).toBe(1)
    restoreDrafts([['chat:a', good]])
    restoreDrafts([])
    restoreDrafts(undefined)
    expect(c.count()).toBe(1)
    c.unsub()
  })

  it('L4 世代に触れない', () => {
    const e = draftEpochOf('chat:a')
    restoreDrafts([['chat:a', good]])
    expect(draftEpochOf('chat:a')).toBe(e)
    expect(addDraftImage('chat:a', e, img('2'))).toBe(true)
  })

  it('L5 捨てる口の送り先は、鍵の有無に関係なく呼ばれる', () => {
    const ops: unknown[] = []
    setDraftForgetSink(op => { ops.push(op) })
    forgetDraft('chat:none')
    expect(ops).toEqual([{ kind: 'delete', key: 'chat:none' }])
    ops.length = 0
    setDraftText('chat:a', 'a')
    forgetDraft('chat:a')
    expect(ops).toEqual([{ kind: 'delete', key: 'chat:a' }])
    ops.length = 0
    forgetIdeDraftsUnder('/p/a/')
    expect(ops).toEqual([{ kind: 'forgetUnder', base: '/p/a' }])
    ops.length = 0
    forgetIdeDraftsUnder('')
    expect(ops).toEqual([])
    // 送らない書き手
    setDraftText('chat:b', 'b')
    addDraftImage('chat:b', draftEpochOf('chat:b'), img('1'))
    removeDraftImageAt('chat:b', 0)
    moveDraftIfEmpty('chat:b', 'chat:c')
    clearDraft('chat:c')
    expect(ops).toEqual([])
    // 送り先が投げても捨てる処理は続く
    setDraftText('chat:d', 'd')
    setDraftForgetSink(() => { throw new Error('x') })
    const c = counter()
    expect(() => forgetDraft('chat:d')).not.toThrow()
    expect(getDraft('chat:d')).toBe(EMPTY_DRAFT)
    expect(c.count()).toBe(1)
    c.unsub()
    // 順番: 送り先が知らせより先
    const log: string[] = []
    setDraftForgetSink(() => { log.push('sink') })
    const un = subscribeComposerDrafts(() => { log.push('notify') })
    setDraftText('chat:o', 'o')
    log.length = 0
    forgetDraft('chat:o')
    expect(log).toEqual(['sink', 'notify'])
    log.length = 0
    setDraftText('ide:/p/o', 'o')
    log.length = 0
    forgetIdeDraftsUnder('/p/o')
    expect(log).toEqual(['sink', 'notify'])
    un()
    // テスト用の初期化は送り先を変えない
    ops.length = 0
    setDraftForgetSink(op => { ops.push(op) })
    resetComposerDraftsForTest()
    forgetDraft('chat:r')
    expect(ops).toEqual([{ kind: 'delete', key: 'chat:r' }])
    // 外したあとは呼ばれない
    ops.length = 0
    setDraftForgetSink(null)
    forgetDraft('chat:z')
    expect(ops).toEqual([])
  })

  it('L6 一覧は置き場と同じ下書きを、入れた順に、新しい配列で返す', () => {
    setDraftText('chat:c', 'c')
    setDraftText('chat:a', 'a')
    setDraftText('chat:b', 'b')
    const l = listDrafts()
    expect(l.map(([k]) => k)).toEqual(['chat:c', 'chat:a', 'chat:b'])
    for (const [k, d] of l) expect(d).toBe(getDraft(k))
    const l2 = listDrafts()
    expect(l2).not.toBe(l)
    expect(l2).toEqual(l)
    // 変えない2つ目の鍵があっても、打った鍵の分だけが変わる
    const bBefore = getDraft('chat:b')
    setDraftText('chat:a', 'a2')
    const l3 = listDrafts()
    expect(l3.find(([k]) => k === 'chat:b')?.[1]).toBe(bBefore)
    expect(l3.find(([k]) => k === 'chat:a')?.[1].text).toBe('a2')
  })

  it('L7 1か所の判断と依存（ソースを読む）', () => {
    const src = readCode('src/renderer/composerDrafts.ts')
    expect(src.split('\n').filter(l => l.startsWith('import '))).toEqual([
      "import { defaultImageName, type AssetPurpose } from '../shared/assetImport'",
      "import { normDir } from './projectOpsView'",
      "import { isDraftKey, isDraftImageUrl, isIdeKeyUnder, sanitizeComposerDraft, type ComposerDraft, type DraftForgetOp, type DraftImage } from '../shared/composerDraftShape'",
    ])
    expect(count(src, 'const hit = (k: string) => isIdeKeyUnder(k, base)')).toBe(1)
    expect(src).not.toContain('k.startsWith(under)')
    expect(src).not.toContain('const under =')
    expect(count(src, "export type { DraftImage, ComposerDraft } from '../shared/composerDraftShape'")).toBe(1)
    expect(src).not.toContain('export type DraftImage =')
    expect(src).not.toContain('export type ComposerDraft =')
    for (const bad of ['localStorage', 'sessionStorage', 'indexedDB', 'window.', "from 'react'", "from 'electron'"]) {
      expect(src).not.toContain(bad)
    }
    expect(count(src, 'if (!isDraftImageUrl(img.url)) return false')).toBe(1)
    expect(count(src, 'if (!url || !isDraftImageUrl(url)) continue')).toBe(1)
    expect(src).not.toContain('if (!url) continue')
  })

  it('L8 置き場の入口でも画像の url を確かめる', async () => {
    const e = draftEpochOf('chat:a')
    const c = counter()
    expect(addDraftImage('chat:a', e, { url: 'data:', name: 'a.png' })).toBe(false)
    expect(addDraftImage('chat:a', e, { url: 'http://x/a.png', name: 'a.png' })).toBe(false)
    expect(getDraft('chat:a')).toBe(EMPTY_DRAFT)
    expect(c.count()).toBe(0)
    c.unsub()

    const urls: Record<string, string> = { 'f1.png': 'data:', 'f2.png': img('2').url, 'f3.png': 'data:text/html,x' }
    const fake = vi.fn(async (f: { name?: string }) => urls[f.name as string])
    const files = [
      { name: 'f1.png', type: 'image/png' }, { name: 'f2.png', type: 'image/png' }, { name: 'f3.png', type: 'image/png' },
    ]
    expect(await importDraftImages('chat:a', files, fake)).toBe(1)
    expect(fake).toHaveBeenCalledTimes(3)
    expect(getDraft('chat:a').images.map(i => i.name)).toEqual(['f2.png'])
  })
})
