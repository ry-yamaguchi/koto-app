// Koto のウィンドウが移ってよい先と、新しいウィンドウを開くかを決める（electron に触れない純粋な判断。main.ts は呼ぶだけ）。
// 試しの結果（2026-12-08・P-230）: 画面の中からの移動で別の HTML へ移ると、preload が付いたまま読み込まれた。
// loadFile は % を含むパスで再読み込みが止まった。そこで読み込む URL と守る先を同じ値（OwnPage）から作る。
import * as path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import { webUrlOf } from '../shared/webUrl'

/** 開発の版で Koto の画面を出す Vite の URL。 */
export const DEV_SERVER_URL = 'http://localhost:5173'

/** そのウィンドウ自身の画面。製品の版と文書のウィンドウは HTML のファイルのパス、開発の版は Vite の origin。 */
export type OwnPage =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'dev'; readonly origin: string }

/** allow＝移ってよい・external＝止めて既定のブラウザで開く・block＝黙って止める。 */
export type NavigationVerdict = 'allow' | 'external' | 'block'

/** 開発の版か。配布した版（isPackaged）は、NODE_ENV に関係なく開発の版にしない。 */
export function isDevRun(isPackaged: boolean, nodeEnv: string | undefined): boolean {
  return !isPackaged && nodeEnv === 'development'
}

/** Koto の画面の OwnPage（main.ts の RENDERER_PAGE を作る）。 */
export function rendererPageOf(isDev: boolean, indexPath: string): OwnPage {
  return isDev ? { kind: 'dev', origin: new URL(DEV_SERVER_URL).origin } : { kind: 'file', path: indexPath }
}

/** 読み込む URL。loadFile は % を URL に直さないので使わず、ここで作る（移ってよい先の判断と同じ値から）。 */
export function ownPageUrl(own: OwnPage): string {
  return own.kind === 'file' ? pathToFileURL(path.resolve(own.path)).href : `${own.origin}/`
}

/** 行き先の URL へ移ってよいか（純関数）。解析できない・分からないものは止める側。 */
export function decideNavigation(url: unknown, own: OwnPage): NavigationVerdict {
  const web = webUrlOf(url)
  if (web) {
    if (own.kind === 'dev' && web.origin === own.origin) {
      return web.username === '' && web.password === '' && (web.pathname === '/' || web.pathname === '/index.html') ? 'allow' : 'block'
    }
    return 'external'
  }
  if (typeof url !== 'string' || own.kind !== 'file') return 'block'
  let u: URL
  try { u = new URL(url) } catch { return 'block' }
  if (u.protocol !== 'file:') return 'block'
  try { return fileURLToPath(u) === path.resolve(own.path) ? 'allow' : 'block' } catch { return 'block' }
}

/** will-navigate の出来事の形（electron の Event<WebContentsWillNavigateEventParams> がこれを満たす）。 */
export interface NavigationEventLike {
  readonly url: string
  preventDefault(): void
}

/** will-navigate の出来事に判断を当てる。通さないものは止め、external のときだけ openExternal を1回呼ぶ。 */
export function guardNavigation(e: NavigationEventLike, own: OwnPage, openExternal: (url: string) => unknown): NavigationVerdict {
  const verdict = decideNavigation(e.url, own)
  if (verdict === 'allow') return verdict
  e.preventDefault()
  if (verdict === 'external') {
    // 渡すのは webUrlOf が確かめた URL の href（正規化した形）。
    const web = webUrlOf(e.url)
    if (web) openExternal(web.href)
  }
  return verdict
}

/** 新しいウィンドウは開かない。http・https だけ既定のブラウザで開く（setWindowOpenHandler の答え）。 */
export function guardWindowOpen(url: unknown, openExternal: (url: string) => unknown): { action: 'deny' } {
  // 渡すのは webUrlOf が確かめた URL の href（正規化した形）。
  const web = webUrlOf(url)
  if (web) openExternal(web.href)
  return { action: 'deny' }
}
