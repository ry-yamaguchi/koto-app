import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { createHash } from 'node:crypto'

// 0.6.28 の分（HANAMII の失敗の扱い・Brotli の緩和）の CHANGELOG が、実機で確かめた範囲を正しく言う（掟9）。
// 0.6.28 は 2026-11-11 に公開した（書きためていた `## [未リリース]` の節名が `## [0.6.28]` に変わった）。節は版の数で探す。
// 0.6.29 は 2026-11-11 に、0.6.30・0.6.31 は 2026-11-13 に、0.6.32 は 2026-11-18 に公開済み・0.6.33 は同じ日に公開の予定で、0.6.28 の節の上に（あれば1つずつ・上から 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 の順で）載る。最上部の並び（`[未リリース]`・0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29）は v0631Docs・v0630Docs・v0629Docs が見る。
// ここで見る並びは、0.6.28 の節がちょうど1つで、その次が公開済みの 0.6.27 の節で、0.6.27 の節が変わっていないこと。
// 0.6.26 以前の並びは v0625Docs・v0626Docs・v0627Docs が見る。
// 公開の木では CHANGELOG の版つきの見出しの角括弧が外れる（`## [0.6.27]` → `## 0.6.27`）ので、版の見出しは角括弧の有無によらず取る。
const CHANGELOG = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf-8')

