import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hintLeftOf } from '../src/renderer/hintLeft'

const bar = { left: 0, right: 1000, width: 1000 }
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8')

describe('hintLeftOf', () => {
  it('ファイル一覧が無い・幅0・バーより左にあるときは 12', () => {
    expect(hintLeftOf(bar, null)).toBe(12)
    expect(hintLeftOf(bar, { left: 200, right: 200, width: 0 })).toBe(12)
    expect(hintLeftOf({ left: 300, right: 1300, width: 1000 }, { left: 0, right: 280, width: 280 })).toBe(12)
  })
  it('普通は一覧の右端より 12px 右', () => {
    expect(hintLeftOf(bar, { left: 0, right: 260, width: 260 })).toBe(272)
    expect(hintLeftOf({ left: 50, right: 1050, width: 1000 }, { left: 0, right: 260, width: 260 })).toBe(222)
  })
  it('右に 320px 入らないときは 12', () => {
    expect(hintLeftOf(bar, { left: 0, right: 700, width: 700 })).toBe(12)
    expect(hintLeftOf(bar, { left: 0, right: 669, width: 669 })).toBe(12)
    expect(hintLeftOf(bar, { left: 0, right: 668, width: 668 })).toBe(680)
  })
})

describe('配線', () => {
  const bar = read('src/renderer/components/WorkflowBar.tsx')
  it('4つの吹き出しは left-3 を使わず hintLeft で置く', () => {
    expect(bar).not.toContain('absolute left-3 top-full')
    expect(bar.match(/<div style=\{\{ left: hintLeft \}\} className="absolute top-full mt-1 z-10 /g)?.length).toBe(4)
  })
  it('開くときに測る', () => {
    for (const fn of ['openHint', 'openPortHint', 'openUnsafeHint']) {
      expect(bar).toContain(`function ${fn}() {\n    measureHintLeft()`)
    }
    expect(bar).toContain('measureHintLeft()\n      setMissingRuntime({ runtime, hasBrew: !!brew })')
    expect(bar).toContain("document.querySelector('[data-sidebar-root]')")
  })
  it('Sidebar の一番外に data-sidebar-root', () => {
    expect(read('src/renderer/components/Sidebar.tsx')).toContain('<div data-sidebar-root className="flex flex-col h-full">')
  })
  it('プロジェクトが替わったら4つの吹き出しを閉じる', () => {
    expect(bar).toContain('closeHint()\n    closePortHint()\n    closeUnsafeHint()\n    setMissingRuntime(null)\n  }, [projectDir])')
  })
  it('外を押したら showUnsafeHint も閉じる', () => {
    expect(bar).toContain('if (!showHint && !missingRuntime && !showPortHint && !showUnsafeHint) return')
    expect(bar).toContain('closePortHint()\n        closeUnsafeHint()\n        setMissingRuntime(null)')
    expect(bar).toContain('[showHint, missingRuntime, showPortHint, showUnsafeHint])')
  })
})
