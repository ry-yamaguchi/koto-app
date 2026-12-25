import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { createHash } from 'node:crypto'

// 0.6.31 の分（メニューバーの「更新を確認…」）の CHANGELOG が、実機で確かめた範囲を正しく言う（掟9）。
// 0.6.31 は 2026-11-13 に公開した（書きためていた `## [未リリース]` の節名が `## [0.6.31]` に変わった）。節は版の数で探す。
// 0.6.32 は 2026-11-18 に公開済み・0.6.33 は同じ日に公開の予定で、0.6.31 の節の上に（あれば1つずつ・上から 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の順で）載る。最上部の並び（`[未リリース]`・0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31）はここと v0633Docs・v0632Docs が見る。
// ここで見る並びは、0.6.31 の節がちょうど1つで、その上が `[未リリース]` の節（あれば1つ・いちばん上）と 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の節（あれば1つずつ・上から 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の順）だけで、その次が公開済みの 0.6.30 の節で、0.6.30 の節が変わっていないこと。
// 0.6.29 以前の並びは v0625Docs〜v0629Docs が、0.6.30 の節の上の並び（0.6.31・0.6.32・0.6.33 の節が載ること）は v0630Docs が見る。
// 公開の木では CHANGELOG の版つきの見出しの角括弧が外れる（`## [0.6.30]` → `## 0.6.30`）ので、版の見出しは角括弧の有無によらず取る。
const CHANGELOG = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf-8')

// ---- 項目の、最後の太字の文（実機で確かめた範囲）。CHANGELOG の文を直したら、ここを直す（言い回しだけならここの1か所。確かめた範囲の「向き」を変えるなら、下の MARKS も直す） ----
const LAST_1 = '**「Koto」メニューと「ヘルプ」メニューのどちらから押しても、設定の「Koto の更新」の欄が開いて確認が始まること、設定の窓を開いたままでも、チャットのモードでも、プロジェクトを開いていないときでも効くことは、0.6.31-rc.1 の実際の画面で確かめました。ダウンロードの途中や、準備ができたあとに押したときの動きは、まだ確かめていません。**'
/** 項目の順に、題（太字の見出し）の頭・最後の太字の文。 */
const ITEM_SPECS = [
  { head: '- **メニューバーから更新を確かめられるようにしました**:', last: LAST_1 },
] as const
/**
 * 掟（確かめていないものを確かめたと書かない）の向き。向きを変える直し（rc.1 の有無・まだ の有無）をしたら、上の最後の文とここを合わせる。
 * rc1: 0.6.31-rc.1 で確かめたと言う文を含む／notYet: 確かめていない範囲を言う文を含む。
 */
const MARKS: ReadonlyArray<{ rc1: boolean; notYet: boolean }> = [
  { rc1: true, notYet: true },
]
const RC1 = '0.6.31-rc.1 の実際の画面で確かめました'
const NOT_YET = 'まだ確かめていません'