/** CHANGELOG の `## ` で始まる節（先頭の説明は除く）。上から新しい順。 */
const sectionsOf = (changelog: string): string[] => changelog.split(/\n(?=## )/).filter(s => s.startsWith('## '))
const isUnreleased = (section: string): boolean => /^## \[?未リリース\]?(?![\w.-])/.test(section)
const isVersion = (version: string) => (section: string): boolean =>
  new RegExp(`^## \\[?${version.replace(/\./g, '\\.')}\\]?(?![\\w.-])`).test(section)
/** 公開済みの節を「変わっていない」と比べるための形（見出しの角括弧・節の間の区切り線・末尾の空白は無いものとする。本文は1文字も変えない）。 */
const frozenForm = (section: string): string =>
  section.replace(/^## \[(\d+\.\d+\.\d+)\]/, '## $1').replace(/(?:\s*\n---)?\s*$/, '')
const fingerprint = (section: string): string => createHash('sha256').update(frozenForm(section)).digest('hex')
/** 公開済みの 0.6.27 の節の指紋（`frozenForm` の形で）。 */
const FROZEN_0627 = '2f5321c3dc410974ac5d43bd0af16d1ea2eeed1bbf0db4548cf7bc0446bbb17e'

/** CHANGELOG の節の並びの問題（空なら問題なし）。実物と、書き換えた本文（下の試験）の両方に同じ検査をかける。 */
const changelogProblems = (changelog: string): string[] => {
  const sections = sectionsOf(changelog).filter(s => !isVersion('0.6.45')(s) && !isVersion('0.6.46')(s) && !isVersion('0.6.47')(s) && !isVersion('0.6.48')(s)) // 0.6.45・0.6.46・0.6.47・0.6.48 の節（0.6.44 の節の上に載る）の並びは v0645Docs・v0646Docs・v0647Docs・v0648Docs が見る
  const problems: string[] = []
  const unreleased = sections.filter(isUnreleased)
  if (unreleased.length > 1) problems.push(`[未リリース] の節が ${unreleased.length} 個ある`)
  if (unreleased.length >= 1 && !isUnreleased(sections[0])) problems.push('[未リリース] の節が、いちばん上にない')
  const released = sections.filter(isVersion('0.6.28'))
  if (released.length !== 1) problems.push(`0.6.28 の節が ${released.length} 個ある（1つのはず）`)
  else {
    const above = sections.slice(0, sections.indexOf(released[0]))
    const isNewer = (x: string): boolean => isVersion('0.6.44')(x) || isVersion('0.6.43')(x) || isVersion('0.6.42')(x) || isVersion('0.6.41')(x) || isVersion('0.6.40')(x) || isVersion('0.6.39')(x) || isVersion('0.6.38')(x) || isVersion('0.6.37')(x) || isVersion('0.6.36')(x) || isVersion('0.6.35')(x) || isVersion('0.6.34')(x) || isVersion('0.6.33')(x) || isVersion('0.6.32')(x) || isVersion('0.6.31')(x) || isVersion('0.6.30')(x) || isVersion('0.6.29')(x)
    const n32 = above.filter(isVersion('0.6.32'))
    const n35 = above.filter(isVersion('0.6.35'))
    const n36 = above.filter(isVersion('0.6.36'))
    const n38 = above.filter(isVersion('0.6.38'))
    const n39 = above.filter(isVersion('0.6.39'))
    const n40 = above.filter(isVersion('0.6.40'))
    const n41 = above.filter(isVersion('0.6.41'))
    const n43 = above.filter(isVersion('0.6.43'))
    const n44 = above.filter(isVersion('0.6.44'))
    const n42 = above.filter(isVersion('0.6.42'))
    const n37 = above.filter(isVersion('0.6.37'))
    const n34 = above.filter(isVersion('0.6.34'))
    const n33 = above.filter(isVersion('0.6.33'))
    const n31 = above.filter(isVersion('0.6.31'))
    const n30 = above.filter(isVersion('0.6.30'))
    const n29 = above.filter(isVersion('0.6.29'))
    if (above.some(s => !isUnreleased(s) && !isNewer(s))) problems.push('0.6.28 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 の節以外がある')
    if (n36.length > 1) problems.push(`0.6.36 の節が ${n36.length} 個ある`)
    if (n38.length > 1) problems.push(`0.6.38 の節が ${n38.length} 個ある`)
    if (n39.length > 1) problems.push(`0.6.39 の節が ${n39.length} 個ある`)
    if (n40.length > 1) problems.push(`0.6.40 の節が ${n40.length} 個ある`)
    if (n41.length > 1) problems.push(`0.6.41 の節が ${n41.length} 個ある`)
    if (n43.length > 1) problems.push(`0.6.43 の節が ${n43.length} 個ある`)
    if (n44.length > 1) problems.push(`0.6.44 の節が ${n44.length} 個ある`)
    if (n42.length > 1) problems.push(`0.6.42 の節が ${n42.length} 個ある`)
    if (n37.length > 1) problems.push(`0.6.37 の節が ${n37.length} 個ある`)
    if (n35.length > 1) problems.push(`0.6.35 の節が ${n35.length} 個ある`)
    if (n34.length > 1) problems.push(`0.6.34 の節が ${n34.length} 個ある`)
    if (n33.length > 1) problems.push(`0.6.33 の節が ${n33.length} 個ある`)
    if (n32.length > 1) problems.push(`0.6.32 の節が ${n32.length} 個ある`)
    if (n31.length > 1) problems.push(`0.6.31 の節が ${n31.length} 個ある`)
    if (n30.length > 1) problems.push(`0.6.30 の節が ${n30.length} 個ある`)
    if (n29.length > 1) problems.push(`0.6.29 の節が ${n29.length} 個ある`)
    const newerOrder = [...new Set(above.filter(isNewer).map(x => (isVersion('0.6.44')(x) ? '0.6.44' : isVersion('0.6.43')(x) ? '0.6.43' : isVersion('0.6.42')(x) ? '0.6.42' : isVersion('0.6.41')(x) ? '0.6.41' : isVersion('0.6.40')(x) ? '0.6.40' : isVersion('0.6.39')(x) ? '0.6.39' : isVersion('0.6.38')(x) ? '0.6.38' : isVersion('0.6.37')(x) ? '0.6.37' : isVersion('0.6.36')(x) ? '0.6.36' : isVersion('0.6.35')(x) ? '0.6.35' : isVersion('0.6.34')(x) ? '0.6.34' : isVersion('0.6.33')(x) ? '0.6.33' : isVersion('0.6.32')(x) ? '0.6.32' : isVersion('0.6.31')(x) ? '0.6.31' : isVersion('0.6.30')(x) ? '0.6.30' : '0.6.29')))]
    if (newerOrder.join() !== ['0.6.44', '0.6.43', '0.6.42', '0.6.41', '0.6.40', '0.6.39', '0.6.38', '0.6.37', '0.6.36', '0.6.35', '0.6.34', '0.6.33', '0.6.32', '0.6.31', '0.6.30', '0.6.29'].filter(v => newerOrder.includes(v)).join()) problems.push('0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 の節の並びが、上から 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 でない')
    if (n29.length === 1 && above[above.length - 1] !== n29[0]) problems.push('0.6.29 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 1 && above[above.length - 1] !== n30[0]) problems.push('0.6.30 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 1 && above[above.length - 1] !== n31[0]) problems.push('0.6.31 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 1 && above[above.length - 1] !== n32[0]) problems.push('0.6.32 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 1 && above[above.length - 1] !== n33[0]) problems.push('0.6.33 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 1 && above[above.length - 1] !== n34[0]) problems.push('0.6.34 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 0 && n35.length === 1 && above[above.length - 1] !== n35[0]) problems.push('0.6.35 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 1 && above[above.length - 1] !== n36[0]) problems.push('0.6.36 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 1 && above[above.length - 1] !== n37[0]) problems.push('0.6.37 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 1 && above[above.length - 1] !== n38[0]) problems.push('0.6.38 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 1 && above[above.length - 1] !== n39[0]) problems.push('0.6.39 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 0 && n40.length === 1 && above[above.length - 1] !== n40[0]) problems.push('0.6.40 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 0 && n40.length === 0 && n41.length === 1 && above[above.length - 1] !== n41[0]) problems.push('0.6.41 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 0 && n40.length === 0 && n41.length === 0 && n42.length === 1 && above[above.length - 1] !== n42[0]) problems.push('0.6.42 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 0 && n40.length === 0 && n41.length === 0 && n42.length === 0 && n43.length === 1 && above[above.length - 1] !== n43[0]) problems.push('0.6.43 の節が、0.6.28 の節の直前にない')
    if (n29.length === 0 && n30.length === 0 && n31.length === 0 && n32.length === 0 && n33.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 0 && n40.length === 0 && n41.length === 0 && n42.length === 0 && n43.length === 0 && n44.length === 1 && above[above.length - 1] !== n44[0]) problems.push('0.6.44 の節が、0.6.28 の節の直前にない')
    if (!/^## \[?0\.6\.28\]? - 2026-11-11\n/.test(released[0])) problems.push('0.6.28 の節の見出し（版と日付）が公開の日でない')
  }
  const published = sections.filter(isVersion('0.6.27'))
  if (released.length === 1 && published.length === 1 && sections[sections.indexOf(released[0]) + 1] !== published[0]) problems.push('0.6.27 の節が、0.6.28 の節の次にない')
  if (published.length !== 1) problems.push(`0.6.27 の節が ${published.length} 個ある（1つのはず）`)
  else if (fingerprint(published[0]) !== FROZEN_0627) problems.push('0.6.27 の節の中身が変わっている')
  return problems
}

const SECTION = sectionsOf(CHANGELOG).find(isVersion('0.6.28')) ?? ''
const ITEMS = SECTION.split('\n').filter(l => l.startsWith('- '))
const VERIFIED = '0.6.28-rc.2 の実際の画面で確かめました。'
const UNVERIFIED_TAIL = 'まだ確かめていません。**'
const NOT_VERIFIED_AT_ALL = '**実際の画面では、まだ確かめていません。**'

describe('0.6.28 の CHANGELOG の項目', () => {
  it('★★ 0.6.28 の節が読めていて、項目はちょうど6つで、順に Brotli・✅・20分・鍵・断られた理由・AI の前提', () => {
    expect(SECTION.length).toBeGreaterThan(1000)
    expect(ITEMS).toHaveLength(6)
    const heads = ['- **ページを読むときに、Brotli', '- **HANAMII の失敗を「✅」と言わない', '- **HANAMII の時間のかかる処理を、途中で打ち切らない',
      '- **HANAMII のプロジェクトが作られたか分からないときに、保存場所の鍵を取り消さない', '- **HANAMII に断られたときの理由を出す', '- **AI に伝える HANAMII の前提を直しました']
    heads.forEach((h, i) => expect(ITEMS[i].startsWith(h), `${i + 1} 番目の項目の頭`).toBe(true))
  })
  it('★★ 項目1・2・3・5 は「0.6.28-rc.2 の実際の画面で確かめました。」を含み、末尾は確かめていない範囲の一文で終わる', () => {
    for (const i of [0, 1, 2, 4]) {
      expect(ITEMS[i], `項目${i + 1}`).toContain(VERIFIED)
      expect(ITEMS[i].endsWith(UNVERIFIED_TAIL), `項目${i + 1} の末尾`).toBe(true)
      expect(ITEMS[i], `項目${i + 1} に旧い一文が残っている`).not.toContain(NOT_VERIFIED_AT_ALL)
    }
  })
  it('★★ 項目4・6 は「実際の画面では、まだ確かめていません。」で終わり、「確かめました」を言わない', () => {
    for (const i of [3, 5]) {
      expect(ITEMS[i].endsWith(NOT_VERIFIED_AT_ALL), `項目${i + 1} の末尾`).toBe(true)
      expect(ITEMS[i], `項目${i + 1}`).not.toContain('確かめました')
    }
  })
  it('★★ 項目1 に CVE の番号があり、項目5 は HANAMII の返事を「返した」と1回の観察として書く（「返すため」と断定しない）', () => {
    expect(ITEMS[0]).toContain('CVE-2026-111497')
    expect(ITEMS[4]).toContain('HANAMII が起動の失敗（deploy_error）として返した')
    expect(ITEMS[4]).not.toContain('HANAMII は起動の失敗として返すため')
  })
  // 反証役の指摘（2026-11-11）: 実機で見ていないこと・原本に無いことを言い切らない
  it('★★ 予定と推定を言い切らない: 項目1 は根本の直しを「予定」と言い、項目2 は旧い版の誤りを「おそれ」と言い、項目5 はエラーコードの意味を4つの種類と言い切らない', () => {
    expect(ITEMS[0]).toContain('次の版で行う予定です。')
    expect(ITEMS[0]).not.toContain('次の版で行います。')
    expect(ITEMS[0]).toContain('Claude の中で別の作業役を動かす道具')
    expect(ITEMS[0]).not.toContain('別の AI を呼び出す道具')
    expect(ITEMS[1]).toContain('と言うおそれがありました。')
    expect(ITEMS[1]).not.toContain('と言うことがありました。')
    expect(ITEMS[4]).toContain('HANAMII が返すエラーコードごとに')
    expect(ITEMS[4]).not.toContain('失敗の種類（構成・ビルド・起動・ヘルスチェック）ごとに')
  })
  it('★★ 項目2 は、応答の最後に書かれた失敗を読む直しを「確かめました」の側に入れない（rc.2 では一度もその形にならなかった）', () => {
    const [verified, notYet] = ITEMS[1].split('0.6.28-rc.2 の実際の画面で確かめました。')
    expect(notYet).toContain('HANAMII が処理の途中の失敗を応答の最後に書いて返したときに失敗として出ること')
    expect(verified).not.toContain('公開し直した新しい版が起動しなかったときに失敗として出ること')
  })
  it('★★ 0.6.28 の節・`[未リリース]` の節（あれば）に、禁止語と丸数字が無い（0.6.28 の節が対象に入っていることも見る）', () => {
    const FORBIDDEN = /Claude Code|無償|無料|[①-⑳㉑-㊿]/
    for (const bad of ['Claude Code で作りました', '無償で使えます', '無料です', '手順①', '⑳']) expect(FORBIDDEN.test(bad), bad).toBe(true)
    for (const ok of ['手順1', 'Claude に頼みます', '料金は月額です', '1. 選ぶ 2. 押す']) expect(FORBIDDEN.test(ok), ok).toBe(false)
    const targets = sectionsOf(CHANGELOG).filter(x => isUnreleased(x) || isVersion('0.6.28')(x))
    expect(targets.some(isVersion('0.6.28')), '0.6.28 の節が対象に入っていない').toBe(true)
    for (const section of targets) expect(section, 'CHANGELOG の 0.6.28 の節・[未リリース] の節').not.toMatch(FORBIDDEN)
  })
})

describe('CHANGELOG の節の並び: 0.6.28 の節は1つだけ・その上は `[未リリース]` と 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 の節だけ・次は公開済みの 0.6.27 の節で変わらない', () => {
  it('★★ 実物の CHANGELOG に、節の並びの問題が無い', () => {
    expect(changelogProblems(CHANGELOG)).toEqual([])
  })

  // 検査そのものが効くことの試験: 実物を書き換えるかわりに、同じ検査へ書き換えた本文を渡して、見つけることを確かめる
  const top = (changelog: string): string => sectionsOf(changelog)[0]
  /** 指定した版の節の直前に、別の節を挿す。 */
  const insertAbove = (changelog: string, heading: string, inserted: string): string => {
    const at = changelog.search(new RegExp(`^## \\[?${heading.replace(/\./g, '\\.')}\\]?(?![\\w.-])`, 'm'))
    expect(at, `${heading} の節が見つからない`).toBeGreaterThan(0)
    return `${changelog.slice(0, at)}${inserted}${changelog.slice(at)}`
  }
  const UNRELEASED_SECTION = '## [未リリース]\n\n- **試験の項目**: 試験です。\n\n---\n\n'
  /** 実物から `[未リリース]` の節（あれば）を抜いた形。挿す試験は、書きためる前の形から始める（次の版を書きためている間も、試験が同じ意味を保つ）。 */
  const BEFORE_WRITING = (() => {
    const at = CHANGELOG.search(/^## \[?未リリース\]?(?![\w.-])/m)
    if (at < 0) return CHANGELOG
    const next = CHANGELOG.slice(at + 1).search(/^## /m)
    expect(next, '[未リリース] の次の節が見つからない').toBeGreaterThan(0)
    return CHANGELOG.slice(0, at) + CHANGELOG.slice(at + 1 + next)
  })()
  /** 書きためる前の形でいちばん上にある版（`[未リリース]` を挿す先。次の版の節が載っていても、載っていなくても同じ意味を保つ）。 */
  const TOP_VERSION = /^## \[?(\d+\.\d+\.\d+)\]?(?= - )/m.exec(BEFORE_WRITING)?.[1] ?? ''

  it('★★ 対照: 先頭に `[未リリース]` の節が1つ載った形・公開の木の形（角括弧なし）は通る（これから書く形を止めない）', () => {
    expect(sectionsOf(BEFORE_WRITING).filter(isUnreleased)).toEqual([])
    const written = insertAbove(BEFORE_WRITING, TOP_VERSION, UNRELEASED_SECTION)
    expect(isUnreleased(top(written))).toBe(true)
    expect(changelogProblems(written)).toEqual([])
    // 公開の木（koto-app）の CHANGELOG は、もともと版の見出しに角括弧が無い。どちらの木で走っても
    // 「角括弧あり」と「角括弧なし」の両方を試すよう、角括弧つきの形をここで組み立ててから外す
    // （2026-11-11、角括弧を外すだけの形は公開の木で元と同じになり、この対照が公開の CI だけで落ちた）。
    const bracketed = written.replace(/^## (\d+\.\d+\.\d+)(?= - )/gm, '## [$1]')
    const publicForm = bracketed.replace(/^## \[(\d+\.\d+\.\d+)\]/gm, '## $1')
    expect(publicForm).not.toBe(bracketed)
    expect(changelogProblems(bracketed)).toEqual([])
    expect(changelogProblems(publicForm)).toEqual([])
  })

  it('★★ `[未リリース]` の節が2つあると見つける', () => {
    const twice = insertAbove(insertAbove(BEFORE_WRITING, TOP_VERSION, UNRELEASED_SECTION), '0.6.31', UNRELEASED_SECTION)
    expect(changelogProblems(twice)).toEqual(['[未リリース] の節が 2 個ある'])
  })

  it('★★ `[未リリース]` の節が 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29・0.6.28・0.6.27 の節の下にあると見つける', () => {
    const below = insertAbove(BEFORE_WRITING, '0.6.26', UNRELEASED_SECTION)
    expect(changelogProblems(below)).toEqual(['[未リリース] の節が、いちばん上にない'])
  })

  it('★★ 公開済みの 0.6.27 の節を書き換えると見つける（1文字でも・見出しでも）', () => {
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.27')) ?? ''
    expect(published.length).toBeGreaterThan(500)
    const edited = [
      published.replace('- **', '- **（書き換え）'),
      published.replace('2026-11-09', '2026-11-10'),
      published.replace('まだ確かめていません。', 'もう確かめました。'),
      `${published.trimEnd()}。\n\n---\n`,
    ]
    for (const e of edited) {
      expect(e, '書き換えが当たっていない').not.toBe(published)
      expect(changelogProblems(CHANGELOG.replace(published, e))).toEqual(['0.6.27 の節の中身が変わっている'])
    }
  })

  it('★★ 0.6.28 の節が消えた・2つになった・0.6.27 の下に入れ替わった・見出しの日付が違うときも見つける', () => {
    const released = sectionsOf(CHANGELOG).find(isVersion('0.6.28')) ?? ''
    expect(released.length).toBeGreaterThan(500)
    expect(changelogProblems(CHANGELOG.replace(released, ''))).toEqual(['0.6.28 の節が 0 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(released, `${released}\n${released}`))).toEqual(['0.6.28 の節が 2 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(released, released.replace('2026-11-11', '2026-11-12')))).toEqual(['0.6.28 の節の見出し（版と日付）が公開の日でない'])
    // 0.6.28 の節を 0.6.27 の節の下へ動かした形
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.27')) ?? ''
    const swapped = CHANGELOG.replace(released, '@@R').replace(published, '@@P').replace('@@R', published).replace('@@P', released)
    expect(changelogProblems(swapped)).not.toEqual([])
  })

  it('★★ 0.6.27 の節が消えた・2つになったときも見つける', () => {
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.27')) ?? ''
    expect(changelogProblems(CHANGELOG.replace(published, ''))).toEqual(['0.6.27 の節が 0 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(published, `${published}\n${published}`))).toEqual(['0.6.27 の節が 2 個ある（1つのはず）'])
  })
})

describe('0.6.28 の節の上: 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 の節（1つずつ・この順）は通り、2つ・別の版・0.6.28 の下に動いた形は見つける', () => {
  const released = sectionsOf(CHANGELOG).find(isVersion('0.6.28')) ?? ''
  const newer = sectionsOf(CHANGELOG).find(isVersion('0.6.29')) ?? ''
  const newest = sectionsOf(CHANGELOG).find(isVersion('0.6.30')) ?? ''
  const topmost = sectionsOf(CHANGELOG).find(isVersion('0.6.31')) ?? ''
  const uppermost = sectionsOf(CHANGELOG).find(isVersion('0.6.32')) ?? ''
  const peak = sectionsOf(CHANGELOG).find(isVersion('0.6.33')) ?? ''
  const crest = sectionsOf(CHANGELOG).find(isVersion('0.6.34')) ?? ''
  const summit = sectionsOf(CHANGELOG).find(isVersion('0.6.35')) ?? ''
  const pinnacle = sectionsOf(CHANGELOG).find(isVersion('0.6.36')) ?? ''
  const zenith = sectionsOf(CHANGELOG).find(isVersion('0.6.37')) ?? ''
  const meridian = sectionsOf(CHANGELOG).find(isVersion('0.6.38')) ?? ''
  const apex = sectionsOf(CHANGELOG).find(isVersion('0.6.39')) ?? ''
  const vertex = sectionsOf(CHANGELOG).find(isVersion('0.6.40')) ?? ''
  const crown = sectionsOf(CHANGELOG).find(isVersion('0.6.41')) ?? ''
  const sovereign = sectionsOf(CHANGELOG).find(isVersion('0.6.43')) ?? ''
  const summit44 = sectionsOf(CHANGELOG).find(isVersion('0.6.44')) ?? ''
  const capstone = sectionsOf(CHANGELOG).find(isVersion('0.6.42')) ?? ''
  // 見出しの文字列を `## [` と数字の並びで書かない（syncPublic の「角括弧つきの版の見出しで探さない」検査に当たるため。角括弧つきの形を作る試験用）
  const OTHER = `${'## '}${'[0.6.49]'} - 2026-11-20\n\n- **試験の項目**: 試験です。\n\n---\n\n`
  it('★★ 実物は通り、0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 の節が2つ・別の版の節が上にある（0.6.33 の上・0.6.29 と 0.6.28 の間）・0.6.28 の下へ動いた形・並びが逆の形は見つける', () => {
    expect(newer.length).toBeGreaterThan(100)
    expect(newest.length).toBeGreaterThan(100)
    expect(topmost.length).toBeGreaterThan(100)
    expect(uppermost.length).toBeGreaterThan(100)
    expect(peak.length).toBeGreaterThan(100)
    expect(crest.length).toBeGreaterThan(100)
    expect(summit.length).toBeGreaterThan(100)
    expect(pinnacle.length).toBeGreaterThan(100)
    expect(zenith.length).toBeGreaterThan(100)
    expect(meridian.length).toBeGreaterThan(100)
    expect(apex.length).toBeGreaterThan(100)
    expect(vertex.length).toBeGreaterThan(100)
    expect(crown.length).toBeGreaterThan(100)
    expect(sovereign.length).toBeGreaterThan(100)
    expect(summit44.length).toBeGreaterThan(100)
    expect(capstone.length).toBeGreaterThan(100)
    expect(changelogProblems(CHANGELOG)).toEqual([])
    expect(changelogProblems(CHANGELOG.replace(newer, `${newer}\n${newer}`))).toEqual(['0.6.29 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(newest, `${newest}\n${newest}`))).toEqual(['0.6.30 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(topmost, `${topmost}\n${topmost}`))).toEqual(['0.6.31 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(uppermost, `${uppermost}\n${uppermost}`))).toEqual(['0.6.32 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(peak, `${peak}\n${peak}`))).toEqual(['0.6.33 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(crest, `${crest}\n${crest}`))).toEqual(['0.6.34 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(summit, `${summit}\n${summit}`))).toEqual(['0.6.35 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(pinnacle, `${pinnacle}\n${pinnacle}`))).toEqual(['0.6.36 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(zenith, `${zenith}\n${zenith}`))).toEqual(['0.6.37 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(meridian, `${meridian}\n${meridian}`))).toEqual(['0.6.38 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(apex, `${apex}\n${apex}`))).toEqual(['0.6.39 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(vertex, `${vertex}\n${vertex}`))).toEqual(['0.6.40 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(crown, `${crown}\n${crown}`))).toEqual(['0.6.41 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(sovereign, `${sovereign}\n${sovereign}`))).toEqual(['0.6.43 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(summit44, `${summit44}\n${summit44}`))).toEqual(['0.6.44 の節が 2 個ある'])
    // 0.6.44 と 0.6.43 を入れ替えた形
    expect(changelogProblems(CHANGELOG.replace(summit44, '@@A').replace(sovereign, '@@B').replace('@@A', sovereign).replace('@@B', summit44))).not.toEqual([])
    expect(changelogProblems(CHANGELOG.replace(capstone, `${capstone}\n${capstone}`))).toEqual(['0.6.42 の節が 2 個ある'])
    // 0.6.37 と 0.6.36 を入れ替えた形
    expect(changelogProblems(CHANGELOG.replace(zenith, '@@A').replace(pinnacle, '@@B').replace('@@A', pinnacle).replace('@@B', zenith))).not.toEqual([])
    // 0.6.38 と 0.6.37 を入れ替えた形
    expect(changelogProblems(CHANGELOG.replace(meridian, '@@A').replace(zenith, '@@B').replace('@@A', zenith).replace('@@B', meridian))).not.toEqual([])
    // 0.6.39 と 0.6.38 を入れ替えた形
    expect(changelogProblems(CHANGELOG.replace(apex, '@@A').replace(meridian, '@@B').replace('@@A', meridian).replace('@@B', apex))).not.toEqual([])
    // 0.6.40 と 0.6.39 を入れ替えた形
    expect(changelogProblems(CHANGELOG.replace(vertex, '@@A').replace(apex, '@@B').replace('@@A', apex).replace('@@B', vertex))).not.toEqual([])
    // 0.6.41 と 0.6.40 を入れ替えた形
    expect(changelogProblems(CHANGELOG.replace(crown, '@@A').replace(vertex, '@@B').replace('@@A', vertex).replace('@@B', crown))).not.toEqual([])
    // 0.6.43 と 0.6.42 を入れ替えた形
    expect(changelogProblems(CHANGELOG.replace(sovereign, '@@A').replace(capstone, '@@B').replace('@@A', capstone).replace('@@B', sovereign))).not.toEqual([])
    // 0.6.42 と 0.6.41 を入れ替えた形
    expect(changelogProblems(CHANGELOG.replace(capstone, '@@A').replace(crown, '@@B').replace('@@A', crown).replace('@@B', capstone))).not.toEqual([])
    // 0.6.30 と 0.6.29 を入れ替えた形
    const order = CHANGELOG.replace(newest, '@@A').replace(newer, '@@B').replace('@@A', newer).replace('@@B', newest)
    expect(changelogProblems(order)).toEqual(['0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 の節の並びが、上から 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 でない', '0.6.29 の節が、0.6.28 の節の直前にない'])
    const swapped = CHANGELOG.replace(newer, '@@N').replace(released, '@@R').replace('@@N', released).replace('@@R', newer)
    expect(changelogProblems(swapped)).not.toEqual([])
    const at = CHANGELOG.search(/^## \[?0\.6\.33\]?(?![\w.-])/m)
    const beyond = `${CHANGELOG.slice(0, at)}${OTHER}${CHANGELOG.slice(at)}`
    expect(changelogProblems(beyond)).toEqual(['0.6.28 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 の節以外がある'])
    const betweenAt = CHANGELOG.search(/^## \[?0\.6\.28\]?(?![\w.-])/m)
    const between = `${CHANGELOG.slice(0, betweenAt)}${OTHER}${CHANGELOG.slice(betweenAt)}`
    expect(changelogProblems(between)).toEqual(['0.6.28 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 の節以外がある', '0.6.29 の節が、0.6.28 の節の直前にない'])
  })
})
