// InventoryResultView.tsx — 棚卸し（cloud:inventory）の結果の表示。PublishedInventoryCard.tsx から切り出した（描くだけ・状態を持たない）。
// 確かめられなかった種類（partial）があるときは、「見つかりませんでした」と言い切らない（shared/inventory.ts の inventoryCoverage）。
import StatusIcon from './ui/StatusIcon'
import { kindLabel, costNote, inventoryCoverage, inventoryEmptyText } from '../../shared/inventory'

export type InventoryOk = Awaited<ReturnType<Window['electronAPI']['cloud']['inventory']>>

export default function InventoryResultView({ inventory, checkedKey }: { inventory: InventoryOk; checkedKey: string | null }) {
  const partial = inventory.partial ?? []
  const none = inventoryCoverage(partial) === 'none'
  const emptyText = inventoryEmptyText(partial)
  return (
    <>
      {/* **合計を、文章の中に埋めない**（2026-08-19 Ryosuke 指摘）。
          いくらかかっているかは、いちばん見たい数字である */}
      <div className="flex items-baseline gap-2 flex-wrap">
        {none || inventory.totalYen == null ? (
          <span className="text-xl font-bold text-ink">月額 確認できませんでした</span>
        ) : (
          <>
            <span className="text-xl font-bold text-ink">
              月額 {(inventory.totalYen ?? 0).toLocaleString()}円
            </span>
            <span className="text-sm text-ink-secondary">（税込・Koto が確認できたぶん）</span>
          </>
        )}
        {checkedKey && (
          <span className="text-sm text-ink-secondary ml-auto">調べたキー: {checkedKey}</span>
        )}
      </div>
      <p className="text-sm text-ink-secondary leading-relaxed select-text">{inventory.notice}</p>
      {partial.length > 0 && (
        <p className="text-sm text-brand-yellow leading-relaxed">
          {partial.join('・')}は確認できませんでした。<b className="text-ink">一覧に無い</b>ものがあるかもしれません。
        </p>
      )}
      {(inventory.rows ?? []).length === 0 ? (
        emptyText !== null && <p className="text-sm text-ink-secondary">{emptyText}</p>
      ) : (
        <ul className="space-y-1">
          {(inventory.rows ?? []).map(r => (
            <li key={`${r.kind}-${r.id}`} className="text-sm leading-relaxed flex gap-2 border-t border-line pt-1 first:border-t-0 first:pt-0">
              <span className="flex-none">{r.project ? '　' : <StatusIcon kind="unknown" />}</span>
              <span className="flex-1 min-w-0 text-ink-secondary select-text">
                <span className="text-ink font-medium">{kindLabel(r.kind)}</span>
                {' '}<span className="font-mono break-all">{r.name}</span>
                <br />
                {r.project
                  ? <>プロジェクト『{r.project}』／{costNote(r)}</>
                  : <span className="text-brand-yellow">
                      {`この Mac の Koto に記録されていません（${costNote(r)}）。心当たりが無ければ、コントロールパネルで削除できます。`}
                    </span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(inventory.rows ?? []).length > 0 && (
        <p className="text-sm text-ink-secondary leading-relaxed">
          記録にあるものは 📡 公開したもの一覧の 🗑 から、無いものは{' '}
          <a href="https://secure.sakura.ad.jp/cloud/" className="text-ink underline underline-offset-4">コントロールパネル ↗</a> から削除してください。
        </p>
      )}
    </>
  )
}
