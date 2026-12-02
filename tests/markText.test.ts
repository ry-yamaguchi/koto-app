import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { splitMark, stripMarks, toneTextClass } from '../src/shared/markText'
import { WARN_MARK, warningLine, opWarningText, warningsNotRepeatedIn } from '../src/shared/opsText'
import { failureCopyText } from '../src/shared/failureDetail'
import { teardownCallLine, type TeardownCall } from '../src/shared/teardownCall'
import FailureLines from '../src/renderer/components/FailureLines'
import ErrorBand from '../src/renderer/components/ErrorBand'
import StatusIcon from '../src/renderer/components/ui/StatusIcon'
import TeardownResultView from '../src/renderer/components/teardown/TeardownResultView'
import { SHARED_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/shared'
import { HANAMII_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/hanamii'
import { DEDICATED_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/dedicated'
import { toTeardownView } from '../src/shared/teardownResult'

// 文の頭の印を外す土台（0.6.41・作者 2026-12-01 決定「文の頭の印だけを外す。ボタンと画面の名前の絵文字は残す」）。
// 定義は src/shared/markText.ts の1か所。描く所（FailureLines・ErrorBand・コピー・警告・結果欄）が印を出さないことを固定する。

const ROOT = path.join(__dirname, '..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf-8')
const HEAD_MARK = /(^|\n)\s*(?:✅|⚠️|⚠|❌|⏳|ℹ️|🔔|⏭|⛔)/

describe('splitMark: 頭の印と空白を外し、色の調子を返す', () => {
  it.each([
    ['✅ 済みました', 'ok', '済みました'],
    ['✓ 済みました', 'ok', '済みました'],
    ['⚠️ 注意です', 'warn', '注意です'],
    ['⚠ 注意です', 'warn', '注意です'],
    ['※ 注意です', 'warn', '注意です'],
    ['❌ だめでした', 'ng', 'だめでした'],
    ['✗ だめでした', 'ng', 'だめでした'],
    ['⛔ 止めました', 'ng', '止めました'],
    ['⏳ 待っています', 'wait', '待っています'],
    ['⌛ 待っています', 'wait', '待っています'],
    ['ℹ️ 知らせです', 'plain', '知らせです'],
    ['⏭ 飛ばしました', 'plain', '飛ばしました'],
    ['🔔 削除の結果', 'plain', '削除の結果'],
    ['🚀 反映しています', 'plain', '反映しています'],
    ['🌐 ページを取得しています', 'plain', 'ページを取得しています'],
    ['印の無い文', 'plain', '印の無い文'],
  ] as const)('%s', (input, tone, text) => {
    expect(splitMark(input)).toEqual({ tone, text })
  })

  it('印だけ・空の文でも落ちない', () => {
    expect(splitMark('⚠️')).toEqual({ tone: 'warn', text: '' })
    expect(splitMark('')).toEqual({ tone: 'plain', text: '' })
  })

  it('文の途中の印は外さない（頭だけ）', () => {
    expect(splitMark('結果 ✅ 済み').text).toBe('結果 ✅ 済み')
  })

  it('WARN_MARK（main の警告の行の印）と食い違わない: WARN_MARK が警告と読む頭の印は、splitMark も warn と読む', () => {
    for (const line of ['⚠️ a', '⚠ a', '※ a', '  ⚠️ a']) {
      expect(WARN_MARK.test(line)).toBe(true)
      expect(splitMark(line).tone).toBe('warn')
    }
  })
})

describe('stripMarks: 各行の頭の印を外す', () => {
  it('複数行・改行のあとの印も外す。字下げと文の中身は残す', () => {
    expect(stripMarks('⚠️ 一行目\n✅ 二行目\n  ❌ 三行目\n中の ⚠️ は残す')).toBe('一行目\n二行目\n  三行目\n中の ⚠️ は残す')
  })
  it('印が無ければそのまま', () => {
    expect(stripMarks('そのまま\n詳細: ENOTFOUND')).toBe('そのまま\n詳細: ENOTFOUND')
  })
})

describe('toneTextClass', () => {
  it('成功は緑・注意は黄・失敗は赤。待ち・知らせは色を足さない', () => {
    expect(toneTextClass('ok')).toBe('text-brand-green')
    expect(toneTextClass('warn')).toBe('text-brand-yellow')
    expect(toneTextClass('ng')).toBe('text-brand-red')
    expect(toneTextClass('wait', 'text-ink-secondary')).toBe('text-ink-secondary')
    expect(toneTextClass('plain')).toBe('')
  })
})

describe('描く側の網: 文の側は印を出さない・詳細（原文）は触らない', () => {
  it('FailureLines: 文の頭の印は外れ、詳細の原文は残る', () => {
    const h = renderToStaticMarkup(React.createElement(FailureLines, { text: '⚠️ 失敗しました。\n詳細: ⚠️ ENOTFOUND' }))
    expect(h).toContain('失敗しました。')
    expect(h).not.toMatch(/>\s*⚠️ 失敗/)
    expect(h).toContain('詳細: ⚠️ ENOTFOUND')
  })
  it('FailureLines: renderText に渡す文も外したもの', () => {
    let got = ''
    renderToStaticMarkup(React.createElement(FailureLines, { text: '✅ 済みました', renderText: (m: string) => { got = m; return m } }))
    expect(got).toBe('済みました')
  })
  it('ErrorBand: 赤・黄の帯の文に印が付かない', () => {
    for (const tone of ['fill', 'text', 'warn'] as const) {
      const h = renderToStaticMarkup(React.createElement(ErrorBand, { text: '❌ 失敗', tone }))
      expect(h).toContain('失敗')
      expect(h).not.toContain('❌')
    }
  })
  it('コピーの文（failureCopyText）の文の側に印が付かない。詳細は原文のまま', () => {
    const t = failureCopyText('⚠️ 失敗しました。\n詳細: ⚠️ raw', { version: '1.0.0', at: new Date(2026, 11, 1, 9, 5) })
    expect(t.split('\n')[0]).toBe('失敗しました。')
    expect(t).toContain('詳細: ⚠️ raw')
  })
  it('warningLine: 印を付けない（opWarningText と同じ答え）。空の警告は空のまま', () => {
    for (const w of ['月額が続きます', '⚠️ 月額が続きます', '※ 確かめていません', '']) {
      expect(warningLine(w)).toBe(opWarningText(w))
      expect(warningLine(w)).not.toMatch(/^\s*(⚠️|⚠|※)/)
    }
  })
  it('warningsNotRepeatedIn: 印を外したあとの突き合わせが今までどおり働く', () => {
    expect(warningsNotRepeatedIn('本文に月額が続きますと書いてある', ['⚠️ 月額が続きます', '⚠️ 別の知らせ'])).toEqual(['⚠️ 別の知らせ'])
  })
  it('teardownCallLine: 一言に印を付けない（色の調子は tone が持つ）', () => {
    const calls: TeardownCall[] = ['done', 'doneKeptOnly', 'doneWithWarnings', 'inProgress', 'stoppedByQuit', 'failed']
    for (const c of calls) {
      const l = teardownCallLine(c, '次の操作')
      expect(l === null || !HEAD_MARK.test(l.text), c).toBe(true)
    }
    expect(teardownCallLine('failed', 'm')).toEqual({ text: '失敗しました。m', tone: 'fail' })
    expect(teardownCallLine('doneKeptOnly', 'm')?.tone).toBe('wait')
  })
  it('破棄の見出し（3つの公開先）に印が付かない', () => {
    for (const w of [SHARED_TEARDOWN_WORDS, HANAMII_TEARDOWN_WORDS, DEDICATED_TEARDOWN_WORDS]) {
      for (const k of ['doneHeadline', 'keptHeadline', 'inProgressHeadline', 'failedHeadline', 'doneKeptStorageHeadline', 'markRemovalFailedHeadline'] as const) {
        const v = (w as Record<string, unknown>)[k]
        if (typeof v === 'string') expect(HEAD_MARK.test(v), `${k}: ${v}`).toBe(false)
      }
    }
  })
  it('結果欄: executed・警告の行に印が付かず、折り返しの字下げ（ぶら下げ）も無い。見出しの色は残る', () => {
    const view = toTeardownView('sakura-apprun', { ok: true, appDeleted: true, executed: ['アプリを削除しました', '⚠️ 鍵を無効にできませんでした'], warnings: ['⚠️ 月額495円の課金は続きます'] } as never)
    for (const look of ['box', 'band'] as const) {
      const h = renderToStaticMarkup(React.createElement(TeardownResultView, {
        view, notes: [], words: SHARED_TEARDOWN_WORDS, retryHint: 'x', serviceConsoleUrl: '', storageConsoleUrl: '', look,
      }))
      expect(h, look).toContain('アプリを削除しました')
      expect(h, look).toContain('月額495円の課金は続きます')
      expect(h, look).not.toMatch(/✅|⚠️/)
      expect(h, look).not.toContain('-indent-')
      expect(h, look).toContain('text-brand-green')
    }
  })
})

describe('StatusIcon: 状態の列の絵（SVG）。色だけに頼らず形も変える', () => {
  const kinds = ['ok', 'warn', 'ng', 'wait', 'none', 'unknown'] as const
  it.each([
    ['ok', '問題なし', 'text-brand-green'],
    ['warn', '注意', 'text-brand-yellow'],
    ['ng', '問題あり', 'text-brand-red'],
    ['wait', '処理中', 'text-ink-muted'],
  ] as const)('%s は role="img"・aria-label・色の class を持つ', (kind, label, cls) => {
    const h = renderToStaticMarkup(React.createElement(StatusIcon, { kind }))
    expect(h).toContain('role="img"')
    expect(h).toContain(`aria-label="${label}"`)
    expect(h).toContain(cls)
    expect(h).toContain('width="14"')
    expect(h).toContain('stroke="currentColor"')
    expect(h).toContain('<svg')
  })
  it('形が1つずつ違う（色だけで見分けない）', () => {
    const shapes = kinds.map(k => renderToStaticMarkup(React.createElement(StatusIcon, { kind: k })).replace(/<svg[^>]*>/, ''))
    expect(new Set(shapes).size).toBe(kinds.length)
  })
  it('状態の列の置き場所は絵文字の代わりに StatusIcon を使う', () => {
    const sites: Array<[string, RegExp]> = [
      ['src/renderer/components/AppRunPanel.tsx', /<StatusIcon kind=\{c\.status === 'ok'/],
      ['src/renderer/components/VercelPanel.tsx', /<StatusIcon kind=\{c\.status === 'ok'/],
      ['src/renderer/components/KnowledgeModal.tsx', /<StatusIcon kind=\{badge\.kind\}/],
      ['src/renderer/components/KnowledgePacksTab.tsx', /<StatusIcon kind=\{r\.status === 'pending'/],
      ['src/renderer/components/ChatApp.tsx', /<StatusIcon kind="warn" \/>/],
      ['src/renderer/components/Sidebar.tsx', /<StatusIcon kind="warn" \/>/],
      ['src/renderer/components/AppRunDedicatedPanel.tsx', /<StatusIcon kind=\{createResult\.clusterID \? 'ok' : 'none'\}/],
    ]
    for (const [f, re] of sites) expect(re.test(read(f)), f).toBe(true)
    expect(read('src/renderer/components/AppRunPanel.tsx')).not.toContain("c.status === 'ok' ? '✅'")
    expect(read('src/renderer/components/VercelPanel.tsx')).not.toContain("c.status === 'ok' ? '✅'")
  })
})

describe('印での場合分けをしない', () => {
  it('VpsPanel: 鍵の設置の知らせの成否は、文字の印ではなく状態（ok）で見る', () => {
    const src = read('src/renderer/components/VpsPanel.tsx')
    expect(src).not.toContain("installMsg.startsWith('✅')")
    expect(src).toContain('installResult.ok')
  })
  it('結果欄: hangClassFor・HANG_CLASS は無くなった', () => {
    const src = read('src/renderer/components/teardown/TeardownResultView.tsx')
    expect(src).not.toContain('hangClassFor')
    expect(src).not.toContain('HANG_CLASS')
  })
})
