import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { createHash } from 'node:crypto'

// 0.6.42 の分（【公開】の保存場所まわり・さくらのAppRun 共用型の公開と破棄・レンタルサーバの「公開済み」の記録・ターミナルの直し・🔌 接続テストのコピーなど）の
// CHANGELOG が、実機で確かめた範囲（未署名の版・0.6.42-rc.1）を正しく言う（掟9。確かめていないことの断りは削らない＝掟5）。
// 0.6.42 は 2026-12-04 に公開した（書きためていた `## [未リリース]` の節名が `## [0.6.42]` に変わった）。節は版の数で探す。
// 0.6.43 は 2026-12-05 に公開済み・0.6.44 は 2026-12-06 に公開の予定で、0.6.42 の節の上に（あれば1つずつ・上から 0.6.44・0.6.43 の順で）載る。最上部の並び（`[未リリース]`・0.6.44・0.6.43・0.6.42）はここと v0643Docs・v0644Docs が見る。
// ここで見る並びは、0.6.42 の節がちょうど1つで、その上が `[未リリース]` の節（あれば1つ・いちばん上）と 0.6.44・0.6.43 の節（あれば1つずつ・この順）だけで、その次が公開済みの 0.6.41 の節で、0.6.41 の節が変わっていないこと。
// 0.6.40 以前の節の並びは、版ごとの文書のテスト（v0625Docs〜v0640Docs）の受け持ち。0.6.41 の節の上の並びは v0641Docs が見る。
// 公開の木では CHANGELOG の版つきの見出しの角括弧が外れる（`## [0.6.42]` → `## 0.6.42`）ので、版の見出しは角括弧の有無によらず取る（CLAUDE.md 掟2 の注記）。
const CHANGELOG = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf-8')

/** 0.6.42 の公開日（2026-12-04 に公開した。変わったら、ここの1か所だけを直す）。 */
const RELEASE_DATE = '2026-12-04'

/**
 * 項目の順に、題（太字の見出し）の頭・本文の要の文（本文にちょうど1回）・最後の太字の文（実機で確かめた範囲。無い項目は ''）。
 * CHANGELOG の文を直したら、ここを直す（言い回しだけならここの1か所。確かめた範囲の「向き」を変えるなら、下の MARKS も直す）。
 * CHANGELOG から読み取って作らず、書き下す。
 */
const ITEM_SPECS = [
  // 1
  { head: '- **🔌 接続テスト**:', key: '通ったときの文も選んでコピーできるようにしました。', last: '**0.6.42-rc.1 で、【公開】の手順1 の通った文を選べることを確かめました。認証情報の窓など、ほかの画面は、まだ確かめていません。**' },
  // 2
  { head: '- **【公開】の「💾 データの保存」**:', key: '保存場所が見つからないときに、「用意済み」「追加の費用はかかりません」と表示しないようにしました。', last: '**0.6.42-rc.1 で、見つからないときに出ないことを確かめました。**' },
  // 3
  { head: '- **さくらのAppRun（共用型）の公開の確認**:', key: 'レジストリの行に、使うレジストリの名前を出し、手順3 では「作成」でなく「使用」と出します。', last: '**確認の窓は 0.6.42-rc.1、手順3 は未署名の版で確かめました。登録済みのレジストリでの手順3 は未確認です。**' },
  // 4
  { head: '- **HANAMII・Vercel・さくらのAppRun（専有型）の公開**:', key: '保存場所が無いとき、データの保存を使うアプリは止めて選び直しを促し、HANAMII は「既存の保存場所を利用します」と出しません。', last: '**0.6.42-rc.1 で確かめました。専有型は未確認です。**' },
  // 5
  { head: '- **さくらのAppRun（共用型）の公開**:', key: '消えた保存場所は作り直しません（月額495円）。', last: '**使うアプリが止まるのは 0.6.42-rc.1 で確かめました。ほかは未確認です。**' },
  // 6
  { head: '- **さくらのAppRun（共用型）の公開と、各公開先の破棄**:', key: '保存場所がすでに無いときに、毎回「削除していません」で止まらないようにしました。', last: '**共用型の破棄は 0.6.42-rc.1 で確かめました。ほかは未確認です。**' },
  // 7
  { head: '- **さくらのレンタルサーバの公開**:', key: 'ファイルを送り終えてから「公開済み」と記録するようにしました。', last: '**未署名の版で、偽の rsync での公開の記録と、失敗した回に記録されないことを確かめました。本物のサーバは、まだ確かめていません。**' },
  // 8
  { head: '- **ターミナル**:', key: '新しく開いたターミナルの幅が合わず長い行が崩れることと、上の帯が消えたあとに最後の行が隠れることがあったのを直しました。', last: '**0.6.42-rc.1 の前の未署名の版で、幅と最後の行を確かめました。そのあと変えた所と rc.1 は、まだ確かめていません。**' },
  // 9
  { head: '- **【試す】の「⏹ サーバー停止」**:', key: 'ターミナルで手でサーバーを止めたあとに押すと、別のコマンドを止めることがあったのを直しました。', last: '**rc.1 の前の未署名の版で、Ctrl+C と Return を確かめました。rc.1 は未確認です。**' },
  // 10
  { head: '- **ターミナル**:', key: '隠して出し直したときや、チャットの画面から戻ったときに、前に流したコマンド（公開や【試す】）がもう一度流れないようにしました。', last: '**未署名の版で、【試す】は両方、偽の送り先への公開は隠したときだけ確かめました。0.6.42-rc.1 は未確認です。**' },
  // 11
  { head: '- **さくらのAppRun（共用型）の破棄**:', key: 'アプリと一緒に、ログとメトリクスを残す設定も削除するようにしました。', last: '**まだ確かめていません。**' },
  // 12
  { head: '- **ターミナル**:', key: '実行中のコマンドへ、プロジェクトの切り替え・【試す】・公開のボタンで文字を打ち込まないようにしました。', last: '**未署名の版で、切り替え・【試す】・偽の送り先への公開を確かめました。rc.1 は未確認です。**' },
  // 13
  { head: '- **ターミナル**:', key: 'ログインのシェルが bash のときなどに、日本語を打つと行が崩れることがあったのを直しました。', last: '**未署名の版で、ターミナルに文字の設定（LC_CTYPE）が入ることを確かめました。それで崩れなくなることと rc.1 は、まだ確かめていません。**' },
  // 14
  { head: '- **【試す】・さくらのレンタルサーバの公開**:', key: 'フォルダの名前に $ や ` などの記号が入っていても、名前の一部がコマンドとして実行されないようにしました。', last: '**未署名の版で、【試す】と、偽の rsync での公開を確かめました。0.6.42-rc.1 では未確認です。**' },
] as const

