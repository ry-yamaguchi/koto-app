import { describe, it, expect, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { quitBlockedNotice } from '../src/renderer/editorSyncBand'
import { UNSAVED_LABELS } from '../src/main/closeGuard'

// ── 閉じる道・終了の道を画面へ渡す3点セット（main の送り・preload・global.d.ts）と、画面の知らせの文（P-229） ──
// 偽の electron で本物の preload.ts を読み込み、露出された window.electronAPI.win.onSaveAll を実際に呼ぶ。

const h = vi.hoisted(() => ({
  exposed: null as any,
  /** ipcRenderer.on で付いた受け手（チャンネルごと）。 */
  listeners: new Map<string, Array<(...args: any[]) => void>>(),
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (_name: string, api: any) => { h.exposed = api } },
  ipcRenderer: {
    on: (channel: string, fn: (...args: any[]) => void) => { h.listeners.set(channel, [...(h.listeners.get(channel) ?? []), fn]) },
    removeListener: (channel: string, fn: (...args: any[]) => void) => { h.listeners.set(channel, (h.listeners.get(channel) ?? []).filter(f => f !== fn)) },
    send: () => {},
    invoke: async () => undefined,
  },
  webUtils: { getPathForFile: () => '' },
}))

// 読み込むだけで contextBridge へ露出される
import '../src/main/preload'

// 道の値として届きうるもの。'quit' だけが終了の道で、ほかはすべて閉じる道
const ROUTE_INPUTS: ReadonlyArray<[unknown, 'quit' | 'close']> = [
  ['quit', 'quit'], ['close', 'close'], [undefined, 'close'], [null, 'close'], [1, 'close'], ['x', 'close'], ['QUIT', 'close'],
]

describe('QB1 preload の onSaveAll は道を読んで画面へ渡す（quit だけが終了）', () => {
  it('★ 表の各行で、受け手に届いた値を cb が受け取る道へ読み替える', () => {
    for (const [input, expected] of ROUTE_INPUTS) {
      const cb = vi.fn()
      h.listeners.delete('app:save-all')
      const off = h.exposed.win.onSaveAll(cb)
      expect(h.listeners.get('app:save-all')?.length, String(input)).toBe(1)
      h.listeners.get('app:save-all')![0]({}, input)
      expect(cb, String(input)).toHaveBeenCalledTimes(1)
      expect(cb.mock.calls[0], String(input)).toStrictEqual([expected])
      off()
    }
  })
  it('引数なし（main が道を送らなかった）は閉じる道', () => {
    const cb = vi.fn()
    h.listeners.delete('app:save-all')
    h.exposed.win.onSaveAll(cb)
    h.listeners.get('app:save-all')![0]({})
    expect(cb.mock.calls[0]).toStrictEqual(['close'])
  })
  it('戻り値を呼ぶと、同じ受け手が外れる', () => {
    const cb = vi.fn()
    h.listeners.delete('app:save-all')
    const off = h.exposed.win.onSaveAll(cb)
    const registered = h.listeners.get('app:save-all')![0]
    off()
    expect(h.listeners.get('app:save-all')).not.toContain(registered)
    expect(h.listeners.get('app:save-all')).toHaveLength(0)
  })
})

describe('QB2 保存できなかったときの知らせは道で言い分ける（quit だけが終了の文）', () => {
  it('★ 表の各行で、題・本文・ボタンが道のとおり', () => {
    for (const [input, route] of ROUTE_INPUTS) {
      const n = quitBlockedNotice([{ name: 'a.txt' }], input as never)
      if (route === 'close') {
        expect(n.title, String(input)).toBe('ウィンドウを閉じませんでした')
        expect(n.body, String(input)).toBe('保存できていないファイルがあります。\n・a.txt\n保存先の権限と空き容量を確認し、再度閉じてください。')
        expect(n.confirmLabel, String(input)).toBe('ファイルを見る')
        expect(n.cancelLabel, String(input)).toBe('キャンセル')
      } else {
        expect(n.title, String(input)).toBe('終了しませんでした')
        expect(n.body, String(input)).toBe('保存できていないファイルがあります。\n・a.txt\n保存先の権限と空き容量を確認し、再度終了してください。')
        expect(n.confirmLabel, String(input)).toBe('ファイルを見る')
        expect(n.cancelLabel, String(input)).toBe('閉じる')
      }
    }
  })
  it('帯のあるファイル・両方の場合も、閉じる道は終わりが「、再度閉じてください。」で、題と本文に「終了」が無い', () => {
    const guided = quitBlockedNotice([{ name: 'a.html', syncMark: 'changed' }], 'close')
    expect(guided.body).toBe('保存できていないファイルがあります。\n・a.html\nファイルの上の案内を確認し、再度閉じてください。')
    const both = quitBlockedNotice([{ name: 'a.txt', syncMark: 'unreadable' }, { name: 'b.txt', syncMark: '' }], 'close')
    expect(both.body).toBe('保存できていないファイルがあります。\n・a.txt\n・b.txt\nファイルの上の案内を確認し、案内が出ていないファイルは、保存先の権限と空き容量を確認し、再度閉じてください。')
    for (const n of [guided, both]) {
      expect(n.title).not.toContain('終了')
      expect(n.body).not.toContain('終了')
      expect(n.body.endsWith('、再度閉じてください。')).toBe(true)
    }
    // 終了の道は前のまま
    expect(quitBlockedNotice([{ name: 'a.html', syncMark: 'changed' }], 'quit').body).toBe('保存できていないファイルがあります。\n・a.html\nファイルの上の案内を確認し、再度終了してください。')
  })
})

