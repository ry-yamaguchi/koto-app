// useConfirmChoices.tsx — 選択（チェック）つきの確認を出すフック（段階2・2b-1。設計書 docs/teardown-unify-plan.md の 10.7.7 (1)）。
//
// useConfirm.tsx の戻り値の形は変えない（12か所が使っており、tests/confirmModalWiring.test.ts が固定している）。
// ConfirmOptions（initialFocus を含む）はそちらで定義したものをそのまま使う。
// このフックは、選択の無い確認（confirm）と選択つきの確認（confirmWithChoices）の**両方**を、1つの ConfirmModal で出す。
// 破棄の流れ（teardown/useTeardownFlow.ts）は useConfirm の代わりにこれを使い、共用型の「コンテナレジストリも削除する」を聞く。
//
// ── 歯止め（掟10）────────────────────────────────────────────────────────────
// 「どのボタンが押されたか・チェックがどうなっているか → 答え」の判断は resolveConfirmWithChoices（純関数）に切り出し、
// tests/confirmChoices.test.ts が固定する（このプロジェクトの vitest は DOM を持たず、押す操作を試せないため。useConfirm の resolveConfirm と同じ作り）。
//   ・キャンセル（cancel）は { confirmed: false, choices: {} }。押さなくても true にならない
//   ・値が無い（undefined＝触っていない）ときだけ defaultChecked。boolean ならそのまま。**ほかの値（'yes'・1・null など）は false**
//     （不明な値を defaultChecked に倒すと、Koto が作ったレジストリ〔defaultChecked が true〕を「消す」にしてしまう）
// 使う React の機能は useState・useCallback だけ（tests/teardownCommonWiring.test.ts の決まり）。

import { useCallback, useState } from 'react'
import ConfirmModal, { type ConfirmChoice } from './components/ConfirmModal'
import { resolveConfirm, type ConfirmOptions } from './useConfirm'
import { createConfirmSlot, type ShownConfirm } from './confirmSlot'

export type { ConfirmChoice }
export type ConfirmWithChoicesOptions = ConfirmOptions & { choices: ConfirmChoice[] }
export type ConfirmWithChoicesAnswer = { confirmed: boolean; choices: Record<string, boolean> }

/** 1つの選択の、いまの値。値が無い（触っていない）ときだけ既定。boolean 以外の値は false（不明な値を「入れる」に倒さない）。 */
export function choiceValueOf(choice: Pick<ConfirmChoice, 'id' | 'defaultChecked'>, values: Record<string, unknown>): boolean {
  const v = Object.prototype.hasOwnProperty.call(values, choice.id) ? values[choice.id] : undefined
  return v === undefined ? choice.defaultChecked === true : v === true
}

/**
 * 押したボタンとチェックの状態から答えを作る（純関数・DOM/React に依存しない）。
 * 流れ（teardown/flow.ts）は、更にこの値を `=== true` のものだけ true にして invoke へ渡す（同じ規則の二重の守り）。
 */
export function resolveConfirmWithChoices(
  choice: 'confirm' | 'cancel',
  choices: ConfirmChoice[],
  values: Record<string, unknown>,
): ConfirmWithChoicesAnswer {
  if (choice !== 'confirm') return { confirmed: false, choices: {} }
  const out: Record<string, boolean> = {}
  for (const c of choices) out[c.id] = choiceValueOf(c, values)
  return { confirmed: true, choices: out }
}

type Pending = { opts: ConfirmOptions; choices: ConfirmChoice[] }

/**
 * 1つの ConfirmModal で、選択の無い確認（confirm）と選択つきの確認（confirmWithChoices）の両方を出す。
 * 確認は1つ出す。出ている間に次が来たら、前を「キャンセル」で答えて替える（confirmSlot.ts・P-251）。
 * チェックの値は確認の番号に結ぶ。替わったあとの古いチェックは、次の確認に入らない。
 */
export function useConfirmChoices() {
  const [shown, setShown] = useState<ShownConfirm<Pending> | null>(null)
  const [slot] = useState(() => createConfirmSlot<Pending, Record<string, boolean>>(setShown))
  const [checks, setChecks] = useState<{ id: number; values: Record<string, boolean> } | null>(null)
  // 答えるときに読む最新の値（描画で閉じ込めた値でなく、いまの値を渡す。useRef の代わりの可変の入れ物）
  const [latest] = useState(() => ({ id: 0, values: {} as Record<string, boolean> }))
  const pending = shown?.options ?? null
  // 画面に出す値・答えに渡す値は、出ている確認の番号と同じときだけ使う（違えば既定のチェックから）
  const currentValues = (): Record<string, boolean> => (shown && checks && checks.id === shown.id ? checks.values : {})

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    return slot.ask({ opts, choices: [] }).then(a => resolveConfirm(a.choice))
  }, [slot])

  const confirmWithChoices = useCallback((opts: ConfirmWithChoicesOptions): Promise<ConfirmWithChoicesAnswer> => {
    const { choices, ...rest } = opts
    return slot.ask({ opts: rest, choices }).then(a => resolveConfirmWithChoices(a.choice, choices, a.extra ?? {}))
  }, [slot])

  const toggle = useCallback((cid: string, checked: boolean) => {
    const cur = slot.current()
    if (!cur) return
    latest.values = { ...(latest.id === cur.id ? latest.values : {}), [cid]: checked }
    latest.id = cur.id
    const values = latest.values
    setChecks(prev => ({ id: cur.id, values: { ...(prev && prev.id === cur.id ? prev.values : {}), ...values } }))
  }, [slot, latest])

  const finish = (id: number, choice: 'confirm' | 'cancel'): void => {
    const values = latest.id === id ? latest.values : {}
    if (slot.answer(id, choice, choice === 'confirm' ? values : undefined)) {
      latest.id = 0
      latest.values = {}
      setChecks(null)
    }
  }

  const element = (
    <ConfirmModal
      key={shown ? `confirm-${shown.id}` : 'confirm-none'}
      open={pending !== null}
      title={pending?.opts.title ?? ''}
      body={pending?.opts.body ?? ''}
      confirmLabel={pending?.opts.confirmLabel}
      cancelLabel={pending?.opts.cancelLabel}
      danger={pending?.opts.danger}
      target={pending?.opts.target}
      initialFocus={pending?.opts.initialFocus}
      choices={pending?.choices}
      choiceValues={pending ? Object.fromEntries(pending.choices.map(c => [c.id, choiceValueOf(c, currentValues())])) : undefined}
      onToggleChoice={(cid, checked) => { if (shown && slot.current()?.id === shown.id) toggle(cid, checked) }}
      onConfirm={() => { if (shown) finish(shown.id, 'confirm') }}
      onCancel={() => { if (shown) finish(shown.id, 'cancel') }}
    />
  )

  return { confirm, confirmWithChoices, element }
}
