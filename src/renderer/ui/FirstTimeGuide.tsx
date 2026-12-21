import React from 'react'

// 折りたたみ式の 🔰 の案内。初期状態は閉じている。
export default function FirstTimeGuide({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="rounded-xl border border-brand-yellow/70 bg-surface p-3">
      <summary className="text-sm font-semibold text-ink cursor-pointer list-none flex items-center gap-1">
        {title}
      </summary>
      <div className="text-xs text-ink-secondary leading-relaxed mt-2 space-y-2">
        {children}
      </div>
    </details>
  )
}
