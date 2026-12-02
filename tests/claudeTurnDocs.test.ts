import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { CLAUDE_OTHER_BUSY_NOTE } from '../src/renderer/claudeTurn'

// README と使い方ガイドは、「Claude の作業は、同時に1つのプロジェクトでだけ実行できます」と言う。
// 画面の文の引用（「ほかのプロジェクトで AI が作業中です。…」）と、打った文が消えないことは、2026-12-02 に2つの文書から外した（送ったときに画面が言う・画面の動き）。
const ROOT = path.join(__dirname, '..')
const README = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf-8')
const GUIDE = fs.readFileSync(path.join(ROOT, 'docs', 'usage-guide.html'), 'utf-8')

describe('Claude の同時の作業の説明', () => {
  it('画面の文は、決めた文字列', () => {
    expect(CLAUDE_OTHER_BUSY_NOTE).toBe('ほかのプロジェクトで AI が作業中です。終わってから再度送ってください。')
  })
  it('README と使い方ガイドは、同時に1つのプロジェクトだけと言う（同じ文）', () => {
    const line = README.split('\n').find(l => l.startsWith('- **同時実行** — ')) ?? ''
    expect(line).toMatch(/Claude.*同時に1つのプロジェクト/)
    expect(GUIDE).toContain(line.replace('- **同時実行** — ', '<li><b>同時実行</b> — '))
  })
})
