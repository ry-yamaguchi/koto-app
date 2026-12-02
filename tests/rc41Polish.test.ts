import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ResumedNotesView } from '../src/renderer/components/DedicatedOpsParts'
import { HostKeyMismatchBox, hostKeyMismatchAdvice, VPS_CHECK_BUTTON, VPS_INSTALL_BUTTON } from '../src/renderer/components/VpsPanel'
import { knowledgeTopButtonLabel, knowledgePollTimedOutText, KNOWLEDGE_CHECK_LABEL, knowledgeUpdateAllLabel } from '../src/renderer/knowledgeButtons'
import { uploadDoneNotice } from '../src/renderer/serverFilesText'
import { vercelEnvErrorMessage } from '../src/main/vercel/client'
import { publishButtonLabel } from '../src/shared/publishLabels'
import { NameConflictRetry, SaveResultArea } from '../src/renderer/components/GithubSaveModal'
import InventoryResultView from '../src/renderer/components/InventoryResultView'
import StatusIcon from '../src/renderer/components/ui/StatusIcon'
import { claudeCostFooter } from '../src/renderer/claudeMode'
import { STORAGE_TEARDOWN_PROGRESS } from '../src/shared/teardownSupport'
import { dataLayerUpdateLine } from '../src/shared/storageNoticeText'

const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf-8')
const text = (html: string) => html.replace(/<[^>]+>/g, '')

// 0.6.41 の作りかけ: 実物の画面で見つけた直し（小さなもの）を、実物の部品で固定する。

describe('専有型の知らせの一言: 改行を保って出す（whitespace-pre-wrap）', () => {
  const note = (startedAt: number, message: string) => ({
    kind: 'publish', startedAt, finishedAt: startedAt + 1, ok: false, call: 'failed', headline: '前回の公開', message, warnings: [],
  }) as any
  it('古い記録の一言（複数行）の <p> が、改行を保つ class を持つ', () => {
    const html = renderToStaticMarkup(React.createElement(ResumedNotesView, { notes: [note(1, '1行目です。\n2行目です。'), note(2, '最新')] }))
    const p = /<p class="([^"]*)"[^>]*>(?:(?!<\/p>).)*1行目です。/s.exec(html)
    expect(p, html).not.toBeNull()
    expect(p![1]).toContain('whitespace-pre-wrap')
  })
})

describe('VPS: ホスト鍵の不一致は、押したルートのボタンを言う（その画面に実在する名前だけ）', () => {
  const render = (from: 'A' | 'B') => text(renderToStaticMarkup(React.createElement(HostKeyMismatchBox, { message: 'ホスト鍵が記録済みの値と一致しません。\n詳細: SHA256:abc', from })))
  it('★ ルートA（鍵あり）から出た回: 「📡 接続を確認」を言い、「鍵を設置して接続」は言わない', () => {
    const t = render('A')
    expect(t).toContain(`再度「${VPS_CHECK_BUTTON}」を押してください`)
    expect(t).not.toContain(VPS_INSTALL_BUTTON)
  })
  it('★ ルートB（鍵を設置して接続）から出た回: 「🔑 鍵を設置して接続」を言い、「接続を確認」は言わない', () => {
    const t = render('B')
    expect(t).toContain(`再度「${VPS_INSTALL_BUTTON}」を押してください`)
    expect(t).not.toContain(VPS_CHECK_BUTTON)
  })
  it('どちらも、サーバを作り直した覚えがなければコントロールパネルで確認すること・認証情報で鍵を消去することを言う', () => {
    for (const from of ['A', 'B'] as const) {
      const a = hostKeyMismatchAdvice(from)
      expect(a).toContain('コントロールパネルで確認してください')
      expect(a).toContain('「認証情報」でVPSの鍵を消去')
    }
  })
  it('ボタンの名前は、画面のボタンと同じ定義を使う', () => {
    const src = read('src/renderer/components/VpsPanel.tsx')
    expect(src).toContain("{testBusy ? '確認中…' : VPS_CHECK_BUTTON}")
    expect(src).toContain("VPS_INSTALL_BUTTON}</button>")
    // 不一致が出たルートを記録する（ルートAの確認・ルートBの設置の2か所）
    expect(src).toContain("setFpAlert(r.message ?? ''); setFpAlertFrom('A')")
    expect(src).toContain("setFpAlert(check.message ?? ''); setFpAlertFrom('B')")
  })
})

