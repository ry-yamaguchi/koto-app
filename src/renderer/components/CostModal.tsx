import { useEffect, useState } from 'react'
import Modal from '../ui/Modal'
import SectionHeading from '../ui/SectionHeading'
import { getWorkspaceDir } from '../workspace'
import PublishedInventoryCard from './PublishedInventoryCard'
// 「💰 費用と上限」の窓（表示メニュー・サイドバー・📡 公開したもの一覧の下のボタンから開く。0.6.41）。
//
// 今回の中身は、さくらのクラウドの棚卸し（PublishedInventoryCard）だけ。📡 公開したもの一覧から移した（そのまま）。
// Vercel・AI の利用額と上限・請求額は、まだここへ寄せていない。
// 押したときだけさくらへ問い合わせる（勝手に通信しない）ので、開くだけでは何も送らない。
// 見た目は 📡 と同じ（大きめの見出し・灰の棚の上の白いカード。文字は 14px 以上・左だけの線は使わない）。
export default function CostModal({ onClose }: {
  onClose: () => void
}) {
  const [workspace, setWorkspace] = useState('')
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try { const ws = await getWorkspaceDir(); if (!cancelled) setWorkspace(ws) } catch { /* 棚卸しは押したときに作業場所を取り直す */ }
    })()
    return () => { cancelled = true }
  }, [])

  return (
    <Modal
      onRequestClose={onClose} labelledBy="cost-modal-title" backdropClassName="bg-black/50 backdrop-blur-sm"
      panelClassName="relative bg-base border border-line rounded-2xl shadow-xl w-[42rem] max-w-[92vw] flex flex-col"
    >
      <div className="flex items-center justify-between px-5 py-3 border-b border-line flex-none">
        <h2 id="cost-modal-title" className="text-lg font-bold text-ink">💰 費用と上限</h2>
        <button onClick={onClose} aria-label="閉じる" className="w-8 h-8 -mr-2 rounded-lg text-ink-secondary hover:text-ink hover:bg-ink/[0.08] text-[16px] leading-none" title="閉じる">✕</button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        <section className="flex-1 bg-shelf px-5 pt-4 pb-5 space-y-3">
          <SectionHeading text="さくらのクラウド" />
          <PublishedInventoryCard workspace={workspace} />
        </section>
      </div>
      <div className="px-5 py-3 border-t border-line flex-none flex justify-end">
        <button onClick={onClose} className="text-sm border border-line rounded-lg px-4 py-[6px] text-ink hover:bg-ink/[0.08]">閉じる</button>
      </div>
    </Modal>
  )
}
