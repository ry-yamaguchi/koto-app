// ウィンドウ関連の IPC（win:*）。deps: setHasUnsavedChanges・requestQuitAfterSave を受ける。
import { ipcMain } from 'electron'
import type { IpcDeps } from './types'

export function registerWindowHandlers(deps: IpcDeps) {
  // レンダラからの未保存状態の通知
  ipcMain.on('win:dirty', (_, dirty: boolean) => { deps.setHasUnsavedChanges(dirty) })

  // レンダラからの実行中状態の通知。busy/label は「何かしら実行中か」（自動更新の再起動ゲート）、
  // closeBlockingBusy/closeBlockingLabel は「閉じると本当に中断されるか」（終了時の
  // 「実行中です」警告。B'-3d-3: AI応答は main でターンが完走するため対象外になった）。
  // closeBlockingDetail/closeBlockingConfirm はその警告文言の差し替え（roadmap #14）。
  ipcMain.on('win:busy', (_, busy: boolean, label: string, closeBlockingBusy: boolean, closeBlockingLabel: string, closeBlockingDetail: string, closeBlockingConfirm: string) => {
    deps.setBusy(busy, label, closeBlockingBusy, closeBlockingLabel, closeBlockingDetail, closeBlockingConfirm)
  })

  // 画面が全部を保存できたら呼ぶ → 確認で選んだ道（閉じる・終了）を続ける（closeGuard.ts の afterSaveAll）
  ipcMain.handle('win:quit-after-save', () => {
    deps.requestQuitAfterSave()
  })
}
