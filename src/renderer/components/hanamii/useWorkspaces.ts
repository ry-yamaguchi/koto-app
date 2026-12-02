// useWorkspaces.ts — HANAMII の【公開】の「手順2 ワークスペース」の持ち物（一覧・選択・取得の失敗）と、取り直し。
//
// 取得の失敗（wsError）は、公開の失敗（パネルの msg）とは**別の持ち物**。
//   ・取り直しの先頭で消す（古い失敗を、成功したあとに残さない）。失敗でだけ立てる。
//   ・認証情報の窓は【公開】の上に開くのでパネルは作り直されない。トークンを入れ直してワークスペースが取れても、
//     前の「認証に失敗しました」が手順5 の下に残っていた（5C 回9 の実機）。msg に混ぜると、公開の失敗まで巻き込んで消すので分ける。
//   ・取り直しは世代で守る: 古い応答（先に出した取り直しの遅い返事）が、新しい結果を上書きしない。
import { useState, useCallback, useRef } from 'react'
import { failureText } from '../../../shared/failureText'

export type HanamiiWorkspace = { id: string; name: string; role: string }

/** ワークスペースの一覧を取る口（window.electronAPI.hanamii.listWorkspaces と同じ形）。テストで差し替えやすいよう引数にしない既定を持つ。 */
type ListReply = { ok: boolean; workspaces?: HanamiiWorkspace[]; message?: string }

export const WORKSPACE_LOAD_FAILED = 'ワークスペースの取得に失敗しました'

export function useWorkspaces() {
  const [workspaces, setWorkspaces] = useState<HanamiiWorkspace[] | null>(null)
  const [workspaceId, setWorkspaceId] = useState('')
  const [wsError, setWsError] = useState('')
  const generation = useRef(0)

  const loadWorkspaces = useCallback(async (tk: string) => {
    const mine = ++generation.current
    setWsError('')
    let r: ListReply
    try {
      r = await window.electronAPI.hanamii.listWorkspaces(tk)
    } catch (e) {
      if (mine !== generation.current) return
      setWsError(failureText(e, { readOnly: true }))
      return
    }
    if (mine !== generation.current) return
    if (r.ok && r.workspaces) {
      const ws = r.workspaces
      setWorkspaces(ws)
      // 現在の workspaceId が新しい一覧に含まれていればそのまま維持、無ければ先頭にリセット
      setWorkspaceId(prev => (prev && ws.some(w => w.id === prev)) ? prev : (ws[0]?.id || ''))
    } else {
      setWsError(r.message ?? WORKSPACE_LOAD_FAILED)
    }
  }, [])

  return { workspaces, setWorkspaces, workspaceId, setWorkspaceId, wsError, loadWorkspaces }
}
