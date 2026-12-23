// 自動のまとめの「失敗の数」（P-235・お金の歯止め）と「警告は1度だけ」の印（B'-3d-1b）を持つ main の1か所。
// turnRunner.ts（ターンの口）と convStore.ts（会話を空にする・消す口）の両方が読む。
// ここは electron にも convStore にも依存しない（循環の読み込みを避ける）。
// 永続化しない（Koto を終えれば全部消える）。
import { COMPACT_FAILURE_LIMIT } from '../../shared/chatTurn'

/** 失敗の数。鍵は shared/chatTurn.ts の compactFailureKey（JSON.stringify([会話, モデル, plan.from])）。 */
const failureCounts = new Map<string, number>()
/** 「まとめ失敗の警告は1度だけ」の印。鍵は会話（convDir。無ければ '@chat-app'）。 */
const warned = new Set<string>()

export function compactBlocked(key: string): boolean {
  return (failureCounts.get(key) ?? 0) >= COMPACT_FAILURE_LIMIT
}

export function compactFailed(key: string): void {
  failureCounts.set(key, (failureCounts.get(key) ?? 0) + 1)
}

/** 初回だけ true（印を立てる）。 */
export function compactWarnOnceFor(conv: string): boolean {
  if (warned.has(conv)) return false
  warned.add(conv)
  return true
}

/** 鍵の会話の部分。読めない鍵は null（捨てない側に倒す＝別の会話のものかもしれない）。 */
function convOfKey(key: string): string | null {
  try {
    const parsed = JSON.parse(key)
    return Array.isArray(parsed) && typeof parsed[0] === 'string' ? parsed[0] : null
  } catch {
    return null
  }
}

/**
 * その会話（convDir）の失敗の数と警告の印を捨てる（会話を空にした・消したとき）。
 * 別の会話の分は残す（掟11）。数だけ捨てて印を残すと、消したあとの会話が警告なしに3回で止まるため、両方を捨てる。
 */
export function discardCompactState(conv: string): void {
  for (const key of [...failureCounts.keys()]) {
    if (convOfKey(key) === conv) failureCounts.delete(key)
  }
  warned.delete(conv)
}

/** テスト用: 警告の印を空にする。本番コードはこれを呼ばない。 */
export function resetCompactWarnedForTest(): void {
  warned.clear()
}

/** テスト用: 失敗の数を空にする。本番コードはこれを呼ばない。 */
export function resetCompactFailuresForTest(): void {
  failureCounts.clear()
}
