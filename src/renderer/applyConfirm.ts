// applyConfirm.ts — 共用型の【公開】で、押したあとに確認の窓を出すか（AppRunPanel.tsx の startApply から切り出し）。
//
// ── 確認は「増える・消える」ときだけ（2026-08-20 Ryosuke 指摘）──────────
// 更新だけの公開（作るものも消えるものも無い）は、押した時点で意図がはっきりしている。毎回もう一度押させるのは冗長。
// 確認を出すのは、新しく作る（＝費用が発生しうる）か、消える（＝取り返しがつかない）ときに限る。
//
// 保存場所の create は「あれば使う」だけで作らない（reuse・G-6。公開は保存場所を作らない）ので、費用の確認の理由に数えない。

type PlanLike = {
  hasDestructive: boolean
  actions: readonly { type: string; kind: string; reuse?: true }[]
}

export function applyNeedsConfirm(plan: PlanLike): boolean {
  return plan.hasDestructive
    || plan.actions.some(a => (a.type === 'create' && !(a.kind === 'bucket' && a.reuse)) || a.type === 'delete')
}
