import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { teardownBandToneOf } from '../src/renderer/teardown/headline'
import TeardownResultView from '../src/renderer/components/teardown/TeardownResultView'
import OutcomeBand, { BAND_TONE_CLASS } from '../src/renderer/components/teardown/OutcomeBand'
import SectionLabel from '../src/renderer/ui/SectionLabel'
import SectionHeading from '../src/renderer/ui/SectionHeading'
import { toTeardownView } from '../src/shared/teardownResult'
import { sharedTeardownSpec } from '../src/renderer/teardown/targets/shared'
import { isRowListed } from '../src/renderer/publishedIndex'

// 📡 公開したもの一覧の「おしらせ」の帯の色（teardownBandToneOf）と、帯の中の結果の見た目（look）を、振る舞いで固定する。

const view = (over: Record<string, unknown>) => ({ state: 'done', keptOnly: false, warnings: [] as string[], ...over }) as any

describe('teardownBandToneOf: 帯の色', () => {
  it('済んだ（警告なし）は緑', () => {
    expect(teardownBandToneOf({ view: view({}) })).toBe('green')
  })
  it('何も消さなかった（keptOnly）は黄。緑にしない（月額が続く）', () => {
    expect(teardownBandToneOf({ view: view({ keptOnly: true }) })).toBe('yellow')
  })
  it('済んでも警告がある（月額の課金が続くなど）は黄', () => {
    expect(teardownBandToneOf({ view: view({ warnings: ['⚠️ 月額495円の課金は続きます'] }) })).toBe('yellow')
  })
  it('途中（inProgress）は黄', () => {
    expect(teardownBandToneOf({ view: view({ state: 'inProgress' }) })).toBe('yellow')
  })
  it('失敗は赤。keptOnly・警告があっても赤（成否が先）', () => {
    expect(teardownBandToneOf({ view: view({ state: 'failed' }) })).toBe('red')
    expect(teardownBandToneOf({ view: view({ state: 'failed', keptOnly: true, warnings: ['⚠️ x'] }) })).toBe('red')
  })
  it('知らせだけ（結果が無い）は灰。警告のある知らせだけは黄', () => {
    expect(teardownBandToneOf({ view: null })).toBe('muted')
    expect(teardownBandToneOf({ view: null, notes: [{ warnings: [] }] })).toBe('muted')
    expect(teardownBandToneOf({ view: null, notes: [{ warnings: ['⚠️ x'] }] })).toBe('yellow')
  })
  it('済んで、結果の警告は空でも、開き直した知らせ（notes）にだけ警告があれば黄（帯の中に月額が続く警告が出るのに緑にしない）', () => {
    expect(teardownBandToneOf({ view: view({}), notes: [{ warnings: ['⚠️ 月額495円の課金は続きます'] }] })).toBe('yellow')
    expect(teardownBandToneOf({ view: view({}), notes: [{ warnings: [] }] })).toBe('green')
  })
  it('消すものが記録に無かった回（nothingToDo）は、失敗の見た目の結果でも灰', () => {
    expect(teardownBandToneOf({ view: view({ state: 'failed' }), nothingToDo: true })).toBe('muted')
  })
  it('トーンの class は丸ごと書いた表から引く（4色とも、組み立てた名前ではない）。--band に色の三つ組を入れる', () => {
    expect(BAND_TONE_CLASS).toEqual({
      green: '[--band:var(--green-rgb)]', yellow: '[--band:var(--yellow-rgb)]', red: '[--band:var(--red-rgb)]', muted: '[--band:var(--text-muted-rgb)]',
    })
  })
})

