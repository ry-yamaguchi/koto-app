import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 【公開】の上部: 見出し「🚀 公開」は小さく、公開するもの（プロジェクト名）を大きく出す（作者 2026-12-02）。
// 長い名前・空白・絵文字入りでも崩れないよう、切り詰めず（truncate なし）折り返す。

const SRC = readFileSync(join(__dirname, '..', 'src/renderer/components/PublishModal.tsx'), 'utf8')
const tagOf = (marker: string): string => {
  const i = SRC.indexOf(marker)
  expect(i, marker).toBeGreaterThan(-1)
  const start = SRC.lastIndexOf('<', i)
  return SRC.slice(start, SRC.indexOf('>', i) + 1)
}

describe('【公開】の上部の名前', () => {
  const name = tagOf('data-publish-project')
  const heading = tagOf('id="publish-modal-title"')

  it('★★ 名前は大きく太く、折り返す。切り詰めない。title にフルパス（class を完全一致で固定）', () => {
    expect(name).toMatch(/^<p data-publish-project className="([^"]*)" title=\{projectDir\}>$/)
    const cls = name.match(/className="([^"]*)"/)![1].split(/\s+/).sort()
    expect(cls).toEqual(['break-words', 'font-bold', 'leading-snug', 'min-w-0', 'text-ink', 'text-xl'])
    // 開始タグの直後が名前そのもの（空にしない）
    expect(SRC).toContain(`${name}{projName}</p>`)
  })

  it('★★ 見出しの「🚀 公開」は小さめ（id は今のまま）', () => {
    for (const c of ['text-sm', 'font-semibold', 'text-ink-secondary']) expect(heading, c).toContain(c)
    expect(heading).not.toContain('text-lg')
  })

  it('★ 「📡 公開したもの一覧」は名前の行に、上揃えで残る', () => {
    const row = SRC.slice(SRC.lastIndexOf('<div', SRC.indexOf('data-publish-project')), SRC.indexOf('📡 公開したもの一覧</button>'))
    expect(row).toContain('items-start')
    expect(row).toContain('data-publish-project')
  })
})

describe('プロジェクトの削除のチェックの言い方', () => {
  const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8')
  it('★★ src・README・使い方ガイドに「一緒に破棄する」が残っていない', () => {
    for (const rel of ['README.md', 'docs/usage-guide.html', 'src/renderer/teardown/projectDeleteWords.ts', 'src/renderer/components/ProjectDeleteDialog.tsx']) {
      expect(read(rel), rel).not.toContain('一緒に破棄する')
    }
    expect(read('README.md')).toContain('公開を停止し削除する')
    expect(read('docs/usage-guide.html')).toContain('公開を停止し削除する')
  })
})
