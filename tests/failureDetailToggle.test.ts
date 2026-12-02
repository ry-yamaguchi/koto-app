import { describe, it, expect, vi, beforeAll } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import FailureLines, { FAILURE_DETAIL_CLASS } from '../src/renderer/components/FailureLines'
import { RT, reactModule, jsxRuntimeModule, jsxDevRuntimeModule } from './appRunPanelRt'

// 失敗の文の「詳細: <原文>」は、文のあとの「詳細を表示」を押すと開く（2026-12-01 作者決定）。
// 原文は捨てない: 閉じていても DOM にあり（hidden）、📋 コピーには今までどおり入る。
// 前半は描いた HTML（静的）、中盤は偽の React（tests/appRunPanelRt.ts）で押して開閉を、後半は src/renderer のソースを見る。

const SENTENCE = 'インターネットに接続できませんでした。'
const DETAIL = 'getaddrinfo ENOTFOUND api.ai.sakura.ad.jp'
const shown = `${SENTENCE}\n詳細: ${DETAIL}`

const html = (text: string, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(React.createElement(FailureLines, { text, ...props }))

describe('詳細が無い文は、今までと同じ HTML', () => {
  it('文のまま。ボタンも詳細の span も出ない', () => {
    expect(html('権限がありません')).toBe('権限がありません')
    expect(html('')).toBe('')
  })
  it('「詳細:」が空の文も詳細とみなさない（ボタンを出さない）', () => {
    const h = html('失敗しました\n詳細: ')
    expect(h).not.toContain('data-failure-detail')
    expect(h).not.toContain('<button')
  })
})

describe('詳細がある文は、閉じた状態で出る', () => {
  const h = html(shown)
  it('文 → 「詳細を表示」のボタン → hidden の詳細、の順', () => {
    const iSentence = h.indexOf(SENTENCE)
    const iButton = h.indexOf('<button')
    const iDetail = h.indexOf('data-failure-detail="true">')
    expect(iSentence).toBe(0)
    expect(iButton).toBeGreaterThan(iSentence)
    expect(iDetail).toBeGreaterThan(iButton)
  })
  it('ボタンは type=button・data-failure-detail-toggle・aria-expanded=false・名前は「詳細を表示」', () => {
    expect(h).toContain('type="button"')
    expect(h).toContain('data-failure-detail-toggle')
    expect(h).toContain('aria-expanded="false"')
    expect(h).toContain('>詳細を表示</button>')
    expect(h).toContain('ml-1 font-normal underline underline-offset-2 opacity-80 hover:opacity-100')
  })
  it('詳細は hidden な外側の span の中。外側に display の class は付かない。内側の class は今のまま', () => {
    expect(h).toContain('<span hidden="" data-failure-detail="true">')
    expect(h).toContain(`<span class="${FAILURE_DETAIL_CLASS}">詳細: ${DETAIL}</span></span>`)
    expect(FAILURE_DETAIL_CLASS).toBe('block mt-0.5 text-[10px] leading-snug opacity-80 break-all select-text')
    // 外側の span（hidden の要素）には class 属性が無い
    const outer = /<span hidden="" data-failure-detail="true">/.exec(h)
    expect(outer).not.toBeNull()
    expect(outer![0]).not.toContain('class')
  })
  it('原文は閉じていても DOM に残る（捨てない）', () => {
    expect(h).toContain(`詳細: ${DETAIL}`)
  })
  it('detailClassName を渡すと内側の class だけが替わる', () => {
    const big = html(shown, { detailClassName: 'block text-[13px]' })
    expect(big).toContain('<span class="block text-[13px]">詳細: ')
    expect(big).toContain('<span hidden="" data-failure-detail="true">')
  })
  it('文字の大きさは親から引き継ぐ（ボタンに text-[…] の class を付けない）', () => {
    const btn = /<button[^>]*>/.exec(h)![0]
    expect(btn).not.toMatch(/text-\[|text-xs|text-sm/)
  })
})

describe('押すと開き、もう一度押すと閉じる（偽の React で実際に押す）', () => {
  let FL: (p: any) => any
  beforeAll(async () => {
    vi.resetModules()
    vi.doMock('react', () => reactModule())
    vi.doMock('react/jsx-runtime', () => jsxRuntimeModule())
    vi.doMock('react/jsx-dev-runtime', () => jsxDevRuntimeModule())
    FL = (await import('../src/renderer/components/FailureLines')).default as unknown as (p: any) => any
  })
  const flush = () => new Promise<void>(r => setTimeout(r, 0))
  const view = (inst: { tree: any }) => RT.expand(inst.tree)
  const toggle = (v: any) => RT.findAll(v, n => n.type === 'button' && n.props['data-failure-detail-toggle'] !== undefined)[0]
  const detailWrap = (v: any) => RT.findAll(v, n => n.type === 'span' && n.props['data-failure-detail'] !== undefined)[0]
  const click = (v: any, stop = vi.fn()) => { toggle(v).props.onClick({ stopPropagation: stop }); return stop }

  it('閉じた状態 → 押す → 開く → もう一度押す → 閉じる', async () => {
    const inst = RT.mount(FL, { text: shown })
    let v = view(inst)
    expect(RT.textOf(toggle(v))).toBe('詳細を表示')
    expect(toggle(v).props['aria-expanded']).toBe(false)
    expect(detailWrap(v).props.hidden).toBe(true)

    click(v)
    await flush()
    v = view(inst)
    expect(RT.textOf(toggle(v))).toBe('詳細を隠す')
    expect(toggle(v).props['aria-expanded']).toBe(true)
    expect(detailWrap(v).props.hidden).toBe(false)
    expect(RT.textOf(detailWrap(v))).toBe(`詳細: ${DETAIL}`)

    click(v)
    await flush()
    v = view(inst)
    expect(RT.textOf(toggle(v))).toBe('詳細を表示')
    expect(detailWrap(v).props.hidden).toBe(true)
    // 閉じても原文は DOM にある
    expect(RT.textOf(detailWrap(v))).toBe(`詳細: ${DETAIL}`)
  })

  it('押した出来事は親へ伝わらない（stopPropagation が呼ばれる）', () => {
    const inst = RT.mount(FL, { text: shown })
    const stop = click(view(inst))
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('text が変わると閉じた状態へ戻る（開いた状態は持ち越さない）', async () => {
    const inst = RT.mount(FL, { text: shown })
    click(view(inst))
    await flush()
    expect(detailWrap(view(inst)).props.hidden).toBe(false)

    RT.setProps(inst, { text: `別の失敗です。\n詳細: ECONNRESET` })
    await flush()
    const v = view(inst)
    expect(detailWrap(v).props.hidden).toBe(true)
    expect(toggle(v).props['aria-expanded']).toBe(false)
    expect(RT.textOf(toggle(v))).toBe('詳細を表示')
    expect(RT.textOf(detailWrap(v))).toBe('詳細: ECONNRESET')
  })

  it('同じ text で描き直しても、開いたまま', async () => {
    const inst = RT.mount(FL, { text: shown })
    click(view(inst))
    await flush()
    RT.setProps(inst, { text: shown })
    await flush()
    expect(detailWrap(view(inst)).props.hidden).toBe(false)
  })
})

describe('src/renderer: 「詳細: 」を FailureLines を通さずに描く所が無い', () => {
  const root = path.join(__dirname, '..', 'src', 'renderer')
  const walk = (d: string, out: string[] = []): string[] => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p, out)
      else if (/\.tsx?$/.test(e.name)) out.push(p)
    }
    return out
  }
  const stripComments = (s: string) => s
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  const rel = (p: string) => path.relative(path.join(__dirname, '..'), p)

  // 「詳細: 」や FAILURE_DETAIL_LABEL を自分で書いてよい所。理由つき（ここに足すときは、画面の失敗の文でないと言える理由を書く）。
  const EXCEPTIONS: Record<string, string> = {
    'src/renderer/components/FailureLines.tsx': '描き口そのもの（押すと開く）',
    'src/renderer/components/ConnectionChecklist.tsx': '📋 コピーの元の文を作るだけ（failedRowsText）。画面には FailureLines で描く',
    'src/renderer/components/AppRunPanel.tsx': '失敗ではない。標準のビルド方式を畳んだ1行の見出し「詳細: ビルド方式（標準）」',
  }
  const files = walk(root).map(f => ({ f: rel(f), code: stripComments(fs.readFileSync(f, 'utf-8')) }))

  it('「詳細: 」の文字列・FAILURE_DETAIL_LABEL を書くのは、理由つきの例外だけ', () => {
    const hits = files
      .filter(x => x.code.includes('詳細: ') || x.code.includes('FAILURE_DETAIL_LABEL'))
      .map(x => x.f)
      .sort()
    expect(hits).toEqual(Object.keys(EXCEPTIONS).sort())
  })

  it('FAILURE_DETAIL_CLASS の span を FailureLines の外で組まない（className={FAILURE_DETAIL_CLASS…}）', () => {
    const bad = files.filter(x => x.f !== 'src/renderer/components/FailureLines.tsx' && /className=\{FAILURE_DETAIL_CLASS/.test(x.code)).map(x => x.f)
    expect(bad).toEqual([])
  })

  it('splitFailureDetail の結果を、画面の部品が自分で描かない（FailureLines・ConnectionChecklist のコピー文・判定だけの所を除く）', () => {
    // splitFailureDetail を呼ぶ tsx は、文と詳細を自前で描き分けるおそれがある。呼ぶ所を書き下して、増えたら気づく。
    const users = files.filter(x => x.f.endsWith('.tsx') && x.code.includes('splitFailureDetail(')).map(x => x.f).sort()
    expect(users).toEqual([
      'src/renderer/components/AppRunPanel.tsx', // isNameConflictError(…text) の判定だけ
      'src/renderer/components/ConnectionChecklist.tsx', // コピーの文
      'src/renderer/components/FailureLines.tsx',
      'src/renderer/components/GithubSaveModal.tsx', // isNameConflictError(…text) の判定だけ
      'src/renderer/components/HistoryModal.tsx', // 文を組み直して FailureLines へ渡す（KnowledgeCollectorTab は map(splitFailureDetail) で、この形に当たらない）
      'src/renderer/components/VpsPanel.tsx', // ホスト鍵の食い違い: 固定の文に、原文の詳細だけを移して FailureLines へ渡す
    ])
  })

  it('FailureLines を button・a・label・summary の中で描かない（ボタンの入れ子になる）', () => {
    // 同じ行の中で <button …>…<FailureLines の形（同じ行に収まる直書き）を禁じる。入れ子の全探索は実装時に AST で確かめた。
    const bad = files.filter(x => /<(button|a|label|summary)\b[^>]*>[^\n]*<FailureLines\b/.test(x.code)).map(x => x.f)
    expect(bad).toEqual([])
  })
})
