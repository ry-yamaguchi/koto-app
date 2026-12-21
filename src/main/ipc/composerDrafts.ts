// composerDrafts.ts — チャットの打ちかけの写しの IPC（composerDrafts:*）。P-228。
// 持ち主は画面の src/renderer/composerDrafts.ts。写し（メモリだけ）は src/main/composerDraftStore.ts。ここは ipcMain.handle への薄い配線だけ（掟6）。
// 送り手では分けない（Koto の画面のウィンドウは同時に1つ。作り直したウィンドウからも同じ写しを読む）。
// 画面の終わり（ウィンドウを閉じる・再読み込み・画面の異常）でも写しは消さない。Koto を終えると、プロセスと一緒に消える。
// 受け口の本体は同期のまま（届いた順に当てる）。中身はどこにも出さない（利用者が貼った秘密が入りうる）。
import { ipcMain } from 'electron'
import { applyComposerDraftOps, composerDraftSnapshot } from '../composerDraftStore'

export function registerComposerDraftsHandlers(): void {
  // 画面の置き場が変わるたびに届く（打鍵ごと。画像は変わったときだけ）。形の違う操作は捨てる
  ipcMain.handle('composerDrafts:apply', (_e, ops: unknown) => { applyComposerDraftOps(ops) })
  // 画面の始まり（ウィンドウを作り直したとき・再読み込みのとき）に1回。読んでも消さない
  ipcMain.handle('composerDrafts:snapshot', () => composerDraftSnapshot())
}
