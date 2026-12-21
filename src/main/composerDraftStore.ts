// composerDraftStore.ts — チャットの打ちかけ（文・添付画像・「画像を使う」の印）の写し。P-228。
// 持ち主は画面の src/renderer/composerDrafts.ts。ここはメモリにだけ持つ写し
// （ディスクにも localStorage にも書かない・Koto を終えると消える）。
// ウィンドウを作り直したとき・再読み込みのときに、画面の始まりに1回返す。
// electron にも fs にも依存しない純粋なモジュール。中身は console・ログ・例外の文に出さない（利用者が貼った秘密が入りうる）。
import { sanitizeMirrorOp, sanitizeComposerDraft, isIdeKeyUnder, type ComposerDraft } from '../shared/composerDraftShape'

// 写しは1つ（送り手では分けない。Koto の画面のウィンドウは同時に1つ）
const drafts = new Map<string, ComposerDraft>()

/** 画面から届いた操作を順に当てる。形の違う操作は1つずつ捨てる。投げない */
export function applyComposerDraftOps(ops: unknown): void {
  if (!Array.isArray(ops)) return
  for (const raw of ops) {
    const op = sanitizeMirrorOp(raw)
    if (!op) continue
    switch (op.kind) {
      case 'put':
        drafts.set(op.key, op.draft)
        break
      case 'text': {
        // 写しに無い鍵は作らない（画像が分からない）
        const cur = drafts.get(op.key)
        if (!cur) break
        const next = sanitizeComposerDraft({ text: op.text, images: cur.images, assetChoice: op.assetChoice })
        if (next) drafts.set(op.key, next)
        break
      }
      case 'delete':
        drafts.delete(op.key)
        break
      case 'forgetUnder':
        for (const key of [...drafts.keys()]) {
          if (isIdeKeyUnder(key, op.base)) drafts.delete(key)
        }
        break
    }
  }
}

/** 写しを全部（[鍵, 下書き] の組の配列）。返すのは写し（中を書き換えても置き場は変わらない）。読んでも消さない */
export function composerDraftSnapshot(): Array<[string, ComposerDraft]> {
  return [...drafts].map(([key, d]) => [
    key,
    { text: d.text, images: d.images.map(i => ({ url: i.url, name: i.name })), assetChoice: d.assetChoice },
  ])
}

export function resetComposerDraftStoreForTest(): void {
  drafts.clear()
}
