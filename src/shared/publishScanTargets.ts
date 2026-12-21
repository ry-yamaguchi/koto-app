// publishScanTargets.ts — 公開されるファイルのうち、中身を読むもの・名前だけ見るもの・飛ばすものの分け方（純関数）。
// ロックファイル・素材・Koto のビルド設定の定義は、AI の確認と Koto の点検の両方がここを使う。

import { BUILD_CONFIG_FILES, looksSecretByName } from './publishExclude'
import type { ScanScope } from './securityFindings'

export type ScanTarget = 'scan' | 'secret-name' | 'skip'

// 依存の一覧（ロックファイル）。名前と版とハッシュが並ぶだけで、読んでも指摘は出ない。
// 変えたら docs/security-checks.md の一覧も同じ作業で直す（網は tests/securityChecksDoc.test.ts）
export const LOCKFILE_NAMES = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml'] as const
export const LOCKFILE_RE = new RegExp(`(^|\\/)(${LOCKFILE_NAMES.map(n => n.replace(/\./g, '\\.')).join('|')})$`, 'i')

/**
 * 表示用の素材ファイル。画像・フォント・音声・動画など、テキストとして読む対象にならないもの。
 * svg と pdf は含めない。
 */
// 変えたら docs/security-checks.md の一覧も同じ作業で直す（網は tests/securityChecksDoc.test.ts）
export const ASSET_FILE_EXTS = [
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp', 'tif', 'tiff',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'wav', 'ogg', 'm4a', 'mp4', 'webm', 'mov', 'avi',
] as const
export const ASSET_FILE_RE = new RegExp(`\\.(${ASSET_FILE_EXTS.join('|')})$`, 'i')

/**
 * Koto が管理するビルド設定か。利用者の作成物ではないので検査しない。名簿は publishExclude.ts の一元定義。
 */
export function isKotoBuildConfig(relPath: string): boolean {
  const base = relPath.split('/').pop() ?? relPath
  return (BUILD_CONFIG_FILES as readonly string[]).includes(base)
}

/**
 * 公開されるファイル（根からの相対パス）を、点検で読むか・名前だけ見るか・飛ばすかに分ける。
 * scope が 'github'（GitHub 保存の点検）では、ロックファイルとビルド設定も保存されるので読む（素材だけ飛ばす）。
 * 公開の点検では、これらは配信物から外れるので飛ばす。
 */
export function scanTargetOf(rel: string, scope: ScanScope = 'publish'): ScanTarget {
  if (looksSecretByName(rel)) return 'secret-name'
  if (ASSET_FILE_RE.test(rel)) return 'skip'
  if (scope === 'publish' && (LOCKFILE_RE.test(rel) || isKotoBuildConfig(rel))) return 'skip'
  return 'scan'
}

/** 他人が作ったライブラリのフォルダの名前（Python の仮想環境など）。前例は main/ipc/fs.ts の WALK_IGNORE_DIRS。 */
export const LIBRARY_DIR_NAMES = ['.venv', 'venv', 'site-packages', '__pycache__'] as const

/** rel（根からの相対パス）が、ライブラリのフォルダの中にあるか。フォルダの名前だけを見る（ファイルの名前は見ない）。 */
export function isInLibraryDir(rel: string): boolean {
  return rel.split('/').slice(0, -1).some(d => (LIBRARY_DIR_NAMES as readonly string[]).includes(d))
}
