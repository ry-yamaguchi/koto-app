import React from 'react'
import Field from './Field'
import { TavilyTestButton, BraveTestButton } from '../CredentialsTestButtons'
import { WEB_SEARCH_SEND_NOTE } from '../../../shared/dataDestinationNotes'
import type { SearchProvider } from '../CredentialsModal'

// 認証情報の窓の「Web検索」カード（Tavily と Brave のキーと優先順位を1枠に統合）。CredentialsModal.tsx から切り出した
// （文と見た目は同じ。足したのは2つの接続テストのボタンと、Brave の断りだけ）。

export default function WebSearchCard({ tavilyKey, onTavilyKey, tavilySaved, braveKey, onBraveKey, braveSaved, searchPref, onSearchPref }: {
  tavilyKey: string
  onTavilyKey: (v: string) => void
  /** 接続テストにかけた値と比べる、保存済みの値（その項目の savedKeyOf） */
  tavilySaved: string | null
  braveKey: string
  onBraveKey: (v: string) => void
  braveSaved: string | null
  searchPref: SearchProvider
  onSearchPref: (p: SearchProvider) => void
}) {
  return (
    <div className="bg-surface/40 border border-line rounded-xl p-4 space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-ink">Web検索</h3>
        <p className="text-[11px] text-ink-muted mt-0.5">
          AIチャットの検索機能に使用。<b className="text-ink-secondary">どちらか一方の登録でOK</b>です。
        </p>
        <p className="text-[11px] text-ink-muted mt-0.5">{WEB_SEARCH_SEND_NOTE}</p>
      </div>
      <Field
        def={{ key: 'apiKey', label: 'Tavily APIキー（無料 月1,000回・クレカ不要 / app.tavily.com）', secret: true, placeholder: 'tvly-…' }}
        value={tavilyKey}
        onChange={onTavilyKey}
      />
      <TavilyTestButton apiKey={tavilyKey} saved={tavilySaved} />
      <Field
        def={{ key: 'apiKey', label: 'Brave Search APIキー（毎月$5のクレジットで約1,000回 / brave.com/search/api）', secret: true, placeholder: '発行したAPIキーを貼り付け' }}
        value={braveKey}
        onChange={onBraveKey}
      />
      <BraveTestButton apiKey={braveKey} saved={braveSaved} />
      <div>
        <label className="text-[11px] font-medium text-ink-secondary">優先して使うサービス（未登録側は自動でもう一方を使用）</label>
        <div className="flex gap-1.5 mt-1">
          {([['tavily', 'Tavily'], ['brave', 'Brave']] as [SearchProvider, string][]).map(([p, label]) => (
            <button
              key={p}
              onClick={() => onSearchPref(p)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                searchPref === p
                  ? 'sakura-gradient text-white border-transparent'
                  : 'bg-surface text-ink-secondary border-line hover:text-ink hover:border-sakura'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
