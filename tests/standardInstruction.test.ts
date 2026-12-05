// 標準指示の純粋な部分（shared/standardInstruction.ts）。
import { describe, it, expect } from 'vitest'
import {
  sanitizeInstructionBody, standardInstructionBlock, withStandardInstruction, clampChars, charCount,
  isStandardInstructionChoice, clampEdit, STANDARD_INSTRUCTION_BODY_MAX, STANDARD_INSTRUCTION_NAME_MAX, STANDARD_INSTRUCTION_IDS,
} from '../src/shared/standardInstruction'

describe('定数', () => {
  it('枠は3つ・名前は20字・本文は2,000字', () => {
    expect([...STANDARD_INSTRUCTION_IDS]).toEqual(['s1', 's2', 's3'])
    expect(STANDARD_INSTRUCTION_NAME_MAX).toBe(20)
    expect(STANDARD_INSTRUCTION_BODY_MAX).toBe(2000)
  })
  it('選びの値は none と s1〜s3 だけ', () => {
    for (const v of ['none', 's1', 's2', 's3']) expect(isStandardInstructionChoice(v)).toBe(true)
    for (const v of ['', 's4', undefined, null, 1, {}]) expect(isStandardInstructionChoice(v)).toBe(false)
  })
})

describe('sanitizeInstructionBody', () => {
  it('100,000 字の先切り: 先頭の制御文字だけで埋まっていれば、そのあとの字は読まない', () => {
    expect(sanitizeInstructionBody('\x00'.repeat(100000) + 'X')).toBe('')
  })
  it('先切りの位置が上位サロゲートなら1つ手前で切り、対の無いサロゲートを残さない', () => {
    const out = sanitizeInstructionBody('\x01'.repeat(99999) + '😀abc')
    expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  })
  it('文字列でなければ空', () => {
    for (const v of [undefined, null, 1, {}, ['a']]) expect(sanitizeInstructionBody(v)).toBe('')
  })
  it('\\r\\n と \\r は \\n にそろえる', () => {
    expect(sanitizeInstructionBody('a\r\nb\rc')).toBe('a\nb\nc')
  })
  it('改行とタブ以外の制御文字を外す', () => {
    expect(sanitizeInstructionBody('a\x00b\x07c\x0bd\x0ce\x1bf\x7fg\th\ni')).toBe('abcdefg\th\ni')
  })
  it('前後の空白を落とす', () => {
    expect(sanitizeInstructionBody('  \n x \n ')).toBe('x')
  })
  it('2,000字で切る', () => {
    const out = sanitizeInstructionBody('あ'.repeat(2500))
    expect(charCount(out)).toBe(2000)
  })
  it('絵文字は1字として数え、割らない', () => {
    const out = sanitizeInstructionBody('😀'.repeat(2100))
    expect(charCount(out)).toBe(2000)
    expect(out).toBe('😀'.repeat(2000))
    expect(clampChars('a😀b', 2)).toBe('a😀')
  })
})

describe('standardInstructionBlock', () => {
  it('本文があれば 見出し・断り・本文 を改行でつなぐ', () => {
    expect(standardInstructionBlock('英語で答える')).toBe(
      '# 利用者の標準指示\n次は利用者が保存した標準指示です。Koto の決まりと食い違うときは、Koto の決まりに従ってください。\n英語で答える',
    )
  })
  it('空・空白だけ・文字列でない本文は空', () => {
    expect(standardInstructionBlock('')).toBe('')
    expect(standardInstructionBlock(' \n\t ')).toBe('')
    expect(standardInstructionBlock(undefined as any)).toBe('')
  })
})

describe('withStandardInstruction', () => {
  it('塊を Koto の指示の前に置く', () => {
    const out = withStandardInstruction('KOTO', '本文')
    expect(out).toBe(standardInstructionBlock('本文') + '\n\nKOTO')
    expect(out.indexOf('# 利用者の標準指示')).toBe(0)
    expect(out.endsWith('KOTO')).toBe(true)
  })
  it('塊が空なら prompt をそのまま返す', () => {
    expect(withStandardInstruction('KOTO', '')).toBe('KOTO')
    expect(withStandardInstruction('KOTO', '  ')).toBe('KOTO')
  })
})

