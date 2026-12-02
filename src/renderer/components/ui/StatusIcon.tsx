import React from 'react'

// 状態の列（検査の行・資料の状態・取り込み・一覧の印）の小さな絵。絵文字の代わりに、インラインの SVG で描く（2026-12-01 作者決定）。
// 色は currentColor に text-brand-* を当てる。色だけに頼らず形も変える（丸にチェック＝問題なし・三角に！＝注意・丸に×＝問題あり・時計＝処理中）。
// Tailwind は組み立てた class 名を拾わないので、class は丸ごと書いた表から引く。

export type StatusKind = 'ok' | 'warn' | 'ng' | 'wait' | 'none' | 'unknown'

const CLASS: Record<StatusKind, string> = {
  ok: 'text-brand-green',
  warn: 'text-brand-yellow',
  ng: 'text-brand-red',
  wait: 'text-ink-muted',
  none: 'text-ink-muted',
  unknown: 'text-brand-yellow',
}

const LABEL: Record<StatusKind, string> = {
  ok: '問題なし',
  warn: '注意',
  ng: '問題あり',
  wait: '処理中',
  none: 'なし',
  unknown: '記録にありません',
}

/** 状態の列の絵の形（SVG の中身）。表は src/renderer/components/ui/StatusIcon.tsx の1か所。 */
export function StatusIcon({ kind, className = '' }: { kind: StatusKind; className?: string }) {
  return (
    <svg
      role="img"
      aria-label={LABEL[kind]}
      data-status-icon={kind}
      width={14}
      height={14}
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`inline-block flex-none align-[-2px] ${CLASS[kind]} ${className}`.trim()}
    >
      {kind === 'ok' && (<><circle cx="7" cy="7" r="5.75" /><path d="M4.3 7.2l1.9 1.9 3.5-3.9" /></>)}
      {kind === 'warn' && (<><path d="M7 1.8L13 12.2H1z" /><path d="M7 5.6v3.2" /><path d="M7 10.3v.1" /></>)}
      {kind === 'ng' && (<><circle cx="7" cy="7" r="5.75" /><path d="M4.9 4.9l4.2 4.2M9.1 4.9L4.9 9.1" /></>)}
      {kind === 'wait' && (<><circle cx="7" cy="7" r="5.75" /><path d="M7 3.8V7l2.2 1.4" /></>)}
      {kind === 'unknown' && (<><circle cx="7" cy="7" r="5.75" /><path d="M5.3 5.6a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.7-.9 1.4" /><path d="M7 10.4v.1" /></>)}
      {kind === 'none' && <circle cx="7" cy="7" r="1.2" fill="currentColor" stroke="none" />}
    </svg>
  )
}

export default StatusIcon
