import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { installWindowDropGuard } from '../src/renderer/ui/windowDropGuard'
import { windowDropAction } from '../src/shared/dragState'

type Entry = { type: string; fn: (e: any) => void; capture: boolean; opts?: unknown }
const capOf = (o?: boolean | AddEventListenerOptions) => (typeof o === 'object' ? !!o.capture : !!o)

function makeFake() {
  const list: Entry[] = []
  return {
    list,
    addEventListener(type: string, fn: any, o?: boolean | AddEventListenerOptions) {
      list.push({ type, fn, capture: capOf(o), opts: o })
    },
    removeEventListener(type: string, fn: any, o?: boolean | EventListenerOptions) {
      const c = capOf(o as any)
      const i = list.findIndex((e) => e.type === type && e.fn === fn && e.capture === c)
      if (i >= 0) list.splice(i, 1)
    },
  }
}
type Fake = ReturnType<typeof makeFake>

function ev(type: string, types: string[], dataTransfer = true) {
  return {
    type,
    dataTransfer: dataTransfer ? { types, dropEffect: 'copy' } : null,
    defaultPrevented: false,
    calls: 0,
    preventDefault() {
      this.defaultPrevented = true
      this.calls++
    },
  }
}
type Ev = ReturnType<typeof ev>

// window に届くまでの段: capture の見張り → 受け口（#root での React の処理）→ bubble の見張り
function dispatchThroughWindow(fake: Fake, e: Ev, receiver?: (e: Ev) => void, opts: { stoppedBeforeWindow?: boolean } = {}) {
  for (const x of [...fake.list].filter((x) => x.capture && x.type === e.type)) x.fn(e)
  receiver?.(e)
  if (opts.stoppedBeforeWindow) return
  for (const x of [...fake.list].filter((x) => !x.capture && x.type === e.type)) x.fn(e)
}

const accept = (e: Ev) => e.preventDefault()

// 対照: 同じ見張りを capture で付けた形
function captureAttach(target: Fake) {
  target.addEventListener('dragover', (ev: any) => {
    if (windowDropAction(ev.dataTransfer?.types, ev.defaultPrevented) !== 'block') return
    ev.preventDefault()
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'none'
  }, { capture: true })
  target.addEventListener('drop', (ev: any) => {
    if (windowDropAction(ev.dataTransfer?.types, ev.defaultPrevented) === 'block') ev.preventDefault()
  }, { capture: true })
}

describe('windowDropAction (DG1)', () => {
  const cases: Array<[string, readonly string[] | null | undefined, boolean, 'block' | 'leave']> = [
    ['Files', ['Files'], false, 'block'],
    ['Files で受け口が受けた', ['Files'], true, 'leave'],
    ['文字', ['text/plain'], false, 'leave'],
    ['リンクと文字', ['text/uri-list', 'text/plain'], false, 'leave'],
    ['空', [], false, 'leave'],
    ['null', null, false, 'leave'],
    ['undefined', undefined, false, 'leave'],
    ['ブラウザから画像', ['text/uri-list', 'text/html', 'Files'], false, 'block'],
  ]
  for (const [name, types, prevented, want] of cases) {
    it(`${name} は ${want}`, () => {
      expect(windowDropAction(types, prevented)).toBe(want)
    })
  }
})

