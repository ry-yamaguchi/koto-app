// serverFilesText.ts — サーバのファイル（ServerFilesModal）の、アップロードが済んだあとの知らせの文（1か所）。
// main（remote:upload）の `backedUp` は「上書き前のコピー（cp）が成功したか」だけを言う。失敗の理由は区別しない
// （サーバにまだ無いファイルでも、権限・空き容量・接続の失敗でも false）。だから false を「新規のため」と言わない。

export function uploadDoneNotice(r: { backedUp: boolean; backupPath?: string | null }, remotePath: string): string {
  if (r.backedUp) return `アップロードしました。元のファイルは ${r.backupPath ?? `${remotePath}.bak-…`} に残しています。`
  return 'アップロードしました。バックアップは取れていません。'
}
