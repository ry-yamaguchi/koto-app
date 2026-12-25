import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { createHash } from 'node:crypto'

// 0.6.41 の分（さくらのAppRun 共用型の管理画面とログの場所・📡 と 💰 の画面・失敗の詳細・接続テスト・Claude の利用額・「↻ 調べる」の結果・破棄の流れと結果の見出し・専有型の削除・HANAMII・
// 画面の文の見直し・README と使い方ガイドの書き直しなど）の CHANGELOG が、実機で確かめた範囲を正しく言う（掟9。確かめていないことの断りは削らない＝掟5）。
// 0.6.41 は 2026-12-02 に公開した（書きためていた `## [未リリース]` の節名が `## [0.6.41]` に変わった）。節は版の数で探す。
// 0.6.42 は 2026-12-04 に公開済み・0.6.43 は 2026-12-05 に公開済み・0.6.44 は 2026-12-06 に公開の予定で、0.6.41 の節の上に（あれば1つずつ・上から 0.6.44・0.6.43・0.6.42 の順で）載る。最上部の並び（`[未リリース]`・0.6.44・0.6.43・0.6.42・0.6.41）はここと v0642Docs・v0643Docs が見る。
// ここで見る並びは、0.6.41 の節がちょうど1つで、その上が `[未リリース]` の節（あれば1つ・いちばん上）と 0.6.44・0.6.43・0.6.42 の節（あれば1つずつ・この順）だけで、その次が公開済みの 0.6.40 の節で、0.6.40 の節が変わっていないこと。
// 0.6.39 以前の並びは v0625Docs〜v0639Docs が、0.6.40 の節の上の並び（`[未リリース]` と 0.6.44・0.6.43・0.6.42・0.6.41 の節だけが載ること）は v0640Docs が見る。
// 公開の木では CHANGELOG の版つきの見出しの角括弧が外れる（`## [0.6.41]` → `## 0.6.41`）ので、版の見出しは角括弧の有無によらず取る（CLAUDE.md 掟2 の注記）。
const CHANGELOG = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf-8')

/** 0.6.41 の公開日（2026-12-02 に公開した。変わったら、ここの1か所だけを直す）。 */
const RELEASE_DATE = '2026-12-02'

/**
 * 項目の順に、題（太字の見出し）の頭・本文の要の文（本文にちょうど1回）・最後の太字の文（実機で確かめた範囲。無い項目は ''）。
 * CHANGELOG の文を直したら、ここを直す（言い回しだけならここの1か所。確かめた範囲の「向き」を変えるなら、下の MARKS も直す）。
 * CHANGELOG から読み取って作らず、書き下す。
 */
