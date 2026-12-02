import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import TeardownResultView from '../src/renderer/components/teardown/TeardownResultView'
import TeardownProgress from '../src/renderer/components/teardown/TeardownProgress'
import ManualTeardownNote from '../src/renderer/components/teardown/ManualTeardownNote'
import KeptNothingHint from '../src/renderer/components/teardown/KeptNothingHint'
import StageTimingDetails, { STAGE_TIMING_DEFAULT_CLASS } from '../src/renderer/components/StageTimingDetails'
import FailureLines, { FAILURE_DETAIL_CLASS, FAILURE_DETAIL_CLASS_LARGE } from '../src/renderer/components/FailureLines'
import PublishedListRow from '../src/renderer/components/PublishedListRow'
import InventoryResultView from '../src/renderer/components/InventoryResultView'
import { toTeardownView } from '../src/shared/teardownResult'
import { sharedTeardownSpec } from '../src/renderer/teardown/targets/shared'

// 📡 公開したもの一覧・💰 費用と上限の見た目の決まり（0.6.41・作者 2026-12-01 の決定）を、描いた HTML とソースで固定する。
//   ・文字は14px以上（失敗の「詳細:」の行だけ13px可）。`text-base` は使わない（Koto には base という色があり、文字が地の色になる）
//   ・左だけの線（border-l-*）を使わない
//   ・灰の棚・白いカード（shelf・card）の上では、ink・ink-secondary・赤・黄・緑だけを使う（text-ink-muted・text-sakura は明るい画面で 4.5:1 に届かない。tests/themeContrast.test.ts）
//   ・「説明」の区画は無い
//   ・【公開】の各画面とプロジェクトの削除の窓の見た目（box・各部品の既定）は変えない

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf-8')
// 行ぜんぶのコメントと、行の途中の「 // …」・JSX のコメントを外す（URL の https:// は外さない）。
const code = (p: string) => read(p)
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .split('\n')
  .filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l))
  .map(l => l.replace(/(^|\s)\/\/\s.*$/, ''))
  .join('\n')

const COMP = 'src/renderer/components/'
const WINDOW_FILES = [
  COMP + 'PublishedListModal.tsx', COMP + 'PublishedListRow.tsx', COMP + 'CostModal.tsx', COMP + 'PublishedInventoryCard.tsx', COMP + 'InventoryResultView.tsx',
  COMP + 'teardown/OutcomeBand.tsx', COMP + 'teardown/KeptNothingHint.tsx', COMP + 'teardown/TeardownRow.tsx', 'src/renderer/ui/SectionHeading.tsx',
]

/** 14px 未満になる class。text-xs=12px。`text-base` は使わない（色の base と取り違える）。 */
const SMALL = [/\btext-xs\b/, /\btext-\[(?:9|10|11|12|13)px\]/, /\btext-base\b/, /\bborder-l(?:-|\b)/, /\btext-ink-muted\b/, /\btext-sakura\b/]

