import { normDir } from './projectOpsView'

// もうプロジェクトへ入れた画像（プロジェクトのフォルダごと）。別のプロジェクトの分は使わない。
export type SavedImages = ReadonlyMap<string, ReadonlySet<string>>

// 入れ終えた画像を足した新しい Map を返す（元は変えない。鍵は normDir）
export function addSavedImages(map: SavedImages, projectDir: string, urls: readonly string[]): SavedImages {
  const key = normDir(projectDir)
  const next = new Map(map)
  next.set(key, new Set([...(map.get(key) ?? []), ...urls]))
  return next
}

// その画像を、そのプロジェクトへ入れ終えているか
export function isSavedImage(map: SavedImages, projectDir: string | null | undefined, url: string): boolean {
  if (!projectDir) return false
  return map.get(normDir(projectDir))?.has(url) ?? false
}