const ITEM_SPECS = [
  // 1
  { head: '- **さくらのAppRun（共用型）**:', key: '管理画面とログの場所を、いまのコントロールパネルに合わせました。', last: '**0.6.41-rc.2 の配布物の中身と、コントロールパネルでの表示は確かめました。Koto のリンクから開くところは、まだ確かめていません。**' },
  // 2
  { head: '- **📡 公開したもの一覧**:', key: '文字を大きくし、破棄の結果を「おしらせ」に、公開の記録を1件ごとのカードに表示します。', last: '**0.6.41-rc.1 の前の未署名の版で、おしらせと記録の区別・文字の大きさ・左だけの線が無いことを、作者の目で確かめました。**' },
  // 3
  { head: '- **💰 費用と上限**:', key: 'メニュー「表示」→「費用と上限…」から開きます。', last: '**3つの入口は未署名の版で、「↻ 調べる」は 0.6.41-rc.1・rc.2 で確かめました。**' },
  // 4 最後の太字の文が無い
  { head: '- **画面の文**:', key: '短く書き直し、文の頭の記号を外しました。', last: '' },
  // 5
  { head: '- **失敗の詳細**:', key: '失敗の原文は、「詳細を表示」を押すと表示します。', last: '**0.6.41-rc.1 で、さくらのクラウドの 401 は 📋 のコピーに、HANAMII の失敗は「詳細を表示」に、原文が出ることを確かめました。**' },
  // 6 最後の太字の文が無い
  { head: '- **README・使い方ガイド**:', key: '専有型のコンテナレジストリの月額、さくらのAppRun の環境変数、破棄で残るものなどの、誤りと書き漏れを直しました。', last: '' },
  // 7
  { head: '- **🔌 接続テスト**:', key: 'Brave Search は検索を1回行い、クレジットを使います。', last: '**さくらのクラウド（rc.1）とレジストリ（rc.2）を確かめました。ほかは未確認です。**' },
  // 8
  { head: '- **さくらのAppRun のAPIキー**:', key: '手順1に「一部の権限が確認できませんでした」と表示します。', last: '**0.6.41-rc.1 で、権限の一部が足りないキーに「一部の権限が確認できませんでした」と出ることを確かめました。**' },
  // 9
  { head: '- **Claude の利用額**:', key: '請求額は変わりませんが、これまでの記録は多いことがあり、「⏹ 停止」を押した応答の額は記録されないことがあります。', last: '**まだ確かめていません。**' },
  // 10
  { head: '- **「↻ 調べる」の結果**:', key: '確認できなかったものを、「ありません」「月額 0円」と表示しないようにしました。', last: '**0.6.41-rc.1 と 0.6.41-rc.2 で、すべて確認できた回の表示を確かめました。確認できなかった回は起こしていないので、まだ確かめていません。**' },
  // 11
  { head: '- **破棄の結果の見出し**:', key: '📡 公開したもの一覧と【公開】の画面で、同じ見出しを表示します。', last: '**0.6.41-rc.1 で【公開】の2か所、未署名の版で 📡 の帯を確かめました。3か所で並べては見ていません。**' },
  // 12
  { head: '- **さくらのAppRun 共用型の破棄**:', key: 'アプリの削除を確認できないときは、削除済みと表示せず、公開の記録を残します。', last: '**0.6.41-rc.1 で「すでにありませんでした」を確かめました。削除を確認できない回は、まだ確かめていません。**' },
  // 13
  { head: '- **プロジェクトの削除**:', key: 'フォルダをゴミ箱へ移すと、完了を通知します。', last: '**未署名の版と 0.6.41-rc.1・rc.2 で、完了の知らせとボタンの文字を確かめました。**' },
  // 14
  { head: '- **専有型の削除**:', key: '設定に無い保存場所を「すべて削除しました」と表示せず、「記録を消去」の確認を表示します。', last: '**0.6.41-rc.1 で、手書きの記録で確かめました。実際の専有型は作っていません。**' },
  // 15
  { head: '- **専有型の削除**:', key: 'コンテナレジストリが残り、月額220円（税込）が続くことを、確認と結果に表示します。', last: '**実際の画面では、まだ確かめていません。**' },
  // 16
  { head: '- **「☁ 公開の設定を作成」**:', key: '用意した保存場所の記録が消えるのを修正しました。', last: '**0.6.41-rc.1 で記録が残ることを確かめました。ボタンを押す道は、まだ確かめていません。**' },
  // 17
  { head: '- **破棄のあとの表示**:', key: '削除した保存場所が、開いている画面に「用意済み」と表示され続けるのを修正しました。', last: '**まだ確かめていません。**' },
  // 18
  { head: '- **HANAMII**:', key: 'ワークスペースの取得の失敗を、公開の失敗と分けて表示します。', last: '**0.6.41-rc.1 で、ワークスペースの取得の失敗が公開の失敗と分かれて出ること、公開名、環境変数の候補を確かめました。**' },
  // 19
  { head: '- **そのほか**:', key: '接続できないときの文、保存場所だけを削除するときの見出し、設定の【作る】ボタンの表示を修正しました。', last: '**見出しは未署名の版、【作る】は 0.6.41-rc.1 で確かめました。接続できないときの文は、まだ確かめていません。**' },
  // 20
  { head: '- **📡 公開したもの一覧**:', key: '消すものが無い行の 🗑 を押したときの「破棄するものはありません」を、ほかの結果と同じ太字の見出しで表示します。', last: '**実際の画面では、まだ確かめていません。**' },
  // 21
  { head: '- **確認の窓**:', key: '削除・破棄するものの名前を大きく表示します。', last: '**名前の大きさは未署名の版で確かめました。署名した版（0.6.41-rc.1・rc.2）では、確認の文が出ることを確かめました。**' },
  // 22
  { head: '- **プロジェクトの削除**:', key: 'チェックの文を「公開を停止し削除する」にしました。', last: '**未署名の版と 0.6.41-rc.1 で確かめました。**' },
  // 23 最後の太字の文が無い
  { head: '- **README・使い方ガイド**:', key: '未検証の項目を、公開先ごとに見直しました。', last: '' },
] as const

/** 確かめた版（0.6.41-rc.1・rc.2）・署名する前の版・確かめていない断り・未確認・確かめたと言う語を見つける印。 */
const RC1 = 'rc.1'
const RC2 = 'rc.2'
const UNSIGNED = '未署名の版'
const NOT_YET = 'まだ確かめていません'
const UNCONFIRMED = '未確認'
const CHECKED = '確かめました'

/**
 * 掟（確かめていないものを確かめたと書かない・確かめていないことの断りは削らない）の向き。向きを変える直しをしたら、上の最後の文とここを合わせる。
 * rc1／rc2: 最後の太字に 'rc.1'／'rc.2' がある（0.6.41-rc.1 で確かめた・0.6.41-rc.2 で確かめた。項目2の「0.6.41-rc.1 の前の未署名の版」も rc1 に数える）／
 * unsigned: 未署名の版で確かめたと言う／notYet: 「まだ確かめていません」の断りがある／unconfirmed: 「未確認」の断りがある／checked: 「確かめました」がある。
 * 最後の太字の文が無い項目（4・6・23）は、すべて false（確かめたと言わない）。自動更新（0.6.40 → 0.6.41）は確かめていないので、どの項目にも書かない。
 */
