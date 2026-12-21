// PublishedListRow.tsx — 📡 公開したもの一覧の「記録」の1件ぶんのカード（見た目だけ。状態は持たない）。
//
// PublishedListModal.tsx から切り出した（0.6.41）。行の見た目はここだけが持つ（共用型・HANAMII・専有型・レンタルサーバ・Vercel で同じ）。
// 違うのは 🗑 のボタン（teardownButton）と、行の下に出すもの（below＝削除中の進み具合）だけで、呼び出し側が渡す。
// 1段目: 名前と日時。2段目: URL と 📋 コピー。3段目: 開く系のボタン（左）と 🗑・一覧から削除（右端）。幅が足りないときは折り返す。
import type { ReactNode } from 'react'
import CopyButton from './CopyButton'
import { OPEN_BUTTON_CLASS } from '../ui/openButton'
import { formatPublishedAt } from '../publishStatus'
import type { PublishedEntry } from '../publishedIndex'
import { webHrefOf } from '../../shared/webUrl'

export default function PublishedListRow({ entry: e, teardownButton, below, rowBusy, forgetTitle, onOpenProject, onForget }: {
  entry: PublishedEntry
  /** 🗑 のボタン（破棄できない公開先は null）。 */
  teardownButton: ReactNode
  /** 行の下に出すもの（削除中の進み具合）。 */
  below: ReactNode
  /** この行の削除が走っているか。走っている間は「一覧から削除」も押せない（途中で止まったとき 🗑 で押し直せなくなる）。 */
  rowBusy: boolean
  /** 「一覧から削除」のツールチップ（先に消す操作を言う。公開先ごとの文は一覧が作る）。 */
  forgetTitle: string
  onOpenProject: (dir: string) => void
  onForget: (e: PublishedEntry) => void
}) {
  return (
    <div className="rounded-xl bg-card px-4 py-3">
      {/* 1段目: 名前と日時 */}
      <div className="flex items-baseline gap-3 min-w-0">
        <span className="min-w-0 text-[17px] font-bold text-ink leading-6 [overflow-wrap:anywhere]" title={e.dir}>{e.projectName}</span>
        <span className="flex-none ml-auto text-sm text-ink-secondary whitespace-nowrap">
          {e.dateUnknown ? '公開済み' : `${formatPublishedAt(e.publishedAt) ?? ''} 公開`}
        </span>
      </div>
      {/* 2段目: URL（途中で切らない・選択できる）とコピー */}
      {e.url && (
        <div className="mt-0.5 flex items-center gap-3">
          <span className="min-w-0 text-sm text-ink break-all select-text">{e.url}</span>
          <CopyButton text={e.url} className="flex-none text-sm rounded-md bg-ink/[0.08] px-2 py-0.5 text-ink hover:bg-ink/[0.14]" />
        </div>
      )}
      {/* 3段目: 開く系は左、🗑・一覧から削除は右端へ寄せる（幅が足りなければ折り返す） */}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {e.url && webHrefOf(e.url) && <a href={webHrefOf(e.url)} className={OPEN_BUTTON_CLASS} title={e.url}>サイトを開く ↗</a>}
        <button onClick={() => onOpenProject(e.dir)} className={OPEN_BUTTON_CLASS} title={e.dir}>プロジェクトを開く</button>
        <span className="flex-1" />
        {teardownButton}
        {/* 記録だけを片づける（2026-08-15）。破棄できないとき記録だけが残り幽霊になるため。**実体は消えない**ので、押す前にそう伝える。 */}
        <button
          onClick={() => onForget(e)}
          disabled={rowBusy}
          className="text-sm text-ink-secondary underline underline-offset-4 hover:text-ink disabled:opacity-40 whitespace-nowrap px-2 py-[6px]"
          title={forgetTitle}
        >一覧から削除</button>
      </div>
      {below}
    </div>
  )
}
