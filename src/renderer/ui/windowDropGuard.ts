// 受け口の外に落としたファイルを開かない（P-230）。
// navigateOnDragDrop が false でも、受け口の外の入力欄に落とすと開く要求が出た（2026-12-08 の試し）。
// bubble で付ける: React 18 は受け口の処理を #root で流すので、window の bubble では
// 受け口が受けたものは defaultPrevented になっている。capture だと受け口より先に dropEffect を書いてしまう。
import { windowDropAction } from '../../shared/dragState'

export type WindowDropTarget = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

/** 受け口の外に落としたファイルを開かない見張りを付ける。外す関数を返す。 */
export function installWindowDropGuard(target: WindowDropTarget): () => void {
  const onDragOver = (ev: Event) => {
    const e = ev as DragEvent
    if (windowDropAction(e.dataTransfer?.types, e.defaultPrevented) !== 'block') return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
  }
  const onDrop = (ev: Event) => {
    const e = ev as DragEvent
    if (windowDropAction(e.dataTransfer?.types, e.defaultPrevented) === 'block') e.preventDefault()
  }
  target.addEventListener('dragover', onDragOver)
  target.addEventListener('drop', onDrop)
  return () => {
    target.removeEventListener('dragover', onDragOver)
    target.removeEventListener('drop', onDrop)
  }
}
