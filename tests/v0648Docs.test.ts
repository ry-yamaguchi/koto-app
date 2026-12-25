import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { createHash } from 'node:crypto'

// 0.6.48 の分（7項目。会話のまとめの材料と上限・最初のあいさつ・読める長さが短いモデル・AI の確認の上限・モデルの対応の記録）の
// CHANGELOG が、実機で確かめた範囲（未署名の版・0.6.48-rc.1）を正しく言う（掟9。確かめていないことの断りは削らない＝掟5）。
// 0.6.48 は 2026-12-26 に公開の予定（書きためていた `## [未リリース]` の節名が `## [0.6.48]` に変わった）。節は版の数で探す。
// CHANGELOG の最上部の並び（`[未リリース]` は（あれば）1つだけでいちばん上・0.6.48 の節がその次・公開済みの 0.6.47 の節は変わらない）はここで見る。
// 0.6.46 以前の節の並びは、版ごとの文書のテスト（v0625Docs〜v0646Docs）の受け持ち。0.6.47 の節の上の並びは v0647Docs が見る。
// 決まり（0.6.46 から）: 前の版の文書のテスト（v0625Docs〜v0647Docs）は、新しい版の節を数えずに見る。新しい版の節の位置（いちばん上・前の版のすぐ上・リンクの定義の位置）は、その版の文書のテスト（ここ）が見る。
// 公開の木では CHANGELOG の版つきの見出しの角括弧が外れる（`## [0.6.48]` → `## 0.6.48`）ので、版の見出しは角括弧の有無によらず取る（CLAUDE.md 掟2 の注記）。
const CHANGELOG = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf-8')

/** 0.6.48 の公開日（2026-12-26 に公開の予定。変わったら、ここの1か所だけを直す）。 */
const RELEASE_DATE = '2026-12-26'

/**
 * 項目の順に、題（太字の見出し）の頭・本文の要の文（本文にちょうど1回）・最後の太字の文（実機で確かめた範囲。無い項目は ''）。
 * CHANGELOG の文を直したら、ここを直す（言い回しだけならここの1か所。確かめた範囲の「向き」を変えるなら、下の MARKS も直す）。
 * CHANGELOG から読み取って作らず、書き下す。
 */
const ITEM_SPECS = [
  // 1
  { head: '- **チャットのまとめ**:', key: 'AI が保存・編集したファイルと実行したコマンドの記録が、まとめの材料に入っていなかったのを直しました（0.6.41 から）。', last: '**0.6.48-rc.1 で確かめました。**' },
  // 2
  { head: '- **チャットのまとめ**:', key: '出力の上限に届いてまとめを作れないことがあったのを直しました。上限を 8,192 トークンに上げ、一部のモデルは考える量も減らします。', last: '**Kimi と GLM は 0.6.48-rc.1 で確かめました。ほかは、まだ確かめていません。**' },
  // 3
  { head: '- **最初のあいさつ**:', key: 'Qwen3.6 で表示できないことがあったのを直しました。上限を 4,096 トークンに上げ、一部のモデルは考える量も減らします。', last: '**Qwen3.6 は 0.6.48-rc.1 で確かめました。ほかは、まだ確かめていません。**' },
  // 4
  { head: '- **チャット**:', key: 'チャットモードで Phi-4 mini へ送ると必ず失敗していたのを直しました。返事の長さを縮めて送り直します。IDEモードでは、読める長さが足りず送れません。', last: '**0.6.48-rc.1 で確かめました。**' },
  // 5
  { head: '- **チャット**:', key: '読める長さが短いモデルで送れなかったとき、モデルを選び直すよう案内します。', last: '**IDEモードの Phi-4 mini は 0.6.48-rc.1 で確かめました。**' },
  // 6
  { head: '- **AI の確認**:', key: '出力の上限で止まりにくくなるよう、上限を 8,192 トークンに上げました。モデルによっては、AI の利用料金が増えます。', last: '**0.6.48-rc.1 で、確認が最後まで済むことを GLM で確かめました。**' },
  // 7
  { head: '- **設定**:', key: '「モデルの対応の記録」を足しました。Koto が覚えた「ツールを使えない」「画像を読めない」の記録を、1件ずつ消去できます。', last: '**見本の記録を入れた未署名の版で確かめました。**' },
] as const

