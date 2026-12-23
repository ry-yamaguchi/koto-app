// confirmSlot.ts — 確認ダイアログの置き場（react に依存しない小さな部品・P-251）。
// useConfirm・useConfirmChoices が同じものを通す。notifyQueue.ts（通知の待ち行列）の双子ではなく、確認は「差し替え」。
//
// 決まり:
//   ・同じ持ち主の確認が出ている間に次の確認が来たら、次を出してから、前の待ち手を「キャンセル」で解決する（Promise を残さない）。
//   ・答え（answer）は確認の番号に結ぶ。替わったあとの古いボタン・Esc・二度押しは何もしない（false を返す）。
//   ・どの待ち手も1回だけ解決する。解決は ask・answer の中で直接行い、setState の更新関数の中では行わない。
//   ・isSame が真（同じ問い）なら、出し直さず待ち手に足して、1つの答えを両方へ渡す（Claude の初回の同意だけが使う）。
//
// S9（呼び手の守り）: 待ち手の続きが false（キャンセル）を受けたとき、同じ持ち主で確認を出し直さないこと。
// 出し直すと、いま出ている次の確認を替えてしまう。重なりうる App・ChatPanel の呼び手は、どれも出し直さない。

export type ConfirmAnswerKind = 'confirm' | 'cancel'
export type ShownConfirm<O> = { id: number; options: O }
export type SlotAnswer<X> = { choice: ConfirmAnswerKind; extra?: X }

export function createConfirmSlot<O, X = never>(
  onChange: (shown: ShownConfirm<O> | null) => void,
  isSame?: (shown: O, next: O) => boolean,
): {
  ask(options: O): Promise<SlotAnswer<X>>
  answer(id: number, choice: ConfirmAnswerKind, extra?: X): boolean
  current(): ShownConfirm<O> | null
} {
  let nextId = 0
  let shown: ShownConfirm<O> | null = null
  let waiters: Array<(a: SlotAnswer<X>) => void> = []

  return {
    ask(options: O): Promise<SlotAnswer<X>> {
      return new Promise<SlotAnswer<X>>(resolve => {
        if (shown && isSame && isSame(shown.options, options)) {
          waiters.push(resolve)
          return
        }
        const previous = waiters
        nextId += 1
        shown = { id: nextId, options }
        waiters = [resolve]
        onChange(shown)
        for (const w of previous) w({ choice: 'cancel' })
      })
    },
    answer(id: number, choice: ConfirmAnswerKind, extra?: X): boolean {
      if (!shown || shown.id !== id) return false
      const done = waiters
      shown = null
      waiters = []
      onChange(null)
      for (const w of done) w({ choice, extra })
      return true
    },
    current(): ShownConfirm<O> | null {
      return shown
    },
  }
}
