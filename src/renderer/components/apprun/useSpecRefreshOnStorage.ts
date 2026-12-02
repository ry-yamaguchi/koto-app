// useSpecRefreshOnStorage.ts — 共用型【公開】（AppRunPanel）が、保存場所の変わった知らせで、
// 設定（env.json の persistence）と保存場所の写し（placements）を読み直す節。
// 知らせは2つ: 用意した `sakura:storage-prepared`、破棄が済んだ `sakura-meta-changed`。
import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'

export type StoragePlacement = { bucket: string; prefix: string; shared: boolean }

type Args = {
  projectDir: string
  /** 画面の spec（いまの persistence との比較にだけ使う）。 */
  spec: CloudEnvSpec | null
  setSpec: Dispatch<SetStateAction<CloudEnvSpec | null>>
  setPlacements: (p: StoragePlacement[]) => void
  setPlan: (p: null) => void
  setPlanError: (s: string) => void
  setPreflight: (p: null) => void
  /**
   * この画面自身が飛ばす 'sakura-meta-changed'（公開・破棄のあと）は、画面が env.json を取り直し済み（または記録の側の変更）
   * なので、聞き手では読み直さない（二重に読まない。dispatchEvent は同期なので、印は発火の前後だけ立てる。
   * `selfMetaEmit.current = true; …dispatchEvent…; = false` の形）。
   */
  selfMetaEmit: MutableRefObject<boolean>
}

/**
 * 保存場所が変わった知らせで、保存場所の写し（placements＝費用の表示・破棄の案内）と env.json を読み直し、
 * **画面の spec へは persistence だけを差し込む**（P-159）。
 * 手順2の「保存場所」の行は spec.persistence を読むので、開いた時点の写しのままだと、用意しても「なし」・
 * 消しても名前が残った。spec 全体を差し替えないのは、編集中の名前・期限などを巻き込まないため
 * （env.json の persistence 以外はこの画面が書いた写しのまま）。spec がまだ null（公開の設定が無かった画面）なら、
 * 読み直した spec をそのまま入れる＝「公開の設定を作成」の案内が消える。
 * 保存場所が実際に変わったときだけ、**古い結果を残さない**ために確認（preflight）と計画（plan）を消す
 * （どちらも保存場所の有無で中身が変わる。変わっていないのに消すと、破棄の知らせのたびに結果が消える）。
 * 遅れて返った古い読みは捨てる（追い越し・掟11）。読めなかったときは何もしない（今の表示を壊さない）。
 */
export function useSpecRefreshOnStorage({ projectDir, spec, setSpec, setPlacements, setPlan, setPlanError, setPreflight, selfMetaEmit }: Args): void {
  // 保存場所の写し（placements）。この画面を開いたあとに用意されることがある（同じ【公開】の中の案内から）。
  // 取り直さないと、費用の表示も破棄の案内も保存場所を知らないままになる（2026-08-14）。破棄が済んだ知らせでも取り直す。
  useEffect(() => {
    let alive = true
    let seq = 0 // 遅れて返った古い読みが新しい結果を上書きしない（掟11）
    const load = async () => {
      const mine = ++seq
      try {
        const r = await window.electronAPI.storage.placement(projectDir)
        // placements は main が必ず返す（storage:placement）。古い形しか返らなかったときのために
        // placement 1件へ落ちる道も残す——**黙って0件にしない**（消えるものが隠れる）。
        if (alive && mine === seq && r.ok) setPlacements(r.placements ?? (r.placement ? [r.placement] : []))
      } catch { /* 読めなくても公開はできる */ }
    }
    void load()
    const onPrepared = () => { void load() }
    window.addEventListener('sakura:storage-prepared', onPrepared)
    // この画面自身が飛ばす知らせ（selfMetaEmit）では読み直さない。
    const onMeta = () => { if (!selfMetaEmit.current) void load() }
    window.addEventListener('sakura-meta-changed', onMeta)
    return () => {
      alive = false
      window.removeEventListener('sakura:storage-prepared', onPrepared)
      window.removeEventListener('sakura-meta-changed', onMeta)
    }
  }, [projectDir])

  // 設定（env.json の persistence）。
  const storageReadSeq = useRef(0)
  const specRef = useRef<CloudEnvSpec | null>(null)
  specRef.current = spec
  useEffect(() => {
    const refreshStorageFromDisk = async () => {
      const seq = ++storageReadSeq.current
      try {
        const r = await window.electronAPI.cloud.loadEnv(projectDir)
        if (seq !== storageReadSeq.current || !r.ok) return
        const before = JSON.stringify(specRef.current?.persistence ?? null)
        const after = JSON.stringify(r.spec?.persistence ?? null)
        setSpec(prev => (prev && r.spec ? { ...prev, persistence: r.spec.persistence } : r.spec))
        if (before !== after) { setPlan(null); setPlanError(''); setPreflight(null) }
      } catch { /* 読めなくても公開はできる。今の表示を残す */ }
    }
    window.addEventListener('sakura:storage-prepared', refreshStorageFromDisk)
    const onMetaChanged = () => { if (!selfMetaEmit.current) void refreshStorageFromDisk() }
    window.addEventListener('sakura-meta-changed', onMetaChanged)
    return () => {
      storageReadSeq.current++ // 外すときに飛んでいる読みを捨てる
      window.removeEventListener('sakura:storage-prepared', refreshStorageFromDisk)
      window.removeEventListener('sakura-meta-changed', onMetaChanged)
    }
  }, [projectDir])
}