describe('資料の窓: 取り込みが長引いたときの文は、いま出ているボタンの名前を言う', () => {
  it('★ 更新のあった資料が無い: 「↻ 更新を確認」', () => {
    expect(knowledgeTopButtonLabel({ changedCount: 0, refreshing: false })).toBe(KNOWLEDGE_CHECK_LABEL)
    expect(knowledgePollTimedOutText({ changedCount: 0, refreshing: false })).toBe('取り込みに時間がかかっています。しばらくして「↻ 更新を確認」を押してください。')
  })
  it('★ 更新のあった資料がある: 「⬆ 全体を更新（N件）」を言い、「更新を確認」は言わない', () => {
    const t = knowledgePollTimedOutText({ changedCount: 3, refreshing: false })
    expect(t).toContain(`「${knowledgeUpdateAllLabel(3)}」`)
    expect(t).toContain('3件')
    expect(t).not.toContain('更新を確認')
  })
  it('★ 一括の更新中（どちらの名前も出ない）: ボタンの名前を言わない', () => {
    expect(knowledgeTopButtonLabel({ changedCount: 3, refreshing: true })).toBe('更新しています…')
    const t = knowledgePollTimedOutText({ changedCount: 3, refreshing: true })
    expect(t).not.toContain('「')
    expect(t).not.toContain('更新を確認')
    expect(t).not.toContain('全体を更新')
  })
  it('画面は、この2つの関数から出す（ボタンの名前と文の名前がずれない）', () => {
    const src = read('src/renderer/components/KnowledgeModal.tsx')
    expect(src).toContain('knowledgePollTimedOutText({ changedCount: changedIds.length, refreshing: refreshingId !== null })')
    expect(src).toContain('knowledgeTopButtonLabel({ changedCount: changedIds.length, refreshing: refreshingId !== null })')
    expect(src).not.toContain('しばらくして「↻ 更新を確認」を押してください')
  })
})

describe('サーバのファイル: アップロードの知らせ。バックアップの有無は事実だけを言う', () => {
  it('★ 取れた: 残した場所を言う（場所が無いときは .bak-… の形）', () => {
    expect(uploadDoneNotice({ backedUp: true, backupPath: '/home/a/www/x.bak-1' }, '/home/a/www/x')).toBe('アップロードしました。元のファイルは /home/a/www/x.bak-1 に残しています。')
    expect(uploadDoneNotice({ backedUp: true, backupPath: null }, '/home/a/www/x')).toContain('/home/a/www/x.bak-…')
  })
  it('★ 取れていない: 「新規のため」と決めつけず、取れていないという事実だけ', () => {
    const t = uploadDoneNotice({ backedUp: false }, '/home/a/www/x')
    expect(t).toBe('アップロードしました。バックアップは取れていません。')
    expect(t).not.toContain('新規')
  })
})

