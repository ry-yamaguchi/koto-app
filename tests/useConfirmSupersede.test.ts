import { describe, it, expect, vi } from 'vitest'
import type { ReactElement } from 'react'

// 偽の React（tests/notifyQueue.test.ts と同じ作り）。useState と useCallback だけ差し替える。
const rt = vi.hoisted(() => ({ slots: [] as unknown[], i: 0, rerender: () => {} }))
vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>()
  return {
    ...real,
    useState: (init: unknown) => {
      const idx = rt.i++
      if (!(idx in rt.slots)) rt.slots[idx] = typeof init === 'function' ? (init as () => unknown)() : init
      const set = (v: unknown) => {
        const next = typeof v === 'function' ? (v as (p: unknown) => unknown)(rt.slots[idx]) : v
        if (Object.is(next, rt.slots[idx])) return
        rt.slots[idx] = next
        rt.rerender()
      }
      return [rt.slots[idx], set]
    },
    useCallback: (fn: unknown) => fn,
  }
})

import { useConfirm, isSameQuestion, type ConfirmOptions } from '../src/renderer/useConfirm'
import { useConfirmChoices } from '../src/renderer/useConfirmChoices'
import ConfirmModal from '../src/renderer/components/ConfirmModal'
import { leaveUnsavedNotice, quitBlockedNotice } from '../src/renderer/editorSyncBand'
import { switchProjectDir } from '../src/renderer/projectSwitch'
import { runGuardedMigrate } from '../src/renderer/migrateGuard'
import { readFileSync } from 'node:fs'

const tick = () => new Promise(r => setTimeout(r, 0))
const A = { title: 'A', body: 'a' }
const B = { title: 'B', body: 'b' }
const unsaved = [{ name: 'memo.md' }]

function mountConfirm() {
  rt.slots = []
  let latest!: ReturnType<typeof useConfirm>
  const render = () => { rt.i = 0; latest = useConfirm() }
  rt.rerender = render
  render()
  return {
    get h() { return latest },
    get modal() { return ((latest.element as ReactElement<any>).props.children as ReactElement<any>[])[0] },
    get notify() { return ((latest.element as ReactElement<any>).props.children as ReactElement<any>[])[1] },
    rerender: render,
  }
}
function mountChoices() {
  rt.slots = []
  let latest!: ReturnType<typeof useConfirmChoices>
  const render = () => { rt.i = 0; latest = useConfirmChoices() }
  rt.rerender = render
  render()
  return { get h() { return latest }, get modal() { return latest.element as ReactElement<any> } }
}
const track = <T,>(p: Promise<T>) => { const b: { done: boolean; value?: T } = { done: false }; p.then(v => { b.done = true; b.value = v }); return b }

function findAll(node: unknown, pred: (n: ReactElement & { props: any }) => boolean, out: Array<ReactElement & { props: any }> = []): Array<ReactElement & { props: any }> {
  if (Array.isArray(node)) { for (const c of node) findAll(c, pred, out); return out }
  if (!node || typeof node !== 'object') return out
  const el = node as ReactElement & { props: any }
  if (el.props === undefined) return out
  if (pred(el)) out.push(el)
  findAll(el.props.children, pred, out)
  return out
}
const textOf = (node: unknown): string => {
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (node && typeof node === 'object' && (node as any).props) return textOf((node as any).props.children)
  return ''
}
const rendered = (el: ReactElement<any>) => ConfirmModal(el.props) as ReactElement
const marked = (el: ReactElement<any>) => findAll(rendered(el), n => n.type === 'button' && n.props['data-autofocus'] === true).map(textOf)
const buttons = (el: ReactElement<any>) => findAll(rendered(el), n => n.type === 'button').map(textOf)

