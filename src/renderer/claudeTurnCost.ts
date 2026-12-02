// claudeTurnCost.ts — Claude の「その回の費用」を、SDK の会話の合計（total_cost_usd）から求める。
//
// 背景: SDK は resume すると保存された合計から続き、result の total_cost_usd は会話の合計になる。
// それをそのままその回の額として記録・表示すると、回ごとに合計が足し重ねられて今月の額が実際より多く出る。
// そこで、プロジェクトごとに「最後に見た会話の番号と合計」を覚え、差をその回の額にする。
// ⏹ で止めた回の result は画面へ届かない。SDK がその回の費用を保存していたときだけ、次の回の差に入る
// （2026-12-01 に本物の SDK と偽の API で測った: 返事の途中で止めた回は保存されず、次の回にも入らなかった）。

/** プロジェクトごとの「最後の会話の番号と合計」の保存キー接頭辞（claudeSession.ts と同じく、プロジェクトごとに最後の1つ）。 */
const KEY_PREFIX = 'sakura_claude_session_cost:'

export interface KnownClaudeCost { sessionId: string; totalUsd: number }
export interface ClaudeResultForCost { totalCostUsd: number; isError: boolean; resumedFrom: string | null }
export interface ClaudeTurnCostResult { costUsd: number | null; remember: boolean }

/** localStorage が使えないときのためのメモリの写し（同じ起動の間だけ）。 */
const memory = new Map<string, KnownClaudeCost>()

const keyFor = (projectDir: string) => `${KEY_PREFIX}${projectDir}`

/** その回の額を決める純関数。null は「分からない」（足さない）。remember は、合計を覚え直してよいか。 */
export function claudeTurnCost(r: ClaudeResultForCost, known: KnownClaudeCost | null): ClaudeTurnCostResult {
  const total = r.totalCostUsd
  if (!Number.isFinite(total) || total < 0) return { costUsd: null, remember: false }
  // 合計 0 の result（起動の失敗・クラッシュ時など）で、覚えた合計を 0 に書き換えると、次の回で会話全部の額が出る。
  // 成功でも失敗でも、合計 0 は覚え直さない（実際の回は 0 にならない）。
  const startupFailure = total === 0
  if (r.resumedFrom === null) return { costUsd: total, remember: true }
  if (known && known.sessionId === r.resumedFrom) {
    if (startupFailure) return { costUsd: 0, remember: false }
    if (total >= known.totalUsd) {
      const diff = Math.round((total - known.totalUsd) * 1e8) / 1e8
      return { costUsd: diff > 0 ? diff : 0, remember: true }
    }
    // 合計が始めからになった回（保存された会話の記録から費用の行が消えたとき）
    return { costUsd: total, remember: true }
  }
  // この直しの前からの会話の最初の1回。差が分からないので足さず、合計だけ覚える（次の回から差が出る）。
  return { costUsd: null, remember: !startupFailure }
}

function readKnown(projectDir: string): KnownClaudeCost | null {
  // メモリの写しは書くたびに更新され、会話のクリアで消える。起動中は localStorage より常に新しいので先に読む
  // （localStorage の保存だけが失敗して古い値が残る場合に、古い合計との差で額が過大になるのを防ぐ）。
  const mem = memory.get(projectDir)
  if (mem) return mem
  try {
    const raw = localStorage.getItem(keyFor(projectDir))
    if (raw) {
      const v = JSON.parse(raw)
      if (v && typeof v.sessionId === 'string' && v.sessionId && typeof v.totalUsd === 'number' && Number.isFinite(v.totalUsd) && v.totalUsd >= 0) {
        return { sessionId: v.sessionId, totalUsd: v.totalUsd }
      }
    }
  } catch {
    /* 読めない・壊れている → 無いものとして扱う */
  }
  return null
}

function writeKnown(projectDir: string, k: KnownClaudeCost): void {
  memory.set(projectDir, k)
  try { localStorage.setItem(keyFor(projectDir), JSON.stringify(k)) } catch { /* メモリの写しで続ける */ }
}

/** 会話を忘れるときに、覚えた合計も消す（claudeSession.ts の setClaudeSessionId(…, null) から呼ぶ。消す場所はここ1か所）。 */
export function forgetClaudeTurnCost(projectDir: string): void {
  memory.delete(projectDir)
  try { localStorage.removeItem(keyFor(projectDir)) } catch { /* 無視 */ }
}

/**
 * result の出来事から、その回の額を取り出し、必要なら合計を覚え直す。projectDir は、その回を始めたプロジェクト（掟11）。
 * null は「分からない」。
 */
export function takeClaudeTurnCost(
  projectDir: string,
  ev: { totalCostUsd: number; isError: boolean; resumedFrom: string | null; sessionId: string | null },
): number | null {
  const known = readKnown(projectDir)
  const { costUsd, remember } = claudeTurnCost(ev, known)
  if (remember) {
    const id = ev.sessionId ?? ev.resumedFrom
    if (id) writeKnown(projectDir, { sessionId: id, totalUsd: ev.totalCostUsd })
  }
  return costUsd
}