describe('OutcomeBand・SectionLabel の描き', () => {
  it('帯は全周の枠と薄い地（トーン色）。左だけの線は使わない。data-* と data-band-tone がそのまま付く', () => {
    for (const tone of ['green', 'yellow', 'red', 'muted'] as const) {
      const html = renderToStaticMarkup(createElement(OutcomeBand, { tone, ...({ 'data-shared-outcome': true } as object) }, 'x'))
      expect(html).toContain(BAND_TONE_CLASS[tone])
      expect(html).toContain('rounded-xl overflow-hidden border border-[rgb(var(--band)/0.6)] bg-[rgb(var(--band)/0.07)] px-4 py-3 space-y-2 text-sm leading-relaxed text-ink select-text')
      expect(html).toContain(`data-band-tone="${tone}"`)
      expect(html).toContain('data-shared-outcome')
      expect(html).not.toContain('border-l')
    }
  })
  it('見出し（SectionHeading）は大きめの太字で、線を付けない', () => {
    const html = renderToStaticMarkup(createElement(SectionHeading, { text: 'おしらせ' }))
    expect(html).toMatch(/^<h3 class="text-lg font-bold text-ink[^"]*">おしらせ<\/h3>$/)
    expect(html).not.toContain('h-px')
    expect(html).not.toContain('border')
  })
  it('名札（SectionLabel）はファイル一覧の見出し専用で、いまのまま（小さな文字と細い線）', () => {
    const html = renderToStaticMarkup(createElement(SectionLabel, { text: '記録' }))
    expect(html).toContain('text-[11px] text-ink-secondary font-semibold tracking-wide')
    expect(html).toContain('flex-1 h-px bg-line')
  })
})

describe('TeardownResultView の look', () => {
  const warned = toTeardownView('sakura-apprun', { ok: true, appDeleted: true, executed: ['アプリを削除しました'], warnings: ['⚠️ 月額495円の課金は続きます'] } as any)
  const render = (look?: 'box' | 'band') => renderToStaticMarkup(createElement(TeardownResultView, {
    view: warned, notes: [], words: sharedTeardownSpec.words, retryHint: 'x', serviceConsoleUrl: '', storageConsoleUrl: '', look,
  }))
  it('既定は box（いまの入れ子の箱）。警告は黄の箱。【公開】の各画面・プロジェクトの削除の窓の見た目は変えない（class を1つずつ固定）', () => {
    const html = render()
    expect(html).toContain('data-teardown-warnings')
    expect(html).toContain('rounded-lg border border-brand-yellow/70 bg-overlay')
    expect(render('box')).toBe(html)
    // box の見出し・✅の行・警告の文は、いまの text-xs のまま
    expect(html).toContain('<p class="text-xs font-semibold text-brand-green">')
    expect(html).toContain('<p class="text-xs text-brand-green leading-relaxed">アプリを削除しました</p>')
    expect(html).toContain('<div class="rounded-lg border border-brand-yellow/70 bg-overlay p-3 space-y-1" data-teardown-warnings="true">')
    expect(html).toContain('<p class="text-xs text-brand-yellow leading-relaxed select-text whitespace-pre-wrap">月額495円の課金は続きます</p>')
    // 帯の class は box に出ない
    for (const c of ['text-xl', 'text-sm', 'text-[16px]', '-indent-', '--band', 'pl-[1.3em]']) expect(html, c).not.toContain(c)
  })
  it('box の失敗・残り・リンクも、いまの class のまま', () => {
    const failed = toTeardownView('sakura-apprun', { ok: false, appDeleted: true, remainingBuckets: ['b'], message: 'だめでした' } as any)
    const html = renderToStaticMarkup(createElement(TeardownResultView, {
      view: failed, notes: [], words: sharedTeardownSpec.words, retryHint: 'x', serviceConsoleUrl: 'https://svc.example', storageConsoleUrl: 'https://sto.example',
      storageRetryHint: 'ヒント', storageRetryAction: { label: '開く', onClick: () => {} },
    }))
    expect(html).toContain('<div class="rounded-lg border border-line bg-overlay p-3 space-y-1">')
    expect(html).toContain('class="flex-none text-[11px] text-sakura hover:underline"')
    expect(html).toContain('class="inline-block text-[11px] text-sakura hover:underline" data-teardown-storage-console')
    expect(html).toContain('<ul class="text-xs text-ink-secondary leading-relaxed list-disc pl-5">')
    expect(html).toContain('<p class="text-xs text-ink-secondary leading-relaxed select-text">ヒント</p>')
    expect(html).toContain('class="text-[11px] border border-line rounded-md px-1.5 py-0.5 text-ink-muted hover:text-ink hover:border-sakura whitespace-nowrap"')
    expect(html).not.toContain('text-xl')
  })
  it('band は箱を外す。見出しは text-xl の太字。警告は枠の幅いっぱいの帯（-mx-4・上下の線・--band の濃い地）で、text-[16px] の太字。data-* は残る', () => {
    const html = render('band')
    expect(html).toContain('data-teardown-result')
    expect(html).toContain('data-teardown-warnings')
    expect(html).not.toContain('rounded-lg')
    expect(html).not.toContain('bg-overlay')
    expect(html).toContain('<p class="text-xl font-bold text-brand-green">')
    expect(html).toContain('-mx-4 px-4 py-2.5 border-y border-[rgb(var(--band)/0.4)] bg-[rgb(var(--band)/0.14)]')
    expect(html).toContain('text-[16px] font-bold text-ink')
    expect(html).toContain('月額495円の課金は続きます')
  })
  it('band も box も、文の頭の印を出さない（2026-12-01）ので、折り返しの字下げ（ぶら下げ）は付けない', () => {
    const html = render('band')
    expect(html).toContain('<p class="text-sm text-ink leading-relaxed">アプリを削除しました</p>')
    expect(html).toMatch(/<p class="text-\[16px\] font-bold text-ink[^"]*">月額495円/)
    for (const look of ['band', 'box'] as const) {
      expect(render(look)).not.toContain('-indent-')
      expect(render(look)).not.toContain('✅')
      expect(render(look)).not.toContain('⚠️')
    }
  })
  it('band: お金の警告の帯は、結果欄の警告と開き直した知らせの警告のどちらも同じ帯（警告があるときだけ）。同じ帯が続いても帯の class は崩れない', () => {
    const mk = (warnings: string[], i: number) => ({ startedAt: String(i), headline: 'h', call: 'done', message: 'm', warnings })
    const html = renderToStaticMarkup(createElement(TeardownResultView, {
      view: warned, notes: [mk(['⚠️ 一つ目'], 1), mk([], 2), mk(['⚠️ 二つ目'], 3)] as any, words: sharedTeardownSpec.words, retryHint: 'x', serviceConsoleUrl: '', storageConsoleUrl: '', look: 'band',
    }))
    const BAND = '-mx-4 px-4 py-2.5 border-y border-[rgb(var(--band)/0.4)] bg-[rgb(var(--band)/0.14)]'
    // 結果欄の1つ＋警告のある知らせ2つ（結果欄が出していない文は、最新の知らせの警告もここに出る）。警告の無い知らせ（2つ目）には帯を出さない
    expect(html.split(BAND).length - 1).toBe(3)
    expect(html).toContain('一つ目')
    expect(html).toContain('data-teardown-note')
    // box では、知らせの警告を帯に入れない
    const box = renderToStaticMarkup(createElement(TeardownResultView, {
      view: warned, notes: [mk(['⚠️ 一つ目'], 1)] as any, words: sharedTeardownSpec.words, retryHint: 'x', serviceConsoleUrl: '', storageConsoleUrl: '', look: 'box',
    }))
    expect(box).not.toContain('--band')
  })
})