/** 確かめた版（0.6.48-rc.1）・署名する前の版・確かめていない断り・未確認・確かめたと言う語を見つける印。 */
/** rc.1 で確かめたと言う印（「0.6.48-rc.1 で」「0.6.48-rc.1、」）。「rc.1 の前の未署名の版」「rc.1 は未確認」「rc.1 では未確認」は、rc.1 で確かめたことにならないので当たらない。 */
const RC1 = /rc\.1(?:、| で(?!は))/
/** rc.2 で確かめたと言う印（形は RC1 と同じ）。0.6.48 に rc.2 は無いので、どの項目にも当たらない。 */
const RC2 = /rc\.2(?:、| で(?!は))/
const UNSIGNED = '未署名の版'
const NOT_YET = 'まだ確かめていません'
const UNCONFIRMED = '未確認'
const CHECKED = '確かめました'

/**
 * 掟（確かめていないものを確かめたと書かない・確かめていないことの断りは削らない）の向き。向きを変える直しをしたら、上の最後の文とここを合わせる。
 * rc1／rc2: 最後の太字が、0.6.48-rc.1／0.6.48-rc.2 で確かめたと言う（RC1・RC2 の形に当たる）／
 * unsigned: 未署名の版で確かめたと言う／notYet: 「まだ確かめていません」の断りがある／unconfirmed: 「未確認」の断りがある（0.6.48 の節には無い）／checked: 「確かめました」がある。
 * 7項目とも、最後の太字の文を持つ。rc.2 は無い。未署名の版で確かめたのは7番目（モデルの対応の記録）だけ。自動更新（0.6.47 → 0.6.48）は確かめていないので、どの項目にも書かない。
 */
type Mark = { rc1: boolean; rc2: boolean; unsigned: boolean; notYet: boolean; unconfirmed: boolean; checked: boolean }
const MARKS: ReadonlyArray<Mark> = [
  { rc1: true, rc2: false, unsigned: false, notYet: false, unconfirmed: false, checked: true }, // 1
  { rc1: true, rc2: false, unsigned: false, notYet: true, unconfirmed: false, checked: true }, // 2
  { rc1: true, rc2: false, unsigned: false, notYet: true, unconfirmed: false, checked: true }, // 3
  { rc1: true, rc2: false, unsigned: false, notYet: false, unconfirmed: false, checked: true }, // 4
  { rc1: true, rc2: false, unsigned: false, notYet: false, unconfirmed: false, checked: true }, // 5
  { rc1: true, rc2: false, unsigned: false, notYet: false, unconfirmed: false, checked: true }, // 6
  { rc1: false, rc2: false, unsigned: true, notYet: false, unconfirmed: false, checked: true }, // 7
]