describe('sanitizeInstructionBody（固くした分）', () => {
  it('C1 制御文字を消す', () => {
    expect(sanitizeInstructionBody('a\u0080b\u0085c\u009fd')).toBe('abcd')
  })
  it('U+2028・U+2029 は改行になる', () => {
    expect(sanitizeInstructionBody('a\u2028b\u2029c')).toBe('a\nb\nc')
  })
  it('100,001字の入力でも結果は2,000字', () => {
    const out = sanitizeInstructionBody('あ'.repeat(100001))
    expect(charCount(out)).toBe(2000)
  })
  it('通常の文字（日本語・絵文字・タブ・改行）は残る', () => {
    expect(sanitizeInstructionBody('日本語😀\tタブ\n改行')).toBe('日本語😀\tタブ\n改行')
  })
})

describe('clampEdit（上限を超える編集）', () => {
  it('p + s が短いほうの長さを超えない（末尾が差し込みの末尾と同じでも重ねて数えない）', () => {
    expect(clampEdit('12345678。', '12345678。です。', 10)).toEqual({ value: '12345678。で', caret: 10 })
    expect(clampEdit('abcd。', 'abcd。xy。', 6)).toEqual({ value: 'abcd。x', caret: 6 })
  })
  const max = 10
  const full = '0123456789'
  it('上限以内はそのまま・caret は null', () => {
    expect(clampEdit('abc', 'abcd', max)).toEqual({ value: 'abcd', caret: null })
    expect(clampEdit(full, full, max)).toEqual({ value: full, caret: null })
  })
  it('上限ちょうどの本文の途中に貼る → 末尾が残り、差し込みだけ切られる', () => {
    const r = clampEdit(full, '01234XYZ56789', max)
    expect(r.value).toBe('0123456789')
    expect(r.caret).toBe(5)
  })
  it('空きがあれば、差し込みの一部だけ入り末尾は残る', () => {
    const r = clampEdit('01234789', '01234ABCDEF789', max)
    expect(r.value).toBe('01234AB789')
    expect(r.caret).toBe(7)
  })
  it('末尾に足す', () => {
    const r = clampEdit('012345678', '012345678XYZ', max)
    expect(r.value).toBe('012345678X')
    expect(r.caret).toBe(10)
  })
  it('先頭に足す', () => {
    const r = clampEdit('56789', 'ABCDEFG56789', max)
    expect(r.value).toBe('ABCDE56789')
    expect(r.caret).toBe(5)
  })
  it('選択して置き換える（短くなる）', () => {
    const r = clampEdit(full, '01X9', max)
    expect(r).toEqual({ value: '01X9', caret: null })
  })
  it('選択して置き換える（長くなる）: 置き換えた分だけが切られる', () => {
    const r = clampEdit(full, '01XXXXXXXXXXXX89', max)
    expect(r.value).toBe('01XXXXXX89')
    expect(r.caret).toBe(8)
  })
  it('絵文字を含む差し込みは割れず、caret は UTF-16 の位置', () => {
    const r = clampEdit('abcdefghij', 'abc😀😀😀defghij', max)
    expect(r.value).toBe('abcdefghij')
    const r2 = clampEdit('abcdefgh', 'abc😀😀😀defgh', max)
    expect(r2.value).toBe('abc😀😀defgh')
    expect(Array.from(r2.value)).toHaveLength(10)
    expect(r2.caret).toBe(7) // abc(3) + 😀😀(4)
  })
  it('prev 自体が上限を超えている（room < 0）→ 頭から切る・caret は null', () => {
    const r = clampEdit('あ'.repeat(15), 'あ'.repeat(16), max)
    expect(r).toEqual({ value: 'あ'.repeat(10), caret: null })
  })
})
