import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { uploadedNotice } from '../src/renderer/components/KnowledgeCollectorTab'
import { knowledgeFailureNotice } from '../src/renderer/components/knowledgeNotice'
import { splitFailureDetail } from '../src/shared/failureDetail'
import { formatChatError } from '../src/shared/aiToolsCore'
import { streamTimeoutMessage, compactTimeoutMessage, compactTimeoutDetail, delegateTimeoutMessage } from '../src/shared/chatTimeouts'

// 0.6.41 検分の指摘（A4: チャット・設定・網）の直しを、文そのもので固定する。

const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')

describe('資料の追加の知らせ（一部の失敗）', () => {
  it('失敗がなければ、成功の文だけ', () => {
    expect(uploadedNotice(3, [])).toBe('3件の資料を追加しました。完了までしばらくかかります。')
  })
  it('失敗があれば、文はつながり、失敗したページの名前と理由は詳細に残る', () => {
    const out = uploadedNotice(3, ['「A」: 容量オーバーです'])
    expect(splitFailureDetail(out)).toEqual({
      text: '3件の資料を追加しました。1件は失敗しました。完了までしばらくかかります。',
      detail: '「A」: 容量オーバーです',
    })
  })
  it('各件の詳細（原文）も捨てない', () => {
    const out = uploadedNotice(1, ['「A」: つながりませんでした。\n詳細: ENOTFOUND', '「B」: 重複しています'])
    const { text, detail } = splitFailureDetail(out)
    expect(text).toBe('1件の資料を追加しました。2件は失敗しました。完了までしばらくかかります。')
    expect(detail).toContain('「A」')
    expect(detail).toContain('ENOTFOUND')
    expect(detail).toContain('「B」: 重複しています')
  })
})

describe('サーバーのファイルの失敗の文（原因が無くても途切れない）', () => {
  it('原因が無ければ「取得に失敗しました」で終わる（「: 」で途切れない）', () => {
    expect(knowledgeFailureNotice('取得', undefined)).toBe('取得に失敗しました')
    expect(knowledgeFailureNotice('アップロード', '')).toBe('アップロードに失敗しました')
  })
  it('原因があれば「: 原因」を足し、詳細は最後の行に残す', () => {
    expect(knowledgeFailureNotice('取得', '接続できませんでした。\n詳細: x')).toBe('取得に失敗しました: 接続できませんでした。\n詳細: x')
  })
  it('アップロード後の文は、実際のバックアップの場所を言う（上書きしたファイルの場所を「バックアップ済み」と言わない）', () => {
    const src = read('src/renderer/serverFilesText.ts')
    expect(src).toContain('アップロードしました。${backupKeptText(r.backupPath)}')
    expect(src).not.toContain('.bak-…')
    expect(src).not.toContain('バックアップ済み: ${remotePath}')
    expect(read('src/renderer/components/ServerFilesModal.tsx')).toContain('uploadDoneNotice(r)')
    expect(read('src/renderer/components/ServerFilesModal.tsx')).not.toContain('uploadDoneNotice(r, remotePath)')
  })
})

describe('チャットの失敗の文', () => {
  it('日本語の文は、そのまま出す（「エラー: 」も案内の行も付けない・再試行の案内を2回出さない）', () => {
    const msg = 'リクエストが多すぎます。しばらく待って、再度お試しください。'
    expect(formatChatError(msg, 'claude')).toBe(msg)
  })
  it('時間切れの文は、秒数と回数を詳細へ送る', () => {
    const first = splitFailureDetail(streamTimeoutMessage('first'))
    expect(first.text).toBe('AIの返事が始まりませんでした。混み合っていることが多いので、再度お試しください。')
    expect(first.detail).toContain('秒×')
    const compact = splitFailureDetail(compactTimeoutMessage())
    expect(compact.text).toBe('まとめを作れませんでした。混み合っていることが多いので、再度お試しください。')
    expect(compact.detail).toBe(compactTimeoutDetail())
    const delegate = splitFailureDetail(delegateTimeoutMessage())
    expect(delegate.text).toBe('エラー: 任せた作業の返事が届かず、打ち切りました。タスクを小さく分けて再度お試しください。')
    expect(delegate.detail).toContain('秒×')
  })
})