describe('Vercel: 再度押すボタンの名前は、画面のボタンと同じ', () => {
  it('★ 公開済みの回: 「🚀 公開する（更新）」', () => {
    for (const status of [401, 429, 500]) expect(vercelEnvErrorMessage(status, { alreadyPublished: true }), String(status)).toContain(`再度「${publishButtonLabel(true)}」`)
    expect(publishButtonLabel(true)).toBe('🚀 公開する（更新）')
  })
  it('★ 初回の失敗（まだ公開していない）: 「🚀 公開する」', () => {
    for (const status of [429, 500]) {
      const m = vercelEnvErrorMessage(status)
      expect(m).toContain(`再度「${publishButtonLabel(false)}」`)
      expect(m).not.toContain('（更新）')
    }
  })
  it('公開できた直後の案内（main/ipc/vercel.ts）も、公開済みの名前', () => {
    const src = read('src/main/ipc/vercel.ts')
    expect(src).toContain('再度「${publishButtonLabel(true)}」を押してください。')
    expect(src).not.toContain('再度「公開する」を押してください')
  })
  it('VercelPanel: 壊れると分かっている公開を止めたあとの案内は、そのとき出ているボタン「それでも公開する」を言う', () => {
    const src = read('src/renderer/components/VercelPanel.tsx')
    expect(src).toContain('公開するには、「それでも公開する」を押してください。')
    expect(src).toContain("confirmBroken ? 'それでも公開する'")
    expect(src).not.toContain('再度「公開する」を押してください')
  })
})

describe('GitHub に保存: 名前の衝突は、カードだけが言う', () => {
  const conflict = { ok: false, text: '同じ名前のリポジトリが既にあります。' }
  it('★ 衝突のカードが出る回: 赤い帯（SaveResultLine）を出さない。カードは「リポジトリ名「x」は使われています。」', () => {
    const card = text(renderToStaticMarkup(React.createElement(NameConflictRetry, { currentName: 'my-app', onRetry: () => {} })))
    const area = renderToStaticMarkup(React.createElement(SaveResultArea, { result: conflict, conflictCardShown: true }))
    expect(card).toContain('リポジトリ名「my-app」は使われています。')
    expect(area).toBe('')
    expect(card + text(area)).not.toContain('既にあります')
    expect(card + text(area)).not.toContain('既に使われています')
  })
  it('衝突でない失敗・成功は、今までどおり帯で出す', () => {
    const fail = renderToStaticMarkup(React.createElement(SaveResultArea, { result: { ok: false, text: '認証に失敗しました。' }, conflictCardShown: false }))
    expect(text(fail)).toContain('認証に失敗しました。')
    expect(fail).toContain('bg-brand-red-fill')
    const ok = renderToStaticMarkup(React.createElement(SaveResultArea, { result: { ok: true, text: '保存しました' }, conflictCardShown: false }))
    expect(text(ok)).toContain('保存しました')
  })
  it('衝突に詳細があるときだけ、カードの下に詳細を出す', () => {
    const area = renderToStaticMarkup(React.createElement(SaveResultArea, { result: { ok: false, text: '同じ名前のリポジトリが既にあります。\n詳細: HTTP 422' }, conflictCardShown: true }))
    expect(text(area)).toContain('詳細を表示')
    expect(area).toContain('HTTP 422')
  })
  it('手順1の「非公開のリポジトリを作成します。」は無い（ボタン名と窓の下の注意が言う）', () => {
    const src = read('src/renderer/components/GithubSaveModal.tsx')
    expect(src).not.toContain('非公開のリポジトリを作成します。')
    expect(src).toContain('内容は GitHub の非公開リポジトリに送信されます。')
    expect(src).toContain('プライベートで作成して保存')
  })
})

describe('💰 費用と上限: 「記録にありません」の印・合計の言い方', () => {
  const inv = (over: any = {}) => ({ ok: true, totalYen: 2475, notice: '費用はさくらのコントロールパネルで確認してください。', partial: [], rows: [
    { kind: 'app', id: 'a', name: 'shop', project: 'お店', monthlyYen: 0 },
    { kind: 'storage', id: 'b', name: 'unknown-bucket', project: null, monthlyYen: 495 },
  ], ...over }) as any
  const render = (o: any = {}) => renderToStaticMarkup(React.createElement(InventoryResultView, { inventory: inv(o), checkedKey: null }))
  it('★ 「❓」を使わず、印（記録にありません）を描く', () => {
    const h = render()
    expect(h).not.toContain('❓')
    expect(h).toContain('data-status-icon="unknown"')
    expect(h).toContain('aria-label="記録にありません"')
    expect(renderToStaticMarkup(React.createElement(StatusIcon, { kind: 'unknown' }))).toContain('aria-label="記録にありません"')
  })
  it('★ 合計の右は「（税込・Koto が確認できたぶん）」だけ。「分かっているぶん」は無い', () => {
    const t = text(render())
    expect(t).toContain('月額 2,475円（税込・Koto が確認できたぶん）')
    expect(t).not.toContain('分かっているぶん')
  })
  it('★ 「（月額495円）。心当たりが」の間に空きを入れない', () => {
    const t = text(render())
    expect(t).toMatch(/記録されていません（月額495円）。心当たりが無ければ、コントロールパネルで削除できます。/)
    expect(t).not.toContain('。 心当たり')
  })
})

