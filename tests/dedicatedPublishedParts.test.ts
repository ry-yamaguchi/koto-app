import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DedicatedLiveBlock, DedicatedResultDns } from '../src/renderer/components/DedicatedPublishedParts'
import { publishedLineText, liveBlockCoversResultDns, dnsGuidanceLines } from '../src/shared/publishLabels'

// 専有型 手順8の「公開中」の枠と、公開の結果の DNS の案内を、実物の部品で描いて固定する（2026-12-02）。
// 同じ案内（A レコード・IP・404・https）が同じ画面に2回出ない。ただし、IP の案内が画面から消える回は作らない。

const IP_A = '203.0.113.10'
const IP_B = '203.0.113.20'
const HOST = 'app.example.com'
const rec = (over: Record<string, unknown> = {}) => ({
  applicationID: 'app-1', hosts: [HOST], lbAddresses: [IP_A], activeVersion: 1, appPublishedAt: '2026-11-18T05:22:00.000Z', ...over,
}) as any
const BTN = React.createElement('button', null, 'IP を再取得')
const live = (r: any) => renderToStaticMarkup(React.createElement(DedicatedLiveBlock, { appRecord: r, lbRefreshButton: BTN, siteCheckBlock: React.createElement('i', null, 'SITE') }))
const result = (r: any, o: { host?: string; ips?: string[] | null; verify?: any } = {}) => renderToStaticMarkup(React.createElement(DedicatedResultDns, {
  appRecord: r, verify: o.verify ?? 'ok', lbAddresses: o.ips === undefined ? [IP_A] : o.ips, hostTrimmed: o.host ?? HOST, lbRefreshButton: BTN,
}))
const count = (h: string, w: string) => h.split(w).length - 1
const GUIDE_404 = 'IP を直接開くと 404 になります'
const GUIDE_HTTPS = 'https は、A レコードを設定し、証明書が発行されたあとに開けます。'

describe('「公開中」の1行: 版と日時を続けて読ませない', () => {
  it('バージョン 1（日時）の形で、日時が括弧に入る', () => {
    const t = publishedLineText(rec(), () => '2026/11/18 14:22:00')
    expect(t).toBe(`公開中: https://${HOST}/　バージョン 1（2026/11/18 14:22:00）`)
    expect(t).not.toMatch(/バージョン \d+\d{4}/)
  })
  it('版・日時・ホスト名が無いときも、括弧で区切る', () => {
    expect(publishedLineText({ hosts: null, activeVersion: null, appPublishedAt: null }, () => 'x'))
      .toBe('公開中: https://（ホスト名不明）/　バージョン 不明（公開日時不明）')
  })
  it('実物の枠にも、その1行が出る', () => {
    const h = live(rec())
    expect(h).toContain('バージョン 1（')
    expect(h).toContain('）')
  })
})

describe('DNS の案内の言い方', () => {
  it('https の文は1文で、確認できていない旨を付けない', () => {
    expect(dnsGuidanceLines(HOST)[1]).toBe(GUIDE_HTTPS)
  })
})

describe('liveBlockCoversResultDns: 同じホスト名・同じ IP のときだけ true', () => {
  it.each([
    ['同じ', rec(), HOST, [IP_A], true],
    ['IP の並びだけ違う', rec({ lbAddresses: [IP_A, IP_B] }), HOST, [IP_B, IP_A], true],
    ['記録が無い', null, HOST, [IP_A], false],
    ['記録に applicationID が無い', rec({ applicationID: null }), HOST, [IP_A], false],
    ['ホスト名が違う', rec(), 'other.example.com', [IP_A], false],
    ['記録のホスト名が無い', rec({ hosts: [] }), HOST, [IP_A], false],
    ['記録の IP が空', rec({ lbAddresses: [] }), HOST, [IP_A], false],
    ['記録の IP が無い', rec({ lbAddresses: undefined }), HOST, [IP_A], false],
    ['結果の IP が空', rec(), HOST, [], false],
    ['結果の IP が無い', rec(), HOST, null, false],
    ['IP が違う', rec(), HOST, [IP_B], false],
    ['IP の数が違う', rec(), HOST, [IP_A, IP_B], false],
  ] as const)('%s', (_n, r, host, ips, expected) => {
    expect(liveBlockCoversResultDns(r as any, host, ips as any)).toBe(expected)
  })
})

