// URL が http・https かの判断の1か所（P-230）。
// main の移り先の守り（navigationGuard.ts）と、画面の href が使う。
// import を持たない。
/** http・https の URL なら解析したものを返す。それ以外（file:・javascript: など・解析できない・文字列でない）は null。 */
export function webUrlOf(url: unknown): URL | null {
  if (typeof url !== 'string') return null
  let u: URL
  try { u = new URL(url) } catch { return null }
  return u.protocol === 'http:' || u.protocol === 'https:' ? u : null
}

/** 画面のリンク（href）に使ってよい URL。http・https のときだけ正規化した文字を返し、ほかは undefined（リンクにしない）。 */
export function webHrefOf(url: unknown): string | undefined {
  return webUrlOf(url)?.href
}
