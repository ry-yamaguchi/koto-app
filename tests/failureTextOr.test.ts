import { describe, it, expect } from 'vitest'
import { failureTextOr, failureText } from '../src/shared/failureText'
import { splitFailureDetail } from '../src/shared/failureDetail'
import { trashFailureText } from '../src/renderer/teardown/projectDelete'
import { FS_TRASH_MESSAGES } from '../src/main/ipc/fsTrash'

// failureTextOr: 見分けられた失敗は failureText の文、見分けられない失敗は固定の文＋原文の詳細。
// 「日本語が含まれるか」では分けない（パスに日本語が入った英語の失敗も、固定の文＋詳細にする）。

const FIXED = '公開の記録を読み込めませんでした。'
const enospc = () => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
const eacces = () => Object.assign(new Error("EACCES: permission denied, scandir '/x/p'"), { code: 'EACCES' })

describe('failureTextOr', () => {
  it('見分けられた失敗（空き容量・権限）は、failureText の文（次の操作がある）', () => {
    expect(failureTextOr(enospc(), FIXED, { readOnly: true })).toBe(failureText(enospc(), { readOnly: true }))
    expect(splitFailureDetail(failureTextOr(enospc(), FIXED)).text).toContain('ディスクの空きが足りません')
    const t = splitFailureDetail(failureTextOr(eacces(), FIXED, { readOnly: true }))
    expect(t.text).toContain('Finder で権限を確認してください')
    expect(t.detail).toContain('EACCES')
  })
  it('見分けられない失敗は、固定の文＋詳細（原文）', () => {
    const t = splitFailureDetail(failureTextOr(new Error('something odd'), FIXED))
    expect(t.text).toBe(FIXED)
    expect(t.detail).toBe('something odd')
  })
  it('パスに日本語を含む英語の失敗でも、固定の文＋詳細になる（日本語の有無で分けない）', () => {
    const t = splitFailureDetail(failureTextOr(new Error('boom at /Volumes/データ/アプリ'), FIXED))
    expect(t.text).toBe(FIXED)
    expect(t.detail).toContain('/Volumes/データ/アプリ')
  })
  it('ファイルが見つからないだけの失敗は、何を読めなかったかを言う固定の文＋詳細', () => {
    const e = Object.assign(new Error("ENOENT: no such file or directory, scandir '/x/p'"), { code: 'ENOENT' })
    const t = splitFailureDetail(failureTextOr(e, FIXED))
    expect(t.text).toBe(FIXED)
    expect(t.detail).toContain('ENOENT')
  })
  it('main が自分で書いた日本語の文（見分ける印を持たない）は、そのまま出す。固定の文で包み直さない', () => {
    expect(failureTextOr(new Error('専有型のリソースが残っているため、削除していません。'), 'ほかの文')).toBe('専有型のリソースが残っているため、削除していません。')
    // パスや引用符の中だけに日本語がある英語の失敗は、日本語の文とは見ない
    expect(splitFailureDetail(failureTextOr(new Error("boom 'データ' at ~/アプリ/x"), FIXED)).text).toBe(FIXED)
  })
  it('main が「文＋詳細」に直した失敗は、そのまま', () => {
    const msg = `${FIXED}\n詳細: ENOTDIR`
    expect(failureTextOr(new Error(msg), 'ほかの文')).toBe(msg)
  })
})

describe('trashFailureText: ゴミ箱へ移せない失敗の文', () => {
  it('★★ パスに日本語を含む英語の失敗: 「削除できませんでした。」＋詳細（原文を日本語の文と取り違えない）', () => {
    const t = splitFailureDetail(trashFailureText(new Error("Operation failed for '/Users/たろう/アプリ': unexpected state")))
    expect(t.text).toBe('削除できませんでした。')
    expect(t.detail).toContain('unexpected state')
  })
  it('英語だけの失敗も同じ', () => {
    const t = splitFailureDetail(trashFailureText(new Error('unexpected state')))
    expect(t.text).toBe('削除できませんでした。')
    expect(t.detail).toBe('unexpected state')
  })
  it('見分けられた失敗（空き容量）は、その文', () => {
    expect(splitFailureDetail(trashFailureText(enospc())).text).toContain('ディスクの空きが足りません')
  })
})

// 日本語の文か英語の原文かの分け方の表。呼び手は3つ（実物）:
//  1. projectDelete.trashFailureText（deps.trash が投げる Error。main の fs:trashProject の message は FS_TRASH_MESSAGES か trashFailedText）
//  2. PublishedListModal の catch（getWorkspaceDir・IPC の失敗。IPC の頭つきもある）
//  3. main/ipc/fs.ts の publishedRecords の catch（Node の fs の英語の失敗）
// どれも「main が書いた「。」で終わる日本語の文」なら そのまま、それ以外（英語の原文）は 固定の文＋詳細。空白入りのパスでも取り違えない。
describe('failureTextOr: 日本語の文か英語の原文かの表', () => {
  const FX = '固定の文です。'
  const mainSentences = Object.entries(FS_TRASH_MESSAGES).filter(([k]) => k !== 'noPlace').map(([k, v]) => [k, v] as const)
  const asMain = it.each(mainSentences)
  asMain('main の断りの文 %s は そのまま（呼び手1・IPC の頭つきも）', (_k, msg) => {
    expect(failureTextOr(new Error(msg), FX)).toBe(msg)
    expect(failureTextOr(new Error(`Error invoking remote method 'fs:trashProject': Error: ${msg}`), FX)).toBe(msg)
  })
  const english: Array<[string, string]> = [
    ['空白入りのパス＋日本語（引用符あり）', "ENOENT: no such file or directory, scandir '/Users/山田 太郎/アプリ'"],
    ['空白入りのパス＋日本語（引用符なし）', 'failed to read /Users/山田 太郎/アプリ'],
    ['日本語のユーザー名', 'boom at /Users/たろう/Koto/アプリ/x'],
    ['全角の括弧を含むパス', 'unexpected state at /Users/山田（旧） 太郎/アプリ（控え）'],
    ['全角の括弧・空白・日本語で終わる', "Operation failed for /Volumes/外付け （本番）/データ"],
    ['パスで終わる errno', "EBUSY: resource busy or locked, rename '/Users/山田 太郎/a' -> '/Users/山田 太郎/b'"],
    ['英語だけ', 'something odd'],
  ]
  it.each(english)('英語の原文（%s）は 固定の文＋詳細（原文を日本語の文と取り違えない）', (_n, raw) => {
    for (const e of [new Error(raw), new Error(`Error invoking remote method 'x:y': Error: ${raw}`)]) {
      const t = splitFailureDetail(failureTextOr(e, FX))
      expect(t.text).toBe(FX)
      expect(t.detail).toContain(raw.slice(0, 6))
    }
  })
  it('「。」の無い日本語（迷う文）は 固定の文＋詳細に倒す（原文は詳細に残る）', () => {
    const t = splitFailureDetail(failureTextOr(new Error(FS_TRASH_MESSAGES.noPlace), FX))
    expect(t.text).toBe(FX)
    expect(t.detail).toBe(FS_TRASH_MESSAGES.noPlace)
  })
  it('呼び手1: trashFailureText も同じ分け方（空白入りのパスの英語の失敗）', () => {
    const t = splitFailureDetail(trashFailureText(new Error('Operation failed for /Users/山田 太郎/アプリ')))
    expect(t.text).toBe('削除できませんでした。')
    expect(t.detail).toContain('太郎/アプリ')
  })
})