describe('実物を描く: 2つの枠を並べて、案内が2回出ない・消えない', () => {
  it('同じホスト名・同じ IP: 案内は「公開中」の枠の1回だけ。結果の枠は何も出さない', () => {
    const r = rec()
    expect(result(r)).toBe('')
    const all = live(r) + result(r)
    expect(count(all, IP_A)).toBe(1)
    expect(count(all, GUIDE_404)).toBe(1)
    expect(count(all, GUIDE_HTTPS)).toBe(1)
    expect(count(all, 'DNS の A レコード')).toBe(1)
  })
  it('応答していない回（no-backend）でも、同じなら重ねない', () => {
    const r = rec()
    expect(result(r, { verify: 'no-backend' })).toBe('')
  })
  it('「公開中」の枠が出ない（記録が無い）: 結果の枠が IP と案内を出す', () => {
    const h = result(null)
    expect(count(h, IP_A)).toBe(1)
    expect(h).toContain('DNS の A レコードを次の IP に向けてください:')
    expect(count(h, GUIDE_404)).toBe(1)
    expect(count(h, GUIDE_HTTPS)).toBe(1)
  })
  it('ホスト名が違う: 結果の枠は、結果のホスト名で案内を出す', () => {
    const r = rec()
    const h = result(r, { host: 'new.example.com' })
    expect(h).toContain('https://new.example.com/')
    expect(h).toContain(IP_A)
    expect(count(h, GUIDE_404)).toBe(1)
  })
  it('IP が違う: 結果の枠は新しい IP を出す（古い記録の IP だけが画面に残らない）', () => {
    const r = rec()
    const all = live(r) + result(r, { ips: [IP_B] })
    expect(all).toContain(IP_A)
    expect(all).toContain(IP_B)
    expect(count(all, GUIDE_404)).toBe(2)
  })
  it('記録の IP が空: 「公開中」の枠は「まだ付いていません」。結果の枠が IP を出す', () => {
    const r = rec({ lbAddresses: [] })
    expect(live(r)).toContain('IP がまだ付いていません')
    const h = result(r)
    expect(h).toContain(IP_A)
    expect(h).toContain('DNS の A レコードを次の IP に向けてください:')
  })
  it('結果の IP が取れていない: 結果の枠は「取得できませんでした」と再取得のボタンを出す', () => {
    const h = result(rec(), { ips: [] })
    expect(h).toContain('IP を取得できませんでした')
    expect(h).toContain('IP を再取得')
  })
  it('応答していない回で重ならないとき（記録なし）: 案内は閉じた <details> に畳まれ、中に IP がある', () => {
    const h = result(null, { verify: 'no-backend' })
    expect(h).toContain('<details')
    expect(h).toContain('アプリが応答したら、DNS の設定に進みます')
    expect(h).toContain(IP_A)
  })

  // 全部の組み合わせで: 結果が持つ IP は、2つの枠を合わせて画面のどこかに必ず出る。
  const records = [null, rec(), rec({ applicationID: null }), rec({ lbAddresses: [] }), rec({ hosts: ['x.example.com'] }), rec({ lbAddresses: [IP_B] })]
  const resultIps: Array<string[] | null> = [[IP_A], [IP_A, IP_B], [IP_B], [], null]
  const verifies = ['ok', 'no-backend', 'error-status', undefined]
  const cases: Array<[number, number, number]> = []
  for (let i = 0; i < records.length; i++) for (let j = 0; j < resultIps.length; j++) for (let k = 0; k < verifies.length; k++) cases.push([i, j, k])
  it.each(cases)('記録%i・結果の IP %i・確認%i: IP の案内が画面から消えず、同じ案内が2回出ない', (i, j, k) => {
    const r = records[i]
    const ips = resultIps[j]
    const liveShown = !!(r && r.applicationID)
    const all = (liveShown ? live(r) : '') + result(r, { ips, verify: verifies[k] })
    for (const ip of ips ?? []) expect(all, `IP ${ip}`).toContain(ip)
    // 404 の案内は、どちらかの枠が必ず出す（IP の案内が消えない）
    expect(count(all, GUIDE_404)).toBeGreaterThanOrEqual(1)
    // 同じホスト名・同じ IP を両方が出す回は、無い
    const covers = liveBlockCoversResultDns(r, HOST, ips)
    if (covers) expect(count(all, GUIDE_404)).toBe(1)
    // 結果の枠が出す回は、IP が無い（取れていない）なら再取得の道がある
    if (!ips || ips.length === 0) expect(all).toContain('IP を再取得')
  })
})
