import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// T8 描画: 結果の種別のラベル（script・node は「アプリとして検査」、static は「サイトとして検査」）。
// aiTextPlacesRender.test.ts と同じ手: react の useState だけを差し替え、5つ目（result）に用意した結果を返す。
// SecurityCheckSection.tsx の useState の並び: scanning・aiRunning・runDir・progress・result（5つ目）。

const rt = vi.hoisted(() => ({ states: 0, result: null as unknown }))

vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>()
  return {
    ...real,
    useState: (init: unknown) => {
      const n = ++rt.states
      return n === 5 ? [rt.result, () => {}] : real.useState(init as never)
    },
  }
})

import SecurityCheckSection from '../src/renderer/components/SecurityCheckSection'
import { foldSecurity } from '../src/renderer/appRunFolding'

function render(result: unknown): string {
  rt.states = 0
  rt.result = result
  return renderToStaticMarkup(createElement(SecurityCheckSection, { projectDir: '/proj', apiKey: '' }))
}

beforeEach(() => { rt.states = 0; rt.result = null })

describe('T8 ラベルの描画', () => {
  it('要確認（畳まない）・script は「アプリとして検査」', () => {
    const r = { verdict: 'warn', mode: 'script', report: 'x', findings: [] }
    expect(foldSecurity(r as never)).toBe(false)
    const html = render(r)
    expect(html).toContain('アプリとして検査')
    expect(html).not.toContain('サイトとして検査')
  })
  it('要確認・static は「サイトとして検査」、node は「アプリとして検査」', () => {
    expect(render({ verdict: 'warn', mode: 'static', report: 'x', findings: [] })).toContain('サイトとして検査')
    expect(render({ verdict: 'warn', mode: 'node', report: 'x', findings: [] })).toContain('アプリとして検査')
  })
  it('問題なし（畳む側）・script も「アプリとして検査」', () => {
    const r = { verdict: 'ok', mode: 'script', report: 'x', findings: [] }
    expect(foldSecurity(r as never)).toBe(true)
    const html = render(r)
    expect(html).toContain('アプリとして検査')
    expect(html).not.toContain('サイトとして検査')
  })
})