describe('TeardownResultView box: 開き直した知らせの箱は HEAD のまま（class を HTML で固定）', () => {
  const mk = (warnings: string[]) => ({ startedAt: '1', headline: '見出し', call: 'done', message: 'm', warnings })
  const box = (look: 'box' | 'band', warnings: string[]) => renderToStaticMarkup(createElement(TeardownResultView, {
    view: null, notes: [mk(warnings), mk([])] as any, words: sharedTeardownSpec.words, retryHint: 'x', serviceConsoleUrl: '', storageConsoleUrl: '', look,
  }))
  it('box: 知らせの箱（data-teardown-note）・見出し・警告の class を1つずつ固定する', () => {
    const html = box('box', ['⚠️ 注意\n詳細: 原文'])
    expect(html).toContain('<div class="rounded-lg border border-brand-yellow/70 bg-overlay p-3 space-y-1" data-teardown-note="true">')
    expect(html).toContain('<p class="text-xs font-semibold text-ink leading-relaxed">見出し</p>')
    // 警告の「詳細:」は本文に出さず、「詳細を表示」で開く（双子の band と同じ FailureLines を通す）
    expect(html).toContain('<p class="text-xs text-brand-yellow leading-relaxed select-text whitespace-pre-wrap">注意<button')
    expect(html).toMatch(/<span hidden="" data-failure-detail="true"><span class="[^"]*text-\[10px\][^"]*">詳細: 原文<\/span><\/span>/)
    expect(html).toContain('<div class="space-y-1.5">')
    for (const c of ['--band', 'indent', 'text-sm', 'text-[16px]']) expect(html, c).not.toContain(c)
  })
  it('band: 警告の「詳細:」の行は13pxの小さな行（FailureLines を通す）で、本文の頭にそろう', () => {
    const html = box('band', ['⚠️ 注意\n詳細: 原文'])
    expect(html).toContain('<span class="block indent-0 mt-0.5 text-[13px] leading-snug opacity-80 break-all select-text">詳細: 原文</span>')
  })
})

