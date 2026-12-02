import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CreateCostSentence } from '../src/renderer/components/StorageNotice'

// StorageNotice が費用の文（CreateCostSentence）と枠の頭（NeedLines）を**実際に使っている**ことを固定する（掟10: 部品が正しいだけでは、つながっている証拠にならない）。
// 確認の枠を開いた状態の StorageNotice を描くには DOM と electronAPI が要り（このリポジトリの単体テストは node 環境）、状態（confirming）も外から立てられないので、
// 原本の「呼び出しの形」を一意に指す検査にする。部品の中身は renderToStaticMarkup で描いて確かめる。

const src = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/StorageNotice.tsx'), 'utf8')
const body = src.slice(src.indexOf('export default function StorageNotice'))

describe('StorageNotice の配線: 費用の文と枠の頭', () => {
  it('CreateCostSentence は、金額と「日割はありません。」を描く', () => {
    const html = renderToStaticMarkup(createElement(CreateCostSentence))
    expect(html).toContain('日割はありません。')
    expect(html).toMatch(/月額\d+円（税込）/)
  })
  it('確認の枠（confirming）の中で <CreateCostSentence /> を描く（1か所だけ・コメントでない行）', () => {
    const lines = body.split('\n').filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('{/*'))
    const hits = lines.filter(l => l.trim() === '<CreateCostSentence />')
    expect(hits).toHaveLength(1)
    // 「confirming ? (」の直後の枠の先頭に置く（枠の外・別の分岐にあると、確認の枠を開いても費用が見えない）
    expect(body).toMatch(/confirming \? \(\s*<div[^>]*>\s*<CreateCostSentence \/>/)
  })
  it('枠の頭は <NeedLines need={need} placement={!!placement} files={files} memoryFiles={memoryFiles} /> で描く', () => {
    const lines = body.split('\n').map(l => l.trim())
    expect(lines.filter(l => l === '<NeedLines need={need} placement={!!placement} files={files} memoryFiles={memoryFiles} />')).toHaveLength(1)
  })
})