describe('useConfirm: 答えないまま次の確認が来たら、前はキャンセルで解決する（P-251）', () => {
  it('★★★ U1 confirm(A) のあと confirm(B) で、A は false で解決する', async () => {
    const m = mountConfirm()
    const a = track(m.h.confirm(A))
    const b = track(m.h.confirm(B))
    await tick()
    expect(a.value).toBe(false)
    expect(b.done).toBe(false)
    expect(m.modal.props.title).toBe('B')
  })

  it('★★★ U2 替わったあと、A のときの要素の onConfirm・onCancel は何もしない。B の要素の onConfirm で B は true', async () => {
    const m = mountConfirm()
    m.h.confirm(A)
    const oldEl = m.modal
    const b = track(m.h.confirm(B))
    oldEl.props.onConfirm()
    oldEl.props.onCancel()
    await tick()
    expect(b.done).toBe(false)
    expect(m.modal.props).toMatchObject({ open: true, title: 'B' })
    m.modal.props.onConfirm()
    await tick()
    expect(b.value).toBe(true)
    expect(m.modal.props.open).toBe(false)
  })

  it('★★★ U3 ConfirmModal の key は確認ごとに違い、同じ確認の描き直しでは同じ', async () => {
    const m = mountConfirm()
    m.h.confirm(A)
    const ka = m.modal.key
    m.rerender()
    expect(m.modal.key).toBe(ka)
    m.h.confirm(B)
    const kb = m.modal.key
    expect(kb).not.toBe(ka)
    m.modal.props.onConfirm()
    await tick()
    m.h.confirm(A)
    expect(m.modal.key).not.toBe(kb)
    expect(m.modal.key).not.toBe(ka)
  })

  it('★★★ U4 知らせ → 赤い確認: 知らせは false。出ているのは赤い確認で、最初のフォーカスは「キャンセル」だけ。key も変わる', async () => {
    const m = mountConfirm()
    const q = track(m.h.confirm(quitBlockedNotice(unsaved, 'quit')))
    const kq = m.modal.key
    expect(marked(m.modal)).toEqual(['ファイルを見る'])
    m.h.confirm(leaveUnsavedNotice(unsaved, 'switch'))
    await tick()
    expect(q.value).toBe(false)
    expect(m.modal.props.danger).toBe(true)
    expect(m.modal.key).not.toBe(kq)
    expect(marked(m.modal)).toEqual(['キャンセル'])
  })

  it('★★★ U5 本物の switchProjectDir: 切り替えの確認が替わると、切り替えない（closeScreens・setDir は0回）', async () => {
    const m = mountConfirm()
    const calls = { close: 0, set: 0 }
    const sw = switchProjectDir('/p1', '/p2', {
      leave: () => m.h.confirm(leaveUnsavedNotice(unsaved, 'switch')),
      closeScreens: () => { calls.close++ },
      setDir: () => { calls.set++ },
    })
    m.h.confirm(quitBlockedNotice(unsaved, 'close'))
    expect(await sw).toBe(false)
    expect(calls).toEqual({ close: 0, set: 0 })
  })

  it('★★ U6 QR3 の道: 終了の知らせは false を受け、出ているのは「ウィンドウを閉じませんでした」。ボタンは「キャンセル」「ファイルを見る」', async () => {
    const m = mountConfirm()
    const seen: boolean[] = []
    void m.h.confirm(quitBlockedNotice(unsaved, 'quit')).then(show => { seen.push(show) })
    void m.h.confirm(quitBlockedNotice(unsaved, 'close')).then(show => { seen.push(show) })
    await tick()
    expect(seen).toEqual([false])
    expect(m.modal.props.title).toBe('ウィンドウを閉じませんでした')
    expect(buttons(m.modal)).toEqual(['キャンセル', 'ファイルを見る'])
  })

  it('★★ U7 本物の runGuardedMigrate: beforeMove の確認が替わると { cancelled: true }。migrate は0回', async () => {
    const m = mountConfirm()
    let migrated = 0
    const r = runGuardedMigrate({
      beforeMove: () => m.h.confirm(leaveUnsavedNotice(unsaved, 'organize')),
      migrate: async () => { migrated++; return { ok: true, moved: [], restored: false } },
      afterMoved: () => {},
    })
    m.h.confirm(quitBlockedNotice(unsaved, 'close'))
    expect(await r).toEqual({ cancelled: true })
    expect(migrated).toBe(0)
  })

  it('★★ U8 notify は巻き込まれない: 通知が出ている間に confirm を差し替えても、通知はそのまま出て OK で解決する', async () => {
    const m = mountConfirm()
    const n = track(m.h.notify({ title: 'N', body: 'n' }))
    m.h.confirm(A)
    m.h.confirm(B)
    expect(m.notify.props).toMatchObject({ open: true, title: 'N' })
    expect(n.done).toBe(false)
    m.notify.props.onClose()
    await tick()
    expect(n.done).toBe(true)
  })

  const CONSENT: ConfirmOptions = { title: 'C', body: 'c', confirmLabel: '同意して使う', danger: false, initialFocus: 'cancel', sameQuestion: 'claude-consent' }

  it('★★★ U9 Claude の同意: 同じ問いは1つだけ出て、実行で両方 true・キャンセルで両方 false', async () => {
    const m = mountConfirm()
    const a = track(m.h.confirm({ ...CONSENT }))
    const k = m.modal.key
    const b = track(m.h.confirm({ ...CONSENT }))
    expect(m.modal.key).toBe(k)
    m.modal.props.onConfirm()
    await tick()
    expect([a.value, b.value]).toEqual([true, true])
    const c = track(m.h.confirm({ ...CONSENT }))
    const d = track(m.h.confirm({ ...CONSENT }))
    m.modal.props.onCancel()
    await tick()
    expect([c.value, d.value]).toEqual([false, false])
  })

  it('★★★ U9 合わせないもの: 題・本文・ボタン・note・danger・最初のフォーカスが違う・片方に印が無い', async () => {
    expect(isSameQuestion(CONSENT, { ...CONSENT })).toBe(true)
    expect(isSameQuestion(CONSENT, { ...CONSENT, body: 'x' })).toBe(false)
    expect(isSameQuestion(CONSENT, { ...CONSENT, sameQuestion: undefined })).toBe(false)
    expect(isSameQuestion({ ...CONSENT, sameQuestion: undefined }, { ...CONSENT, sameQuestion: undefined })).toBe(false)
    expect(isSameQuestion({ ...CONSENT, sameQuestion: '' }, { ...CONSENT, sameQuestion: '' })).toBe(false)
    expect(isSameQuestion(CONSENT, { ...CONSENT, danger: true })).toBe(false)
    expect(isSameQuestion(CONSENT, { ...CONSENT, initialFocus: undefined })).toBe(false)
    expect(isSameQuestion(CONSENT, { ...CONSENT, target: { label: 'l', name: 'n' } as any })).toBe(false)
    expect(isSameQuestion(CONSENT, { ...CONSENT, title: 'x' })).toBe(false)
    for (const k of ['confirmLabel', 'cancelLabel'] as const) expect(isSameQuestion(CONSENT, { ...CONSENT, [k]: 'x' })).toBe(false)
    const withNote = { ...CONSENT, target: { label: 'l', name: 'n', note: 'p' } as any }
    expect(isSameQuestion(withNote, { ...withNote })).toBe(true)
    expect(isSameQuestion(withNote, { ...CONSENT, target: { label: 'l', name: 'n', note: 'q' } as any })).toBe(false)
    const m = mountConfirm()
    const a = track(m.h.confirm({ ...CONSENT }))
    const b = track(m.h.confirm({ ...CONSENT, body: 'c2' }))
    await tick()
    expect(a.value).toBe(false)
    expect(b.done).toBe(false)
    const c = track(m.h.confirm({ ...CONSENT, body: 'c2', sameQuestion: undefined }))
    await tick()
    expect(b.value).toBe(false)
    expect(c.done).toBe(false)
  })
})

