// ClampedField.tsx — 上限で切る入力欄（標準指示の名前・本文の6つの欄がすべてここを通る）。
// 変換中（IME）は欄の値を下書きにだけ持ち、保存も切りもしない。確定（compositionend）で、
// 下書きを clampEdit で切ってから1回だけ保存する。compositionend と onChange の前後はブラウザで違うので、
// どちらの順でも保存される値が同じになるようにしている。
// いつ保存するか・どう切るかの判断は fieldStep（純関数）に出してあり、部品は答えを当てはめるだけ。

import { useLayoutEffect, useRef, useState } from 'react'
import { clampEdit } from '../../shared/standardInstruction'

export type FieldState = { composing: boolean; draft: string | null }
export type FieldEvent =
  | { kind: 'compositionstart' }
  | { kind: 'change'; raw: string; isComposing: boolean }
  | { kind: 'compositionend'; raw: string }
export type FieldAnswer = { state: FieldState; save: string | null; caret: number | null }

/** 出来事を1つ受けて、次の状態・いま保存する値（null なら保存しない）・切ったときのカーソル位置を返す。 */
export function fieldStep(state: FieldState, ev: FieldEvent, saved: string, max: number): FieldAnswer {
  if (ev.kind === 'compositionstart') return { state: { composing: true, draft: state.draft }, save: null, caret: null }
  if (ev.kind === 'change') {
    if (state.composing || ev.isComposing) return { state: { composing: state.composing, draft: ev.raw }, save: null, caret: null }
    const r = clampEdit(saved, ev.raw, max)
    return { state: { composing: false, draft: null }, save: r.value, caret: r.caret }
  }
  const r = clampEdit(saved, ev.raw, max)
  return { state: { composing: false, draft: null }, save: r.value, caret: r.caret }
}

type Props = {
  as: 'input' | 'textarea'
  /** いまの保存値 */
  saved: string
  max: number
  onSave: (value: string) => void
  placeholder?: string
  'aria-label'?: string
  className?: string
  rows?: number
}

export default function ClampedField({ as, saved, max, onSave, ...rest }: Props) {
  const [draft, setDraft] = useState<string | null>(null)
  const [, setTick] = useState(0)
  const el = useRef<HTMLInputElement & HTMLTextAreaElement | null>(null)
  const stateRef = useRef<FieldState>({ composing: false, draft: null })
  const caretRef = useRef<number | null>(null)
  const savedRef = useRef(saved)
  savedRef.current = saved

  // 切ったあと、カーソルを差し込みの末尾へ戻す（値が飛んでカーソルが末尾へ行かないように）。
  useLayoutEffect(() => {
    if (caretRef.current === null) return
    const c = caretRef.current
    caretRef.current = null
    try { el.current?.setSelectionRange(c, c) } catch { /* 対応しない欄では何もしない */ }
  })

  function step(ev: FieldEvent) {
    const r = fieldStep(stateRef.current, ev, savedRef.current, max)
    stateRef.current = r.state
    setDraft(r.state.draft)
    if (r.save !== null && r.save !== savedRef.current) {
      savedRef.current = r.save
      onSave(r.save)
    }
    if (r.caret !== null) { caretRef.current = r.caret; setTick(t => t + 1) }
  }

  const common = {
    ref: el as never,
    value: draft ?? saved,
    onCompositionStart: () => {
      step({ kind: 'compositionstart' })
    },
    onCompositionEnd: (e: React.CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      step({ kind: 'compositionend', raw: e.currentTarget.value })
    },
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      step({ kind: 'change', raw: e.target.value, isComposing: (e.nativeEvent as InputEvent).isComposing === true })
    },
    ...rest,
  }
  return as === 'input' ? <input {...common} /> : <textarea {...common} />
}
