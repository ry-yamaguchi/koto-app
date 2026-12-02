// OutcomeBand.tsx — 📡 公開したもの一覧の「おしらせ」の帯。1回の操作の結果を1本にまとめる。
//
// 全周の枠と薄い地。色はトーン（teardownBandToneOf が決める）を CSS 変数 --band に入れて、枠・地・中の警告の帯（TeardownResultView）が同じ色を引く。
// 左だけの線は使わない（0.6.41・作者 2026-12-01「この部分だけ縦に線があり、デザイン的におかしい」）。本文は ink。
// Tailwind は組み立てた class 名を拾わないので、トーンの class は丸ごと書いた表から引く。
import type { HTMLAttributes } from 'react'
import type { TeardownBandTone } from '../../teardown/headline'

export const BAND_TONE_CLASS: Record<TeardownBandTone, string> = {
  green: '[--band:var(--green-rgb)]',
  yellow: '[--band:var(--yellow-rgb)]',
  red: '[--band:var(--red-rgb)]',
  muted: '[--band:var(--text-muted-rgb)]',
}

export default function OutcomeBand({ tone, className = '', children, ...rest }: { tone: TeardownBandTone } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      data-band-tone={tone}
      className={`${BAND_TONE_CLASS[tone]} rounded-xl overflow-hidden border border-[rgb(var(--band)/0.6)] bg-[rgb(var(--band)/0.07)] px-4 py-3 space-y-2 text-sm leading-relaxed text-ink select-text ${className}`}
    >
      {children}
    </div>
  )
}
