// serverFilesText.ts — サーバーのファイル（ServerFilesModal）の、アップロードが済んだあとの知らせの文（1か所）。
// main（remote:upload）の `backedUp: false` は、元のファイルがサーバーに無いと確かめられた回だけ（それ以外は送らない）。
// それでも「新規のため」とは言わない（取れていないという事実だけを言う）。`backedUp: true` は場所を必ず持つ。
import { backupKeptText } from '../shared/serverEdit'

export function uploadDoneNotice(r: { backedUp: true; backupPath: string } | { backedUp: false }): string {
  if (r.backedUp) return `アップロードしました。${backupKeptText(r.backupPath)}`
  return 'アップロードしました。バックアップは取れていません。'
}