describe('頭の絵文字の取り残し（押せない文には付けない）', () => {
  it('進み具合・知らせ・表記の行', () => {
    expect(STORAGE_TEARDOWN_PROGRESS).toBe('保存場所のデータを削除しています…')
    expect(dataLayerUpdateLine({ ok: true, file: 'koto-data.cjs', replaced: true })).toBe('koto-data.cjs を更新しました。')
    expect(claudeCostFooter(0.1, 'claude-opus-5')).toMatch(/^Powered by Claude \(Opus 5\)・/)
    expect(claudeCostFooter(0, 'claude-opus-5')).toBe('Powered by Claude (Opus 5)・利用額を取得できませんでした')
    expect(read('src/main/cloud/monitoring.ts')).toContain("'ログを残す設定をしています…' : 'メトリクスを残す設定をしています…'")
    expect(read('src/shared/chatTurn.ts')).toContain("['停止したため、残りの操作は実行していません。']")
    expect(read('src/renderer/components/CredentialsModal.tsx')).toContain('>鍵は作成済みです</span>')
  })
  it('資料の窓のエラーの詳細は、ほかと同じ「詳細を隠す」', () => {
    const src = read('src/renderer/components/KnowledgeModal.tsx')
    expect(src).toContain("expandedError === doc.id ? '詳細を隠す' : 'エラーの詳細を見る'")
    expect(src).not.toContain('詳細を閉じる')
  })
})

describe('専有型の結果欄: 「コンテナの状態を確認できませんでした。」は2回並ばない', () => {
  it('main は、読めた回だけ containerStates を付け、読めなかった回は警告の1行だけ。画面は containerStates があるときだけ1行を出す', () => {
    const apply = read('src/main/cloud/apprunDedicatedAppApply.ts')
    expect(apply).toContain('if (states) {\n          containerStates = states')
    const panel = read('src/renderer/components/AppRunDedicatedPanel.tsx')
    expect(panel).toContain('{publishResult.containerStates && (')
  })
})

describe('旧い言い方の取り残し', () => {
  it('「確かめています…」「読み取れませんでした」は、直した場所に残っていない', () => {
    expect(read('src/main/ipc/cloud.ts')).not.toContain('確かめています…')
    expect(read('src/renderer/components/AppRunDedicatedPanel.tsx')).not.toContain("'確かめています…'")
    expect(read('src/main/ipc/cloud.ts')).not.toContain('請求額を読み取れませんでした')
    expect(read('src/main/cloud/registryPreflight.ts')).not.toContain('読み取れませんでした')
    expect(read('src/main/ipc/cloudTeardown.ts')).not.toContain('読み取れませんでした')
    expect(read('src/renderer/securityCheck.ts')).not.toContain('読み取れませんでした')
    expect(read('src/renderer/components/AppRunPanel.tsx')).not.toContain('結果を読み取れませんでした')
    expect(read('src/main/ipc/sakura.ts')).not.toContain('もう一度お試しください')
  })
  it('Vercel: 公開は済んだが設定を保存できなかった回は「公開は完了しましたが、設定を保存できませんでした。」＋詳細', () => {
    const src = read('src/renderer/components/VercelPanel.tsx')
    expect(src).toContain("withFailureDetail('公開は完了しましたが、設定を保存できませんでした。', e)")
    expect(src).not.toContain('公開は終わりましたが')
  })
})
