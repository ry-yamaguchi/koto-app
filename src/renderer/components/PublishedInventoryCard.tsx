// PublishedInventoryCard.tsx — 「💰 費用と上限」の窓（CostModal.tsx）の「さくら側にあるものと費用」（棚卸し）のカード。
//
// 0.6.22 段階3B（3B-5）で PublishedListModal.tsx から切り出し、0.6.41 で 📡 の一覧から「💰 費用と上限」の窓へ移した（設計書 10.9.10・10.11.9 の D2-5）。中身は移しただけで、押したときだけ
// さくらへ問い合わせる（cloud:inventory）。props は workspace（プロジェクトを置くフォルダ）だけ。
// 共通の部品（teardown/・components/teardown/）と同じく、専有型のパネルの部品（apprunDedicatedActions・AppRunDedicatedPanel）を import しない。
import { failureText } from '../../shared/failureText'
import FailureLines, { FAILURE_DETAIL_CLASS_LARGE } from './FailureLines'
import { useCallback, useState } from 'react'
import { getWorkspaceDir } from '../workspace'
import InventoryResultView from './InventoryResultView'
import { OPEN_BUTTON_CLASS } from '../ui/openButton'
import { listCloudKeys, getActiveCloudKeyId } from './CredentialsModal'

export default function PublishedInventoryCard({ workspace }: { workspace: string }) {
  // ── さくら側の棚卸し（改善案 1-3 / 1-4・2026-08-18）────────────────────
  // この一覧は「Koto の記録」であって、さくら側の実物ではない。**記録に無いものは
  // ここに出ない**ため、放置されたまま毎月お金がかかり続ける（2026-08-14 に実際に
  // 起きた）。**押したときだけ**さくらへ問い合わせる（勝手に通信しない）。
  type InventoryResult = Awaited<ReturnType<Window['electronAPI']['cloud']['inventory']>>
  const [inventory, setInventory] = useState<InventoryResult | null>(null)
  const [checking, setChecking] = useState(false)
  /** どのキーで調べたか（複数登録できるので、別のアカウントを見ていないか分かるように）。 */
  const [checkedKey, setCheckedKey] = useState<string | null>(null)

  const runInventory = useCallback(async () => {
    setChecking(true)
    try {
      const dir = workspace ?? await getWorkspaceDir()
      const rec = await window.electronAPI.fs.publishedRecords(dir)
      setInventory(await window.electronAPI.cloud.inventory(rec.ok ? rec.projects : []))
      try {
        const [keys, activeId] = await Promise.all([listCloudKeys(), getActiveCloudKeyId()])
        const used = keys.find(k => k.id === activeId) ?? keys[0]
        setCheckedKey(used ? used.label : null)
      } catch { setCheckedKey(null) }
    } catch (e: any) {
      setInventory({ ok: false, message: failureText(e, { readOnly: true }), rows: [] })
    } finally {
      setChecking(false)
    }
  }, [workspace])

  return (
    <div className="rounded-xl bg-card px-4 py-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[16px] font-bold text-ink">さくら側にあるものと費用</h3>
        <button
          onClick={runInventory}
          disabled={checking}
          title="何も作らず、何も消しません。"
          className={`flex-none ${OPEN_BUTTON_CLASS} disabled:opacity-40`}
        >{checking ? '調べています…' : '↻ 調べる'}</button>
      </div>
      {!inventory && !checking && (
        <p className="text-sm text-ink-secondary leading-relaxed">
          <b className="text-ink">Koto の記録に無いもの（別のパソコンや手動で作ったもの）は、📡 公開したもの一覧に出ません。</b>
          残っていると費用が続きます。
        </p>
      )}
      {inventory && !inventory.ok && (
        <p className="text-sm text-brand-red leading-relaxed select-text"><FailureLines text={inventory.message ?? ''} detailClassName={FAILURE_DETAIL_CLASS_LARGE} /></p>
      )}
      {inventory?.ok && <InventoryResultView inventory={inventory} checkedKey={checkedKey} />}
    </div>
  )
}