/** CHANGELOG の `## ` で始まる節（先頭の説明は除く）。上から新しい順。 */
const sectionsOf = (changelog: string): string[] => changelog.split(/\n(?=## )/).filter(s => s.startsWith('## '))
const isUnreleased = (section: string): boolean => /^## \[?未リリース\]?(?![\w.-])/.test(section)
const isVersion = (version: string) => (section: string): boolean =>
  new RegExp(`^## \\[?${version.replace(/\./g, '\\.')}\\]?(?![\\w.-])`).test(section)
/** 公開済みの節を「変わっていない」と比べるための形（見出しの角括弧・節の間の区切り線・末尾の空白は無いものとする。本文は1文字も変えない）。 */
const frozenForm = (section: string): string =>
  section.replace(/^## \[(\d+\.\d+\.\d+)\]/, '## $1').replace(/(?:\s*\n---)?\s*$/, '')
const fingerprint = (section: string): string => createHash('sha256').update(frozenForm(section)).digest('hex')
/** 公開済みの 0.6.47 の節の指紋（`frozenForm` の形で）。 */
const FROZEN_0647 = '2e6594147f1262d03327e35eb8e72b5cd5c2ac694e104c97e4ce47f84468f719'

/** CHANGELOG の節の並びの問題（空なら問題なし）。実物と、書き換えた本文（下の試験）の両方に同じ検査をかける。 */
const changelogProblems = (changelog: string): string[] => {
  const sections = sectionsOf(changelog)
  const problems: string[] = []
  const unreleased = sections.filter(isUnreleased)
  if (unreleased.length > 1) problems.push(`[未リリース] の節が ${unreleased.length} 個ある`)
  if (unreleased.length >= 1 && !isUnreleased(sections[0])) problems.push('[未リリース] の節が、いちばん上にない')
  const released = sections.filter(isVersion('0.6.48'))
  if (released.length !== 1) problems.push(`0.6.48 の節が ${released.length} 個ある（1つのはず）`)
  else {
    if (sections.filter(s => !isUnreleased(s))[0] !== released[0]) problems.push('0.6.48 の節が、`[未リリース]` の節を除いていちばん上にない')
    if (!new RegExp(`^## \\[?0\\.6\\.48\\]? - ${RELEASE_DATE}\\n`).test(released[0])) problems.push('0.6.48 の節の見出し（版と日付）が公開の日でない')
  }
  const published = sections.filter(isVersion('0.6.47'))
  if (released.length === 1 && published.length === 1 && sections[sections.indexOf(released[0]) + 1] !== published[0]) problems.push('0.6.47 の節が、0.6.48 の節の次にない')
  if (published.length !== 1) problems.push(`0.6.47 の節が ${published.length} 個ある（1つのはず）`)
  else if (fingerprint(published[0]) !== FROZEN_0647) problems.push('0.6.47 の節の中身が変わっている')
  return problems
}

/** 末尾のリンクの定義（私有の木だけにある。公開の木では消えるので、1つも無ければ検査しない）の問題。 */
const LINK_0648 = '[0.6.48]: https://github.com/ry-yamaguchi/koto/compare/v0.6.47...v0.6.48'
const linkProblems = (changelog: string): string[] => {
  const defs = changelog.split('\n').filter(l => /^\[\d+\.\d+\.\d+\]: /.test(l))
  if (defs.length === 0) return []
  const at = defs.indexOf(LINK_0648)
  if (defs.filter(l => l.startsWith('[0.6.48]:')).length !== 1 || at < 0) return ['[0.6.48] のリンクの定義が、決めた形で1つだけ無い']
  if (at !== 0) return ['[0.6.48] のリンクの定義が、リンクの定義のいちばん上にない']
  if (!defs[at + 1]?.startsWith('[0.6.47]:')) return ['[0.6.48] のリンクの定義が、[0.6.47] の定義の直前にない']
  return []
}

const itemsOf = (changelog: string): string[] =>
  (sectionsOf(changelog).find(isVersion('0.6.48')) ?? '').split('\n').filter(l => l.startsWith('- '))
/** 項目の最後の太字（行末の太字だけ。本文の途中の太字は取らない）。 */
const lastBold = (item: string): string => {
  const t = item.trimEnd()
  if (!t.endsWith('**')) return ''
  const open = t.lastIndexOf('**', t.length - 3)
  return open < 0 ? '' : t.slice(open)
}
const countOf = (text: string, part: string): number => text.split(part).length - 1
/** 0.6.48 の節の、見出しと空行と項目（`- ` で始まる行）のほかの行。項目の間や後ろに段落を足して「確かめた」と言わせない。 */
const strayLinesOf = (changelog: string): string[] =>
  (sectionsOf(changelog).find(isVersion('0.6.48')) ?? '').split('\n').slice(1).filter(l => l.trim() !== '' && l.trim() !== '---' && !l.startsWith('- '))


/**
 * 本文（最後の太字の外）で、確かめた範囲を言う言葉。言い換え（確認し・実測・実機・実際の画面で・見ました・通りました）も見る。
 * 「確かめてください」（利用者への頼み）・「確かめる案内」（題）・「開く確認です」（確認の窓の話）・「実際の画面に合わせました」（直した中身）は当たらない。
 */
const VERIFY_WORDS = /確かめ(?:まし|た|て(?:い|あ|お))|確認(?:し|でき|済|で(?!す))|実測|実機|実際の画面で|見ました|通りました/

/** 0.6.48 の節の項目（題・本文の要の文・最後の太字の文・確かめた範囲の向き）の問題（空なら問題なし）。実物と公開の木の形の両方に同じ検査をかける。 */
const itemProblems = (changelog: string): string[] => {
  const items = itemsOf(changelog)
  const stray = strayLinesOf(changelog)
  const problems: string[] = stray.length ? [`0.6.48 の節に、項目でない行が ${stray.length} 行ある`] : []
  if (items.length !== ITEM_SPECS.length) return [...problems, `項目が ${items.length} 個ある（${ITEM_SPECS.length}個のはず）`]
  items.forEach((item, i) => {
    const n = i + 1
    const spec = ITEM_SPECS[i]
    if (!item.startsWith(spec.head)) problems.push(`項目${n}の題が違う`)
    const tail = lastBold(item)
    if (tail !== spec.last) problems.push(`項目${n}の最後の太字の文が違う`)
    // 確かめた範囲を言う文は、最後の太字の中にだけある（本文の途中に、確かめたと書かない。言い換えも見る）
    const body = item.slice(0, item.length - tail.length)
    if (VERIFY_WORDS.test(body)) problems.push(`項目${n}の最後の太字の外に、確かめた範囲の文がある`)
    // 最後の太字の前は「。」と半角の空白1つ（公開の木とリリースの説明文で、太字が本文に続いて崩れない形）
    if (tail !== '' && !/[^ ]。 $/.test(body)) problems.push(`項目${n}の最後の太字の前が「。」と半角の空白1つでない`)
    if (countOf(body, spec.key) !== 1) problems.push(`項目${n}の本文に、要の文がちょうど1回ない`)
    const mark = MARKS[i]
    const flag = (word: string, expected: boolean) => {
      if (tail.includes(word) !== expected) problems.push(`項目${n}: 「${word}」が${expected ? '無い' : 'ある'}`)
    }
    if (RC1.test(tail) !== mark.rc1) problems.push(`項目${n}: 「rc.1 で確かめた」の言い方が${mark.rc1 ? '無い' : 'ある'}`)
    if (RC2.test(tail) !== mark.rc2) problems.push(`項目${n}: 「rc.2 で確かめた」の言い方が${mark.rc2 ? '無い' : 'ある'}`)
    flag(UNSIGNED, mark.unsigned)
    flag(NOT_YET, mark.notYet)
    flag(UNCONFIRMED, mark.unconfirmed)
    flag(CHECKED, mark.checked)
  })
  return problems
}

/** 公開の木の CHANGELOG の形（版の見出しの角括弧が外れ、リンク定義の行が消える）。 */
const toPublicForm = (changelog: string): string =>
  changelog.replace(/^## \[(\d+\.\d+\.\d+)\]/gm, '## $1').replace(/^\[\d+\.\d+\.\d+\]: .*\n?/gm, '')
/** 角括弧つきの形（私有の木の形）。もともと角括弧が無い公開の木で走っても、両方の形を試せるよう組み立てる。 */
const toBracketedForm = (changelog: string): string => changelog.replace(/^## (\d+\.\d+\.\d+)(?= - )/gm, '## [$1]')

/** 0.6.48 の節の中の1か所だけを書き換えた CHANGELOG（同じ文が古い節にもありうるので、節の中に限る）。 */
const editSection = (changelog: string, from: string, to: string): string => {
  const section = sectionsOf(changelog).find(isVersion('0.6.48')) ?? ''
  expect(countOf(section, from), `書き換え元が0.6.48の節に1か所でない: ${from.slice(0, 20)}`).toBe(1)
  return changelog.replace(section, section.replace(from, to))
}


const LASTS: string[] = ITEM_SPECS.map(spec => spec.last as string)
/** 最後の太字の文を持つ項目の番号（0始まり）。 */
const WITH_LAST: number[] = LASTS.flatMap((l, i) => (l === '' ? [] : [i]))
/**
 * 確かめた範囲の文を取り違えた形の問題の一覧。書き換えが元と同じなら空振りなので、名指しで落とす。
 * 項目の行ごと書き換える（最後の太字の文が同じ項目が複数あっても、取り違えない）。
 */
const swapCases = (changelog: string): { name: string; problems: string[] }[] => {
  const cases: { name: string; problems: string[] }[] = []
  /** 項目 i（0始まり）の行を fn で書き換えた形の問題。 */
  const tryItem = (name: string, i: number, fn: (item: string) => string) => {
    const item = itemsOf(changelog)[i]
    const edited = fn(item)
    expect(edited, `対照の書き換えが当たっていない: ${name}`).not.toBe(item)
    cases.push({ name, problems: itemProblems(editSection(changelog, item, edited)) })
  }
  /** 項目 i の最後の太字の文だけを to に替えた形。 */
  const tryLast = (name: string, i: number, to: string) =>
    tryItem(name, i, item => {
      expect(item.endsWith(LASTS[i]), `項目${i + 1}の末尾が最後の文でない: ${name}`).toBe(true)
      return item.slice(0, item.length - LASTS[i].length) + to
    })
  ITEM_SPECS.forEach((spec, i) => {
    const n = i + 1
    const mark = MARKS[i]
    // 本文の要の文を落とした・題の頭を1文字変えた
    tryItem(`項目${n}: 要の文を落とした`, i, item => item.replace(spec.key, ''))
    tryItem(`項目${n}: 題の書き換え`, i, item => item.replace(spec.head, `- X${spec.head.slice(2)}`))
    // 確かめていない部分まで、実際の画面で確かめたと取り違え（確かめた範囲の文だけを入れ替える）
    tryLast(`項目${n}: 確かめたとだけ書いた`, i, '**0.6.48-rc.1 で確かめました。すべて。**')
    // 取り違えた形は、元の文に頼らず固定の文で作る（元の文が変わっても、書き換えが空振りしない）
    tryLast(`項目${n}: 「まだ」を「確かめました」に取り違え`, i, `**取り違えの試験: ${CHECKED}。**`)
    tryLast(`項目${n}: 「まだ」の文を落とした`, i, '**実際の画面では、確かめていません。**')
    // 断りの文（まだ確かめていません）を落とした・「確かめました」に言い換えた（確かめていない部分を、確かめたことにする）
    if (mark.notYet) {
      tryLast(`項目${n}: 「${NOT_YET}」を消した`, i, LASTS[i].replace(NOT_YET, ''))
      tryLast(`項目${n}: 断りを「${CHECKED}」に言い換えた`, i, LASTS[i].replace(NOT_YET, CHECKED))
    }
    // どの rc で確かめたかを取り違えた（rc.1 を、無い rc.2 に）
    if (mark.rc1) tryLast(`項目${n}: rc.1 を rc.2 に取り違え`, i, LASTS[i].replace(RC1, m => m.replace('rc.1', 'rc.2')))
    // 署名する前の版で確かめたことの断りを、署名した版に言い換えた
    if (mark.unsigned) tryLast(`項目${n}: 未署名の版を署名した版に言い換えた`, i, LASTS[i].replace(UNSIGNED, '署名した版'))
    // 最後の文を書き換えた（1文字）
    tryLast(`項目${n}: 最後の文の書き換え`, i, `**${LASTS[i][2] === 'X' ? 'Y' : 'X'}${LASTS[i].slice(3)}`)
    // 最後の太字の文を落とした
    tryItem(`項目${n}: 最後の太字の文を落とした`, i, item => item.slice(0, item.length - LASTS[i].length).trimEnd())
    // 最後の太字の文の外へ、確かめたという文を出した
    tryLast(`項目${n}: 太字の外へ出した`, i, `確かめました。${LASTS[i]}`)
    // 本文の途中に太字を足し、その中へ確かめたという文を入れた（最後の太字と取り違えない）
    tryItem(`項目${n}: 途中の太字へ入れた`, i, item => item.replace(spec.key, `${spec.key}**途中の太字。確かめました**`))
    // 本文に、検査と違う言葉で確かめたという文を足した（言い換え）
    for (const said of ['実際の画面でも確認しました。', '実測で通りました。', '実機で見ました。', '0.6.48-rc.1 の実機で確かめた。'])
      tryItem(`項目${n}: 本文に言い換えた確かめの文を足した（${said}）`, i, item => item.replace(spec.key, `${spec.key}${said}`))
    // 最後の太字の前の半角の空白を落とした・2つにした
    tryItem(`項目${n}: 最後の太字の前の空白を落とした`, i, item => item.replace(` ${LASTS[i]}`, LASTS[i]))
    tryItem(`項目${n}: 最後の太字の前の空白を2つにした`, i, item => item.replace(` ${LASTS[i]}`, `  ${LASTS[i]}`))
    // 最後の太字を「まだ確かめていません」だけにした
    if (LASTS[i] !== `**${NOT_YET}。**`) tryLast(`項目${n}: 最後の太字を「まだ」だけにした`, i, `**${NOT_YET}。**`)
  })
  // 2つの項目の最後の太字の文を入れ替えた（2番目と3番目、1番目と7番目。どちらも文は違う）
  const items = itemsOf(changelog)
  for (const [a, b] of [[1, 2], [0, 6]]) {
    expect(LASTS[a], '入れ替える2つの文が同じ').not.toBe(LASTS[b])
    const swappedA = items[a].slice(0, items[a].length - LASTS[a].length) + LASTS[b]
    const swappedB = items[b].slice(0, items[b].length - LASTS[b].length) + LASTS[a]
    cases.push({ name: `${a + 1}番目と${b + 1}番目の最後の太字の文を入れ替えた`, problems: itemProblems(editSection(editSection(changelog, items[a], swappedA), items[b], swappedB)) })
  }
  // 2つの項目の順を入れ替えた
  cases.push({ name: '2つの項目の順を入れ替えた', problems: itemProblems(editSection(editSection(changelog, items[0], '@@F'), items[1], items[0]).replace('@@F', items[1])) })
  return cases
}

const SECTION = sectionsOf(CHANGELOG).find(isVersion('0.6.48')) ?? ''
const ITEMS = itemsOf(CHANGELOG)

describe('0.6.48 の CHANGELOG の項目', () => {
  it('★★ 0.6.48 の節が読めていて、項目はちょうど7個で、題の頭が決めたとおり（項目の頭に、絵文字の分類の印が無い）', () => {
    expect(SECTION.length).toBeGreaterThan(200)
    expect(ITEMS).toHaveLength(7)
    expect(ITEM_SPECS).toHaveLength(7)
    for (const item of ITEMS) expect(item.startsWith('- **'), '項目の頭が `- **` でない').toBe(true)
    expect(MARKS).toHaveLength(7)
    ITEM_SPECS.forEach((spec, i) => expect(ITEMS[i].startsWith(spec.head), `${i + 1} 番目の項目の題`).toBe(true))
  })
  it('★★ 各項目の本文に、要の文がちょうど1回ある', () => {
    ITEM_SPECS.forEach((spec, i) => expect(countOf(ITEMS[i], spec.key), `${i + 1} 番目の項目の要の文`).toBe(1))
  })
  it('★★ 7項目とも、最後の太字の文を持つ（確かめた範囲の断りが無い項目を増やさない）', () => {
    expect(WITH_LAST).toHaveLength(7)
    expect(LASTS.flatMap((l, i) => (l === '' ? [i + 1] : []))).toEqual([])
    ITEMS.forEach((item, i) => {
      if (LASTS[i] === '') expect(lastBold(item), `${item.slice(0, 20)} の最後の太字`).toBe('')
      else expect(lastBold(item), `${item.slice(0, 20)} の最後の太字`).not.toBe('')
    })
  })
  it('★★ 各項目の最後の太字の文（実機で確かめた範囲）が、頭の定数と1文字も違わない', () => {
    for (const i of WITH_LAST) {
      expect(lastBold(ITEMS[i]), `${i + 1} 番目の項目の最後の太字`).toBe(LASTS[i])
      expect(ITEMS[i].endsWith(LASTS[i]), `${i + 1} 番目の項目の末尾`).toBe(true)
    }
  })
  it('★★ 掟の向き: 各項目は表（MARKS）のとおりの確かめた範囲を、最後の太字の中にだけ言う', () => {
    expect(itemProblems(CHANGELOG)).toEqual([])
    // 向きの表が、実物と同じ読み方になっていること（表を直さずに文だけ直すと、ここで気づく）
    // 項目の行全体で見る（本文の途中に「確かめた」と書き足しても、ここで気づく）
    expect(ITEMS.map(x => RC1.test(lastBold(x)))).toEqual(MARKS.map(m => m.rc1))
    expect(ITEMS.map(x => RC2.test(lastBold(x)))).toEqual(MARKS.map(m => m.rc2))
    expect(ITEMS.map(x => x.includes(UNSIGNED))).toEqual(MARKS.map(m => m.unsigned))
    expect(ITEMS.map(x => x.includes(NOT_YET))).toEqual(MARKS.map(m => m.notYet))
    expect(ITEMS.map(x => x.includes(UNCONFIRMED))).toEqual(MARKS.map(m => m.unconfirmed))
    expect(ITEMS.map(x => x.includes(CHECKED))).toEqual(MARKS.map(m => m.checked))
    // rc.1 で確かめたのは1〜6番目。rc.2 は無い
    expect(MARKS.flatMap((m, i) => (m.rc2 ? [i + 1] : []))).toEqual([])
    expect(MARKS.flatMap((m, i) => (m.rc1 ? [i + 1] : []))).toEqual([1, 2, 3, 4, 5, 6])
    expect(MARKS.flatMap((m, i) => (m.unsigned ? [i + 1] : []))).toEqual([7])
    // 「まだ確かめていません」の断りが残っている項目（断りを削ったら、ここで気づく）。「未確認」の断りは、どの項目にも無い
    expect(MARKS.flatMap((m, i) => (m.notYet ? [i + 1] : []))).toEqual([2, 3])
    expect(MARKS.flatMap((m, i) => (m.unconfirmed ? [i + 1] : []))).toEqual([])
    // 「確かめました」と言わない項目は無い
    expect(MARKS.flatMap((m, i) => (m.checked ? [] : [i + 1]))).toEqual([])
  })
  it('★★ Phi-4 mini の項目は、IDEモードでは送れないことも言う（直したのはチャットモードだけ）', () => {
    expect(ITEMS[3]).toContain('チャットモードで Phi-4 mini へ送ると')
    expect(ITEMS[3]).toContain('IDEモードでは、読める長さが足りず送れません。')
  })
  it('★★ 自動更新（0.6.47 → 0.6.48）は確かめていないので、0.6.48 の節は自動更新で確かめたと言わない', () => {
    expect(SECTION).not.toMatch(/自動更新/)
  })
  it('★★ 対照: 確かめた範囲の文を取り違えた形（確かめたとだけ書いた・「まだ」の取り違え・断りを消した／言い換えた・rc の取り違え・未署名の版の言い換え・文を落とした・太字の外へ出した・要の文を落とした・題の書き換え・項目の増減）は見つける', () => {
    const cases = swapCases(CHANGELOG)
    expect(cases.length, '対照の形が足りない').toBeGreaterThanOrEqual(7 * 10)
    for (const c of cases) expect(c.problems, c.name).not.toEqual([])
    // 項目が6個になった・8個になった
    expect(itemProblems(editSection(CHANGELOG, ITEMS[6], ''))).toEqual(['項目が 6 個ある（7個のはず）'])
    expect(itemProblems(editSection(CHANGELOG, ITEMS[0], `${ITEMS[0]}\n- **足した項目**: 試験です。`))).toEqual(['項目が 8 個ある（7個のはず）'])
    // 項目ではない段落を、節の後ろ・項目の間に足した（項目の数も文も変えずに、確かめたと言わせない）
    expect(itemProblems(editSection(CHANGELOG, ITEMS[6], `${ITEMS[6]}\n\n**0.6.48-rc.2 の実際の画面で、すべて確かめました。**`))).toEqual(['0.6.48 の節に、項目でない行が 1 行ある'])
    expect(itemProblems(editSection(CHANGELOG, ITEMS[1], `${ITEMS[1]}\n  まとめて確かめました。`))).toEqual(['0.6.48 の節に、項目でない行が 1 行ある'])
  })
  it('★★ 0.6.48 の節・`[未リリース]` の節（あれば）に、禁止語・丸数字・内部の番号が無い（0.6.48 の節が対象に入っていることも見る）', () => {
    // 内部の名前（確かめの回の名前 rc39・回U・回S、欠陥の番号 D1・rc39-D1）も入れない
    const FORBIDDEN = /Claude Code|無償|無料|道具|[①-⑳㉑-㊿]|P-\d{3}|\brc\d{2,}\b|回[A-Z]|(?<![A-Za-z0-9])D\d+(?![0-9])/
    for (const bad of ['Claude Code で作りました', '無償で使えます', '無料です', '道具を使います', '手順①', '⑳', 'P-131 の直し', 'rc39 の確かめ', '回U で見ました', '回S2 の結果', 'D1 の直し', 'rc39-D1 を直しました']) expect(FORBIDDEN.test(bad), bad).toBe(true)
    for (const ok of ['手順1', 'Claude に頼みます', '料金は月額です', '1. 選ぶ 2. 押す', 'Claude の実行体', 'ツール', 'GLM-5.3 Flash', '0.6.48-rc.1 の実際の画面', '0.6.48-rc.2', 'DeepSeek V4.1 Flash', '2回目は', '3回とも']) expect(FORBIDDEN.test(ok), ok).toBe(false)
    const targets = sectionsOf(CHANGELOG).filter(x => isUnreleased(x) || isVersion('0.6.48')(x))
    expect(targets.some(isVersion('0.6.48')), '0.6.48 の節が対象に入っていない').toBe(true)
    for (const section of targets) expect(section, 'CHANGELOG の 0.6.48 の節・[未リリース] の節').not.toMatch(FORBIDDEN)
  })
})

describe('CHANGELOG の節の並び: `[未リリース]` は（あれば）1つだけでいちばん上・0.6.48 の節がその次・公開済みの 0.6.47 の節は変わらない', () => {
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
    const twice = insertAbove(insertAbove(BEFORE_WRITING, TOP_VERSION, UNRELEASED_SECTION), TOP_VERSION, UNRELEASED_SECTION)
    expect(changelogProblems(twice)).toEqual(['[未リリース] の節が 2 個ある'])
  })

  it('★★ `[未リリース]` の節が 0.6.48・0.6.47・0.6.42 の節の下にあると見つける', () => {
    const below = insertAbove(BEFORE_WRITING, '0.6.42', UNRELEASED_SECTION)
    expect(changelogProblems(below)).toEqual(['[未リリース] の節が、いちばん上にない'])
    const betweenNewest = insertAbove(BEFORE_WRITING, '0.6.47', UNRELEASED_SECTION)
    expect(changelogProblems(betweenNewest)).toEqual(['[未リリース] の節が、いちばん上にない', '0.6.47 の節が、0.6.48 の節の次にない'])
  })

  it('★★ 0.6.48 と 0.6.47 の節の間に別の版の節が挟まると見つける', () => {
    const sandwiched = insertAbove(BEFORE_WRITING, '0.6.47', '## 0.6.49 - 2026-12-06\n\n- **試験の項目**: 試験です。\n\n---\n\n')
    expect(changelogProblems(sandwiched)).toEqual(['0.6.47 の節が、0.6.48 の節の次にない'])
  })

  it('★★ 末尾のリンクの定義: [0.6.48] が決めた形で、定義のいちばん上・[0.6.47] の直前にある（公開の木では定義が無いので検査しない）', () => {
    expect(linkProblems(CHANGELOG)).toEqual([])
    const withDefs = CHANGELOG.includes(`\n${LINK_0648}`) ? CHANGELOG : `${CHANGELOG}\n${LINK_0648}\n[0.6.47]: https://github.com/ry-yamaguchi/koto/compare/v0.6.46...v0.6.47\n`
    const line = `${LINK_0648}\n`
    expect(withDefs).toContain(line)
    expect(linkProblems(withDefs)).toEqual([])
    expect(linkProblems(withDefs.replace(line, ''))).not.toEqual([])
    expect(linkProblems(withDefs.replace('v0.6.47...v0.6.48', 'v0.6.47...v0.6.49'))).not.toEqual([])
    expect(linkProblems(withDefs.replace(line, `${line}${line}`))).not.toEqual([])
    // [0.6.47] の下へ動かした形
    const below = withDefs.replace(line, '').replace('[0.6.47]: https://github.com/ry-yamaguchi/koto/compare/v0.6.46...v0.6.47\n', `[0.6.47]: https://github.com/ry-yamaguchi/koto/compare/v0.6.46...v0.6.47\n${line}`)
    expect(below).not.toBe(withDefs)
    expect(linkProblems(below)).not.toEqual([])
    expect(linkProblems(toPublicForm(withDefs))).toEqual([])
  })

  it('★★ 公開済みの 0.6.47 の節を書き換えると見つける（1文字でも・見出しでも）', () => {
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.47')) ?? ''
    expect(published.length).toBeGreaterThan(200)
    const edited = [
      published.replace('- **', '- **（書き換え）'),
      published.replace('2026-12-24', '2026-11-14'),
      published.replace('まだ確かめていません。', '確かめました。'),
      `${published.trimEnd()}。\n\n---\n`,
    ]
    for (const e of edited) {
      expect(e, '書き換えが当たっていない').not.toBe(published)
      expect(changelogProblems(CHANGELOG.replace(published, e))).toEqual(['0.6.47 の節の中身が変わっている'])
    }
  })

  it('★★ 0.6.48 の節が消えた・2つになった・0.6.47 の下に入れ替わった・見出しの日付が違うときも見つける', () => {
    const released = sectionsOf(CHANGELOG).find(isVersion('0.6.48')) ?? ''
    expect(released.length).toBeGreaterThan(200)
    expect(changelogProblems(CHANGELOG.replace(released, ''))).toEqual(['0.6.48 の節が 0 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(released, `${released}\n${released}`))).toEqual(['0.6.48 の節が 2 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(released, released.replace(RELEASE_DATE, '2026-11-14')))).toEqual(['0.6.48 の節の見出し（版と日付）が公開の日でない'])
    // 0.6.48 の節を 0.6.47 の節の下へ動かした形
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.47')) ?? ''
    const swapped = CHANGELOG.replace(released, '@@R').replace(published, '@@P').replace('@@R', published).replace('@@P', released)
    expect(changelogProblems(swapped)).not.toEqual([])
  })

  it('★★ 0.6.47 の節が消えた・2つになったときも見つける', () => {
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.47')) ?? ''
    expect(changelogProblems(CHANGELOG.replace(published, ''))).toEqual(['0.6.47 の節が 0 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(published, `${published}\n${published}`))).toEqual(['0.6.47 の節が 2 個ある（1つのはず）'])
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
    const released = sectionsOf(publicForm).find(isVersion('0.6.48')) ?? ''
    const published = sectionsOf(publicForm).find(isVersion('0.6.47')) ?? ''
    expect(released.length).toBeGreaterThan(200)
    expect(changelogProblems(publicForm.replace(released, `${released}\n${released}`))).toEqual(['0.6.48 の節が 2 個ある（1つのはず）'])
    expect(changelogProblems(publicForm.replace(released, released.replace(RELEASE_DATE, '2026-11-14')))).toEqual(['0.6.48 の節の見出し（版と日付）が公開の日でない'])
    expect(changelogProblems(publicForm.replace(published, published.replace('- **', '- **（書き換え）')))).toEqual(['0.6.47 の節の中身が変わっている'])
    expect(changelogProblems(publicForm.replace(released, '@@R').replace(published, '@@P').replace('@@R', published).replace('@@P', released))).not.toEqual([])
    for (const c of swapCases(publicForm)) expect(c.problems, `公開の木の形: ${c.name}`).not.toEqual([])
  })
})
