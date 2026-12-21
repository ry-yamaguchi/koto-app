import { describe, it, expect, beforeEach, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

// 偽の React: フックを呼び出し順の置き場で動かす。useSyncExternalStore は購読の引数を記録して答えを返す
const rt = vi.hoisted(() => ({ slots: [] as any[], i: 0, subs: [] as unknown[] }))
vi.mock('react', async () => {
  const actual = await vi.importActual<any>('react')
  const useRef = (init: unknown) => { const s = (rt.slots[rt.i] ??= { current: init }); rt.i++; return s }
  const useState = (init: unknown) => {
    const idx = rt.i++
    const s = (rt.slots[idx] ??= { v: typeof init === 'function' ? (init as () => unknown)() : init })
    return [s.v, (n: unknown) => { s.v = typeof n === 'function' ? (n as (p: unknown) => unknown)(s.v) : n }]
  }
  const useCallback = (fn: unknown) => { rt.i++; return fn }
  const useEffect = () => { rt.i++ }
  const useSyncExternalStore = (sub: unknown, snap: () => unknown) => { rt.i++; rt.subs.push(sub); return snap() }
  const hooks = { useRef, useState, useCallback, useEffect, useSyncExternalStore }
  return { ...actual, ...hooks, default: { ...(actual.default ?? actual), ...hooks } }
})

import { useComposerDraft } from '../src/renderer/hooks/useComposerDraft'
import {
  EMPTY_DRAFT, chatDraftKey, setDraftText, subscribeComposerDrafts, resetComposerDraftsForTest,
} from '../src/renderer/composerDrafts'

const readCode = (rel: string): string =>
  fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter(line => {
      const t = line.trim()
      return !t.startsWith('//') && !t.startsWith('*')
    })
    .join('\n')

const A = chatDraftKey('a')
const B = chatDraftKey('b')

beforeEach(() => { resetComposerDraftsForTest(); rt.subs.length = 0; rt.slots.length = 0; rt.i = 0 })

// 描画のたびに呼び出し順を頭へ戻す
const render = (key: string) => { rt.i = 0; return useComposerDraft(key) }

describe('useComposerDraft', () => {
  it('U1 切り替えた最初の描画から、切り替えた先の下書きが出る', () => {
    expect(render(A)).toBe(EMPTY_DRAFT)
    setDraftText(A, 'あ')
    expect(render(A).text).toBe('あ')
    expect(render(B)).toBe(EMPTY_DRAFT)
    expect(render(A).text).toBe('あ')
    expect(rt.subs.length).toBe(4)
    for (const s of rt.subs) expect(s).toBe(subscribeComposerDrafts)
  })
  it('U2 描画の中で読み、state に写さない', () => {
    const src = readCode('src/renderer/hooks/useComposerDraft.ts')
    expect(src.split('useSyncExternalStore(subscribeComposerDrafts, () => getDraft(key))').length - 1).toBe(1)
    expect(src).not.toContain('useState(')
    expect(src).not.toContain('useEffect(')
  })
})
