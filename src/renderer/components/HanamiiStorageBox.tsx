import { useEffect, useRef, useState } from 'react'
import { createBucketListController, emptyBucketList, placementMissing, type BucketListController, type BucketListState } from '../storageChoice'

// HanamiiStorageBox — 【公開】の HANAMII の画面で、「既存の保存場所を利用します」の枠。
//
// ── データの保存を持っていく（2026-08-15）──────────────────────────
// データはオブジェクトストレージにあり、**計算とは別の場所**にある。
// だから公開先を変えても、同じデータをそのまま読める。
// **何が持っていかれるのかを見せる**（黙って鍵を配らない）。
//
// ── 記録の保存場所が実際には無いとき（G-5）─────────────────────────────
// 記録（.sakura-cloud/env.json）だけを見て枠を出すと、同じ窓の上の「💾 データの保存」
// （StorageNotice）が「見つかりません」と言うのと食い違う。判断は StorageNotice と同じ
// storageChoice.ts（createBucketListController・placementMissing）の1つ。**無いと確かめられたときだけ枠を出さない**
// （読めない・利用開始を確かめられないときは出す）。公開の withStorage は親が持ち、ここでは変えない
// （無い保存場所のまま公開すると、データの保存を使うアプリは main が止めて「見つかりません」を出し、使わないアプリは保存場所なしで公開する）。

export type HanamiiStoragePlacement = { bucket: string; prefix: string }

type Props = {
  projectDir: string | null
  placement: HanamiiStoragePlacement | null
  withStorage: boolean
  onWithStorageChange: (v: boolean) => void
  busy: boolean
  usesData: boolean
  sharedWithOtherTarget: boolean
  /** 保存場所の記録（placement）を読み直す。**破棄が済んだ知らせでは、一覧より先に呼ぶ。** */
  refreshPlacement: (isStale?: () => boolean) => Promise<void>
}

export default function HanamiiStorageBox(p: Props) {
  const [bucketList, setBucketList] = useState<BucketListState>(emptyBucketList)
  const ctlRef = useRef<BucketListController | null>(null)
  const recordedRef = useRef('')
  recordedRef.current = p.placement?.bucket ?? ''
  const refreshRef = useRef(p.refreshPlacement)
  refreshRef.current = p.refreshPlacement
  const dirRef = useRef(p.projectDir)
  dirRef.current = p.projectDir

  // プロジェクトが変わったときだけ作り直す。前のものは dispose して、前のプロジェクトの読み直しの結果を当てない（掟11）
  useEffect(() => {
    const ctl = createBucketListController({
      status: () => window.electronAPI.storage.status(),
      recorded: () => recordedRef.current,
      onChange: setBucketList,
    })
    ctlRef.current = ctl
    setBucketList(ctl.get())
    if (p.projectDir) void ctl.reload()
    return () => {
      ctl.dispose()
      if (ctlRef.current === ctl) ctlRef.current = null
    }
  }, [p.projectDir])

  // 開いたまま変わりうるもの: 保存場所を用意した・設定で作った（一覧だけ読み直す）／破棄が済んだ（記録 → 一覧の順）
  useEffect(() => {
    const reload = () => { void ctlRef.current?.reload() }
    const onMetaChanged = () => {
      // 知らせを受けた時点のプロジェクトを覚え、読んでいる間に変わったら古い読みとして捨てさせる（掟11）
      const dirAtNotice = dirRef.current
      const isStale = () => dirRef.current !== dirAtNotice
      void (async () => {
        await refreshRef.current(isStale)
        if (isStale()) return
        await ctlRef.current?.reload()
      })()
    }
    window.addEventListener('sakura:storage-prepared', reload)
    window.addEventListener('sakura:storage-buckets-changed', reload)
    window.addEventListener('sakura-meta-changed', onMetaChanged)
    return () => {
      window.removeEventListener('sakura:storage-prepared', reload)
      window.removeEventListener('sakura:storage-buckets-changed', reload)
      window.removeEventListener('sakura-meta-changed', onMetaChanged)
    }
  }, [])

  const { placement } = p
  if (!placement || placementMissing(placement.bucket, bucketList)) return null

  return (
    <div className="rounded-lg border border-line bg-overlay p-3 space-y-1.5">
      <label className="flex items-start gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={p.withStorage}
          onChange={e => p.onWithStorageChange(e.target.checked)}
          disabled={p.busy}
          className="mt-0.5 accent-sakura"
        />
        <span className="text-[11px] text-ink-secondary leading-relaxed">
          <span className="text-ink font-medium">既存の保存場所を利用します</span>
          <br />
          <span className="font-mono">{placement.bucket}</span>
          {placement.prefix && <span className="font-mono"> / {placement.prefix}</span>}
          {p.sharedWithOtherTarget && <><br />他の公開先と共用です。消すと両方から消えます。</>}
        </span>
      </label>
      {!p.usesData && (
        <p className="text-[11px] text-ink-muted leading-relaxed">
          ※ データの保存（koto-data）を使っていないようです。
        </p>
      )}
    </div>
  )
}