describe('📡・💰 の部品: 14px 未満の class・左だけの線・読めない色が無い（ソース）', () => {
  it.each(WINDOW_FILES)('%s', (f) => {
    const src = code(f)
    for (const re of SMALL) expect(src, `${f} に ${re}`).not.toMatch(re)
    // text-[Npx] はどれも14以上（15・16・17 を使っている）
    for (const m of src.matchAll(/\btext-\[(\d+)px\]/g)) expect(Number(m[1]), `${f} の ${m[0]}`).toBeGreaterThanOrEqual(14)
    // class 名は組み立てない（Tailwind は拾わない）
    expect(src, f).not.toMatch(/(?:bg|text|border)-\$\{/)
  })
  it('OutcomeBand・TeardownRow は左の線を使わない（4px の線・進み具合の線の2か所を消した）', () => {
    expect(code(COMP + 'teardown/OutcomeBand.tsx')).not.toMatch(/\bborder-l(?:-|\b)/)
    expect(code(COMP + 'teardown/TeardownRow.tsx')).not.toMatch(/\bborder-l(?:-|\b)/)
    expect(code(COMP + 'teardown/TeardownRow.tsx')).toContain('mt-3 border-t border-line pt-3 space-y-1')
  })
  it('SectionLabel を使うのはファイル一覧（Sidebar）だけ', () => {
    for (const f of [COMP + 'PublishedListModal.tsx', COMP + 'CostModal.tsx']) expect(code(f), f).not.toContain('SectionLabel')
    expect(code(COMP + 'Sidebar.tsx')).toContain('SectionLabel')
  })
})

describe('TeardownResultView band: 描いた HTML に 14px 未満の class が無い', () => {
  const base = toTeardownView('sakura-apprun', { ok: true, appDeleted: true, executed: ['アプリを削除しました'], warnings: ['⚠️ 月額495円の課金は続きます\n詳細: raw-text'] } as any)
  const failedRemaining = { ...base, ok: false, state: 'failed', message: 'だめでした\n詳細: HTTP 500', remaining: [{ label: '保存場所「s」', billing: true, kind: 'storage' }], warnings: [] } as any
  const stopped = { ...base, ok: false, state: 'inProgress', message: '', inProgress: [{ label: 'アプリ', billing: false, kind: 'service' }] } as any
  const mk = (call: string, i: number) => ({ startedAt: String(i), headline: 'h', call, message: 'm', warnings: ['⚠️ 知らせの警告'] })
  const timings = { totalMs: 61000, stages: [{ stage: 'app', ms: 61000 }] } as any
  const views = [base, failedRemaining, stopped, { ...base, stageTimings: timings }]
  const render = (view: any, extra: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(TeardownResultView, {
    view, notes: [mk('done', 1), mk('failed', 2), mk('done', 3)] as any, words: sharedTeardownSpec.words, retryHint: 'x',
    serviceConsoleUrl: 'https://svc.example', storageConsoleUrl: 'https://sto.example', look: 'band', ...extra,
  }))
  it('どの結果でも、帯の中の class に小さいもの・左の線・読めない色が無い。詳細の行だけ13px', () => {
    for (const v of views) {
      const html = render(v, { storageRetryHint: 'ヒント', storageRetryAction: { label: '開く', onClick: () => {} }, onAskAi: () => {} })
      expect(html).toContain('class=')
      for (const re of SMALL) {
        const hits = (html.match(new RegExp(re.source, 'g')) ?? []).filter(h => h !== 'text-[13px]')
        expect(hits, `${re}`).toEqual([])
      }
      // 13px は詳細の行（FAILURE_DETAIL_CLASS_LARGE）だけ
      for (const m of html.matchAll(/class="([^"]*text-\[13px\][^"]*)"/g)) expect(m[1]).toBe(FAILURE_DETAIL_CLASS_LARGE)
    }
  })
  it('詳細の行は13px（band）・10px（box）。warnings と message の両方', () => {
    const band = render(failedRemaining)
    expect(band).toContain(`<span class="${FAILURE_DETAIL_CLASS_LARGE}">詳細: HTTP 500</span>`)
    const warnBand = render(base)
    expect(warnBand).toContain(`<span class="${FAILURE_DETAIL_CLASS_LARGE}">詳細: raw-text</span>`)
    const box = render(failedRemaining, { look: 'box' })
    expect(box).toContain(`<span class="${FAILURE_DETAIL_CLASS}">詳細: HTTP 500</span>`)
    expect(box).not.toContain('text-[13px]')
  })
  it('リンク・コピー・ボタンは text-sm。リンクは ink の下線つき', () => {
    const html = render(failedRemaining, { storageRetryHint: 'ヒント', storageRetryAction: { label: '開く', onClick: () => {} } })
    expect(html).toContain('class="inline-block text-sm text-ink underline underline-offset-4" data-teardown-storage-console')
    expect(html).toContain('class="flex-none text-sm text-ink underline underline-offset-4"')
    expect(html).toContain('class="text-sm rounded-lg bg-ink/[0.08] px-3 py-[6px] text-ink hover:bg-ink/[0.14] whitespace-nowrap"')
  })
  it('かかった時間（StageTimingDetails）も text-sm', () => {
    expect(render({ ...base, stageTimings: timings })).toContain('<details class="text-sm text-ink-secondary" data-stage-timing-details')
  })
})

describe('既定の見た目は変えない（【公開】の各画面・プロジェクトの削除の窓）', () => {
  it('TeardownProgress: large を渡さなければ text-xs・text-[11px] のまま。large は text-sm', () => {
    const p = (large?: boolean) => renderToStaticMarkup(createElement(TeardownProgress, {
      words: sharedTeardownSpec.words, progress: '進み具合', running: true, runningRecord: { startedAt: Date.now() - 5000 }, nowMs: Date.now(), ...(large ? { large } : {}),
    }))
    const normal = p()
    expect(normal).toContain('<p class="text-xs text-ink-secondary leading-relaxed select-text" data-teardown-progress="true">進み具合</p>')
    expect(normal).toContain('<p class="text-[11px] text-ink-muted leading-relaxed">')
    const large = p(true)
    expect(large).toContain('<p class="text-sm text-ink-secondary leading-relaxed select-text" data-teardown-progress="true">進み具合</p>')
    expect(large).not.toMatch(/text-xs|text-\[11px\]|text-ink-muted/)
  })
  it('ManualTeardownNote: 既定は text-[11px] text-ink-muted。large は text-sm text-ink-secondary', () => {
    const n = (large?: boolean) => renderToStaticMarkup(createElement(ManualTeardownNote, { target: 'vercel', className: 'mb-2', ...(large ? { large } : {}) }))
    expect(n()).toContain('<p class="text-[11px] text-ink-muted leading-relaxed select-text mb-2">')
    expect(n(true)).toContain('<p class="text-sm text-ink-secondary leading-relaxed select-text mb-2">')
  })
  it('StageTimingDetails: 既定は text-[11px] text-ink-muted。className で替えられる', () => {
    expect(STAGE_TIMING_DEFAULT_CLASS).toBe('text-[11px] text-ink-muted')
    const t = { totalMs: 61000, stages: [{ stage: 'app', ms: 61000 }] } as any
    expect(renderToStaticMarkup(createElement(StageTimingDetails, { timings: t }))).toContain('<details class="text-[11px] text-ink-muted" data-stage-timing-details')
  })
  it('StageEstimate: 既定の class は text-[11px] text-ink-muted（段が無ければ何も描かない）', () => {
    expect(code(COMP + 'StageEstimate.tsx')).toContain("className = 'text-[11px] text-ink-muted'")
  })
  it('FailureLines: 13px の class は10px の class の文字の大きさだけを替えたもの', () => {
    expect(FAILURE_DETAIL_CLASS_LARGE).toBe(FAILURE_DETAIL_CLASS.replace('text-[10px]', 'text-[13px]').replace('block ', 'block indent-0 '))
    expect(FAILURE_DETAIL_CLASS_LARGE).not.toBe(FAILURE_DETAIL_CLASS)
    expect(renderToStaticMarkup(createElement(FailureLines, { text: '文\n詳細: 原文' }))).toContain(`<span class="${FAILURE_DETAIL_CLASS}">詳細: 原文</span>`)
  })
  it('TeardownRow の 🗑: 枠つきの赤い文字・text-sm・px-3 py-[5px]', () => {
    expect(code(COMP + 'teardown/TeardownRow.tsx')).toContain('className="border border-brand-red/70 text-brand-red font-semibold text-sm rounded-lg px-3 py-[5px] hover:bg-brand-red/10 disabled:opacity-40 whitespace-nowrap"')
  })
})

describe('KeptNothingHint・PublishedListRow・InventoryResultView の描き', () => {
  it('KeptNothingHint は text-sm・字下げを本文にそろえる（pl-[1.3em]）', () => {
    const html = renderToStaticMarkup(createElement(KeptNothingHint, { outcome: { keptNothing: true } as any }))
    expect(html).toContain('class="text-sm text-ink-secondary leading-relaxed pl-[1.3em] select-text"')
  })
  const entry = { dir: '/tmp/ws/blog', projectName: 'blog', target: 'sakura-apprun', label: 'x', publishedAt: '2026-11-29T02:02:00.000Z', url: 'https://blog.example', dateUnknown: false } as any
  const rowHtml = (over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(PublishedListRow, {
    entry, teardownButton: createElement('button', null, 'TRASH'), below: null, rowBusy: false, forgetTitle: 'T', onOpenProject: () => {}, onForget: () => {}, ...over,
  }))
  it('行は1件ずつ白いカード。名前 text-[17px] 太字（title は dir）・URL text-sm・コピー・開く系・🗑・一覧から削除', () => {
    const html = rowHtml()
    expect(html).toContain('class="rounded-xl bg-card px-4 py-3"')
    expect(html).toContain('text-[17px] font-bold text-ink leading-6 [overflow-wrap:anywhere]" title="/tmp/ws/blog">blog</span>')
    expect(html).toContain('text-sm text-ink-secondary whitespace-nowrap')
    expect(html).toContain('text-sm text-ink break-all select-text">https://blog.example</span>')
    expect(html).toContain('flex-none text-sm rounded-md bg-ink/[0.08] px-2 py-0.5 text-ink hover:bg-ink/[0.14]')
    expect((html.match(/text-sm rounded-lg bg-ink\/\[0\.08\] px-3 py-\[6px\] text-ink hover:bg-ink\/\[0\.14\] whitespace-nowrap/g) ?? []).length).toBe(2)
    expect(html).toContain('flex flex-wrap items-center gap-2')
    expect(html).toContain('TRASH')
    expect(html).toContain('class="text-sm text-ink-secondary underline underline-offset-4 hover:text-ink disabled:opacity-40 whitespace-nowrap px-2 py-[6px]" title="T">一覧から削除</button>')
  })
  it('走っている間は「一覧から削除」が押せない。URL が無ければ「サイトを開く」も コピーも出ない。日時不明の文', () => {
    expect(rowHtml({ rowBusy: true })).toMatch(/disabled=""[^>]*>一覧から削除|disabled="" [^>]*title="T">一覧から削除/)
    const noUrl = rowHtml({ entry: { ...entry, url: undefined, dateUnknown: true } })
    expect(noUrl).not.toContain('サイトを開く')
    expect(noUrl).not.toContain('コピー')
    expect(noUrl).toContain('公開済み')
  })
  it('棚卸しの結果: 月額の合計は text-xl 太字・本文は text-sm・リンクは ink の下線', () => {
    const inv = { ok: true, totalYen: 495, notice: '注意の文', partial: ['A'], rows: [{ kind: 'storage', id: '1', name: 'n', project: null }] } as any
    const html = renderToStaticMarkup(createElement(InventoryResultView, { inventory: inv, checkedKey: 'キー' }))
    expect(html).toContain('<span class="text-xl font-bold text-ink">')
    for (const re of SMALL) expect(html, `${re}`).not.toMatch(re)
    expect(html).toContain('text-ink underline underline-offset-4')
    expect(html).toContain('text-brand-yellow')
  })
})

describe('PublishedListModal・CostModal の骨組み（ソース）', () => {
  const list = code(COMP + 'PublishedListModal.tsx')
  const cost = code(COMP + 'CostModal.tsx')
  it('📡: 題 text-lg 太字・✕ は32px角。説明の区画（文・対象の行）は無い', () => {
    expect(list).toContain('<h2 id="published-list-title" className="text-lg font-bold text-ink">')
    expect(list).toContain('w-8 h-8 -mr-2 rounded-lg')
    for (const gone of ['説明', '記録です', '対象:', 'ご確認ください', '別のパソコン']) expect(list, gone).not.toContain(gone)
  })
  it('📡: 縦スクロールの箱は padding を持たない。おしらせと棚がそれぞれ持ち、棚は窓の幅いっぱい（bg-shelf border-t px-5 pt-4 pb-5）で残りの高さを埋める', () => {
    expect(list).toContain('<div className="flex-1 min-h-0 overflow-y-auto flex flex-col">')
    expect(list).toContain('<section className="flex-none px-5 py-4 space-y-1.5">')
    expect(list).toContain('<section className="flex-1 bg-shelf border-t border-line px-5 pt-4 pb-5">')
    // 公開先ごとの枠（border・rounded-lg・bg-base）は無い。行の間 gap-2・公開先の間 space-y-5
    expect(list).not.toContain('rounded-lg border border-line bg-base')
    expect(list).toContain('<div className="flex flex-col gap-2">')
    expect(list).toContain('<div className="mt-3 space-y-5">')
  })
  it('📡: 窓の下は左に「💰 費用と上限」（data-open-cost・onOpenCost）、右に「閉じる」', () => {
    expect(list).toContain('<button onClick={onOpenCost} className={OPEN_BUTTON_CLASS} data-open-cost>💰 費用と上限</button>')
    expect(list.split('data-open-cost').length - 1).toBe(1)
    expect(list.indexOf('data-open-cost')).toBeLessThan(list.indexOf('>閉じる</button>', list.indexOf('data-open-cost')))
  })
  it('📡: 公開先の見出し text-[15px] 太字・件数 text-sm・管理画面のリンク text-sm 下線', () => {
    expect(list).toContain('<div className="text-[15px] font-bold text-ink">{g.label}<span className="ml-2 text-sm text-ink-secondary font-normal">{g.entries.length}件</span></div>')
    expect(list).toContain('className="text-sm text-ink-secondary hover:text-ink underline underline-offset-4"')
  })
  it('💰: 灰の棚（bg-shelf）の上の白いカード。見出しは SectionHeading・題 text-lg', () => {
    expect(cost).toContain('<section className="flex-1 bg-shelf px-5 pt-4 pb-5 space-y-3">')
    expect(cost).toContain('<h2 id="cost-modal-title" className="text-lg font-bold text-ink">')
    expect(code(COMP + 'PublishedInventoryCard.tsx')).toContain('<div className="rounded-xl bg-card px-4 py-3 space-y-2">')
    expect(code(COMP + 'PublishedInventoryCard.tsx')).toContain('<h3 className="text-[16px] font-bold text-ink">')
    expect(code(COMP + 'PublishedInventoryCard.tsx')).toContain('OPEN_BUTTON_CLASS')
  })
})

describe('PublishedListModal.tsx は 400 行以下（行の見た目は PublishedListRow へ切り出した）', () => {
  it('行数', () => {
    expect(read(COMP + 'PublishedListModal.tsx').split('\n').length).toBeLessThanOrEqual(400)
    expect(code(COMP + 'PublishedListModal.tsx')).toContain('<PublishedListRow ')
  })
})
