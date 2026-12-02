import React from 'react'
import CopyButton from '../CopyButton'
import { RegistryTestButton } from '../CredentialsTestButtons'

// 認証情報の窓の「コンテナレジストリ（自動管理）」カード。CredentialsModal.tsx から切り出した（文と見た目は同じ。足したのは接続テストのボタンだけ）。
// 値は【公開】→AppRun が自動作成・保存したもの（ここでは読み取り専用で状況表示）。保存済みの値なので、テストにかけた値と保存済みの値は同じ。

export type RegistryInfo = { name: string; user: string; password: string }

export default function RegistryCard({ regInfo, showRegPw, setShowRegPw, onClear }: {
  regInfo: RegistryInfo | null
  showRegPw: boolean
  setShowRegPw: (f: (v: boolean) => boolean) => void
  onClear: () => void | Promise<void>
}) {
  return (
    <div className="bg-surface/40 border border-line rounded-xl p-4 space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-ink">コンテナレジストリ（自動管理）</h3>
        <p className="text-[11px] text-ink-muted mt-0.5">
          公開時に自動で作成されます。通常は入力不要です。
        </p>
      </div>
      {regInfo ? (
        <div className="bg-elevated border border-line rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-brand-green font-medium">登録済み</span>
            <button
              onClick={onClear}
              className="text-[11px] text-ink-muted hover:text-brand-red transition-colors"
              title="登録を消去します。次回の【公開】で再作成されます。"
            >消去</button>
          </div>
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-ink-muted flex-none w-16">サーバ</span>
              <span className="text-ink font-mono break-all">{regInfo.name}.sakuracr.jp</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-ink-muted flex-none w-16">ユーザー</span>
              <span className="text-ink font-mono break-all">{regInfo.user}</span>
            </div>
            {/* ── パスワードは見えるようにする（2026-08-22 Ryosuke 指摘）──────
                ここだけ 👁 が無く、**利用者が自分の持ち物を取り出せなかった**。
                ほかのキーは利用者が発行して手元に控えがあるが、**この値は Koto が
                自動生成したもので Koto の中にしか存在しない**。見えないままだと、
                docker で自分のイメージを取ることも、Koto を離れることもできない。 */}
            <div className="flex items-center gap-2">
              <span className="text-ink-muted flex-none w-16">パスワード</span>
              <span className="text-ink font-mono break-all flex-1 select-text">{showRegPw ? regInfo.password : '••••••••'}</span>
              <button
                onClick={() => setShowRegPw(v => !v)}
                className="flex-none text-[11px] text-ink-muted hover:text-ink"
                title={showRegPw ? '隠す' : '表示'}
              >{showRegPw ? '🙈 隠す' : '👁 表示'}</button>
              <CopyButton text={regInfo.password} title="パスワードをコピー" />
            </div>
            <p className="text-[10px] text-ink-muted leading-relaxed">
              値は Koto が作ったもので、<b>ほかにコピーはありません</b>。
              <code>docker login {regInfo.name}.sakuracr.jp</code> にも使えます。
            </p>
          </div>
          <RegistryTestButton name={regInfo.name} user={regInfo.user} password={regInfo.password} />
        </div>
      ) : (
        <p className="text-[11px] text-ink-muted">未登録</p>
      )}
    </div>
  )
}