/** 確かめた版（0.6.42-rc.1）・署名する前の版・確かめていない断り・未確認・確かめたと言う語を見つける印。 */
/** rc.1 で確かめたと言う印（「0.6.42-rc.1 で」「0.6.42-rc.1、」）。「rc.1 の前の未署名の版」「rc.1 は未確認」「rc.1 では未確認」は、rc.1 で確かめたことにならないので当たらない。 */
const RC1 = /rc\.1(?:、| で(?!は))/
const UNSIGNED = '未署名の版'
const NOT_YET = 'まだ確かめていません'
const UNCONFIRMED = '未確認'
const CHECKED = '確かめました'

/**
 * 掟（確かめていないものを確かめたと書かない・確かめていないことの断りは削らない）の向き。向きを変える直しをしたら、上の最後の文とここを合わせる。
 * rc1: 最後の太字が、0.6.42-rc.1 で確かめたと言う（RC1 の形に当たる。「rc.1 の前の未署名の版で確かめた」「rc.1 は未確認」は当たらない）／
 * unsigned: 未署名の版で確かめたと言う／notYet: 「まだ確かめていません」の断りがある／unconfirmed: 「未確認」の断りがある／checked: 「確かめました」がある。
 * 全項目が最後の太字の文を持つ。確かめたあとに同じ機能のコードが変わった項目（8・9）は、rc.1 を確かめたと言わない。自動更新（0.6.41 → 0.6.42）は確かめていないので、どの項目にも書かない。
 */
