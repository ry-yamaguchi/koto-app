// ConnectionChecklist.tsx — 接続テストの結果を「チェックリスト」として表示する共通部品（roadmap #35）。
//
// 共用型（AppRunPanel）と専有型（AppRunDedicatedPanel）は、確認する項目数こそ違うが
// 「✓/✗ と項目名・失敗理由を並べ、下に注記を添える」という表示の形は同じにする。
// 判断や表示を複製しない（掟10）——この見た目はここ1箇所だけに置く。

import FailureLines from './FailureLines'
import StatusIcon from './ui/StatusIcon'
import CopyButton from './CopyButton'
import { splitFailureDetail, FAILURE_DETAIL_LABEL } from '../../shared/failureDetail'
import { failureCopyNow } from '../failureCopy'

export type ConnectionCheckItem = {
  key: string
  label: string
  ok: boolean
  message?: string
}

/** 失敗した行を「ラベル: 文」で1行ずつ並べた文（頭の印は付けない。失敗した行だけを並べる）（📋 コピーの元）。失敗が無ければ ''。
 *  詳細（原文）は行ごとにその行の末尾へ足す。splitFailureDetail は**最後の1行**だけを詳細とみなすので、複数の行を1つの文として
 *  渡しても、途中の行の詳細が混ざったり消えたりしない（行の中の改行は空白にまとめ、「詳細: 」は行の途中に置く）。
 *  版・日時・伏せ字（秘密の形・ホームのパス）は、押したときに failureCopyNow（failureCopyText）が足す。 */
export function failedRowsText(items: ConnectionCheckItem[]): string {
  return items.filter(c => !c.ok).map(c => {
    const { text, detail } = splitFailureDetail(c.message ?? '')
    const one = text.replace(/\s+/g, ' ').trim()
    const row = one ? `${c.label}: ${one}` : c.label
    return detail ? `${row} ${FAILURE_DETAIL_LABEL}${detail}` : row
  }).join('\n')
}

export default function ConnectionChecklist({ items, note }: { items: ConnectionCheckItem[]; note?: string }) {
  const failed = failedRowsText(items)
  return (
    <div className="rounded-lg border border-line bg-overlay px-3 py-2 space-y-1.5">
      {items.map(c => (
        <div key={c.key} className="text-xs leading-relaxed">
          <span className="inline-block align-text-bottom"><StatusIcon kind={c.ok ? 'ok' : 'ng'} /></span>
          <span className="ml-1.5 text-ink select-text">{c.label}</span>
          {!c.ok && c.message && (
            <span className="ml-2 text-[11px] text-ink-muted select-text"><FailureLines text={c.message} /></span>
          )}
        </div>
      ))}
      {failed && (
        <div className="flex justify-end">
          <CopyButton text={failed} getText={() => failureCopyNow(failed)} />
        </div>
      )}
      {note && (
        <p className="text-[11px] text-ink-muted leading-relaxed pt-1 select-text">{note}</p>
      )}
    </div>
  )
}