/** CHANGELOG の `## ` で始まる節（先頭の説明は除く）。上から新しい順。 */
const sectionsOf = (changelog: string): string[] => changelog.split(/\n(?=## )/).filter(s => s.startsWith('## '))
const isUnreleased = (section: string): boolean => /^## \[?未リリース\]?(?![\w.-])/.test(section)
const isVersion = (version: string) => (section: string): boolean =>
  new RegExp(`^## \\[?${version.replace(/\./g, '\\.')}\\]?(?![\\w.-])`).test(section)
/** 公開済みの節を「変わっていない」と比べるための形（見出しの角括弧・節の間の区切り線・末尾の空白は無いものとする。本文は1文字も変えない）。 */
const frozenForm = (section: string): string =>
  section.replace(/^## \[(\d+\.\d+\.\d+)\]/, '## $1').replace(/(?:\s*\n---)?\s*$/, '')
const fingerprint = (section: string): string => createHash('sha256').update(frozenForm(section)).digest('hex')
/** 公開済みの 0.6.30 の節の指紋（`frozenForm` の形で）。 */
const FROZEN_0630 = 'ca6b47121053a108cf0c8c5c1fdb2fd3014f7ab44e3c5a8e24eb8e031ac98110'

/** CHANGELOG の節の並びの問題（空なら問題なし）。実物と、書き換えた本文（下の試験）の両方に同じ検査をかける。 */
const changelogProblems = (changelog: string): string[] => {
  const sections = sectionsOf(changelog).filter(s => !isVersion('0.6.45')(s) && !isVersion('0.6.46')(s) && !isVersion('0.6.47')(s) && !isVersion('0.6.48')(s)) // 0.6.45・0.6.46・0.6.47・0.6.48 の節（0.6.44 の節の上に載る）の並びは v0645Docs・v0646Docs・v0647Docs・v0648Docs が見る
  const problems: string[] = []
  const unreleased = sections.filter(isUnreleased)
  if (unreleased.length > 1) problems.push(`[未リリース] の節が ${unreleased.length} 個ある`)
  if (unreleased.length >= 1 && !isUnreleased(sections[0])) problems.push('[未リリース] の節が、いちばん上にない')
  const released = sections.filter(isVersion('0.6.31'))
  if (released.length !== 1) problems.push(`0.6.31 の節が ${released.length} 個ある（1つのはず）`)
  else {
    const above = sections.slice(0, sections.indexOf(released[0]))
    const newer = above.filter(isVersion('0.6.32'))
    const newest = above.filter(isVersion('0.6.33'))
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
    if (above.some(s => !isUnreleased(s) && !isVersion('0.6.32')(s) && !isVersion('0.6.33')(s) && !isVersion('0.6.34')(s) && !isVersion('0.6.35')(s) && !isVersion('0.6.36')(s) && !isVersion('0.6.37')(s) && !isVersion('0.6.38')(s) && !isVersion('0.6.39')(s) && !isVersion('0.6.40')(s) && !isVersion('0.6.41')(s) && !isVersion('0.6.42')(s) && !isVersion('0.6.43')(s) && !isVersion('0.6.44')(s))) problems.push('0.6.31 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の節以外がある')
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
    if (newest.length > 1) problems.push(`0.6.33 の節が ${newest.length} 個ある`)
    if (newer.length > 1) problems.push(`0.6.32 の節が ${newer.length} 個ある`)
    if (([n44, n43, n42, n41, n40, n39, n38, n37, n36, n35, n34, newest, newer] as string[][]).filter(a => a.length === 1).some((a, i, all) => i > 0 && above.indexOf(all[i - 1][0]) > above.indexOf(a[0]))) problems.push('0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の節の並びが、上から 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 でない')
    if (newer.length === 1 && above[above.length - 1] !== newer[0]) problems.push('0.6.32 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 1 && above[above.length - 1] !== newest[0]) problems.push('0.6.33 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 1 && above[above.length - 1] !== n34[0]) problems.push('0.6.34 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 0 && n35.length === 1 && above[above.length - 1] !== n35[0]) problems.push('0.6.35 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 1 && above[above.length - 1] !== n36[0]) problems.push('0.6.36 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 1 && above[above.length - 1] !== n37[0]) problems.push('0.6.37 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 1 && above[above.length - 1] !== n38[0]) problems.push('0.6.38 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 1 && above[above.length - 1] !== n39[0]) problems.push('0.6.39 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 0 && n40.length === 1 && above[above.length - 1] !== n40[0]) problems.push('0.6.40 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 0 && n40.length === 0 && n41.length === 1 && above[above.length - 1] !== n41[0]) problems.push('0.6.41 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 0 && n40.length === 0 && n41.length === 0 && n42.length === 1 && above[above.length - 1] !== n42[0]) problems.push('0.6.42 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 0 && n40.length === 0 && n41.length === 0 && n42.length === 0 && n43.length === 1 && above[above.length - 1] !== n43[0]) problems.push('0.6.43 の節が、0.6.31 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n34.length === 0 && n35.length === 0 && n36.length === 0 && n37.length === 0 && n38.length === 0 && n39.length === 0 && n40.length === 0 && n41.length === 0 && n42.length === 0 && n43.length === 0 && n44.length === 1 && above[above.length - 1] !== n44[0]) problems.push('0.6.44 の節が、0.6.31 の節の直前にない')
    if (!/^## \[?0\.6\.31\]? - 2026-11-13\n/.test(released[0])) problems.push('0.6.31 の節の見出し（版と日付）が公開の日でない')
  }
  const published = sections.filter(isVersion('0.6.30'))
  if (released.length === 1 && published.length === 1 && sections[sections.indexOf(released[0]) + 1] !== published[0]) problems.push('0.6.30 の節が、0.6.31 の節の次にない')
  if (published.length !== 1) problems.push(`0.6.30 の節が ${published.length} 個ある（1つのはず）`)
  else if (fingerprint(published[0]) !== FROZEN_0630) problems.push('0.6.30 の節の中身が変わっている')
  return problems
}

const itemsOf = (changelog: string): string[] =>
  (sectionsOf(changelog).find(isVersion('0.6.31')) ?? '').split('\n').filter(l => l.startsWith('- '))
const lastBold = (item: string): string => item.match(/\*\*[^*]+\*\*\s*$/)?.[0].trim() ?? ''

/** 0.6.31 の節の項目（題・最後の太字の文・確かめた範囲の向き）の問題（空なら問題なし）。実物と公開の木の形の両方に同じ検査をかける。 */
const itemProblems = (changelog: string): string[] => {
  const items = itemsOf(changelog)
  if (items.length !== 1) return [`項目が ${items.length} 個ある（1個のはず）`]
  const problems: string[] = []
  items.forEach((item, i) => {
    const n = i + 1
    if (!item.startsWith(ITEM_SPECS[i].head)) problems.push(`項目${n}の題が違う`)
    const tail = lastBold(item)
    if (tail !== ITEM_SPECS[i].last) problems.push(`項目${n}の最後の太字の文が違う`)
    // 確かめた範囲を言う文は、最後の太字の中にだけある（本文の途中に、確かめたと書かない）
    const body = item.slice(0, item.length - tail.length)
    if (/確かめました|まだ確かめていません/.test(body)) problems.push(`項目${n}の最後の太字の外に、確かめた範囲の文がある`)
    const mark = MARKS[i]
    if (tail.includes(RC1) !== mark.rc1) problems.push(`項目${n}: 「${RC1}」が${mark.rc1 ? '無い' : 'ある'}`)
    if (tail.includes(NOT_YET) !== mark.notYet) problems.push(`項目${n}: 「${NOT_YET}」が${mark.notYet ? '無い' : 'ある'}`)
    if (!mark.rc1 && /確かめました/.test(tail)) problems.push(`項目${n}: 確かめていない項目に「確かめました」がある`)
  })
  return problems
}

/** 公開の木の CHANGELOG の形（版の見出しの角括弧が外れ、リンク定義の行が消える）。 */
const toPublicForm = (changelog: string): string =>
  changelog.replace(/^## \[(\d+\.\d+\.\d+)\]/gm, '## $1').replace(/^\[\d+\.\d+\.\d+\]: .*\n?/gm, '')
/** 角括弧つきの形（私有の木の形）。もともと角括弧が無い公開の木で走っても、両方の形を試せるよう組み立てる。 */
const toBracketedForm = (changelog: string): string => changelog.replace(/^## (\d+\.\d+\.\d+)(?= - )/gm, '## [$1]')

/** 0.6.31 の節の中の1か所だけを書き換えた CHANGELOG（同じ文が古い節にもあるので、節の中に限る）。 */
const editSection = (changelog: string, from: string, to: string): string => {
  const section = sectionsOf(changelog).find(isVersion('0.6.31')) ?? ''
  expect(section.split(from).length - 1, `書き換え元が0.6.31の節に1か所でない: ${from.slice(0, 20)}`).toBe(1)
  return changelog.replace(section, section.replace(from, to))
}

const LASTS: string[] = ITEM_SPECS.map(spec => spec.last)
/**
 * 確かめた範囲の文を取り違えた形の問題の一覧。書き換えが元と同じなら空振りなので、名指しで落とす。
 */
const swapCases = (changelog: string): { name: string; problems: string[] }[] => {
  const cases: { name: string; problems: string[] }[] = []
  const tryEdit = (name: string, i: number, to: string) => {
    expect(to, `対照の書き換えが当たっていない: ${name}`).not.toBe(LASTS[i])
    cases.push({ name, problems: itemProblems(editSection(changelog, LASTS[i], to)) })
  }
  // 「確かめました」と「まだ確かめていません」を取り違えた（確かめたことを未確認に、未確認を確認済みに）
  tryEdit('「確かめました」と「まだ」の取り違え', 0, LASTS[0].replace('確かめました。', '@@A。').replace('まだ確かめていません。', '確かめました。').replace('@@A。', 'まだ確かめていません。'))
  // rc.1 を rc.2 に取り違えた
  tryEdit('rc.1 を rc.2 に取り違え', 0, LASTS[0].replace(RC1, '0.6.31-rc.2 の実際の画面で確かめました'))
  // 「まだ確かめていません」の文を落とした
  tryEdit('「まだ」の文を落とした', 0, LASTS[0].replace(/[^。*]*まだ確かめていません。/, ''))
  // 確かめたと言う文を落とした（「まだ」だけが残る）
  tryEdit('「確かめました」の文を落とした', 0, LASTS[0].replace(/[^*]*確かめました。/, ''))
  // 最後の文を書き換えた（1文字）
  tryEdit('最後の文の書き換え', 0, LASTS[0].replace('チャットのモード', 'チャットの画面'))
  // 最後の太字の文の外へ、確かめたという文を出した
  tryEdit('太字の外へ出した', 0, `確かめました。${LASTS[0]}`)
  return cases
}

const SECTION = sectionsOf(CHANGELOG).find(isVersion('0.6.31')) ?? ''
const ITEMS = itemsOf(CHANGELOG)

describe('0.6.31 の CHANGELOG の項目', () => {
  it('★★ 0.6.31 の節が読めていて、項目はちょうど1つで、メニューバーから更新を確かめられるようにしました', () => {
    expect(SECTION.length).toBeGreaterThan(300)
    expect(ITEMS).toHaveLength(1)
    ITEM_SPECS.forEach((spec, i) => expect(ITEMS[i].startsWith(spec.head), `${i + 1} 番目の項目の題`).toBe(true))
  })
  it('★★ 項目の最後の太字の文（実機で確かめた範囲）が、頭の定数と1文字も違わない', () => {
    ITEM_SPECS.forEach((spec, i) => {
      expect(lastBold(ITEMS[i]), `${i + 1} 番目の項目の最後の太字`).toBe(spec.last)
      expect(ITEMS[i].endsWith(spec.last), `${i + 1} 番目の項目の末尾`).toBe(true)
    })
  })
  it('★★ 掟の向き: 0.6.31-rc.1 で確かめたと言い、「まだ確かめていません」もある（ダウンロードの途中・準備ができたあとは未確認）', () => {
    expect(itemProblems(CHANGELOG)).toEqual([])
    // 向きの表が、実物と同じ読み方になっていること（表を直さずに文だけ直すと、ここで気づく）
    expect(ITEMS.map(x => x.includes(RC1))).toEqual(MARKS.map(m => m.rc1))
    expect(ITEMS.map(x => x.includes(NOT_YET))).toEqual(MARKS.map(m => m.notYet))
    expect(ITEMS[0]).toMatch(/まだ確かめていません。\*\*$/)
    expect(ITEMS[0]).not.toContain('実際の画面では、まだ確かめていません')
  })
  it('★★ 対照: 確かめた範囲の文を取り違えた形（確かめたと「まだ」の取り違え・rc.2 への取り違え・文を落とした・最後の文の書き換え・項目の増減）は見つける', () => {
    const cases = swapCases(CHANGELOG)
    expect(cases.length, '対照の形が足りない').toBeGreaterThanOrEqual(6)
    for (const c of cases) expect(c.problems, c.name).not.toEqual([])
    // 項目が0個になった・2つになった
    expect(itemProblems(CHANGELOG.replace(/^- \*\*メニューバーから.*\n/m, ''))).toEqual(['項目が 0 個ある（1個のはず）'])
    expect(itemProblems(CHANGELOG.replace(/^(- \*\*メニューバーから.*\n)/m, '$1- **足した項目**: 試験です。\n'))).toEqual(['項目が 2 個ある（1個のはず）'])
  })
  it('★★ 0.6.31 の節・`[未リリース]` の節（あれば）に、禁止語と丸数字が無い（0.6.31 の節が対象に入っていることも見る）', () => {
    const FORBIDDEN = /Claude Code|無償|無料|[①-⑳㉑-㊿]/
    for (const bad of ['Claude Code で作りました', '無償で使えます', '無料です', '手順①', '⑳']) expect(FORBIDDEN.test(bad), bad).toBe(true)
    for (const ok of ['手順1', 'Claude に頼みます', '料金は月額です', '1. 選ぶ 2. 押す']) expect(FORBIDDEN.test(ok), ok).toBe(false)
    const targets = sectionsOf(CHANGELOG).filter(x => isUnreleased(x) || isVersion('0.6.31')(x))
    expect(targets.some(isVersion('0.6.31')), '0.6.31 の節が対象に入っていない').toBe(true)
    for (const section of targets) expect(section, 'CHANGELOG の 0.6.31 の節・[未リリース] の節').not.toMatch(FORBIDDEN)
  })
})

describe('CHANGELOG の節の並び: 0.6.31 の節は1つだけ・その上は `[未リリース]` と 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の節だけ・次は公開済みの 0.6.30 の節で変わらない', () => {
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

  it('★★ 対照: 先頭に `[未リリース]` の節が1つ載った形は通る（これから書く形を止めない）', () => {
    expect(sectionsOf(BEFORE_WRITING).filter(isUnreleased)).toEqual([])
    const written = insertAbove(BEFORE_WRITING, TOP_VERSION, UNRELEASED_SECTION)
    expect(isUnreleased(top(written))).toBe(true)
    expect(changelogProblems(written)).toEqual([])
  })

  it('★★ `[未リリース]` の節が2つあると見つける', () => {
    const twice = insertAbove(insertAbove(BEFORE_WRITING, TOP_VERSION, UNRELEASED_SECTION), '0.6.33', UNRELEASED_SECTION)
    expect(changelogProblems(twice)).toEqual(['[未リリース] の節が 2 個ある'])
  })

  it('★★ `[未リリース]` の節が 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32・0.6.31・0.6.30・0.6.29 の節の下にあると見つける', () => {
    const below = insertAbove(BEFORE_WRITING, '0.6.29', UNRELEASED_SECTION)
    expect(changelogProblems(below)).toEqual(['[未リリース] の節が、いちばん上にない'])
  })

  it('★★ 公開済みの 0.6.30 の節を書き換えると見つける（1文字でも・見出しでも）', () => {
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.30')) ?? ''
    expect(published.length).toBeGreaterThan(500)
    const edited = [
      published.replace('- **', '- **（書き換え）'),
      published.replace('2026-11-13', '2026-11-14'),
      published.replace('まだ確かめていません。', 'もう確かめました。'),
      `${published.trimEnd()}。\n\n---\n`,
    ]
    for (const e of edited) {
      expect(e, '書き換えが当たっていない').not.toBe(published)
      expect(changelogProblems(CHANGELOG.replace(published, e))).toEqual(['0.6.30 の節の中身が変わっている'])
    }
  })

  it('★★ 0.6.31 の節が消えた・2つになった・0.6.30 の下に入れ替わった・見出しの日付が違うときも見つける', () => {
    const released = sectionsOf(CHANGELOG).find(isVersion('0.6.31')) ?? ''
    expect(released.length).toBeGreaterThan(300)
    expect(changelogProblems(CHANGELOG.replace(released, ''))).toEqual(['0.6.31 の節が 0 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(released, `${released}\n${released}`))).toEqual(['0.6.31 の節が 2 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(released, released.replace('2026-11-13', '2026-11-14')))).toEqual(['0.6.31 の節の見出し（版と日付）が公開の日でない'])
    // 0.6.31 の節を 0.6.30 の節の下へ動かした形
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.30')) ?? ''
    const swapped = CHANGELOG.replace(released, '@@R').replace(published, '@@P').replace('@@R', published).replace('@@P', released)
    expect(changelogProblems(swapped)).not.toEqual([])
  })

  it('★★ 0.6.30 の節が消えた・2つになったときも見つける', () => {
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.30')) ?? ''
    expect(changelogProblems(CHANGELOG.replace(published, ''))).toEqual(['0.6.30 の節が 0 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(published, `${published}\n${published}`))).toEqual(['0.6.30 の節が 2 個ある（1つのはず）'])
  })

  it('★★ 公開の木の形（版の見出しの角括弧なし・リンク定義なし）でも、実物の検査が通り、壊れた形は見つける', () => {
    // 公開の木（koto-app）の CHANGELOG は、もともと版の見出しに角括弧が無い。どちらの木で走っても
    // 「角括弧あり」と「角括弧なし」の両方を試すよう、角括弧つきの形をここで組み立ててから外す
    const bracketed = toBracketedForm(CHANGELOG)
    const publicForm = toPublicForm(bracketed)
    expect(publicForm).not.toBe(bracketed)
    expect(/^## \[\d/m.test(publicForm), '公開の木の形に、角括弧つきの版の見出しが残っている').toBe(false)
    for (const form of [bracketed, publicForm]) {
      expect(changelogProblems(form)).toEqual([])
      expect(itemProblems(form)).toEqual([])
      expect(itemsOf(form)).toEqual(ITEMS)
    }
    // 先頭に `[未リリース]` が載った形（公開の木では角括弧なしの版の見出しの上に載る）
    const written = toPublicForm(insertAbove(toBracketedForm(BEFORE_WRITING), TOP_VERSION, UNRELEASED_SECTION))
    expect(changelogProblems(written)).toEqual([])
    expect(itemProblems(written)).toEqual([])
    // 壊れた形は、公開の木の形でも見つける
    const released = sectionsOf(publicForm).find(isVersion('0.6.31')) ?? ''
    const published = sectionsOf(publicForm).find(isVersion('0.6.30')) ?? ''
    expect(released.length).toBeGreaterThan(300)
    expect(changelogProblems(publicForm.replace(released, `${released}\n${released}`))).toEqual(['0.6.31 の節が 2 個ある（1つのはず）'])
    expect(changelogProblems(publicForm.replace(released, released.replace('2026-11-13', '2026-11-14')))).toEqual(['0.6.31 の節の見出し（版と日付）が公開の日でない'])
    expect(changelogProblems(publicForm.replace(published, published.replace('- **', '- **（書き換え）')))).toEqual(['0.6.30 の節の中身が変わっている'])
    expect(changelogProblems(publicForm.replace(released, '@@R').replace(published, '@@P').replace('@@R', published).replace('@@P', released))).not.toEqual([])
    for (const c of swapCases(publicForm)) expect(c.problems, `公開の木の形: ${c.name}`).not.toEqual([])
  })
})

describe('0.6.31 の節の上: 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の節（1つずつ・この順）は通り、2つ・別の版・0.6.31 の下に動いた形は見つける', () => {
  const released = sectionsOf(CHANGELOG).find(isVersion('0.6.31')) ?? ''
  const newer = sectionsOf(CHANGELOG).find(isVersion('0.6.32')) ?? ''
  const newest = sectionsOf(CHANGELOG).find(isVersion('0.6.33')) ?? ''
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
  it('★★ 実物は通り、0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の節が2つ・別の版の節が上にある（0.6.33 の上・0.6.32 と 0.6.31 の間）・0.6.31 の下へ動いた形・並びが逆の形は見つける', () => {
    expect(newer.length).toBeGreaterThan(100)
    expect(newest.length).toBeGreaterThan(100)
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
    expect(changelogProblems(CHANGELOG.replace(newer, `${newer}\n${newer}`))).toEqual(['0.6.32 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(newest, `${newest}\n${newest}`))).toEqual(['0.6.33 の節が 2 個ある'])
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
    // 0.6.33 と 0.6.32 を入れ替えた形
    const order = CHANGELOG.replace(newest, '@@A').replace(newer, '@@B').replace('@@A', newer).replace('@@B', newest)
    expect(changelogProblems(order)).toEqual(['0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の節の並びが、上から 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 でない', '0.6.32 の節が、0.6.31 の節の直前にない'])
    const swapped = CHANGELOG.replace(newer, '@@N').replace(released, '@@R').replace('@@N', released).replace('@@R', newer)
    expect(changelogProblems(swapped)).not.toEqual([])
    const at = CHANGELOG.search(/^## \[?0\.6\.33\]?(?![\w.-])/m)
    const beyond = `${CHANGELOG.slice(0, at)}${OTHER}${CHANGELOG.slice(at)}`
    expect(changelogProblems(beyond)).toEqual(['0.6.31 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の節以外がある'])
    const betweenAt = CHANGELOG.search(/^## \[?0\.6\.31\]?(?![\w.-])/m)
    const between = `${CHANGELOG.slice(0, betweenAt)}${OTHER}${CHANGELOG.slice(betweenAt)}`
    expect(changelogProblems(between)).toEqual(['0.6.31 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.39・0.6.38・0.6.37・0.6.36・0.6.35・0.6.34・0.6.33・0.6.32 の節以外がある', '0.6.32 の節が、0.6.31 の節の直前にない'])
  })
})