type Mark = { rc1: boolean; unsigned: boolean; notYet: boolean; unconfirmed: boolean; checked: boolean }
const MARKS: ReadonlyArray<Mark> = [
  { rc1: true, unsigned: false, notYet: true, unconfirmed: false, checked: true }, // 1 【公開】の手順1 は rc.1・認証情報の窓などはまだ
  { rc1: true, unsigned: false, notYet: false, unconfirmed: false, checked: true }, // 2 rc.1 で、見つからないときに出ないこと
  { rc1: true, unsigned: true, notYet: false, unconfirmed: true, checked: true }, // 3 確認の窓は rc.1・手順3 は未署名の版・登録済みのレジストリは未確認
  { rc1: true, unsigned: false, notYet: false, unconfirmed: true, checked: true }, // 4 rc.1 で確かめた・専有型は未確認
  { rc1: true, unsigned: false, notYet: false, unconfirmed: true, checked: true }, // 5 使うアプリが止まるのは rc.1・ほかは未確認
  { rc1: true, unsigned: false, notYet: false, unconfirmed: true, checked: true }, // 6 共用型の破棄は rc.1・ほかは未確認
  { rc1: false, unsigned: true, notYet: true, unconfirmed: false, checked: true }, // 7 未署名の版（偽の rsync）・本物のサーバはまだ
  { rc1: false, unsigned: true, notYet: true, unconfirmed: false, checked: true }, // 8 rc.1 の前の未署名の版・そのあと変えた所と rc.1 はまだ
  { rc1: false, unsigned: true, notYet: false, unconfirmed: true, checked: true }, // 9 rc.1 の前の未署名の版（Ctrl+C と Return）・rc.1 は未確認
  { rc1: false, unsigned: true, notYet: false, unconfirmed: true, checked: true }, // 10 未署名の版（【試す】は両方・公開は隠したときだけ）・rc.1 は未確認
  { rc1: false, unsigned: false, notYet: true, unconfirmed: false, checked: false }, // 11 まだ確かめていません（確かめたと言わない）
  { rc1: false, unsigned: true, notYet: false, unconfirmed: true, checked: true }, // 12 未署名の版（切り替え・【試す】・偽の送り先への公開）・rc.1 は未確認
  { rc1: false, unsigned: true, notYet: true, unconfirmed: false, checked: true }, // 13 未署名の版で LC_CTYPE が入ること・崩れなくなることと rc.1 はまだ
  { rc1: false, unsigned: true, notYet: false, unconfirmed: true, checked: true }, // 14 未署名の版（【試す】と偽の rsync）・rc.1 は未確認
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
/** 公開済みの 0.6.41 の節の指紋（`frozenForm` の形で）。 */
const FROZEN_0641 = 'eccfba914e03f5e4489cce7c16a48db5f7ccce0023d86b4d94f7114f6fafae50'

/** CHANGELOG の節の並びの問題（空なら問題なし）。実物と、書き換えた本文（下の試験）の両方に同じ検査をかける。 */
const changelogProblems = (changelog: string): string[] => {
  const sections = sectionsOf(changelog).filter(s => !isVersion('0.6.45')(s) && !isVersion('0.6.46')(s) && !isVersion('0.6.47')(s) && !isVersion('0.6.48')(s)) // 0.6.45・0.6.46・0.6.47・0.6.48 の節（0.6.44 の節の上に載る）の並びは v0645Docs・v0646Docs・v0647Docs・v0648Docs が見る
  const problems: string[] = []
  const unreleased = sections.filter(isUnreleased)
  if (unreleased.length > 1) problems.push(`[未リリース] の節が ${unreleased.length} 個ある`)
  if (unreleased.length >= 1 && !isUnreleased(sections[0])) problems.push('[未リリース] の節が、いちばん上にない')
  const released = sections.filter(isVersion('0.6.42'))
  if (released.length !== 1) problems.push(`0.6.42 の節が ${released.length} 個ある（1つのはず）`)
  else {
    const above = sections.slice(0, sections.indexOf(released[0]))
    const newer = above.filter(isVersion('0.6.43'))
    const n44 = above.filter(isVersion('0.6.44'))
    if (above.some(s => !isUnreleased(s) && !isVersion('0.6.43')(s) && !isVersion('0.6.44')(s))) problems.push('0.6.42 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43 の節以外がある')
    if (newer.length > 1) problems.push(`0.6.43 の節が ${newer.length} 個ある`)
    if (n44.length > 1) problems.push(`0.6.44 の節が ${n44.length} 個ある`)
    if (newer.length === 1 && n44.length === 1 && above.indexOf(n44[0]) > above.indexOf(newer[0])) problems.push('0.6.44・0.6.43 の節の並びが、上から 0.6.44・0.6.43 でない')
    if (newer.length === 1 && above[above.length - 1] !== newer[0]) problems.push('0.6.43 の節が、0.6.42 の節の直前にない')
    if (newer.length === 0 && n44.length === 1 && above[above.length - 1] !== n44[0]) problems.push('0.6.44 の節が、0.6.42 の節の直前にない')
    if (!new RegExp(`^## \\[?0\\.6\\.42\\]? - ${RELEASE_DATE}\\n`).test(released[0])) problems.push('0.6.42 の節の見出し（版と日付）が公開の日でない')
  }
  const published = sections.filter(isVersion('0.6.41'))
  if (released.length === 1 && published.length === 1 && sections[sections.indexOf(released[0]) + 1] !== published[0]) problems.push('0.6.41 の節が、0.6.42 の節の次にない')
  if (published.length !== 1) problems.push(`0.6.41 の節が ${published.length} 個ある（1つのはず）`)
  else if (fingerprint(published[0]) !== FROZEN_0641) problems.push('0.6.41 の節の中身が変わっている')
  return problems
}

/** 末尾のリンクの定義（私有の木だけにある。公開の木では消えるので、1つも無ければ検査しない）の問題。 */
const LINK_0642 = '[0.6.42]: https://github.com/ry-yamaguchi/koto/compare/v0.6.41...v0.6.42'
const linkProblems = (changelog: string): string[] => {
  const defs = changelog.split('\n').filter(l => /^\[\d+\.\d+\.\d+\]: /.test(l))
  if (defs.length === 0) return []
  const at = defs.indexOf(LINK_0642)
  if (defs.filter(l => l.startsWith('[0.6.42]:')).length !== 1 || at < 0) return ['[0.6.42] のリンクの定義が、決めた形で1つだけ無い']
  if (!defs[at + 1]?.startsWith('[0.6.41]:')) return ['[0.6.42] のリンクの定義が、[0.6.41] の定義の直前にない']
  return []
}

const itemsOf = (changelog: string): string[] =>
  (sectionsOf(changelog).find(isVersion('0.6.42')) ?? '').split('\n').filter(l => l.startsWith('- '))
/** 項目の最後の太字（行末の太字だけ。本文の途中の太字は取らない）。 */
const lastBold = (item: string): string => {
  const t = item.trimEnd()
  if (!t.endsWith('**')) return ''
  const open = t.lastIndexOf('**', t.length - 3)
  return open < 0 ? '' : t.slice(open)
}
const countOf = (text: string, part: string): number => text.split(part).length - 1
/** 0.6.42 の節の、見出しと空行と項目（`- ` で始まる行）のほかの行。項目の間や後ろに段落を足して「確かめた」と言わせない。 */
const strayLinesOf = (changelog: string): string[] =>
  (sectionsOf(changelog).find(isVersion('0.6.42')) ?? '').split('\n').slice(1).filter(l => l.trim() !== '' && l.trim() !== '---' && !l.startsWith('- '))


/**
 * 本文（最後の太字の外）で、確かめた範囲を言う言葉。言い換え（確認し・実測・実機・実際の画面で・見ました・通りました）も見る。
 * 「確かめてください」（利用者への頼み）・「確かめる案内」（題）・「開く確認です」（確認の窓の話）・「実際の画面に合わせました」（直した中身）は当たらない。
 */
const VERIFY_WORDS = /確かめ(?:まし|た|て(?:い|あ|お))|確認(?:し|でき|済|で(?!す))|実測|実機|実際の画面で|見ました|通りました/
/** 本文で許す言い方（項目の番号ごと）。何が起きるかを言う文の中で、確かめた範囲を言う文ではない。1回だけ外して見る（2回目は当たる）。 */
const BODY_ALLOWED: Readonly<Record<number, readonly string[]>> = {}

/** 0.6.42 の節の項目（題・本文の要の文・最後の太字の文・確かめた範囲の向き）の問題（空なら問題なし）。実物と公開の木の形の両方に同じ検査をかける。 */
const itemProblems = (changelog: string): string[] => {
  const items = itemsOf(changelog)
  const stray = strayLinesOf(changelog)
  const problems: string[] = stray.length ? [`0.6.42 の節に、項目でない行が ${stray.length} 行ある`] : []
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
    if (RC1.test(tail) !== mark.rc1) problems.push(`項目${n}: 「rc.1 で確かめた」の言い方が${mark.rc1 ? '無い' : 'ある'}`)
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

/** 0.6.42 の節の中の1か所だけを書き換えた CHANGELOG（同じ文が古い節にもありうるので、節の中に限る）。 */
const editSection = (changelog: string, from: string, to: string): string => {
  const section = sectionsOf(changelog).find(isVersion('0.6.42')) ?? ''
  expect(countOf(section, from), `書き換え元が0.6.42の節に1か所でない: ${from.slice(0, 20)}`).toBe(1)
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
      tryItem(`項目${n}: 最後の太字の文が無い項目に、確かめたと足した`, i, item => `${item} **0.6.42-rc.1 で確かめました。**`)
      tryItem(`項目${n}: 最後の太字の文が無い項目に、まだ確かめていませんと足した`, i, item => `${item} **${NOT_YET}。**`)
      tryItem(`項目${n}: 本文の途中に確かめたと足した`, i, item => item.replace(spec.key, `${spec.key}実際の画面で確かめました。`))
      return
    }
    // 確かめていない部分まで、実際の画面で確かめたと取り違え（確かめた範囲の文だけを入れ替える）
    tryLast(`項目${n}: 確かめたとだけ書いた`, i, '**0.6.42-rc.1 で確かめました。すべて。**')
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
    if (mark.rc1) tryLast(`項目${n}: rc.1 を rc.2 に取り違え`, i, LASTS[i].replace(RC1, m => m.replace('rc.1', 'rc.2')))
    // rc.1 では未確認と断る項目を、rc.1 で確かめたと言い換えた
    if (!mark.rc1 && mark.unconfirmed) tryLast(`項目${n}: rc.1 の断りを、rc.1 で確かめたに言い換えた`, i, LASTS[i].replace(/rc\.1 (?:は|では)未確認/, 'rc.1 で確かめました'))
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
    for (const said of ['実際の画面でも確認しました。', '実測で通りました。', '実機で見ました。', '0.6.42-rc.1 の実機で確かめた。'])
      tryItem(`項目${n}: 本文に言い換えた確かめの文を足した（${said}）`, i, item => item.replace(spec.key, `${spec.key}${said}`))
    // 最後の太字の前の半角の空白を落とした・2つにした
    tryItem(`項目${n}: 最後の太字の前の空白を落とした`, i, item => item.replace(` ${LASTS[i]}`, LASTS[i]))
    tryItem(`項目${n}: 最後の太字の前の空白を2つにした`, i, item => item.replace(` ${LASTS[i]}`, `  ${LASTS[i]}`))
    // 最後の太字を「まだ確かめていません」だけにした
    if (LASTS[i] !== `**${NOT_YET}。**`) tryLast(`項目${n}: 最後の太字を「まだ」だけにした`, i, `**${NOT_YET}。**`)
  })
  // 2つの項目の最後の太字の文を入れ替えた（5番目と8番目。文は違う）
  const [a, b] = [4, 7]
  const items = itemsOf(changelog)
  const swappedA = items[a].slice(0, items[a].length - LASTS[a].length) + LASTS[b]
  const swappedB = items[b].slice(0, items[b].length - LASTS[b].length) + LASTS[a]
  cases.push({ name: '2つの項目の最後の太字の文を入れ替えた', problems: itemProblems(editSection(editSection(changelog, items[a], swappedA), items[b], swappedB)) })
  // 2つの項目の順を入れ替えた
  cases.push({ name: '2つの項目の順を入れ替えた', problems: itemProblems(editSection(editSection(changelog, items[0], '@@F'), items[1], items[0]).replace('@@F', items[1])) })
  return cases
}

