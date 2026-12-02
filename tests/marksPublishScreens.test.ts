import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { osvViewOfReply } from '../src/renderer/osvCheckWords'
import { publishHeadline } from '../src/shared/publishLabels'
import { splitMark } from '../src/shared/markText'

// 0.6.41 公開まわりの画面: 文の頭の印を外した代わりに、色の調子（tone）と形で見分けることを固定する。
const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf-8')

describe('公開の結果の見出しは、印を付けず tone だけで言う', () => {
  it('★★ publishHeadline は印のない文と tone を返す', () => {
    for (const v of [undefined, 'no-backend', 'error-status', 'stale', 'responding'] as const) {
      const h = publishHeadline(v as any)
      expect(splitMark(h.text).text, String(v)).toBe(h.text)
      expect(['ok', 'warn']).toContain(h.tone)
    }
  })
})

describe('OSV の結果: 注意の行は印でなく tone で持つ', () => {
  it('★★ package-lock が合っていない行は tone: warn・頭に印は付かない', () => {
    const done = { state: 'done', result: { stop: null, checked: 1, total: 1, sent: 1, findings: [] }, skipped: { count: 0, kinds: [] }, manifest: 'mismatch' } as any
    const v = osvViewOfReply(done)
    const warn = v.lines.find(l => l.tone === 'warn')
    expect(warn, '注意の行がある').toBeTruthy()
    for (const l of v.lines) expect(splitMark(l.text).text, l.text).toBe(l.text)
  })
})

describe('画面の配線: 状態の列は StatusIcon・段落の種類は data-note', () => {
  it('★★ 検査の行・畳んだ「問題なし」は StatusIcon を使う', () => {
    for (const f of ['AppRunPanel', 'VercelPanel', 'SecurityCheckSection', 'UnusedFilesSection']) {
      expect(read(`src/renderer/components/${f}.tsx`), f).toContain('<StatusIcon kind=')
    }
  })
  it('★★ プロジェクト削除の確認は、保存場所の行と注意の行を data-note で持つ', () => {
    const s = read('src/renderer/components/ProjectDeleteDialog.tsx')
    expect(s).toContain('data-note="storage"')
    expect(s).toContain('data-note="warn"')
  })
  it('★★ 進み具合の判定は、頭の印を外した文でも当たる', () => {
    const s = read('src/renderer/components/AppRunDedicatedPanel.tsx')
    expect(s).toContain('stripMarks(message ?? ')
    expect(s).toContain("m.startsWith('イメージをビルドしています')")
  })
})
