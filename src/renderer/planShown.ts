// planShown.ts — 手順3 の計画の一覧と確認の窓に見せる計画（planner の計画は、保存場所の有無を問い合わせないので常に「使用」と言う）。
// 事前チェックが「保存場所が無く、保存場所なしで公開する」と確かめた保存場所の行だけを、その行の文で言い直す。
// 画面に見せる写しだけを作る。記録・確認が要るかの判断（applyNeedsConfirm）には、差し替える前の計画を使うこと。

type PreflightLike = { checks?: ReadonlyArray<{ id: string; note: string; skippedBucket?: string }> } | null | undefined

export function planShownWith(plan: CloudPlan | null, preflight: PreflightLike): CloudPlan | null {
  if (!plan) return plan
  const row = preflight?.checks?.find(c => c.id === 'storage' && typeof c.skippedBucket === 'string' && c.skippedBucket !== '')
  if (!row) return plan
  const hit = plan.actions.some(a => a.kind === 'bucket' && a.name === row.skippedBucket)
  if (!hit) return plan
  return {
    ...plan,
    actions: plan.actions.map(a =>
      a.kind === 'bucket' && a.name === row.skippedBucket ? { ...a, description: row.note, skipped: true as const } : a),
  }
}
