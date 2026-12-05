// hintLeft.ts — 【試す】の案内の吹き出しの左端を決める。
// バーのすぐ下の左はファイル一覧の頭（切り替えボタン）。吹き出しはそれを隠さないよう、一覧の右端より右へずらす。

export interface RectLike { left: number; right: number; width: number }

const BASE = 12
const BUBBLE_WIDTH = 320

/** 吹き出しの左端（バーの左端からの px）。一覧が無い・幅0・バーより左にある・右に 320px 入らないときは 12。 */
export function hintLeftOf(bar: RectLike, sidebar: RectLike | null): number {
  if (!sidebar || sidebar.width <= 0 || sidebar.right <= bar.left) return BASE
  const left = sidebar.right - bar.left + BASE
  if (left + BUBBLE_WIDTH > bar.width) return BASE
  return left
}
