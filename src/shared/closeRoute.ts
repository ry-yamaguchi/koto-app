// closeRoute.ts — Koto のウィンドウが閉じようとしている道。main（closeGuard.ts）と画面（保存できなかったときの知らせ）が同じ型を使う。
/**
 * 'quit': ⌘Q・Dock の「終了」・メニューの「Koto を終了」など、Koto ごと終える途中（before-quit を通ったあと）。
 * 'close': ウィンドウの閉じるボタン・⌘W など、ウィンドウだけを閉じる。
 * 値を読むときは 'quit' だけを終了の道とし、ほかはすべて閉じる道として読む（終了していないのに終了の話をしない）。
 */
export type CloseRoute = 'quit' | 'close'
