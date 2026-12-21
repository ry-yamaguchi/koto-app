// 入力欄の打ちかけの「形」と、その確かめ。画面の置き場（composerDrafts.ts）と
// main の写しの両方がこの1か所を呼ぶ。React にも electron にも依存しない。
// 片方だけ緩い・違うと、写しにだけ残る鍵や、置き場にだけある下書きができる。
import type { AssetPurpose } from './assetImport'

/**
 * 添付中の画像。**名前も持つ**（プロジェクトへ入れるときのファイル名に使う。
 * 貼り付けた画像には元の名前が無いので、その場で付ける・2026-08-19）。
 * （ChatPanel.tsx の pendingImages の上にあったコメント。composerDrafts.ts を経てここへ移した）
 */
export type DraftImage = { readonly url: string; readonly name: string }
export type ComposerDraft = {
  readonly text: string
  readonly images: readonly DraftImage[]
  /** IDEモードの「画像を使う」の印。画像が0枚のときは必ず null。チャットモードは使わない（いつも null） */
  readonly assetChoice: AssetPurpose | null
}
/** 画面の置き場から main の写しへ送る操作（composerDrafts:apply）。text は画像を送らない（打鍵のたびに data URL を写さない） */
export type ComposerDraftMirrorOp =
  | { readonly kind: 'put'; readonly key: string; readonly draft: ComposerDraft }
  | { readonly kind: 'text'; readonly key: string; readonly text: string; readonly assetChoice: AssetPurpose | null }
  | { readonly kind: 'delete'; readonly key: string }
  | { readonly kind: 'forgetUnder'; readonly base: string }
/** 捨てる口（forgetDraft・forgetIdeDraftsUnder）が送る操作 */
export type DraftForgetOp = Extract<ComposerDraftMirrorOp, { kind: 'delete' | 'forgetUnder' }>

// 印の値の一覧
const ASSET_CHOICES = ['app', 'material'] as const satisfies readonly AssetPurpose[]

// AssetPurpose に値が増えたら、ここで型の検査が落ちる（印の確かめが新しい値を黙って捨てないように）
type MissingChoice = Exclude<AssetPurpose, (typeof ASSET_CHOICES)[number]>
const choicesCoverAll: [MissingChoice] extends [never] ? true : never = true

function isChoice(v: unknown): v is AssetPurpose {
  return (ASSET_CHOICES as readonly unknown[]).includes(v)
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 会話（chat:）かプロジェクト（ide:）の鍵。長さの上限は置かない */
export function isDraftKey(v: unknown): v is string {
  return typeof v === 'string' && (v.startsWith('chat:') || v.startsWith('ide:'))
}

// 画面の置き場の入口と main の写しが同じこれを通す（片方だけ緩いと、写しが黙って食い違う）
export function isDraftImageUrl(v: unknown): v is string {
  return typeof v === 'string' && v.startsWith('data:image/')
}

/** そのプロジェクトとその下の鍵か。base が空なら偽（空だと絶対パスの鍵が全部当たる） */
export function isIdeKeyUnder(key: string, base: string): boolean {
  if (base === '') return false
  return key === 'ide:' + base || key.startsWith('ide:' + base + '/')
}

/** 形が違えば null（直さず捨てる・読み替えない）。合えば余分なものを落とした新しいオブジェクト */
export function sanitizeComposerDraft(v: unknown): ComposerDraft | null {
  if (!isObj(v)) return null
  const { text, images, assetChoice } = v
  if (typeof text !== 'string' || !Array.isArray(images)) return null
  if (assetChoice !== null && !isChoice(assetChoice)) return null
  const out: DraftImage[] = []
  for (const im of images) {
    if (!isObj(im) || !isDraftImageUrl(im.url) || typeof im.name !== 'string') return null
    out.push({ url: im.url, name: im.name })
  }
  if (out.length === 0 && assetChoice !== null) return null
  if (text === '' && out.length === 0) return null
  return { text, images: out, assetChoice }
}

export function sanitizeMirrorOp(v: unknown): ComposerDraftMirrorOp | null {
  if (!isObj(v)) return null
  switch (v.kind) {
    case 'put': {
      if (!isDraftKey(v.key)) return null
      const draft = sanitizeComposerDraft(v.draft)
      return draft ? { kind: 'put', key: v.key, draft } : null
    }
    case 'text':
      if (!isDraftKey(v.key) || typeof v.text !== 'string') return null
      if (v.assetChoice !== null && !isChoice(v.assetChoice)) return null
      return { kind: 'text', key: v.key, text: v.text, assetChoice: v.assetChoice }
    case 'delete':
      return isDraftKey(v.key) ? { kind: 'delete', key: v.key } : null
    case 'forgetUnder':
      return typeof v.base === 'string' && v.base !== '' ? { kind: 'forgetUnder', base: v.base } : null
    default:
      return null
  }
}