describe('installWindowDropGuard', () => {
  it('DG2 受け口の外の dragover（Files）: preventDefault 1回・dropEffect は none', () => {
    const fake = makeFake()
    installWindowDropGuard(fake)
    const e = ev('dragover', ['Files'])
    dispatchThroughWindow(fake, e)
    expect(e.calls).toBe(1)
    expect(e.dataTransfer!.dropEffect).toBe('none')
  })

  it('DG3 受け口の外の drop（Files）: preventDefault 1回', () => {
    const fake = makeFake()
    installWindowDropGuard(fake)
    const e = ev('drop', ['Files'])
    dispatchThroughWindow(fake, e)
    expect(e.calls).toBe(1)
  })

  it('DG4 受け口が受けた dragover: dropEffect は copy のまま・preventDefault は受け口の1回だけ', () => {
    const fake = makeFake()
    installWindowDropGuard(fake)
    const e = ev('dragover', ['Files'])
    dispatchThroughWindow(fake, e, accept)
    expect(e.calls).toBe(1)
    expect(e.dataTransfer!.dropEffect).toBe('copy')
  })

  it('DG5 受け口が受けた drop: preventDefault は受け口の1回だけ', () => {
    const fake = makeFake()
    installWindowDropGuard(fake)
    const e = ev('drop', ['Files'])
    dispatchThroughWindow(fake, e, accept)
    expect(e.calls).toBe(1)
  })

  it('DG6 bubble で付く。対照: capture で付けると受け口へ落とせなくなる', () => {
    const fake = makeFake()
    installWindowDropGuard(fake)
    expect(fake.list.map((x) => x.type).sort()).toEqual(['dragover', 'drop'])
    expect(fake.list.every((x) => x.capture === false)).toBe(true)
    // 第3引数を何も渡さない（passive・once・capture のどれも付けない）
    expect(fake.list.map((x) => x.opts)).toEqual([undefined, undefined])

    const bad = makeFake()
    captureAttach(bad)
    const e = ev('dragover', ['Files'])
    dispatchThroughWindow(bad, e, accept)
    expect(e.dataTransfer!.dropEffect).toBe('none')
  })

  it('DG7 文字・リンクのドラッグと dataTransfer の無い出来事では何もしない', () => {
    for (const types of [['text/plain'], ['text/uri-list', 'text/plain']]) {
      for (const type of ['dragover', 'drop']) {
        const fake = makeFake()
        installWindowDropGuard(fake)
        const e = ev(type, types)
        dispatchThroughWindow(fake, e)
        expect(e.calls).toBe(0)
        expect(e.dataTransfer!.dropEffect).toBe('copy')
      }
    }
    for (const type of ['dragover', 'drop']) {
      const fake = makeFake()
      installWindowDropGuard(fake)
      const e = ev(type, [], false)
      expect(() => dispatchThroughWindow(fake, e)).not.toThrow()
      expect(e.calls).toBe(0)
    }
  })

  it('DG8 外す: 一覧が空になり、そのあとの出来事では何もしない', () => {
    const fake = makeFake()
    const off = installWindowDropGuard(fake)
    expect(fake.list.length).toBe(2)
    off()
    expect(fake.list.length).toBe(0)
    for (const type of ['dragover', 'drop']) {
      const e = ev(type, ['Files'])
      dispatchThroughWindow(fake, e)
      expect(e.calls).toBe(0)
      expect(e.dataTransfer!.dropEffect).toBe('copy')
    }
  })
})

describe('main.tsx の配線', () => {
  const readCode = (rel: string): string =>
    fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((line) => {
        const t = line.trim()
        return !t.startsWith('//') && !t.startsWith('*')
      })
      .join('\n')
  const count = (hay: string, needle: string) => hay.split(needle).length - 1
  const main = readCode('src/renderer/main.tsx')

  it('DW1 import が1回・呼び出しが行として1回', () => {
    expect(count(main, "import { installWindowDropGuard } from './ui/windowDropGuard'")).toBe(1)
    expect((main.match(/^installWindowDropGuard\(window\)$/gm) ?? []).length).toBe(1)
    expect(count(main, 'installWindowDropGuard(')).toBe(1)
    // 呼び出しを前後ごと一意に指す（コメントの行は readCode が落とすので空行だけが残る）
    expect(count(main, 'clearSilentOpus5Once({ projects: true })\n\ninstallWindowDropGuard(window)\n\nvoid primeComposerDraftsMirror().finally(() => {')).toBe(1)
  })

  it('DW2 順番: clear → 見張り → prime → createRoot。描いたあとに付けない', () => {
    const clear = main.indexOf('clearSilentOpus5Once({ projects: true })')
    const guard = main.indexOf('installWindowDropGuard(window)')
    const prime = main.indexOf('primeComposerDraftsMirror(')
    const root = main.indexOf('ReactDOM.createRoot(')
    expect(clear).toBeGreaterThan(-1)
    expect(clear).toBeLessThan(guard)
    expect(guard).toBeLessThan(prime)
    expect(prime).toBeLessThan(root)
    const fin = main.indexOf('.finally(() => {')
    expect(fin).toBeGreaterThan(-1)
    expect(main.slice(fin)).not.toContain('installWindowDropGuard')
  })

  it('DW3 呼ぶのは main.tsx だけ。判断は windowDropAction の1か所', () => {
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
        const p = path.join(dir, d.name)
        if (d.isDirectory()) return walk(p)
        return /\.(ts|tsx)$/.test(d.name) ? [p] : []
      })
    const root = path.join(__dirname, '..', 'src/renderer')
    const callers = walk(root)
      .filter((f) => {
        const code = readCode(path.relative(path.join(__dirname, '..'), f))
        return code.replace('export function installWindowDropGuard(', '').includes('installWindowDropGuard(')
      })
      .map((f) => path.relative(root, f))
    expect(callers).toEqual(['main.tsx'])
    expect(readCode('src/renderer/App.tsx')).not.toContain('installWindowDropGuard')
    expect(readCode('src/renderer/hooks/useFileDrag.ts')).not.toContain('installWindowDropGuard')
    const guardSrc = readCode('src/renderer/ui/windowDropGuard.ts')
    expect(guardSrc).not.toContain('useEffect')
    expect(guardSrc).not.toContain('React')
    expect(guardSrc).not.toContain("'Files'")
    expect(guardSrc).not.toContain('isFileDrag(')
  })
})