// ── 配線（ソースを読む。ブロックコメントと // の行を外し、行の完全一致で見る）──
describe('配線: 道を main から画面まで渡す', () => {
  const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
  const codeLines = (src: string): string[] =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter(l => !l.trim().startsWith('//'))
  const sliceLines = (lines: string[], head: string, tail: string): string[] => {
    const a = lines.indexOf(head)
    expect(a, head).toBeGreaterThanOrEqual(0)
    const b = lines.indexOf(tail, a)
    expect(b, tail).toBeGreaterThan(a)
    return lines.slice(a, b + 1)
  }

  it('QB3 App.tsx は道を受けて、知らせの文へ渡す', () => {
    const block = sliceLines(codeLines(read('src/renderer/App.tsx')), '    return window.electronAPI.win.onSaveAll(route => {', '  }, [saveDeps, askUser])')
    expect(block).toStrictEqual([
      '    return window.electronAPI.win.onSaveAll(route => {',
      '      void saveAllAndQuit({',
      '        ...saveDeps,',
      '        notifyUnsaved: unsaved => {',
      '          const notice = quitBlockedNotice(unsaved, route)',
      "          void askUser(notice).then(show => { if (show) { setMode('ide'); setActiveFile(unsaved[0].path) } })",
      '        },',
      '        quit: () => window.electronAPI.win.quitAfterSave(),',
      '      })',
      '    })',
      '  }, [saveDeps, askUser])',
    ])
    const text = block.join('\n')
    expect(text).not.toContain('onSaveAll(() => {')
    expect(text).not.toContain('quitBlockedNotice(unsaved)')
  })

  it('QB4 main の送り・global.d.ts・preload が道の形でそろっている', () => {
    const main = codeLines(read('src/main/main.ts'))
    const block = sliceLines(main, 'const closeGuard = createCloseGuard({', '})')
    expect(block).toContain("  requestSaveAll: (route) => sendToWindow(mainWindow, 'app:save-all', route),")
    expect(block.join('\n')).not.toContain('requestSaveAll: () =>')
    const dts = codeLines(read('src/renderer/global.d.ts')).map(l => l.trim())
    expect(dts).toContain("onSaveAll(cb: (route: import('../shared/closeRoute').CloseRoute) => void): () => void")
    expect(dts).not.toContain('onSaveAll(cb: () => void): () => void')
    const pre = codeLines(read('src/main/preload.ts')).map(l => l.trim())
    expect(pre).toContain("import type { CloseRoute } from '../shared/closeRoute'")
    // onSaveAll の受け手は、宣言の次の行（ほかのチャンネルの同じ形の行と見分ける）
    const at = pre.indexOf('onSaveAll: (cb: (route: CloseRoute) => void) => {')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(pre[at + 1]).toBe("const handler = (_e: unknown, route: unknown) => cb(route === 'quit' ? 'quit' : 'close')")
    expect(pre).not.toContain('onSaveAll: (cb: () => void) => {')
  })

  it('QB5 閉じる道・終了の道の文に、書いてはいけない言葉が無い', () => {
    const all: string[] = []
    const sets: Array<Array<{ name: string; syncMark?: string }>> = [
      [{ name: 'a.txt' }],
      [{ name: 'a.html', syncMark: 'changed' }],
      [{ name: 'a.txt', syncMark: 'unreadable' }, { name: 'b.txt', syncMark: '' }],
    ]
    for (const unsaved of sets) {
      for (const route of ['quit', 'close'] as const) {
        const n = quitBlockedNotice(unsaved, route)
        all.push(n.title, n.body, n.confirmLabel, n.cancelLabel)
      }
    }
    for (const r of ['quit', 'close'] as const) all.push(UNSAVED_LABELS[r].save, UNSAVED_LABELS[r].discard)
    expect(all).toHaveLength(3 * 2 * 4 + 4)
    // 禁じた語は \u の形で書く（このテストのソース自体を 5-2 の grep に引っかけない）
    for (const t of all) expect(t).not.toMatch(/\u7a93|\u7121\u511f|\u7121\u6599|Claude[ ]Code|[\u2460-\u2473\u3251-\u32bf]/u)
  })
})
