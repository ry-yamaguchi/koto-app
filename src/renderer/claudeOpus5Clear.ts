// claudeOpus5Clear.ts — 0.6.45 の最初の起動で1回だけ、設定（とプロジェクトの記憶）の Opus 5（claude-opus-5）を外す。
// 0.6.44 までの Koto は、利用者が選んでいなくても Opus 5 を書いていた（新規作成・チャット欄の自己修復）。選んだ値と見分けられないので、
// 作者の決定（2026-12-08）で一律に外す。印を置き、2回目からは何もしない（外したあと利用者が選び直した Opus 5 は残る）。
import { CLAUDE_MODEL_KEY } from './claudeMode'
import { PROJECT_AI_KEY_PREFIX } from './projectAi'

export const OPUS5_CLEAR_MARK_KEY = 'koto_claude_opus5_cleared'
const OPUS5 = 'claude-opus-5'

/**
 * 設定とプロジェクトの記憶の Opus 5 を外す。印があれば何もしない（null）。途中で投げたら印を書かず null（次の起動でやり直す）。
 * projects が false のときは設定だけ。外したあとの知らせ（notifyAiChoiceChanged）は、描画より前に呼ぶので要らない。
 */
export function clearSilentOpus5Once(o: { projects: boolean }): { settings: boolean; projects: number } | null {
  try {
    if (localStorage.getItem(OPUS5_CLEAR_MARK_KEY) !== null) return null
    let settings = false
    if (localStorage.getItem(CLAUDE_MODEL_KEY) === OPUS5) {
      localStorage.removeItem(CLAUDE_MODEL_KEY)
      settings = true
    }
    let projects = 0
    if (o.projects) {
      // 書き換えで長さが変わるので、鍵を先に全部集める
      const keys: string[] = []
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k !== null && k.startsWith(PROJECT_AI_KEY_PREFIX)) keys.push(k)
      }
      for (const k of keys) {
        const raw = localStorage.getItem(k)
        if (!raw) continue
        let p: Record<string, unknown> | null = null
        try { p = JSON.parse(raw) as Record<string, unknown> | null } catch { continue }
        if (!p || typeof p !== 'object' || p.v !== 1 || p.claudeModel !== OPUS5) continue
        const next = { ...p }
        delete next.claudeModel
        if (!next.brain && !next.sakuraModel && !next.instruction) localStorage.removeItem(k)
        else localStorage.setItem(k, JSON.stringify(next))
        projects++
      }
    }
    // 印は最後（外す前に書くと、途中で投げたとき外し損ねる）
    localStorage.setItem(OPUS5_CLEAR_MARK_KEY, '1')
    return { settings, projects }
  } catch {
    return null
  }
}