describe('TeardownResultView band: 本文・一言に色を付けない（案A。色は線と見出し・アイコンだけ）', () => {
  const base = toTeardownView('sakura-apprun', { ok: true, appDeleted: true, executed: ['アプリを削除しました'] } as any)
  const failedRemaining = { ...base, ok: false, state: 'failed', message: 'x', remaining: [{ label: '保存場所「s」', billing: true, kind: 'storage' }] } as any
  const stopped = { ...base, ok: false, state: 'inProgress', message: 'm', inProgress: [{ label: 'アプリ', billing: false, kind: 'service' }] } as any
  const rend = (v: any, look: 'box' | 'band', notes: any[] = []) => renderToStaticMarkup(createElement(TeardownResultView, {
    view: v, notes, words: sharedTeardownSpec.words, retryHint: 'x', serviceConsoleUrl: '', storageConsoleUrl: '', look,
  }))
  // 文を含む <p> の class を取り出す
  const classOfP = (html: string, text: string) => new RegExp(`<p class="([^"]*)">[^<]*${text}`).exec(html)?.[1] ?? ''
  it('残った（remaining）の文は、box では赤の太字・band では ink の太字', () => {
    expect(classOfP(rend(failedRemaining, 'box'), '残っている')).toContain('text-brand-red')
    const c = classOfP(rend(failedRemaining, 'band'), '残っている')
    expect(c).toContain('font-semibold text-ink')
    expect(c).not.toContain('text-brand-')
  })
  it('途中（inProgress）の文は、box では黄の太字・band では ink の太字', () => {
    expect(classOfP(rend(stopped, 'box'), 'しばらくして')).toContain('text-brand-yellow')
    const c = classOfP(rend(stopped, 'band'), 'しばらくして')
    expect(c).toContain('font-semibold text-ink')
    expect(c).not.toContain('text-brand-')
  })
  it('開き直した知らせの一言（成功・途中・失敗）は、box では色付き・band では ink-secondary', () => {
    const mk = (call: string, i: number) => ({ startedAt: String(i), headline: 'h', call, message: 'm', warnings: [] as string[] })
    const notes = [mk('done', 1), mk('inProgress', 2), mk('failed', 3), mk('done', 4)]
    const box = rend(base, 'box', notes)
    expect(classOfP(box, '成功しました。')).toContain('text-brand-green')
    expect(classOfP(box, '失敗しました。')).toContain('text-brand-red')
    const band = rend(base, 'band', notes)
    for (const t of ['成功しました。', '途中です。', '失敗しました。']) {
      expect(classOfP(band, t)).toContain('text-ink-secondary')
      expect(classOfP(band, t)).not.toContain('text-brand-')
    }
  })
})

describe('isRowListed', () => {
  const groups = [{ target: 'sakura-apprun', label: 'x', entries: [{ dir: '/a', target: 'sakura-apprun' }] }] as any
  it('同じ dir・target の行があるときだけ真', () => {
    expect(isRowListed(groups, { dir: '/a', target: 'sakura-apprun' })).toBe(true)
    expect(isRowListed(groups, { dir: '/b', target: 'sakura-apprun' })).toBe(false)
    expect(isRowListed(groups, { dir: '/a', target: 'hanamii' })).toBe(false)
    expect(isRowListed(null, { dir: '/a', target: 'sakura-apprun' })).toBe(false)
  })
})
