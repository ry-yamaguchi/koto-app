import React from 'react'
import CopyButton from './CopyButton'
import FailureLines from './FailureLines'
import { failureCopyNow } from '../failureCopy'

// 赤い帯の失敗表示（掟5: select-text＋コピーボタン）。見た目は従来の赤い塗り／赤い文字のまま。
// 帯ごとの余白・文字の大きさの違いは className で渡す（省略時は標準の帯）。
const FILL_CLASS = 'text-xs text-white bg-brand-red-fill rounded-lg px-3 py-2 leading-relaxed'
const TEXT_CLASS = 'text-[11px] text-brand-red'
const WARN_CLASS = 'text-[11px] text-brand-yellow'

export default function ErrorBand({ text, tone = 'fill', className, children }: {
  text: string
  /** fill＝赤い塗りの帯／text＝赤い文字だけ（接続テストの結果など）／warn＝黄色い文字だけ（通ったが注意がある結果） */
  tone?: 'fill' | 'text' | 'warn'
  className?: string
  /** 文のあとに続ける操作（例: 認証情報を開く） */
  children?: React.ReactNode
}) {
  const base = className ?? (tone === 'fill' ? FILL_CLASS : tone === 'warn' ? WARN_CLASS : TEXT_CLASS)
  const buttonClass = tone === 'fill'
    ? 'flex-none text-[11px] text-white underline hover:opacity-80'
    : 'flex-none text-[11px] text-sakura hover:underline'
  // 文 → 続ける操作（children）→ 「詳細を表示」→ 詳細の行、の順に描く（FailureLines の中の順）。
  return (
    <div className={`${base} flex items-start gap-2`}>
      {/* 文字だけの帯（text・warn）は、改行を持つ文がつぶれないように whitespace-pre-wrap（塗りの帯の見た目は変えない） */}
      <span className={tone === 'fill' ? 'flex-1 select-text' : 'flex-1 select-text whitespace-pre-wrap'}>
        <FailureLines text={text}>{children}</FailureLines>
      </span>
      {/* コピーは共通の CopyButton（ほかの画面のコピーと同じ言い方・押したら「✓ コピーしました」）。文・詳細・版・日時を写す */}
      <CopyButton text={text} getText={() => failureCopyNow(text)} className={buttonClass} />
    </div>
  )
}
