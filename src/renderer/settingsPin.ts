// settingsPin.ts — 設定の窓で、送った先の枠（更新・標準指示）を、短いあいだ送り直す先として覚える。
// 上の枠が読み込みで伸びて下の枠がずれる（P-83）ので、期限（3秒）までは伸びるたびに同じ先へ送り直す。
// 判断だけを持つ純粋な部品（DOM にもタイマーにも触れない。期限の時刻と比べるだけ）。

export const SETTINGS_PIN_MS = 3000

export type SettingsPin<T> = {
  /** 送った先を覚える。あとの依頼が先の依頼の送り先を置き換える。 */
  pinTo(el: T | null, now: number): void
  /** 伸びたとき。送り直す先（期限内なら）か null。 */
  onResize(now: number): T | null
  /** 利用者が窓の中を動かしたらやめる。 */
  stop(): void
}

export function createPin<T>(): SettingsPin<T> {
  let target: T | null = null
  let until = 0
  return {
    pinTo(el, now) { target = el; until = now + SETTINGS_PIN_MS },
    onResize(now) { return now < until ? target : null },
    stop() { until = 0 },
  }
}