const SECTION = sectionsOf(CHANGELOG).find(isVersion('0.6.42')) ?? ''
const ITEMS = itemsOf(CHANGELOG)

describe('0.6.42 の CHANGELOG の項目', () => {
  it('★★ 0.6.42 の節が読めていて、項目はちょうど14個で、題の頭が決めたとおり（項目の頭に、絵文字の分類の印が無い）', () => {
    expect(SECTION.length).toBeGreaterThan(200)
    expect(ITEMS).toHaveLength(14)
    expect(ITEM_SPECS).toHaveLength(14)
    for (const item of ITEMS) expect(item.startsWith('- **'), '項目の頭が `- **` でない').toBe(true)
    expect(MARKS).toHaveLength(14)
    ITEM_SPECS.forEach((spec, i) => expect(ITEMS[i].startsWith(spec.head), `${i + 1} 番目の項目の題`).toBe(true))
  })
  it('★★ 各項目の本文に、要の文がちょうど1回ある', () => {
    ITEM_SPECS.forEach((spec, i) => expect(countOf(ITEMS[i], spec.key), `${i + 1} 番目の項目の要の文`).toBe(1))
  })
  it('★★ 14項目すべてが、最後の太字の文を持つ（確かめた範囲の断りが無い項目を作らない）', () => {
    expect(WITH_LAST).toHaveLength(14)
    expect(LASTS.flatMap((l, i) => (l === '' ? [i + 1] : []))).toEqual([])
    for (const item of ITEMS) expect(lastBold(item), `${item.slice(0, 20)} の最後の太字`).not.toBe('')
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
    expect(ITEMS.map(x => x.includes(UNSIGNED))).toEqual(MARKS.map(m => m.unsigned))
    expect(ITEMS.map(x => x.includes(NOT_YET))).toEqual(MARKS.map(m => m.notYet))
    expect(ITEMS.map(x => x.includes(UNCONFIRMED))).toEqual(MARKS.map(m => m.unconfirmed))
    expect(ITEMS.map(x => x.includes(CHECKED))).toEqual(MARKS.map(m => m.checked))
    // 「まだ確かめていません」の断りが残っている項目（断りを削ったら、ここで気づく）。「未確認」の断りがあるのは、確かめた範囲が限られる項目
    expect(MARKS.flatMap((m, i) => (m.notYet ? [i + 1] : []))).toEqual([1, 7, 8, 11, 13])
    expect(MARKS.flatMap((m, i) => (m.unconfirmed ? [i + 1] : []))).toEqual([3, 4, 5, 6, 9, 10, 12, 14])
    // 「確かめました」と言わない項目（確かめていない項目）は、11（ログとメトリクスの設定の削除）だけ
    expect(MARKS.flatMap((m, i) => (m.checked ? [] : [i + 1]))).toEqual([11])
  })
  it('★★ 自動更新（0.6.41 → 0.6.42）は確かめていないので、0.6.42 の節は自動更新で確かめたと言わない', () => {
    expect(SECTION).not.toMatch(/自動更新/)
  })
  it('★★ 対照: 確かめた範囲の文を取り違えた形（確かめたとだけ書いた・「まだ」の取り違え・断りを消した／言い換えた・rc の取り違え・未署名の版の言い換え・文を落とした・太字の外へ出した・要の文を落とした・題の書き換え・項目の増減）は見つける', () => {
    const cases = swapCases(CHANGELOG)
    expect(cases.length, '対照の形が足りない').toBeGreaterThanOrEqual(14 * 10)
    for (const c of cases) expect(c.problems, c.name).not.toEqual([])
    // 項目が13個になった・15個になった
    expect(itemProblems(editSection(CHANGELOG, ITEMS[13], ''))).toEqual(['項目が 13 個ある（14個のはず）'])
    expect(itemProblems(editSection(CHANGELOG, ITEMS[0], `${ITEMS[0]}\n- **足した項目**: 試験です。`))).toEqual(['項目が 15 個ある（14個のはず）'])
    // 項目ではない段落を、節の後ろ・項目の間に足した（項目の数も文も変えずに、確かめたと言わせない）
    expect(itemProblems(editSection(CHANGELOG, ITEMS[13], `${ITEMS[13]}\n\n**0.6.42-rc.2 の実際の画面で、すべて確かめました。**`))).toEqual(['0.6.42 の節に、項目でない行が 1 行ある'])
    expect(itemProblems(editSection(CHANGELOG, ITEMS[1], `${ITEMS[1]}\n  まとめて確かめました。`))).toEqual(['0.6.42 の節に、項目でない行が 1 行ある'])
  })
  it('★★ 0.6.42 の節・`[未リリース]` の節（あれば）に、禁止語・丸数字・内部の番号が無い（0.6.42 の節が対象に入っていることも見る）', () => {
    // 内部の名前（確かめの回の名前 rc39・回U・回S、欠陥の番号 D1・rc39-D1）も入れない
    const FORBIDDEN = /Claude Code|無償|無料|道具|[①-⑳㉑-㊿]|P-\d{3}|\brc\d{2,}\b|回[A-Z]|(?<![A-Za-z0-9])D\d+(?![0-9])/
    for (const bad of ['Claude Code で作りました', '無償で使えます', '無料です', '道具を使います', '手順①', '⑳', 'P-131 の直し', 'rc39 の確かめ', '回U で見ました', '回S2 の結果', 'D1 の直し', 'rc39-D1 を直しました']) expect(FORBIDDEN.test(bad), bad).toBe(true)
    for (const ok of ['手順1', 'Claude に頼みます', '料金は月額です', '1. 選ぶ 2. 押す', 'Claude の実行体', 'ツール', 'GLM-5.3 Flash', '0.6.42-rc.1 の実際の画面', '0.6.42-rc.2', 'DeepSeek V4.1 Flash', '2回目は', '3回とも']) expect(FORBIDDEN.test(ok), ok).toBe(false)
    const targets = sectionsOf(CHANGELOG).filter(x => isUnreleased(x) || isVersion('0.6.42')(x))
    expect(targets.some(isVersion('0.6.42')), '0.6.42 の節が対象に入っていない').toBe(true)
    for (const section of targets) expect(section, 'CHANGELOG の 0.6.42 の節・[未リリース] の節').not.toMatch(FORBIDDEN)
  })
})