describe('useConfirmChoices: 双子も同じ規則（P-251）', () => {
  const CH = [{ id: 'reg', label: '消す', defaultChecked: false }] as any

  it('★★★ U10 confirmWithChoices(A) → confirm(B): A は { confirmed: false, choices: {} }。A のチェックは B に出ず、古い要素は何もしない。key も変わる', async () => {
    const m = mountChoices()
    const a = track(m.h.confirmWithChoices({ ...A, choices: CH }))
    const oldEl = m.modal
    const ka = oldEl.key
    oldEl.props.onToggleChoice('reg', true)
    expect(m.modal.props.choiceValues).toEqual({ reg: true })
    const b = track(m.h.confirm(B))
    await tick()
    expect(a.value).toEqual({ confirmed: false, choices: {} })
    expect(m.modal.key).not.toBe(ka)
    expect(m.modal.props.title).toBe('B')
    expect(m.modal.props.choiceValues).toEqual({})
    // 古い要素のトグル・答えは次の確認に何もしない
    oldEl.props.onToggleChoice('reg', true)
    oldEl.props.onConfirm()
    oldEl.props.onCancel()
    await tick()
    expect(b.done).toBe(false)
    expect(m.modal.props.open).toBe(true)
    m.modal.props.onConfirm()
    await tick()
    expect(b.value).toBe(true)
  })

  it('★★★ U10 古い要素の onToggleChoice は、次の選択つき確認の値を変えない', async () => {
    const m = mountChoices()
    m.h.confirmWithChoices({ ...A, choices: CH })
    const oldEl = m.modal
    const b = track(m.h.confirmWithChoices({ ...B, choices: CH }))
    oldEl.props.onToggleChoice('reg', true)
    expect(m.modal.props.choiceValues).toEqual({ reg: false })
    m.modal.props.onConfirm()
    await tick()
    expect(b.value).toEqual({ confirmed: true, choices: { reg: false } })
  })

  it('★★★ U10 替わった確認で別の欄だけ動かしても、前の確認で入れた欄は既定のまま（表示も答えも）', async () => {
    const CH2 = [{ id: 'reg', label: '消す', defaultChecked: false }, { id: 'img', label: '画像も', defaultChecked: false }] as any
    const m = mountChoices()
    m.h.confirmWithChoices({ ...A, choices: CH2 })
    m.modal.props.onToggleChoice('reg', true)
    const b = track(m.h.confirmWithChoices({ ...B, choices: CH2 }))
    m.modal.props.onToggleChoice('img', true)
    expect(m.modal.props.choiceValues).toEqual({ reg: false, img: true })
    m.modal.props.onConfirm()
    await tick()
    expect(b.value).toEqual({ confirmed: true, choices: { reg: false, img: true } })
  })

  it('★★★ U10 チェックは次の選択つき確認へ持ち越されない（番号が違えば既定から）', async () => {
    const m = mountChoices()
    m.h.confirmWithChoices({ ...A, choices: CH })
    m.modal.props.onToggleChoice('reg', true)
    const b = track(m.h.confirmWithChoices({ ...B, choices: CH }))
    expect(m.modal.props.choiceValues).toEqual({ reg: false })
    m.modal.props.onConfirm()
    await tick()
    expect(b.value).toEqual({ confirmed: true, choices: { reg: false } })
  })
})

describe('配線', () => {
  it('★ U11 useAiChat.ts の Claude の同意に sameQuestion がある（前後ごと）', () => {
    const src = readFileSync(new URL('../src/renderer/hooks/useAiChat.ts', import.meta.url), 'utf8')
    expect(src).toContain("body: claudeConsentBody(isClaudeConsentReconfirm(), !!apiKey),\n            sameQuestion: 'claude-consent',\n            confirmLabel: '同意して使う',")
  })
})
