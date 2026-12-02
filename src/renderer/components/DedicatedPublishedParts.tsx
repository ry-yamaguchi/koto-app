import type { ReactNode } from 'react'
import CopyButton from './CopyButton'
import type { ApprunDedicatedRecord } from '../../shared/publishMeta'
import type { DedicatedVerifyOutcome } from '../../shared/publishVerify'
import { dnsGuidanceLines, liveBlockCoversResultDns, publishedLineText, showDnsGuidanceExpanded } from '../../shared/publishLabels'

// DedicatedPublishedParts.tsx — 専有型 手順8の「公開中」の枠と、公開の結果の枠の DNS の案内（AppRunDedicatedPanel.tsx から切り出した）。
// 2つの枠は同じ案内（A レコード・IP・404・https）を出すので、同じ画面に2回出さない（判断は shared/publishLabels.ts の liveBlockCoversResultDns）。
// 描くだけ。ボタン（IP の再取得・公開先の確認）は親が作って渡す。

/** 「公開中」の枠（記録に applicationID があるときだけ親が出す）。 */
export function DedicatedLiveBlock({ appRecord, lbRefreshButton, siteCheckBlock }: {
  appRecord: ApprunDedicatedRecord
  lbRefreshButton: ReactNode
  siteCheckBlock: ReactNode
}) {
  const ips = appRecord.lbAddresses ?? []
  return (
    <div className="space-y-1">
      <p className="text-xs text-brand-green leading-relaxed select-text">
        {publishedLineText(appRecord, iso => new Date(iso).toLocaleString('ja-JP'))}
      </p>
      {ips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink">
          <span>DNS の A レコード:</span>
          {ips.map(ip => (
            <span key={ip} className="flex items-center gap-1"><span className="font-mono select-text">{ip}</span><CopyButton text={ip} title="IPをコピー" /></span>
          ))}
        </div>
      ) : (
        <div className="space-y-1">
          <p className="text-xs text-brand-yellow leading-relaxed">IP がまだ付いていません。数分かかることがあります。</p>
          {lbRefreshButton}
        </div>
      )}
      {dnsGuidanceLines(appRecord.hosts?.[0] ?? '（ホスト名不明）').map((line, i) => (
        <p key={i} className="text-[11px] text-ink-muted leading-relaxed">{line}</p>
      ))}
      {siteCheckBlock}
    </div>
  )
}

/**
 * 公開の結果の枠の DNS の案内。「公開中」の枠が同じホスト名・同じ IP を出しているときは、何も出さない（null）。
 * 出す回: 「公開中」の枠が出ない・ホスト名か IP が違う・IP が取れていない。
 */
export function DedicatedResultDns({ appRecord, verify, lbAddresses, hostTrimmed, lbRefreshButton }: {
  appRecord: ApprunDedicatedRecord | null
  verify: DedicatedVerifyOutcome | null | undefined
  lbAddresses: string[] | null | undefined
  hostTrimmed: string
  lbRefreshButton: ReactNode
}) {
  if (liveBlockCoversResultDns(appRecord, hostTrimmed, lbAddresses)) return null
  const dnsBlock = (
    <>
      <p className="text-xs font-semibold text-ink leading-relaxed">DNS の A レコードを次の IP に向けてください:</p>
      {lbAddresses && lbAddresses.length > 0 ? (
        <ul className="text-xs text-ink-secondary space-y-0.5 pl-1">
          {lbAddresses.map(ip => (
            <li key={ip} className="flex items-center gap-2"><span className="font-mono select-text">{ip}</span><CopyButton text={ip} title="IPをコピー" /></li>
          ))}
        </ul>
      ) : (
        <div className="space-y-1">
          <p className="text-xs text-brand-yellow leading-relaxed">IP を取得できませんでした。再取得するか、コントロールパネルで確認してください。</p>
          {lbRefreshButton}
        </div>
      )}
      {dnsGuidanceLines(hostTrimmed).map((line, i) => (
        <p key={i} className="text-[11px] text-ink-muted leading-relaxed">{line}</p>
      ))}
    </>
  )
  return showDnsGuidanceExpanded(verify) ? dnsBlock : (
    <details className="rounded-lg border border-line bg-overlay p-3">
      <summary className="cursor-pointer select-none text-xs font-semibold text-ink-secondary hover:text-ink">アプリが応答したら、DNS の設定に進みます</summary>
      <div className="mt-2 space-y-2">{dnsBlock}</div>
    </details>
  )
}
