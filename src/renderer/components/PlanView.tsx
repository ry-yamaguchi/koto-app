import React from 'react'

// plan の各アクションを type で色分けするための Tailwind クラス
export function actionTone(type: CloudPlanAction['type']): { dot: string; label: string; text: string } {
  switch (type) {
    case 'create': return { dot: 'bg-brand-green', label: '作成', text: 'text-brand-green' }
    case 'update': return { dot: 'bg-brand-blue', label: '更新', text: 'text-brand-blue' }
    case 'delete': return { dot: 'bg-brand-red', label: '削除', text: 'text-brand-red' }
    default: return { dot: 'bg-ink-muted', label: '変更なし', text: 'text-ink-muted' }
  }
}

// リソース種別の日本語ラベル
export function kindLabel(kind: CloudResourceKind): string {
  switch (kind) {
    case 'registry': return 'レジストリ'
    case 'image': return 'イメージ'
    case 'apprun-app': return 'アプリ（AppRun）'
    case 'bucket': return '保存場所（データ）'
    default: return kind
  }
}

// ── プラン一覧表示（type で色分け・stateful バッジ・stateful delete 警告） ──
export function PlanView({ plan }: { plan: CloudPlan }) {
  if (plan.actions.length === 0) {
    return null
  }
  return (
    <div className="space-y-2">
      {plan.hasStatefulDelete && (
        <p className="text-xs text-white bg-brand-red-fill rounded-lg px-3 py-2 leading-relaxed font-semibold">
          保存場所のデータが消えます。
        </p>
      )}
      <ul className="divide-y divide-line">
        {plan.actions.map((a, i) => {
          // 公開の計画は registry を作らない（apply.ts で読み飛ばす）。借りるレジストリの行は「使用」と出す。
          const tone = a.blocked ? { dot: 'bg-brand-yellow', label: '使えません', text: 'text-brand-yellow' } : a.skipped ? { dot: 'bg-ink-muted', label: '使わない', text: 'text-ink-secondary' } : a.reuse ? { dot: 'bg-ink-muted', label: '使用', text: 'text-ink-secondary' } : actionTone(a.type)
          const destructive = a.type === 'delete'
          return (
            <li key={`${a.kind}:${a.name}:${i}`} className={`flex items-start gap-2 py-2 ${a.type === 'noop' && !a.skipped && !a.blocked ? 'opacity-60' : ''}`}>
              <span className={`flex-none mt-1.5 w-2 h-2 rounded-full ${tone.dot}`} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-xs font-semibold ${tone.text} ${destructive ? 'underline decoration-brand-red/60' : ''}`}>{tone.label}</span>
                  <span className="text-xs text-ink-secondary">{kindLabel(a.kind)}</span>
                  <span className="text-xs text-ink font-mono break-all">{a.name}</span>
                  {a.stateful && !a.skipped && !a.blocked && (
                    <span className="text-[10px] text-brand-blue border border-brand-blue/50 rounded px-1.5 py-0.5">データ保持</span>
                  )}
                  {destructive && a.stateful && (
                    <span className="text-[10px] text-white bg-brand-red-fill rounded px-1.5 py-0.5">データ削除</span>
                  )}
                </div>
                {!a.blocked && (a.type !== 'noop' || a.skipped) && (
                  <p className="text-[11px] text-ink-muted leading-relaxed mt-0.5 break-all">{a.description}</p>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