type Mark = { rc1: boolean; rc2: boolean; unsigned: boolean; notYet: boolean; unconfirmed: boolean; checked: boolean }
const NONE: Mark = { rc1: false, rc2: false, unsigned: false, notYet: false, unconfirmed: false, checked: false }
const MARKS: ReadonlyArray<Mark> = [
  { rc1: false, rc2: true, unsigned: false, notYet: true, unconfirmed: false, checked: true }, // 1 rc.2 の配布物の中身とコントロールパネルの表示は確かめた・Koto のリンクから開くところは未確認
  { rc1: true, rc2: false, unsigned: true, notYet: false, unconfirmed: false, checked: true }, // 2 rc.1 の前の未署名の版（作者の目）
  { rc1: true, rc2: true, unsigned: true, notYet: false, unconfirmed: false, checked: true }, // 3 3つの入口は未署名の版・「↻ 調べる」は rc.1・rc.2
  NONE, // 4 画面の文
  { rc1: true, rc2: false, unsigned: false, notYet: false, unconfirmed: false, checked: true }, // 5 rc.1
  NONE, // 6 README・使い方ガイド
  { rc1: true, rc2: true, unsigned: false, notYet: false, unconfirmed: true, checked: true }, // 7 さくらのクラウド（rc.1）・レジストリ（rc.2）・ほかは未確認
  { rc1: true, rc2: false, unsigned: false, notYet: false, unconfirmed: false, checked: true }, // 8 rc.1
  { rc1: false, rc2: false, unsigned: false, notYet: true, unconfirmed: false, checked: false }, // 9 まだ確かめていません
  { rc1: true, rc2: true, unsigned: false, notYet: true, unconfirmed: false, checked: true }, // 10 rc.1・rc.2 ですべて確認できた回・確認できなかった回はまだ
  { rc1: true, rc2: false, unsigned: true, notYet: false, unconfirmed: false, checked: true }, // 11 rc.1 の2か所・未署名の版の帯・3か所で並べては見ていない
  { rc1: true, rc2: false, unsigned: false, notYet: true, unconfirmed: false, checked: true }, // 12 rc.1 の「すでにありませんでした」・削除を確認できない回はまだ
  { rc1: true, rc2: true, unsigned: true, notYet: false, unconfirmed: false, checked: true }, // 13 未署名の版と rc.1・rc.2
  { rc1: true, rc2: false, unsigned: false, notYet: false, unconfirmed: false, checked: true }, // 14 rc.1 の手書きの記録・実際の専有型は作っていない
  { rc1: false, rc2: false, unsigned: false, notYet: true, unconfirmed: false, checked: false }, // 15 実際の画面ではまだ
  { rc1: true, rc2: false, unsigned: false, notYet: true, unconfirmed: false, checked: true }, // 16 rc.1 で記録が残ること・ボタンを押す道はまだ
  { rc1: false, rc2: false, unsigned: false, notYet: true, unconfirmed: false, checked: false }, // 17 まだ確かめていません
  { rc1: true, rc2: false, unsigned: false, notYet: false, unconfirmed: false, checked: true }, // 18 rc.1
  { rc1: true, rc2: false, unsigned: true, notYet: true, unconfirmed: false, checked: true }, // 19 見出しは未署名の版・【作る】は rc.1・接続できないときの文はまだ
  { rc1: false, rc2: false, unsigned: false, notYet: true, unconfirmed: false, checked: false }, // 20 実際の画面ではまだ
  { rc1: true, rc2: true, unsigned: true, notYet: false, unconfirmed: false, checked: true }, // 21 名前の大きさは未署名の版・確認の文は署名した版 rc.1・rc.2
  { rc1: true, rc2: false, unsigned: true, notYet: false, unconfirmed: false, checked: true }, // 22 未署名の版と rc.1
  NONE, // 23 README・使い方ガイド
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
/** 公開済みの 0.6.40 の節の指紋（`frozenForm` の形で）。 */
const FROZEN_0640 = '322f5492bfdef4c78276c96ac8ab81c70424ee8477221fd25f50db2ab0ed7131'

/** CHANGELOG の節の並びの問題（空なら問題なし）。実物と、書き換えた本文（下の試験）の両方に同じ検査をかける。 */
const changelogProblems = (changelog: string): string[] => {
  const sections = sectionsOf(changelog).filter(s => !isVersion('0.6.45')(s) && !isVersion('0.6.46')(s) && !isVersion('0.6.47')(s) && !isVersion('0.6.48')(s)) // 0.6.45・0.6.46・0.6.47・0.6.48 の節（0.6.44 の節の上に載る）の並びは v0645Docs・v0646Docs・v0647Docs・v0648Docs が見る
  const problems: string[] = []
  const unreleased = sections.filter(isUnreleased)
  if (unreleased.length > 1) problems.push(`[未リリース] の節が ${unreleased.length} 個ある`)
  if (unreleased.length >= 1 && !isUnreleased(sections[0])) problems.push('[未リリース] の節が、いちばん上にない')
  const released = sections.filter(isVersion('0.6.41'))
  if (released.length !== 1) problems.push(`0.6.41 の節が ${released.length} 個ある（1つのはず）`)
  else {
    const above = sections.slice(0, sections.indexOf(released[0]))
    const newer = above.filter(isVersion('0.6.42'))
    const newest = above.filter(isVersion('0.6.43'))
    const n44 = above.filter(isVersion('0.6.44'))
    if (above.some(s => !isUnreleased(s) && !isVersion('0.6.42')(s) && !isVersion('0.6.43')(s) && !isVersion('0.6.44')(s))) problems.push('0.6.41 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43・0.6.42 の節以外がある')
    if (newest.length > 1) problems.push(`0.6.43 の節が ${newest.length} 個ある`)
    if (n44.length > 1) problems.push(`0.6.44 の節が ${n44.length} 個ある`)
    if (newer.length > 1) problems.push(`0.6.42 の節が ${newer.length} 個ある`)
    if (([n44, newest, newer] as string[][]).filter(a => a.length === 1).some((a, i, all) => i > 0 && above.indexOf(all[i - 1][0]) > above.indexOf(a[0]))) problems.push('0.6.44・0.6.43・0.6.42 の節の並びが、上から 0.6.44・0.6.43・0.6.42 でない')
    if (newer.length === 1 && above[above.length - 1] !== newer[0]) problems.push('0.6.42 の節が、0.6.41 の節の直前にない')
    if (newer.length === 0 && newest.length === 1 && above[above.length - 1] !== newest[0]) problems.push('0.6.43 の節が、0.6.41 の節の直前にない')
    if (newer.length === 0 && newest.length === 0 && n44.length === 1 && above[above.length - 1] !== n44[0]) problems.push('0.6.44 の節が、0.6.41 の節の直前にない')
    if (!new RegExp(`^## \\[?0\\.6\\.41\\]? - ${RELEASE_DATE}\\n`).test(released[0])) problems.push('0.6.41 の節の見出し（版と日付）が公開の日でない')
  }
  const published = sections.filter(isVersion('0.6.40'))
  if (released.length === 1 && published.length === 1 && sections[sections.indexOf(released[0]) + 1] !== published[0]) problems.push('0.6.40 の節が、0.6.41 の節の次にない')
  if (published.length !== 1) problems.push(`0.6.40 の節が ${published.length} 個ある（1つのはず）`)
  else if (fingerprint(published[0]) !== FROZEN_0640) problems.push('0.6.40 の節の中身が変わっている')
  return problems
}

/** 末尾のリンクの定義（私有の木だけにある。公開の木では消えるので、1つも無ければ検査しない）の問題。 */
const LINK_0641 = '[0.6.41]: https://github.com/ry-yamaguchi/koto/compare/v0.6.40...v0.6.41'
const linkProblems = (changelog: string): string[] => {
  const defs = changelog.split('\n').filter(l => /^\[\d+\.\d+\.\d+\]: /.test(l))
  if (defs.length === 0) return []
  const at = defs.indexOf(LINK_0641)
  if (defs.filter(l => l.startsWith('[0.6.41]:')).length !== 1 || at < 0) return ['[0.6.41] のリンクの定義が、決めた形で1つだけ無い']
  if (!defs[at + 1]?.startsWith('[0.6.40]:')) return ['[0.6.41] のリンクの定義が、[0.6.40] の定義の直前にない']
  return []
}

const itemsOf = (changelog: string): string[] =>
  (sectionsOf(changelog).find(isVersion('0.6.41')) ?? '').split('\n').filter(l => l.startsWith('- '))
/** 項目の最後の太字（行末の太字だけ。本文の途中の太字は取らない）。 */
const lastBold = (item: string): string => {
  const t = item.trimEnd()
  if (!t.endsWith('**')) return ''
  const open = t.lastIndexOf('**', t.length - 3)
  return open < 0 ? '' : t.slice(open)
}
const countOf = (text: string, part: string): number => text.split(part).length - 1
/** 0.6.41 の節の、見出しと空行と項目（`- ` で始まる行）のほかの行。項目の間や後ろに段落を足して「確かめた」と言わせない。 */
const strayLinesOf = (changelog: string): string[] =>
  (sectionsOf(changelog).find(isVersion('0.6.41')) ?? '').split('\n').slice(1).filter(l => l.trim() !== '' && l.trim() !== '---' && !l.startsWith('- '))


/**
 * 本文（最後の太字の外）で、確かめた範囲を言う言葉。言い換え（確認し・実測・実機・実際の画面で・見ました・通りました）も見る。
 * 「確かめてください」（利用者への頼み）・「確かめる案内」（題）・「開く確認です」（確認の窓の話）・「実際の画面に合わせました」（直した中身）は当たらない。
 */
const VERIFY_WORDS = /確かめ(?:まし|た|て(?:い|あ|お))|確認(?:し|でき|済|で(?!す))|実測|実機|実際の画面で|見ました|通りました/
/** 本文で許す言い方（項目の番号ごと）。何が起きるかを言う文の中で、確かめた範囲を言う文ではない。1回だけ外して見る（2回目は当たる）。 */
const BODY_ALLOWED: Readonly<Record<number, readonly string[]>> = {
  8: ['権限が確認できませんでした'],
  10: ['確認できなかったものを'],
  12: ['削除を確認できないとき'],
  14: ['コントロールパネルで確認してください'],
}

/** 0.6.41 の節の項目（題・本文の要の文・最後の太字の文・確かめた範囲の向き）の問題（空なら問題なし）。実物と公開の木の形の両方に同じ検査をかける。 */
const itemProblems = (changelog: string): string[] => {
  const items = itemsOf(changelog)
  const stray = strayLinesOf(changelog)
  const problems: string[] = stray.length ? [`0.6.41 の節に、項目でない行が ${stray.length} 行ある`] : []
  if (items.length !== ITEM_SPECS.length) return [...problems, `項目が ${items.length} 個ある（${ITEM_SPECS.length}個のはず）`]
  items.forEach((item, i) => {
    const n = i + 1
    const spec = ITEM_SPECS[i]
    if (!item.startsWith(spec.head)) problems.push(`項目${n}の題が違う`)
    const tail = lastBold(item)
    if (tail !== spec.last) problems.push(`項目${n}の最後の太字の文が違う`)
    // 確かめた範囲を言う文は、最後の太字の中にだけある（本文の途中に、確かめたと書かない。言い換えも見る）
    const body = item.slice(0, item.length - tail.length)
    const rest = (BODY_ALLOWED[n] ?? []).reduce((text, ok) => text.replace(ok, ''), body)
    if (VERIFY_WORDS.test(rest)) problems.push(`項目${n}の最後の太字の外に、確かめた範囲の文がある`)
    // 最後の太字の前は「。」と半角の空白1つ（公開の木とリリースの説明文で、太字が本文に続いて崩れない形）
    if (tail !== '' && !/[^ ]。 $/.test(body)) problems.push(`項目${n}の最後の太字の前が「。」と半角の空白1つでない`)
    if (countOf(body, spec.key) !== 1) problems.push(`項目${n}の本文に、要の文がちょうど1回ない`)
    const mark = MARKS[i]
    const flag = (word: string, expected: boolean) => {
      if (tail.includes(word) !== expected) problems.push(`項目${n}: 「${word}」が${expected ? '無い' : 'ある'}`)
    }
    flag(RC1, mark.rc1)
    flag(RC2, mark.rc2)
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

/** 0.6.41 の節の中の1か所だけを書き換えた CHANGELOG（同じ文が古い節にもありうるので、節の中に限る）。 */
const editSection = (changelog: string, from: string, to: string): string => {
  const section = sectionsOf(changelog).find(isVersion('0.6.41')) ?? ''
  expect(countOf(section, from), `書き換え元が0.6.41の節に1か所でない: ${from.slice(0, 20)}`).toBe(1)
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
    // 本文の要の文を落とした・題の頭を1文字変えた（最後の太字の文が無い項目も）
    tryItem(`項目${n}: 要の文を落とした`, i, item => item.replace(spec.key, ''))
    tryItem(`項目${n}: 題の書き換え`, i, item => item.replace('**', '*'))
    if (spec.last === '') {
      // 最後の太字の文が無い項目に、確かめたという太字を足した（確かめていない項目を、確かめたことにする）
      tryItem(`項目${n}: 最後の太字の文が無い項目に、確かめたと足した`, i, item => `${item} **0.6.41-rc.1 で確かめました。**`)
      tryItem(`項目${n}: 最後の太字の文が無い項目に、まだ確かめていませんと足した`, i, item => `${item} **${NOT_YET}。**`)
      tryItem(`項目${n}: 本文の途中に確かめたと足した`, i, item => item.replace(spec.key, `${spec.key}実際の画面で確かめました。`))
      return
    }
    // 確かめていない部分まで、実際の画面で確かめたと取り違え（確かめた範囲の文だけを入れ替える）
    tryLast(`項目${n}: 確かめたとだけ書いた`, i, '**0.6.41-rc.1 で確かめました。すべて。**')
    // 取り違えた形は、元の文に頼らず固定の文で作る（元の文が変わっても、書き換えが空振りしない）
    tryLast(`項目${n}: 「まだ」を「確かめました」に取り違え`, i, `**取り違えの試験: ${CHECKED}。**`)
    tryLast(`項目${n}: 「まだ」の文を落とした`, i, '**実際の画面では、確かめていません。**')
    // 断りの文（まだ確かめていません）を落とした・「確かめました」に言い換えた（確かめていない部分を、確かめたことにする）
    if (mark.notYet) {
      tryLast(`項目${n}: 「${NOT_YET}」を消した`, i, LASTS[i].replace(NOT_YET, ''))
      tryLast(`項目${n}: 断りを「${CHECKED}」に言い換えた`, i, LASTS[i].replace(NOT_YET, CHECKED))
    }
    if (mark.unconfirmed) tryLast(`項目${n}: 「${UNCONFIRMED}」を「確認済み」に言い換えた`, i, LASTS[i].replace(UNCONFIRMED, '確認済み'))
    // どの rc で確かめたかを取り違えた
    if (mark.rc1) tryLast(`項目${n}: rc.1 を rc.2 に取り違え`, i, LASTS[i].split(RC1).join(RC2))
    if (mark.rc2) tryLast(`項目${n}: rc.2 を rc.1 に取り違え`, i, LASTS[i].split(RC2).join(RC1))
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
    for (const said of ['実際の画面でも確認しました。', '実測で通りました。', '実機で見ました。', '0.6.41-rc.1 の実機で確かめた。'])
      tryItem(`項目${n}: 本文に言い換えた確かめの文を足した（${said}）`, i, item => item.replace(spec.key, `${spec.key}${said}`))
    // 最後の太字の前の半角の空白を落とした・2つにした
    tryItem(`項目${n}: 最後の太字の前の空白を落とした`, i, item => item.replace(` ${LASTS[i]}`, LASTS[i]))
    tryItem(`項目${n}: 最後の太字の前の空白を2つにした`, i, item => item.replace(` ${LASTS[i]}`, `  ${LASTS[i]}`))
    // 最後の太字を「まだ確かめていません」だけにした
    if (LASTS[i] !== `**${NOT_YET}。**`) tryLast(`項目${n}: 最後の太字を「まだ」だけにした`, i, `**${NOT_YET}。**`)
  })
  // 2つの項目の最後の太字の文を入れ替えた（5番目と8番目。どちらも rc.1 だけだが、文は違う）
  const [a, b] = [4, 7]
  const items = itemsOf(changelog)
  const swappedA = items[a].slice(0, items[a].length - LASTS[a].length) + LASTS[b]
  const swappedB = items[b].slice(0, items[b].length - LASTS[b].length) + LASTS[a]
  cases.push({ name: '2つの項目の最後の太字の文を入れ替えた', problems: itemProblems(editSection(editSection(changelog, items[a], swappedA), items[b], swappedB)) })
  // 2つの項目の順を入れ替えた
  cases.push({ name: '2つの項目の順を入れ替えた', problems: itemProblems(editSection(editSection(changelog, items[0], '@@F'), items[1], items[0]).replace('@@F', items[1])) })
  return cases
}

const SECTION = sectionsOf(CHANGELOG).find(isVersion('0.6.41')) ?? ''
const ITEMS = itemsOf(CHANGELOG)

describe('0.6.41 の CHANGELOG の項目', () => {
  it('★★ 0.6.41 の節が読めていて、項目はちょうど23個で、題の頭が決めたとおり（項目の頭に、絵文字の分類の印が無い）', () => {
    expect(SECTION.length).toBeGreaterThan(200)
    expect(ITEMS).toHaveLength(23)
    expect(ITEM_SPECS).toHaveLength(23)
    for (const item of ITEMS) expect(item.startsWith('- **'), '項目の頭が `- **` でない').toBe(true)
    expect(MARKS).toHaveLength(23)
    ITEM_SPECS.forEach((spec, i) => expect(ITEMS[i].startsWith(spec.head), `${i + 1} 番目の項目の題`).toBe(true))
  })
  it('★★ 各項目の本文に、要の文がちょうど1回ある', () => {
    ITEM_SPECS.forEach((spec, i) => expect(countOf(ITEMS[i], spec.key), `${i + 1} 番目の項目の要の文`).toBe(1))
  })
  it('★★ 最後の太字の文が無い項目は、画面の文・README・使い方ガイドの4・6・23番目の3つだけ（太字の文が無いことを固定する）', () => {
    expect(WITH_LAST).toHaveLength(20)
    expect(LASTS.flatMap((l, i) => (l === '' ? [i + 1] : []))).toEqual([4, 6, 23])
    for (const i of [3, 5, 22]) {
      expect(lastBold(ITEMS[i]), `${i + 1} 番目の項目に、最後の太字がある`).toBe('')
      expect(ITEMS[i].endsWith('**'), `${i + 1} 番目の項目が、太字で終わっている`).toBe(false)
      expect(ITEMS[i], `${i + 1} 番目の項目に、確かめたと書いてある`).not.toMatch(/確かめ|確認し|実機|実際の画面で/)
    }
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
    expect(ITEMS.map(x => x.includes(RC1))).toEqual(MARKS.map(m => m.rc1))
    expect(ITEMS.map(x => x.includes(RC2))).toEqual(MARKS.map(m => m.rc2))
    expect(ITEMS.map(x => x.includes(UNSIGNED))).toEqual(MARKS.map(m => m.unsigned))
    expect(ITEMS.map(x => x.includes(NOT_YET))).toEqual(MARKS.map(m => m.notYet))
    expect(ITEMS.map(x => x.includes(UNCONFIRMED))).toEqual(MARKS.map(m => m.unconfirmed))
    expect(ITEMS.map(x => x.includes(CHECKED))).toEqual(MARKS.map(m => m.checked))
    // 「まだ確かめていません」の断りが残っている項目（断りを削ったら、ここで気づく）。「未確認」の断りは項目7だけ
    expect(MARKS.flatMap((m, i) => (m.notYet ? [i + 1] : []))).toEqual([1, 9, 10, 12, 15, 16, 17, 19, 20])
    expect(MARKS.flatMap((m, i) => (m.unconfirmed ? [i + 1] : []))).toEqual([7])
    // 「確かめました」と言わない項目（確かめていない項目）は、最後の太字の文が無い3つのほかに、9・15・17・20 の4つ
    expect(MARKS.flatMap((m, i) => (m.checked ? [] : [i + 1]))).toEqual([4, 6, 9, 15, 17, 20, 23])
  })
  it('★★ 自動更新（0.6.40 → 0.6.41）は確かめていないので、0.6.41 の節は自動更新で確かめたと言わない', () => {
    expect(SECTION).not.toMatch(/自動更新/)
  })
  it('★★ 対照: 確かめた範囲の文を取り違えた形（確かめたとだけ書いた・「まだ」の取り違え・断りを消した／言い換えた・rc の取り違え・未署名の版の言い換え・文を落とした・太字の外へ出した・要の文を落とした・題の書き換え・項目の増減）は見つける', () => {
    const cases = swapCases(CHANGELOG)
    expect(cases.length, '対照の形が足りない').toBeGreaterThanOrEqual(20 * 10 + 3 * 2)
    for (const c of cases) expect(c.problems, c.name).not.toEqual([])
    // 項目が22個になった・24個になった
    expect(itemProblems(editSection(CHANGELOG, ITEMS[22], ''))).toEqual(['項目が 22 個ある（23個のはず）'])
    expect(itemProblems(editSection(CHANGELOG, ITEMS[0], `${ITEMS[0]}\n- **足した項目**: 試験です。`))).toEqual(['項目が 24 個ある（23個のはず）'])
    // 項目ではない段落を、節の後ろ・項目の間に足した（項目の数も文も変えずに、確かめたと言わせない）
    expect(itemProblems(editSection(CHANGELOG, ITEMS[22], `${ITEMS[22]}\n\n**0.6.41-rc.2 の実際の画面で、すべて確かめました。**`))).toEqual(['0.6.41 の節に、項目でない行が 1 行ある'])
    expect(itemProblems(editSection(CHANGELOG, ITEMS[1], `${ITEMS[1]}\n  まとめて確かめました。`))).toEqual(['0.6.41 の節に、項目でない行が 1 行ある'])
    // 許した言い方を2回にした（2回目は当たる）
    expect(itemProblems(editSection(CHANGELOG, ITEMS[7], ITEMS[7].replace('手順1に', '一部の権限が確認できませんでした。手順1に')))).not.toEqual([])
  })
  it('★★ 0.6.41 の節・`[未リリース]` の節（あれば）に、禁止語・丸数字・内部の番号が無い（0.6.41 の節が対象に入っていることも見る）', () => {
    // 内部の名前（確かめの回の名前 rc39・回U・回S、欠陥の番号 D1・rc39-D1）も入れない
    const FORBIDDEN = /Claude Code|無償|無料|道具|[①-⑳㉑-㊿]|P-\d{3}|\brc\d{2,}\b|回[A-Z]|(?<![A-Za-z0-9])D\d+(?![0-9])/
    for (const bad of ['Claude Code で作りました', '無償で使えます', '無料です', '道具を使います', '手順①', '⑳', 'P-131 の直し', 'rc39 の確かめ', '回U で見ました', '回S2 の結果', 'D1 の直し', 'rc39-D1 を直しました']) expect(FORBIDDEN.test(bad), bad).toBe(true)
    for (const ok of ['手順1', 'Claude に頼みます', '料金は月額です', '1. 選ぶ 2. 押す', 'Claude の実行体', 'ツール', 'GLM-5.3 Flash', '0.6.41-rc.1 の実際の画面', '0.6.41-rc.2', 'DeepSeek V4.1 Flash', '2回目は', '3回とも']) expect(FORBIDDEN.test(ok), ok).toBe(false)
    const targets = sectionsOf(CHANGELOG).filter(x => isUnreleased(x) || isVersion('0.6.41')(x))
    expect(targets.some(isVersion('0.6.41')), '0.6.41 の節が対象に入っていない').toBe(true)
    for (const section of targets) expect(section, 'CHANGELOG の 0.6.41 の節・[未リリース] の節').not.toMatch(FORBIDDEN)
  })
})

describe('CHANGELOG の節の並び: `[未リリース]` は（あれば）1つだけでいちばん上・0.6.41 の節の上は 0.6.44・0.6.43・0.6.42 の節だけ・公開済みの 0.6.40 の節は変わらない', () => {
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

  it('★★ `[未リリース]` の節が 0.6.44・0.6.43・0.6.42・0.6.41・0.6.40・0.6.38 の節の下にあると見つける', () => {
    const below = insertAbove(BEFORE_WRITING, '0.6.38', UNRELEASED_SECTION)
    expect(changelogProblems(below)).toEqual(['[未リリース] の節が、いちばん上にない'])
    const betweenNewest = insertAbove(BEFORE_WRITING, '0.6.40', UNRELEASED_SECTION)
    expect(changelogProblems(betweenNewest)).toEqual(['[未リリース] の節が、いちばん上にない', '0.6.40 の節が、0.6.41 の節の次にない'])
  })

  it('★★ 0.6.41 と 0.6.40 の節の間に別の版の節が挟まると見つける', () => {
    const sandwiched = insertAbove(BEFORE_WRITING, '0.6.40', '## 0.6.49 - 2026-12-02\n\n- **試験の項目**: 試験です。\n\n---\n\n')
    expect(changelogProblems(sandwiched)).toEqual(['0.6.40 の節が、0.6.41 の節の次にない'])
  })

  it('★★ 末尾のリンクの定義: [0.6.41] が決めた形で、[0.6.40] の定義の直前にある（公開の木では定義が無いので検査しない）', () => {
    expect(linkProblems(CHANGELOG)).toEqual([])
    const withDefs = CHANGELOG.includes(`\n${LINK_0641}`) ? CHANGELOG : `${CHANGELOG}\n${LINK_0641}\n[0.6.40]: https://github.com/ry-yamaguchi/koto/compare/v0.6.38...v0.6.40\n`
    const line = `${LINK_0641}\n`
    expect(withDefs).toContain(line)
    expect(linkProblems(withDefs)).toEqual([])
    expect(linkProblems(withDefs.replace(line, ''))).not.toEqual([])
    expect(linkProblems(withDefs.replace('v0.6.40...v0.6.41', 'v0.6.40...v0.6.46'))).not.toEqual([])
    expect(linkProblems(withDefs.replace(line, `${line}${line}`))).not.toEqual([])
    // [0.6.40] の下へ動かした形
    const below = withDefs.replace(line, '').replace('[0.6.40]: https://github.com/ry-yamaguchi/koto/compare/v0.6.38...v0.6.40\n', `[0.6.40]: https://github.com/ry-yamaguchi/koto/compare/v0.6.38...v0.6.40\n${line}`)
    expect(below).not.toBe(withDefs)
    expect(linkProblems(below)).not.toEqual([])
    expect(linkProblems(toPublicForm(withDefs))).toEqual([])
  })

  it('★★ 公開済みの 0.6.40 の節を書き換えると見つける（1文字でも・見出しでも）', () => {
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.40')) ?? ''
    expect(published.length).toBeGreaterThan(200)
    const edited = [
      published.replace('- **', '- **（書き換え）'),
      published.replace('2026-11-26', '2026-11-14'),
      published.replace('まだ確かめていません。', 'もう確かめました。'),
      `${published.trimEnd()}。\n\n---\n`,
    ]
    for (const e of edited) {
      expect(e, '書き換えが当たっていない').not.toBe(published)
      expect(changelogProblems(CHANGELOG.replace(published, e))).toEqual(['0.6.40 の節の中身が変わっている'])
    }
  })

  it('★★ 0.6.41 の節が消えた・2つになった・0.6.40 の下に入れ替わった・見出しの日付が違うときも見つける', () => {
    const released = sectionsOf(CHANGELOG).find(isVersion('0.6.41')) ?? ''
    expect(released.length).toBeGreaterThan(200)
    expect(changelogProblems(CHANGELOG.replace(released, ''))).toEqual(['0.6.41 の節が 0 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(released, `${released}\n${released}`))).toEqual(['0.6.41 の節が 2 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(released, released.replace(RELEASE_DATE, '2026-11-14')))).toEqual(['0.6.41 の節の見出し（版と日付）が公開の日でない'])
    // 0.6.41 の節を 0.6.40 の節の下へ動かした形
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.40')) ?? ''
    const swapped = CHANGELOG.replace(released, '@@R').replace(published, '@@P').replace('@@R', published).replace('@@P', released)
    expect(changelogProblems(swapped)).not.toEqual([])
  })

  it('★★ 0.6.40 の節が消えた・2つになったときも見つける', () => {
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.40')) ?? ''
    expect(changelogProblems(CHANGELOG.replace(published, ''))).toEqual(['0.6.40 の節が 0 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(published, `${published}\n${published}`))).toEqual(['0.6.40 の節が 2 個ある（1つのはず）'])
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
    const released = sectionsOf(publicForm).find(isVersion('0.6.41')) ?? ''
    const published = sectionsOf(publicForm).find(isVersion('0.6.40')) ?? ''
    expect(released.length).toBeGreaterThan(200)
    expect(changelogProblems(publicForm.replace(released, `${released}\n${released}`))).toEqual(['0.6.41 の節が 2 個ある（1つのはず）'])
    expect(changelogProblems(publicForm.replace(released, released.replace(RELEASE_DATE, '2026-11-14')))).toEqual(['0.6.41 の節の見出し（版と日付）が公開の日でない'])
    expect(changelogProblems(publicForm.replace(published, published.replace('- **', '- **（書き換え）')))).toEqual(['0.6.40 の節の中身が変わっている'])
    expect(changelogProblems(publicForm.replace(released, '@@R').replace(published, '@@P').replace('@@R', published).replace('@@P', released))).not.toEqual([])
    for (const c of swapCases(publicForm)) expect(c.problems, `公開の木の形: ${c.name}`).not.toEqual([])
  })
})

describe('0.6.41 の節の上: 0.6.44・0.6.43・0.6.42 の節（1つずつ・この順）は通り、2つ・別の版・0.6.41 の下に動いた形は見つける', () => {
  const released = sectionsOf(CHANGELOG).find(isVersion('0.6.41')) ?? ''
  const newer = sectionsOf(CHANGELOG).find(isVersion('0.6.42')) ?? ''
  const newest = sectionsOf(CHANGELOG).find(isVersion('0.6.43')) ?? ''
  const summit44 = sectionsOf(CHANGELOG).find(isVersion('0.6.44')) ?? ''
  // 見出しの文字列を `## [` と数字の並びで書かない（syncPublic の「角括弧つきの版の見出しで探さない」検査に当たるため。角括弧つきの形を作る試験用）
  const OTHER = `${'## '}${'[0.6.49]'} - 2026-12-02\n\n- **試験の項目**: 試験です。\n\n---\n\n`
  it('★★ 実物は通り、0.6.44・0.6.43・0.6.42 の節が2つ・別の版の節が上にある（0.6.43 の上・0.6.42 と 0.6.41 の間）・0.6.43 と 0.6.42 を入れ替えた形・0.6.41 の下へ動いた形は見つける', () => {
    expect(newer.length).toBeGreaterThan(100)
    expect(newest.length).toBeGreaterThan(100)
    expect(summit44.length).toBeGreaterThan(100)
    expect(changelogProblems(CHANGELOG)).toEqual([])
    expect(changelogProblems(CHANGELOG.replace(newer, `${newer}\n${newer}`))).toEqual(['0.6.42 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(newest, `${newest}\n${newest}`))).toEqual(['0.6.43 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(summit44, `${summit44}\n${summit44}`))).toEqual(['0.6.44 の節が 2 個ある'])
    // 0.6.44 と 0.6.43 を入れ替えた形
    expect(changelogProblems(CHANGELOG.replace(summit44, '@@A').replace(newest, '@@B').replace('@@A', newest).replace('@@B', summit44))).toEqual(['0.6.44・0.6.43・0.6.42 の節の並びが、上から 0.6.44・0.6.43・0.6.42 でない'])
    const order = CHANGELOG.replace(newest, '@@A').replace(newer, '@@B').replace('@@A', newer).replace('@@B', newest)
    expect(changelogProblems(order)).toEqual(['0.6.44・0.6.43・0.6.42 の節の並びが、上から 0.6.44・0.6.43・0.6.42 でない', '0.6.42 の節が、0.6.41 の節の直前にない'])
    const swapped = CHANGELOG.replace(newer, '@@N').replace(released, '@@R').replace('@@N', released).replace('@@R', newer)
    expect(changelogProblems(swapped)).not.toEqual([])
    const at = CHANGELOG.search(/^## \[?0\.6\.44\]?(?![\w.-])/m)
    const beyond = `${CHANGELOG.slice(0, at)}${OTHER}${CHANGELOG.slice(at)}`
    expect(changelogProblems(beyond)).toEqual(['0.6.41 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43・0.6.42 の節以外がある'])
    const betweenAt = CHANGELOG.search(/^## \[?0\.6\.41\]?(?![\w.-])/m)
    const between = `${CHANGELOG.slice(0, betweenAt)}${OTHER}${CHANGELOG.slice(betweenAt)}`
    expect(changelogProblems(between)).toEqual(['0.6.41 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43・0.6.42 の節以外がある', '0.6.42 の節が、0.6.41 の節の直前にない'])
  })
})
