import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  PUBLISH_SCAN_FILE_LIMIT_BYTES,
  PUBLISH_SCAN_TOTAL_LIMIT_BYTES,
  PUBLISH_SCAN_MAX_FILES,
} from '../src/shared/publishScanLimits'
import { WRITE_CHECK_MAX_LINE_CHARS } from '../src/shared/writeCheckLimits'

const ROOT = path.join(__dirname, '..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf-8')
const readme = read('README.md')
const guide = read('docs/usage-guide.html')
const security = read('SECURITY.md')
const checksDoc = read('docs/security-checks.md')

function between(src: string, from: string, to: string): string {
  const a = src.indexOf(from)
  expect(a, `${from} が見つからない`).toBeGreaterThan(-1)
  const b = src.indexOf(to, a + from.length)
  expect(b, `${to} が見つからない`).toBeGreaterThan(a)
  return src.slice(a, b)
}

const readmeSection = between(readme, '### (12) 簡易セキュリティチェック', '### (13)')
const guideSection = between(guide, '<section id="seccheck">', '</section>')
const usageSection = between(guide, '<section id="usage">', '</section>')

const BANNED = ['無償', '無料', 'Claude Code', 'OWASP', '準拠', '対策済み', '部品', '道具', '機械']

describe('Koto の点検の文書', () => {
  it('4つの文書に「Koto の点検」がある', () => {
    for (const doc of [readme, guide, security, checksDoc]) expect(doc).toContain('Koto の点検')
  })

  it('README と使い方ガイドに、ボタンの札と保存するファイルの点検がある', () => {
    for (const doc of [readme, guide]) {
      expect(doc).toContain('【ファイルを点検する】')
      expect(doc).toContain('保存するファイルの点検')
    }
  })

  it('節に、AI による読解だけという古い文が残っていない', () => {
    expect(readmeSection).not.toContain('AI による読解だけです')
    expect(guideSection).not.toContain('AI による読解だけです')
    expect(readmeSection).not.toContain('AIによる簡易的な確認')
    expect(guideSection).not.toContain('AI による簡易的な確認')
  })

  it('該当の行に、使わない語が無い', () => {
    const lines = [readme, guide, security, checksDoc]
      .flatMap(d => d.split('\n'))
      .filter(l => l.includes('Koto の点検') || l.includes('ファイルを点検する') || l.includes('保存するファイルの点検'))
    expect(lines.length).toBeGreaterThan(0)
    for (const l of lines) {
      for (const w of BANNED) expect(l, `「${w}」が入っている`).not.toContain(w)
      expect(l).not.toMatch(/[①-⑳]/)
    }
  })

  it('一覧の文書は、どの行にも使わない語と丸数字が無い', () => {
    const lines = checksDoc.split('\n')
    expect(lines.length).toBeGreaterThan(100)
    lines.forEach((l, i) => {
      for (const w of BANNED) expect(l, `${i + 1} 行目に「${w}」が入っている`).not.toContain(w)
      expect(l, `${i + 1} 行目に丸数字が入っている`).not.toMatch(/[\u2460-\u249B\u24EA-\u24FF\u2776-\u2793\u3251-\u325F\u32B1-\u32BF]/)
    })
  })

  it('使い方ガイドの「AI の利用料金がかかる場面」は、Koto の点検を AI を使う場面に挙げていない', () => {
    expect(usageSection).toContain('🛡 簡易セキュリティチェック')
    const row = usageSection.split('\n').find(l => l.includes('🛡 簡易セキュリティチェック')) as string
    // Koto の点検が AI を使わないことは、🛡 の節の表が言う（2026-12-02）。場面の表の行は、AI の確認のボタンだけを挙げる
    expect(row).toContain('【AIに確認してもらう】を押したとき')
    expect(row).not.toContain('ファイルを点検する')
    expect(usageSection).not.toContain('Koto の点検')
    const scanRow = guideSection.split('\n').find(l => l.includes('<b>Koto の点検</b></td>')) ?? ''
    expect(scanRow).toContain('送信しません。AI も使いません。')
  })

  it('README と使い方ガイドは、Koto の点検が調べないもの（素材・ロックファイル・ビルド設定・見本の名前のファイル）を言う。SECURITY.md は README の (12) を指す', () => {
    // 判断の実物は src/shared/publishScanTargets.ts の scanTargetOf（素材・ロックファイル・ビルド設定は skip）と、writeCheck.ts の見本の名前
    for (const doc of [readmeSection, guideSection]) {
      const line = doc.split('\n').find(l => l.includes('点検の対象外')) ?? ''
      for (const w of ['素材', '文字として読めないファイル', 'ロックファイル', 'ビルド設定', '見本の名前のファイル', '調べません']) expect(line, w).toContain(w)
    }
    expect(security).toContain('Koto の点検が調べないもの（画像などの素材・文字として読めないファイル・ロックファイル・ビルド設定・見本の名前のファイル）は README の (12) にあります')
    expect(security).toContain('大きすぎる・読めない・量が多いなどで点検できなかったファイルは、結果に名前を出します')
  })

  // 点検の上限の数値は、使い方ガイドからも外した（2026-12-02。点検できなかったファイルは、結果に名前が出る）。数値そのものは定数（src/shared/publishScanLimits.ts）の1か所
  it('README と使い方ガイドは、点検できなかったファイルの名前が結果に出て、問題なしと扱わないと言う。上限の数値は書かない', () => {
    expect(readmeSection).toMatch(/\*\*点検できなかったファイル\*\* — .*名前.*問題なしとは扱いません/)
    expect(guideSection).toMatch(/<b>点検できなかったファイル<\/b> — .*名前.*問題なしとは扱いません/)
    const fmt = (n: number) => n.toLocaleString('en-US')
    for (const doc of [readmeSection, guideSection]) {
      for (const n of [PUBLISH_SCAN_FILE_LIMIT_BYTES, PUBLISH_SCAN_TOTAL_LIMIT_BYTES, PUBLISH_SCAN_MAX_FILES, WRITE_CHECK_MAX_LINE_CHARS]) expect(doc).not.toContain(fmt(n))
    }
  })
  it('SECURITY.md は、AI の確認で送る範囲を実物のとおり言う（ライブラリのフォルダは名前だけ・.svg は送る・文字として読めないファイルは送らない）', () => {
    const line = security.split('\n').find(l => l.includes('【AIに確認してもらう】を押して AI の確認を実行すると')) ?? ''
    for (const w of ['ライブラリのフォルダの中のファイルは、名前だけを伝えます', '文字として読めないファイルは中身を送りません', '伏せ字は完全ではありません', '画像（`.svg` を除く）']) expect(line, w).toContain(w)
    expect(line).not.toContain('ほかのファイルは、秘密らしい形の部分を伏せ字にしてから送りますが')
  })
})
