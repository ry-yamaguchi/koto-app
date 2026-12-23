// useConfirm.tsx — window.confirm の代わりに ConfirmModal（Koto 様式）を出し、
// Promise<boolean> として答えを返す小さなフック（判断9・2026-09-11）。
//
// 使い方:
//   const { confirm, element } = useConfirm()
//   const ok = await confirm({ title: '…', body: '…', danger: true })
//   if (!ok) return
//   ...実行...
// `element` を呼び出し元コンポーネントの JSX に置くと、confirm() を呼んだときだけ
// ConfirmModal が現れる（open は内部状態で管理する）。
//
// ── 歯止めのロジックには触れない（掟10・2026-09-11 仕様）─────────────────────
// RollbackSection.tsx の runSwitch・AppRunDedicatedPanel.tsx の runCreate・
// main 側の performRollback は、いずれも「confirm が false を返したら実行しない」という
// 歯止めを**同期的な boolean を返す confirm 関数**への注入として持っている
// （2026-09-08〜09 の事故を受けた設計）。ここを非同期（Promise<boolean>）に書き換えると、
// 歯止め側の呼び出し形まで変える必要が出て、固定済みのテスト（tests/rollbackSwitch.test.ts・
// tests/apprunDedicatedActions.test.ts・tests/rollback.test.ts）の対象そのものを触ることになる。
// そこで呼び出し元（RollbackSection 等）は、**先に `await confirm(...)` でユーザーの答えを
// 得てから**、その確定済みの boolean をそのまま返すだけの同期関数（`() => ok`）を
// 各 runXxx の deps.confirm に渡す。runXxx 自身は「confirm は同期で boolean を返す」という
// 前提のまま、一切変更しない。
//
// ── RTL が無いためのテスト方針（掟10・完了条件の変異試験(c)）─────────────────────
// このプロジェクトの vitest は environment: 'node'（jsdom 無し）で、React の実描画・
// クリックを伴うテストが書けない。「ConfirmModal の onConfirm を押さなくても resolve(true)
// してしまう」というありがちな変異（例: onCancel のハンドラを誤って onConfirm と同じ処理に
// 結線する）を検知できるよう、判断そのもの（どちらのボタンが押されたかを boolean へ変換する
// だけの部分）を `resolveConfirm` という純関数に切り出す。tests/useConfirm.test.ts が
// 'confirm' → true・'cancel' → false を固定する。

import { useCallback, useState } from 'react'
import ConfirmModal, { type ConfirmInitialFocus, type ConfirmTargetInfo } from './components/ConfirmModal'
import NotifyModal from './components/NotifyModal'
import { createNotifyQueue, type NotifyOptions } from './notifyQueue'
import { createConfirmSlot, type ShownConfirm } from './confirmSlot'

export type { NotifyOptions }

export interface ConfirmOptions {
  title: string
  body: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  /** 見出しと本文の間に大きく出す、対象の名前（任意）。本文に同じ名前を重ねて言わない。 */
  target?: ConfirmTargetInfo
  /**
   * 最初にフォーカスするボタン。赤い確認（danger）は常にキャンセル。赤くなくてもお金に触れる確認は 'cancel' を渡す
   * （Claude の同意・前のバージョンへ戻す・専有型の公開）。無ければ実行。useConfirmChoices の confirm も同じ型を使う。
   */
  initialFocus?: ConfirmInitialFocus
  /**
   * 同じ問いの印。印が同じで画面に出るものが全部同じ確認が重なったら、1つの答えを両方へ渡す。画面には出さない。
   * いまは Claude の初回の同意だけが使う。
   */
  sameQuestion?: string
}

/** 重なった2つの確認が「同じ問い」か（H2）。印が空でなく同じで、画面に出るものが全部同じときだけ真。 */
export function isSameQuestion(a: ConfirmOptions, b: ConfirmOptions): boolean {
  if (typeof a.sameQuestion !== 'string' || a.sameQuestion === '' || a.sameQuestion !== b.sameQuestion) return false
  return a.title === b.title && a.body === b.body && a.confirmLabel === b.confirmLabel && a.cancelLabel === b.cancelLabel &&
    a.danger === b.danger && a.initialFocus === b.initialFocus &&
    a.target?.label === b.target?.label && a.target?.name === b.target?.name && a.target?.note === b.target?.note
}

/**
 * ConfirmModal のどちらのボタンが押されたか（'confirm' | 'cancel'）を、
 * Promise の解決値（boolean）へ変換する（純関数・DOM/React に依存しない）。
 * 「押さなくても true になる」「cancel でも true になる」ような変異を、
 * ここを直接呼ぶテストで検知できるようにする。
 */
export function resolveConfirm(choice: 'confirm' | 'cancel'): boolean {
  return choice === 'confirm'
}

// ── notify（OK が1つだけの通知。window.alert の代わり・0.6.26）──────────────────────────
// 確認は持ち主ごとに1つ出す。出ている間に次が来たら、前を「キャンセル」で答えて替える（confirmSlot.ts・P-251）。
// 通知は続けて呼ばれうるので、待ち行列（notifyQueue.ts）に積み、前の通知が閉じるまで次を出さない（先の Promise を取りこぼさない）。

export function useConfirm() {
  const [shown, setShown] = useState<ShownConfirm<ConfirmOptions> | null>(null)
  const [slot] = useState(() => createConfirmSlot<ConfirmOptions>(setShown, isSameQuestion))
  const pending = shown?.options ?? null
  const [notice, setNotice] = useState<NotifyOptions | null>(null)
  // 待ち行列は初回の1つを使い回す（useState の初期化関数で作る）
  const [queue] = useState(() => createNotifyQueue(setNotice))

  const notify = useCallback((opts: NotifyOptions): Promise<void> => queue.push(opts), [queue])
  const closeNotice = useCallback(() => queue.dismiss(), [queue])

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    return slot.ask(opts).then(a => resolveConfirm(a.choice))
  }, [slot])

  const element = (
    <>
    <ConfirmModal
      key={shown ? `confirm-${shown.id}` : 'confirm-none'}
      open={pending !== null}
      title={pending?.title ?? ''}
      body={pending?.body ?? ''}
      confirmLabel={pending?.confirmLabel}
      cancelLabel={pending?.cancelLabel}
      danger={pending?.danger}
      target={pending?.target}
      initialFocus={pending?.initialFocus}
      onConfirm={() => { if (shown) slot.answer(shown.id, 'confirm') }}
      onCancel={() => { if (shown) slot.answer(shown.id, 'cancel') }}
    />
    <NotifyModal
      open={notice !== null}
      title={notice?.title ?? ''}
      body={notice?.body ?? ''}
      okLabel={notice?.okLabel}
      onClose={closeNotice}
    />
    </>
  )

  return { confirm, notify, element }
}
