import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'

// ── 設定「データの保存」の【作る】は、費用の同意のボタン（StorageNotice の「用意する（費用に同意）」）と同じ見た目の重さ（P-149）──────
// 費用のかかる決定のボタンが、枠線だけの薄いボタンで見づらかった。クラスを、その要素ごと見る（呼び出しの形ごと）。
// 同意のボタンの組は、StorageNotice が持つ組と同じものを使う（同じ組を2か所に持たない）。

const sources = vi.hoisted(() => ({ settings: '', notice: '' }))
import fs from 'node:fs'
void createElement
sources.settings = fs.readFileSync('src/renderer/components/StorageSettings.tsx', 'utf8')
sources.notice = fs.readFileSync('src/renderer/components/StorageNotice.tsx', 'utf8')

/** 子の文言が label のボタン要素の className を取り出す（`<button ... className="..." ...>{...label...}</button>`）。 */
function buttonClass(src: string, label: string): string {
  const re = /<button\b([^>]*?)>\s*([^<]*?)<\/button>|<button\b([\s\S]*?)\n?\s*>\{([^}]*)\}<\/button>/g
  for (const m of src.matchAll(re)) {
    const attrs = m[1] ?? m[3] ?? ''
    const body = m[2] ?? m[4] ?? ''
    if (body.includes(label)) {
      const c = /className="([^"]*)"/.exec(attrs)
      if (c) return c[1]
    }
  }
  throw new Error(`ボタンが見つからない: ${label}`)
}

describe('設定の【作る】ボタン', () => {
  const create = buttonClass(sources.settings, "'作る'")
  const consent = buttonClass(sources.notice, '用意する（費用に同意）')

  it('★★★ 費用の同意のボタンと、同じ組のクラス（塗りつぶし・白字・押せないときは薄く）', () => {
    expect(create.split(/\s+/).sort()).toEqual(consent.split(/\s+/).sort())
    for (const c of ['bg-sakura', 'text-white', 'disabled:opacity-40']) expect(create).toContain(c)
  })

  it('★★★ 直す前の枠線だけの組には戻らない', () => {
    expect(create).not.toContain('border-line')
    expect(create).not.toContain('text-ink-secondary')
    expect(create).not.toContain('hover:text-sakura')
  })
})
