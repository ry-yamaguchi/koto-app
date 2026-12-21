import { normDir } from './projectOpsView'

export type SwitchPorts = {
  // 未保存の確かめ（leaveProject）。false なら切り替えない
  leave: () => Promise<boolean>
  // プロジェクトに属する画面を閉じる
  closeScreens: () => void
  setDir: (dir: string | null) => void
}

// プロジェクトを切り替える手順（作者の決定 2026-12-08: 切り替えたら【公開】・💾・🗄・🕘 を閉じる）
export async function switchProjectDir(current: string | null, next: string | null, ports: SwitchPorts): Promise<boolean> {
  if (next !== null && next !== current) {
    if (!(await ports.leave())) return false
  }
  if (next !== current) ports.closeScreens()
  ports.setDir(next)
  return true
}

// パスがそのプロジェクトのフォルダの中か（フォルダそのものも中に数える）。dir が無ければ false
export function isPathInProject(path: string, dir: string | null | undefined): boolean {
  if (!dir) return false
  const base = normDir(dir)
  return path === base || path.startsWith(base + '/')
}

export type MetaOf<M> = { dir: string; meta: M | null } | null

// 読み終えた結果を入れてよいか（読み終えた時点で見ているプロジェクトのものだけ）
export function acceptProjectMeta<M>(prev: MetaOf<M>, incoming: { dir: string; meta: M | null }, viewingDir: string | null): MetaOf<M> {
  return incoming.dir === viewingDir ? incoming : prev
}

// いまのプロジェクトのメタ（別のプロジェクトのものは使わない）
export function projectMetaFor<M>(state: MetaOf<M>, currentDir: string | null): M | null {
  return state && currentDir && state.dir === currentDir ? state.meta : null
}
