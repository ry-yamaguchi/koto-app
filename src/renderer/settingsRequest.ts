// settingsRequest.ts — 「設定の窓を開いて、この節へ送って」という依頼の口（モジュール内の購読口）。
// チャット欄の上の「指示を編集…」などが依頼し、App.tsx が受けて設定の窓を開く。
// import を持たない（どの画面からも読めるように）。

export type SettingsSection = 'standard-instruction'

const listeners = new Set<(section: SettingsSection) => void>()

/** 設定の窓を開いて、その節へ送ってほしいと頼む。 */
export function requestOpenSettings(section: SettingsSection): void {
  for (const l of [...listeners]) l(section)
}

/** 依頼を受ける関数を登録する。戻り値は解除の関数。 */
export function subscribeSettingsRequest(listener: (section: SettingsSection) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
