import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CreateCostSentence, NeedLines } from '../src/renderer/components/StorageNotice'
import { ConfirmDialog } from '../src/renderer/components/AppRunPanel'
import { DeleteDocConfirm } from '../src/renderer/components/KnowledgeModal'
import { toolInstallConfirm, HOMEBREW_INSTALL_CONFIRM, RUNTIME_LABEL } from '../src/renderer/runtimeInstall'
import { BUCKET_MONTHLY_YEN } from '../src/shared/cloudCost'
import { storageNeedFor } from '../src/shared/storageNeed'

// 0.6.41: お金・消えるもの・元に戻せないことを言う確認の文を、実物の部品を描いて固定する（2026-12-02）。
// 文が落ちる・逆の意味になる変更が入ったら、ここが落ちる。

const text = (html: string) => html.replace(/<[^>]+>/g, '')

describe('保存場所を用意する確認の枠: 費用の文', () => {
  it('★ 「新しく作ると、月額…円（税込）がかかります。日割はありません。」を、金額つきで言う', () => {
    const t = text(renderToStaticMarkup(React.createElement(CreateCostSentence)))
    expect(t).toBe(`新しく作ると、月額${BUCKET_MONTHLY_YEN}円（税込）がかかります。日割はありません。`)
    expect(BUCKET_MONTHLY_YEN).toBeGreaterThan(0)
  })
  it('金額は定義の1か所から（直書きしない）', () => {
    const t = text(renderToStaticMarkup(React.createElement(CreateCostSentence)))
    expect(t).toContain(String(BUCKET_MONTHLY_YEN))
  })
})

const bucketDelete = { type: 'delete', kind: 'bucket', name: 'koto-data-a', stateful: true, destructive: true, description: '保存場所を削除' }
const appDelete = { type: 'delete', kind: 'apprun-app', name: 'myapp', stateful: false, destructive: true, description: 'アプリを削除' }
const dialog = (confirm: any) => renderToStaticMarkup(React.createElement(ConfirmDialog, {
  confirm, busy: false, onCancel: () => {}, onApply: () => {}, onRename: () => {}, onCleanupImages: () => {}, progress: null,
}))

describe('AppRunPanel の確認', () => {
  it('★ 公開名の変更: 公開URLが変わることを言い、新しい公開名を見せる', () => {
    const t = text(dialog({ kind: 'renameSpec', name: 'new-name', retryPublish: false }))
    expect(t).toContain('公開名を変更しますか？')
    expect(t).toContain('次回の公開で新しいアプリになり、公開URLが変わります。')
    expect(t).toContain('new-name')
    expect(t).toContain('理解した上で変更する')
  })
  it('★ 公開の削除: データを持つものには「※ データが消えます」を付け、持たないものには付けない', () => {
    const plan = { actions: [bucketDelete, appDelete], hasDestructive: true, hasStatefulDelete: true }
    const h = dialog({ kind: 'apply', plan })
    const t = text(h)
    expect(t).toContain('削除を含む公開です')
    expect(t).toContain('削除される対象：')
    // 保存場所の行だけに付く
    const bucketRow = /koto-data-a[^]*?<\/li>/.exec(h)![0]
    const appRow = /myapp[^]*?<\/li>/.exec(h.slice(h.indexOf('myapp')))![0]
    expect(text(bucketRow)).toContain('※ データが消えます')
    expect(text(appRow)).not.toContain('※ データが消えます')
    expect(t.split('※ データが消えます').length - 1).toBe(1)
    // 保存場所のデータも削除することを、名前つきで言う
    expect(t).toContain('保存場所『koto-data-a』のデータも削除します。')
  })
  it('データを持つものが無い削除には、データが消えるとは言わない', () => {
    const t = text(dialog({ kind: 'apply', plan: { actions: [appDelete], hasDestructive: true, hasStatefulDelete: false } }))
    expect(t).not.toContain('データが消えます')
    expect(t).not.toContain('データも削除します')
  })
})

describe('資料の削除の確認', () => {
  it('★ 資料の名前を挙げ、「元に戻せません」と言う。実行は「削除する」', () => {
    const t = text(renderToStaticMarkup(React.createElement(DeleteDocConfirm, { name: '仕様書.pdf', deleting: false, onCancel: () => {}, onDelete: () => {} })))
    expect(t).toContain('資料を削除します')
    expect(t).toContain('「仕様書.pdf」は元に戻せません。')
    expect(t).toContain('削除する')
    expect(t).toContain('キャンセル')
  })
})

describe('試すときの道具の導入の確認（WorkflowBar）', () => {
  it('★ Homebrew: GitHub から取得して実行すること・パスワードを求められることを言う', () => {
    const c = HOMEBREW_INSTALL_CONFIRM
    expect(c.title).toBe('Homebrew をインストールします')
    expect(c.body).toContain('GitHub から取得')
    expect(c.body).toContain('実行')
    expect(c.body).toContain('パスワード')
    expect(c.body).toContain('Mac に Homebrew をインストールします')
    expect(c.danger).toBe(false)
  })
  it.each(['php', 'node', 'python3'] as const)('★ ツール（%s）: 本文にツールの名前が入る', runtime => {
    const c = toolInstallConfirm(runtime)
    expect(c.body).toBe(`Homebrew で ${RUNTIME_LABEL[runtime]} をインストールします。`)
    expect(c.body).toContain(RUNTIME_LABEL[runtime])
    expect(c.body).not.toContain('{')
    expect(c.confirmLabel).toBe('インストールする')
  })
  it('ツールの名前は3つとも違い、空でない', () => {
    const names = Object.values(RUNTIME_LABEL)
    expect(new Set(names).size).toBe(3)
    for (const n of names) expect(n.length).toBeGreaterThan(0)
  })
  it('WorkflowBar は、この2つの確認を通して出す（文を直書きしない）', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../src/renderer/components/WorkflowBar.tsx', import.meta.url), 'utf-8')
    expect(src).toContain('confirm(toolInstallConfirm(missingRuntime.runtime))')
    expect(src).toContain('confirm(HOMEBREW_INSTALL_CONFIRM)')
    expect(src).not.toContain('をインストールします。`')
    expect(src).not.toContain('GitHub から取得したスクリプト')
  })
})

describe('保存場所の枠の頭: 用意済みで書き直しが残る回は、同じことを3回言わない', () => {
  const need = storageNeedFor({ usesDataLayer: true, writesFiles: true, keepsInMemory: false, target: 'sakura-apprun' as any })
  const sites = [{ file: 'server.js', line: 12 } as any]
  const head = (placement: boolean) => text(renderToStaticMarkup(React.createElement(NeedLines, { need, placement, files: sites, memoryFiles: [] })))
  it('★ 用意済み: 見出しと「ファイルへの書き込み」の行だけ。理由の1文は出さない', () => {
    const t = head(true)
    expect(t).toContain('保存場所は用意済み。書き直しが残っています')
    expect(t).toContain('ファイルへの書き込み: ')
    expect(t).not.toContain('残りません')
    expect(t).not.toContain('ファイルに直接書いている箇所が残っています')
  })
  it('★ 用意前: 見出しと、理由の1文「ファイルに書いたデータは公開先では残りません。」', () => {
    const t = head(false)
    expect(t).toContain('データが消えてしまいます')
    expect(t).toContain('ファイルに書いたデータは公開先では残りません。')
    expect(t.split('残りません').length - 1).toBe(1)
  })
})