describe('CHANGELOG の節の並び: `[未リリース]` は（あれば）1つだけでいちばん上・0.6.42 の節の上は 0.6.44・0.6.43 の節だけ・公開済みの 0.6.41 の節は変わらない', () => {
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

  it('★★ `[未リリース]` の節が 0.6.44・0.6.43・0.6.42・0.6.41・0.6.38 の節の下にあると見つける', () => {
    const below = insertAbove(BEFORE_WRITING, '0.6.38', UNRELEASED_SECTION)
    expect(changelogProblems(below)).toEqual(['[未リリース] の節が、いちばん上にない'])
    const betweenNewest = insertAbove(BEFORE_WRITING, '0.6.41', UNRELEASED_SECTION)
    expect(changelogProblems(betweenNewest)).toEqual(['[未リリース] の節が、いちばん上にない', '0.6.41 の節が、0.6.42 の節の次にない'])
  })

  it('★★ 0.6.42 と 0.6.41 の節の間に別の版の節が挟まると見つける', () => {
    const sandwiched = insertAbove(BEFORE_WRITING, '0.6.41', '## 0.6.49 - 2026-12-04\n\n- **試験の項目**: 試験です。\n\n---\n\n')
    expect(changelogProblems(sandwiched)).toEqual(['0.6.41 の節が、0.6.42 の節の次にない'])
  })

  it('★★ 末尾のリンクの定義: [0.6.42] が決めた形で、[0.6.41] の定義の直前にある（公開の木では定義が無いので検査しない）', () => {
    expect(linkProblems(CHANGELOG)).toEqual([])
    const withDefs = CHANGELOG.includes(`\n${LINK_0642}`) ? CHANGELOG : `${CHANGELOG}\n${LINK_0642}\n[0.6.41]: https://github.com/ry-yamaguchi/koto/compare/v0.6.40...v0.6.41\n`
    const line = `${LINK_0642}\n`
    expect(withDefs).toContain(line)
    expect(linkProblems(withDefs)).toEqual([])
    expect(linkProblems(withDefs.replace(line, ''))).not.toEqual([])
    expect(linkProblems(withDefs.replace('v0.6.41...v0.6.42', 'v0.6.41...v0.6.46'))).not.toEqual([])
    expect(linkProblems(withDefs.replace(line, `${line}${line}`))).not.toEqual([])
    // [0.6.41] の下へ動かした形
    const below = withDefs.replace(line, '').replace('[0.6.41]: https://github.com/ry-yamaguchi/koto/compare/v0.6.40...v0.6.41\n', `[0.6.41]: https://github.com/ry-yamaguchi/koto/compare/v0.6.40...v0.6.41\n${line}`)
    expect(below).not.toBe(withDefs)
    expect(linkProblems(below)).not.toEqual([])
    expect(linkProblems(toPublicForm(withDefs))).toEqual([])
  })

  it('★★ 公開済みの 0.6.41 の節を書き換えると見つける（1文字でも・見出しでも）', () => {
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.41')) ?? ''
    expect(published.length).toBeGreaterThan(200)
    const edited = [
      published.replace('- **', '- **（書き換え）'),
      published.replace('2026-12-02', '2026-11-14'),
      published.replace('まだ確かめていません。', 'もう確かめました。'),
      `${published.trimEnd()}。\n\n---\n`,
    ]
    for (const e of edited) {
      expect(e, '書き換えが当たっていない').not.toBe(published)
      expect(changelogProblems(CHANGELOG.replace(published, e))).toEqual(['0.6.41 の節の中身が変わっている'])
    }
  })

  it('★★ 0.6.42 の節が消えた・2つになった・0.6.41 の下に入れ替わった・見出しの日付が違うときも見つける', () => {
    const released = sectionsOf(CHANGELOG).find(isVersion('0.6.42')) ?? ''
    expect(released.length).toBeGreaterThan(200)
    expect(changelogProblems(CHANGELOG.replace(released, ''))).toEqual(['0.6.42 の節が 0 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(released, `${released}\n${released}`))).toEqual(['0.6.42 の節が 2 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(released, released.replace(RELEASE_DATE, '2026-11-14')))).toEqual(['0.6.42 の節の見出し（版と日付）が公開の日でない'])
    // 0.6.42 の節を 0.6.41 の節の下へ動かした形
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.41')) ?? ''
    const swapped = CHANGELOG.replace(released, '@@R').replace(published, '@@P').replace('@@R', published).replace('@@P', released)
    expect(changelogProblems(swapped)).not.toEqual([])
  })

  it('★★ 0.6.41 の節が消えた・2つになったときも見つける', () => {
    const published = sectionsOf(CHANGELOG).find(isVersion('0.6.41')) ?? ''
    expect(changelogProblems(CHANGELOG.replace(published, ''))).toEqual(['0.6.41 の節が 0 個ある（1つのはず）'])
    expect(changelogProblems(CHANGELOG.replace(published, `${published}\n${published}`))).toEqual(['0.6.41 の節が 2 個ある（1つのはず）'])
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
    const released = sectionsOf(publicForm).find(isVersion('0.6.42')) ?? ''
    const published = sectionsOf(publicForm).find(isVersion('0.6.41')) ?? ''
    expect(released.length).toBeGreaterThan(200)
    expect(changelogProblems(publicForm.replace(released, `${released}\n${released}`))).toEqual(['0.6.42 の節が 2 個ある（1つのはず）'])
    expect(changelogProblems(publicForm.replace(released, released.replace(RELEASE_DATE, '2026-11-14')))).toEqual(['0.6.42 の節の見出し（版と日付）が公開の日でない'])
    expect(changelogProblems(publicForm.replace(published, published.replace('- **', '- **（書き換え）')))).toEqual(['0.6.41 の節の中身が変わっている'])
    expect(changelogProblems(publicForm.replace(released, '@@R').replace(published, '@@P').replace('@@R', published).replace('@@P', released))).not.toEqual([])
    for (const c of swapCases(publicForm)) expect(c.problems, `公開の木の形: ${c.name}`).not.toEqual([])
  })
})

