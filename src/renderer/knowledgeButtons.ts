// knowledgeButtons.ts — 資料の窓の、一覧の右上のボタンの名前と、それを指す文（1か所）。
// 右上のボタンは、更新のあった資料があれば「全体を更新（N件）」、なければ「更新を確認」。一括の更新中は「更新しています…」で、どちらの名前も出ない。
// 取り込みが長引いたときの文は、**いま出ているほうの名前**を言う（出ていない名前を言わない）。

export const KNOWLEDGE_CHECK_LABEL = '↻ 更新を確認'
export const knowledgeUpdateAllLabel = (changedCount: number): string => `⬆ 全体を更新（${changedCount}件）`
export const KNOWLEDGE_UPDATING_LABEL = '更新しています…'

/** 右上のボタンに出ている名前。 */
export function knowledgeTopButtonLabel(s: { changedCount: number; refreshing: boolean }): string {
  if (s.changedCount > 0) return s.refreshing ? KNOWLEDGE_UPDATING_LABEL : knowledgeUpdateAllLabel(s.changedCount)
  return KNOWLEDGE_CHECK_LABEL
}

/** 取り込みに時間がかかっているときの文。押すボタンの名前は、いま出ているもの。どちらの名前も出ていない回（一括の更新中）は、ボタンを言わない。 */
export function knowledgePollTimedOutText(s: { changedCount: number; refreshing: boolean }): string {
  const label = knowledgeTopButtonLabel(s)
  if (label === KNOWLEDGE_UPDATING_LABEL) return '取り込みに時間がかかっています。更新が終わるまでお待ちください。'
  return `取り込みに時間がかかっています。しばらくして「${label}」を押してください。`
}
