// planShown.ts — 手順3 の計画の一覧と確認の窓に見せる計画（planner の計画は、保存場所の有無を問い合わせないので常に「使用」と言う）。
// 事前チェックが「保存場所が無く、保存場所なしで公開する」と確かめた行は、その行の文で言い直す（skipped）。
// 「保存場所が使えず止まる」と確かめた行には blocked を付ける（PlanView が「使えません」と出す）。
// 画面に見せる写しだけを作る。記録・確認が要るかの判断（applyNeedsConfirm）には、差し替える前の計画を使うこと。

type PreflightLike = { checks?: ReadonlyArray<{ id: string; note: string; skippedBucket?: string; blockedBucket?: string }> } | null | undefined

export function planShownWith(plan: CloudPlan | null, preflight: PreflightLike): CloudPlan | null {
  if (!plan) return plan
  const row = preflight?.checks?.find(c => c.id === 'storage' && ((typeof c.skippedBucket === 'string' && c.skippedBucket !== '') || (typeof c.blockedBucket === 'string' && c.blockedBucket !== '')))
  if (!row) return plan
  const skipped = typeof row.skippedBucket === 'string' && row.skippedBucket !== '' ? row.skippedBucket : null
  const blocked = skipped === null ? row.blockedBucket! : null
  const name = skipped ?? blocked
  const hit = plan.actions.some(a => a.kind === 'bucket' && a.name === name)
  if (!hit) return plan
  return {
    ...plan,
    actions: plan.actions.map(a => {
      if (a.kind !== 'bucket' || a.name !== name) return a
      return skipped !== null ? { ...a, description: row.note, skipped: true as const } : { ...a, blocked: true as const }
    }),
  }
}