describe('0.6.42 の節の上: 0.6.44・0.6.43 の節（1つずつ・この順）は通り、2つ・別の版・0.6.42 の下に動いた形は見つける', () => {
  const released = sectionsOf(CHANGELOG).find(isVersion('0.6.42')) ?? ''
  const newer = sectionsOf(CHANGELOG).find(isVersion('0.6.43')) ?? ''
  const summit44 = sectionsOf(CHANGELOG).find(isVersion('0.6.44')) ?? ''
  // 見出しの文字列を `## [` と数字の並びで書かない（syncPublic の「角括弧つきの版の見出しで探さない」検査に当たるため。角括弧つきの形を作る試験用）
  const OTHER = `${'## '}${'[0.6.49]'} - 2026-12-04\n\n- **試験の項目**: 試験です。\n\n---\n\n`
  it('★★ 実物は通り、0.6.44・0.6.43 の節が2つ・別の版の節が上にある（0.6.44 の上・0.6.43 と 0.6.42 の間）・0.6.44 と 0.6.43 を入れ替えた形・0.6.42 の下へ動いた形は見つける', () => {
    expect(newer.length).toBeGreaterThan(100)
    expect(summit44.length).toBeGreaterThan(100)
    expect(changelogProblems(CHANGELOG)).toEqual([])
    expect(changelogProblems(CHANGELOG.replace(newer, `${newer}\n${newer}`))).toEqual(['0.6.43 の節が 2 個ある'])
    expect(changelogProblems(CHANGELOG.replace(summit44, `${summit44}\n${summit44}`))).toEqual(['0.6.44 の節が 2 個ある'])
    // 0.6.44 と 0.6.43 を入れ替えた形
    expect(changelogProblems(CHANGELOG.replace(summit44, '@@A').replace(newer, '@@B').replace('@@A', newer).replace('@@B', summit44))).toEqual(['0.6.44・0.6.43 の節の並びが、上から 0.6.44・0.6.43 でない', '0.6.43 の節が、0.6.42 の節の直前にない'])
    const swapped = CHANGELOG.replace(newer, '@@N').replace(released, '@@R').replace('@@N', released).replace('@@R', newer)
    expect(changelogProblems(swapped)).not.toEqual([])
    const at = CHANGELOG.search(/^## \[?0\.6\.44\]?(?![\w.-])/m)
    const beyond = `${CHANGELOG.slice(0, at)}${OTHER}${CHANGELOG.slice(at)}`
    expect(changelogProblems(beyond)).toEqual(['0.6.42 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43 の節以外がある'])
    const betweenAt = CHANGELOG.search(/^## \[?0\.6\.42\]?(?![\w.-])/m)
    const between = `${CHANGELOG.slice(0, betweenAt)}${OTHER}${CHANGELOG.slice(betweenAt)}`
    expect(changelogProblems(between)).toEqual(['0.6.42 の節の上に、`[未リリース]` の節と 0.6.44・0.6.43 の節以外がある', '0.6.43 の節が、0.6.42 の節の直前にない'])
  })
})
