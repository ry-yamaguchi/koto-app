import { defaultImageName, type AssetPurpose } from '../shared/assetImport'
import { normDir } from './projectOpsView'
import { isDraftKey, isDraftImageUrl, isIdeKeyUnder, sanitizeComposerDraft, type ComposerDraft, type DraftForgetOp, type DraftImage } from '../shared/composerDraftShape'
export type { DraftImage, ComposerDraft } from '../shared/composerDraftShape'

// 入力欄の打ちかけ（文・添付・「画像を使う」の印）の置き場。React に依存しない。
// 鍵は会話（チャットモード）かプロジェクト（IDEモード）。Koto を終えると消える（保存しない）。

/** 下書きが無い鍵に返す値。毎回同じものを返す（useSyncExternalStore の答えを変えない） */
export const EMPTY_DRAFT: ComposerDraft = Object.freeze({ text: '', images: Object.freeze([]) as readonly DraftImage[], assetChoice: null })
export const COMPOSER_MAX_HEIGHT_PX = 200

const drafts = new Map<string, ComposerDraft>()
// 世代。鍵が捨てられるたびに進む（取り込みの途中の画像が、捨てた会話・作り直した鍵へ入らないように）
const epochs = new Map<string, number>()
const listeners = new Set<() => void>()
// 捨てる口が渡す送り先（main の写しにだけある鍵も捨てるため）。外から付ける
let forgetSink: ((op: DraftForgetOp) => void) | null = null

/** 捨てる口が、鍵の有無に関係なく渡す送り先（main の写しにだけある鍵も捨てるため）。null で外す */
export function setDraftForgetSink(sink: ((op: DraftForgetOp) => void) | null): void {
  forgetSink = sink
}

function tellForget(op: DraftForgetOp): void {
  if (!forgetSink) return
  try {
    forgetSink(op)
  } catch {
    // 送り先が投げても、捨てる処理は続ける
  }
}

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      // 1つの購読者が投げても、ほかは呼ぶ
    }
  }
}

export const chatDraftKey = (sessionId: string): string => `chat:${sessionId}`

export function ideDraftKey(projectDir: string | null | undefined): string {
  if (!projectDir) return 'ide:'
  return `ide:${normDir(projectDir) || projectDir}`
}

export function getDraft(key: string): ComposerDraft {
  return drafts.get(key) ?? EMPTY_DRAFT
}

export function subscribeComposerDrafts(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

// 文も画像も空なら鍵を外す。呼び出し側が知らせる
function store(key: string, next: ComposerDraft): void {
  if (next.text === '' && next.images.length === 0) drafts.delete(key)
  else drafts.set(key, next)
}

function bumpEpoch(key: string): void {
  epochs.set(key, (epochs.get(key) ?? 0) + 1)
}

export function setDraftText(key: string, text: string): void {
  const cur = getDraft(key)
  if (cur.text === text) return
  store(key, { ...cur, text })
  notify()
}

export function setDraftAssetChoice(key: string, choice: AssetPurpose | null): void {
  const cur = getDraft(key)
  if (cur.images.length === 0 || cur.assetChoice === choice) return
  store(key, { ...cur, assetChoice: choice })
  notify()
}

export function removeDraftImageAt(key: string, index: number): void {
  const cur = getDraft(key)
  if (!Number.isInteger(index) || index < 0 || index >= cur.images.length) return
  const images = cur.images.filter((_, i) => i !== index)
  // 添付が無くなったら印も外す（次に付けた画像に前の印が残らないように）
  store(key, { ...cur, images, assetChoice: images.length === 0 ? null : cur.assetChoice })
  notify()
}

// 送信。世代は変えない（送ったあとに残りの画像の取り込みが終わると、同じ会話の入力欄に入る）
export function clearDraft(key: string): void {
  if (!drafts.delete(key)) return
  notify()
}

export function forgetDraft(key: string): void {
  tellForget({ kind: 'delete', key })
  bumpEpoch(key)
  if (!drafts.delete(key)) return
  notify()
}

export function forgetIdeDraftsUnder(projectDir: string): void {
  const base = normDir(projectDir) || projectDir
  if (!base) return
  tellForget({ kind: 'forgetUnder', base })
  const hit = (k: string) => isIdeKeyUnder(k, base)
  const keys = new Set<string>()
  for (const k of drafts.keys()) if (hit(k)) keys.add(k)
  for (const k of epochs.keys()) if (hit(k)) keys.add(k)
  let removed = false
  for (const k of keys) {
    bumpEpoch(k)
    if (drafts.delete(k)) removed = true
  }
  if (removed) notify()
}

export function moveDraftIfEmpty(fromKey: string, toKey: string): boolean {
  if (fromKey === toKey) return false
  const from = drafts.get(fromKey)
  const moved = !!from && !drafts.has(toKey)
  if (moved) drafts.set(toKey, from)
  bumpEpoch(fromKey)
  const dropped = drafts.delete(fromKey)
  if (moved || dropped) notify()
  return moved
}

export function draftEpochOf(key: string): number {
  if (!epochs.has(key)) epochs.set(key, 0)
  return epochs.get(key) as number
}

export function addDraftImage(key: string, epoch: number, img: DraftImage): boolean {
  // main の写しが捨てる url は置き場にも入れない（写しと食い違わないように）
  if (!isDraftImageUrl(img.url)) return false
  if ((epochs.get(key) ?? 0) !== epoch) return false
  const cur = getDraft(key)
  store(key, { ...cur, images: [...cur.images, img] })
  notify()
  return true
}

// 取り込み（縮小）の最中に会話・プロジェクトが替わっても、終わった画像は貼った鍵の下書きへ入る
export async function importDraftImages<F extends { name?: string; type: string }>(
  key: string, files: Iterable<F>, toDataUrl: (f: F) => Promise<string | null>,
): Promise<number> {
  const epoch = draftEpochOf(key)
  let added = 0
  for (const f of files) {
    const url = await toDataUrl(f)
    // main の写しが捨てる url は、そのファイルだけ飛ばして残りを続ける
    if (!url || !isDraftImageUrl(url)) continue
    if (!addDraftImage(key, epoch, { url, name: f.name || defaultImageName(f.type) })) break
    added++
  }
  return added
}

/** いまの下書きを全部（[鍵, 下書き] の組）。下書きは置き場と同じもの（写さない）。配列は呼ぶたびに新しい。並びは入れた順 */
export function listDrafts(): Array<[string, ComposerDraft]> {
  return [...drafts.entries()]
}

/** main の写しから戻す。画面に無い鍵だけを埋め、形の違うものは捨てる。世代には触れない。埋めた数を返す */
export function restoreDrafts(entries: unknown): number {
  if (!Array.isArray(entries)) return 0
  let filled = 0
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) continue
    const [key, value] = entry
    if (!isDraftKey(key) || drafts.has(key)) continue
    const draft = sanitizeComposerDraft(value)
    if (!draft) continue
    drafts.set(key, draft)
    filled++
  }
  if (filled > 0) notify()
  return filled
}

export function fitComposerHeight(el: { style: { height: string }; readonly scrollHeight: number }): void {
  el.style.height = 'auto'
  // 隠れている間に測ると 0 になり、高さ 0 の入力欄になるのを防ぐ
  el.style.height = el.scrollHeight > 0 ? `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT_PX)}px` : ''
}

export function resetComposerDraftsForTest(): void {
  drafts.clear()
  epochs.clear()
}
