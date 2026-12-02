import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { APP, A, B, OK_AUTH, REGISTRY_ROW, bucketRef, h, newProjectDir, publishTargets, resetHarness, setup, stateMeta, writePublishRecord } from './sharedTeardownHarness'
import { shownTeardown } from './shownFromEnv'
import { screenLines } from './teardownScreenLines'

// ── 共用型の破棄: 1回の結果の「組み立て」（どの回に、何が、どの順で出るか）を、本物の main から画面の文の並びまで通して固定する ──────────
// 0.6.41 の検分の指摘 A1-10・A1-11・A1-12・A1-25・A1-36・A1-37。文を1つずつ見ていると、同じことが続けて2回出る・
// 押すボタンの無い画面で「押してください」と言う・お金がどこにも出ない、が見えない。ここは、画面に出る行を全部並べて突き合わせる。
// 本物の cloud:teardown → 本物の toView → 本物の TeardownResultView。外へ出る client と保存場所だけが偽物（tests/sharedTeardownHarness.ts）。
// 期待の文は書き下す（金額だけは、定数 REGISTRY_MONTHLY_YEN から作る）。

vi.mock('electron', async () => (await import('./sharedTeardownHarness')).electronMock())
vi.mock('../src/main/cloud/auth', async (orig) => (await import('./sharedTeardownHarness')).authMock(await orig()))
vi.mock('../src/main/cloud/storageAdapter', async (orig) => (await import('./sharedTeardownHarness')).storageAdapterMock(await orig()))
vi.mock('../src/main/cloud/client', async (orig) => (await import('./sharedTeardownHarness')).clientMock(await orig()))

import { registerCloudHandlers } from '../src/main/ipc/cloud'
import { resetProjectOpsForTests } from '../src/main/projectOps'
import TeardownResultView from '../src/renderer/components/teardown/TeardownResultView'
import { sharedTeardownSpec } from '../src/renderer/teardown/targets/shared'
import { REGISTRY_MONTHLY_YEN, registryDeleteFailedNote } from '../src/shared/cloudCost'

registerCloudHandlers({} as any)
const teardown = shownTeardown(h.handlers.get('cloud:teardown')!)
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0
const TARGET = 'sakura-apprun'

let dir = ''
beforeEach(() => {
  resetProjectOpsForTests(); resetHarness(); dir = newProjectDir()
  writePublishRecord(dir, { [TARGET]: { publishedAt: '2026-12-01T00:00:00.000Z', url: 'https://example.invalid/' } })
})
afterEach(() => { resetProjectOpsForTests() })

/** 本物の main に流し、画面（📡 の帯・📦・プロジェクトの削除が使う結果の部品）に出る文を、出る順に並べる。詳細は開く前のもの（閉じている）。 */
async function screen(opts: Record<string, unknown>): Promise<{ reply: any; lines: string[] }> {
  const reply = await teardown({}, dir, OK_AUTH, { confirmed: true, ...opts })
  const lines = screenLines(renderToStaticMarkup(createElement(TeardownResultView, {
    view: sharedTeardownSpec.toView(reply), notes: [], words: sharedTeardownSpec.words, retryHint: '「🗑 破棄」', serviceConsoleUrl: '', storageConsoleUrl: '',
  })))
  return { reply, lines }
}
const APP_LINE = 'AppRunアプリ『myapp』を削除'
const ALL_GONE = (b: string) => `保存場所『${b}』のデータを削除しました — 保存場所も削除しました。月額の課金も止まります。`
const KEEP = { deleteRegistry: false, registryName: null }

describe('A1-36 成功の結果: データを削除したことは、保存場所の行が1回だけ言う（本文で言い直さない）', () => {
  it('★★★ 保存場所ごと消えた回: 見出し・アプリの行・保存場所の行の3つだけ。本文の枠（コピー）は出ない', async () => {
    setup(dir, { env: [A], resources: [APP, bucketRef(A)], meta: { registryName: 'myreg' } })
    h.registryRows = [REGISTRY_ROW]
    const { reply, lines } = await screen({ deleteRegistry: true, registryName: 'myreg' })
    expect(reply.ok).toBe(true)
    expect('message' in reply).toBe(false)
    expect(lines).toEqual(['破棄しました', APP_LINE, 'コンテナレジストリ『myreg』を削除（ユーザー・イメージごと）', ALL_GONE(A)])
    expect(publishTargets(dir)).toEqual({}) // 📡 の行は消える
  })

  it('★★ 複製などで全部残した回は、データを削除したと言わない（対になる回）', async () => {
    setup(dir, { env: [], resources: [APP], meta: { registryName: 'myreg' } })
    h.registryRows = [REGISTRY_ROW]
    const { lines } = await screen({ deleteRegistry: true, registryName: 'myreg' })
    expect(lines.join('\n')).not.toContain('データを削除しました')
  })
})

describe('A1-12 確認後にレジストリの記録が変わった回: 残ったことと月額・消し方を言い、無いボタンを押せと言わない', () => {
  it('★★★ レジストリの削除の要求は0件・ok:true で 📡 の行は消える。画面は「レジストリは削除していません」＋月額と消し方。「🗑」「再度」は言わない', async () => {
    setup(dir, { env: [], resources: [APP], meta: { registryName: 'newreg', registryAdopted: false } as any })
    const { reply, lines } = await screen({ deleteRegistry: true, registryName: 'oldreg' })
    expect(reply.ok).toBe(true)
    expect(h.calls.some(c => c.includes('ContainerRegistr')), 'レジストリへは1本も出さない').toBe(false)
    expect(publishTargets(dir), 'この回は行が消える（押し直す 🗑 は画面に無い）').toEqual({})
    expect(stateMeta(dir)).toMatchObject({ registryName: 'newreg' })
    expect(lines).toEqual([
      '破棄しました',
      APP_LINE,
      '確認後にレジストリの記録が変わったため、レジストリは削除していません。',
      `コンテナレジストリ『newreg』は残るため、月額${REGISTRY_MONTHLY_YEN}円（税込）の課金は続きます。後で消す場合は、コントロールパネルから削除してください。`,
    ])
    expect(lines.join('\n')).not.toMatch(/🗑|再度/)
  })

  it('★★ 記録にレジストリの名前が無い回（双子の ※）も、何を削除していないかを言い、月額を言う', async () => {
    setup(dir, { env: [], resources: [APP] })
    const { lines } = await screen({ deleteRegistry: true, registryName: 'oldreg' })
    expect(lines).toContain(`使っていたレジストリの記録が無いため、レジストリは削除していません。コントロールパネルで確認し、不要なら削除してください。残っていると月額${REGISTRY_MONTHLY_YEN}円が続きます。`)
    expect(lines.join('\n')).not.toMatch(/🗑|再度/)
  })
})

describe('A1-37 レジストリの削除が断られた回（消えなかったと分かっている）も、月額を言う', () => {
  it('★★★ 画面の行: 月額は定数から。原文（HTTP の番号）は詳細。月額はこの1行にだけ出る（wantDelete の回なので、ほかの警告は出ない）', async () => {
    setup(dir, { env: [], resources: [APP], meta: { registryName: 'myreg' } })
    h.registryRows = [REGISTRY_ROW]
    h.fail['deleteContainerRegistry reg-1'] = 'http500'
    const { reply, lines } = await screen({ deleteRegistry: true, registryName: 'myreg' })
    expect(reply.executed).toContain(`※ レジストリ『myreg』を削除できませんでした。残っていると月額${REGISTRY_MONTHLY_YEN}円が続くため、コントロールパネルで削除してください。\n詳細: HTTP 500`)
    expect(lines).toEqual([
      '破棄しました', APP_LINE,
      `レジストリ『myreg』を削除できませんでした。残っていると月額${REGISTRY_MONTHLY_YEN}円が続くため、コントロールパネルで削除してください。`, '詳細を表示',
    ])
    expect(lines.join('\n').split('月額').length - 1).toBe(1)
    expect(stateMeta(dir), '消せていないので、記録に名前を残す').toMatchObject({ registryName: 'myreg' })
  })

  it('★★ 隣の2つの ※（確認できなかった・記録が無い）と同じく、3つとも月額を言う', async () => {
    const outs: string[][] = []
    for (const fail of ['deleteContainerRegistry reg-1', 'listContainerRegistries']) {
      resetHarness(); setup(dir, { env: [], resources: [APP], meta: { registryName: 'myreg' } })
      h.registryRows = [REGISTRY_ROW]; h.fail[fail] = 'http500'
      outs.push((await screen({ deleteRegistry: true, registryName: 'myreg' })).lines)
    }
    for (const lines of outs) expect(lines.join('\n')).toContain(`月額${REGISTRY_MONTHLY_YEN}円`)
  })

  it('★★ 金額は REGISTRY_MONTHLY_YEN から取る（直書きに戻すと落ちる）', () => {
    expect(registryDeleteFailedNote('r', { registryYen: 999 })).toBe('レジストリ『r』を削除できませんでした。残っていると月額999円が続くため、コントロールパネルで削除してください。')
    expect(registryDeleteFailedNote('r')).toContain(`月額${REGISTRY_MONTHLY_YEN}円`)
  })
})

describe('A1-10・A1-11 保存場所で止まった回: 同じ案内を続けて2回出さない。main はボタンの名前を言わない', () => {
  const STOPPED = '破棄できませんでした'
  const WHY = `保存場所『${A}』の中身を確認できないため、削除していません。`

  it('★★★ 記録を保存できた回: 本文は、起きたこと → 「再度破棄してください。」の2行', async () => {
    setup(dir, { env: [A], resources: [APP, bucketRef(A)], meta: { registryName: 'myreg' } })
    h.fail[`listAllKeys ${A}`] = 'throw'
    const { reply, lines } = await screen(KEEP)
    expect(reply.ok).toBe(false)
    expect(lines.slice(0, 3)).toEqual([STOPPED, APP_LINE, `${WHY}\n再度破棄してください。`])
    expect(reply.message).not.toContain('🗑')
  })

  it('★★★ 記録の保存にも失敗した回: 足すのは「記録を保存できませんでした。」だけ。「再度破棄してください。」は1回', async () => {
    if (isRoot) return // root は書けてしまう
    setup(dir, { env: [A], resources: [APP, bucketRef(A)], meta: { registryName: 'myreg' } })
    h.fail[`listAllKeys ${A}`] = 'throw'
    const state = path.join(dir, '.sakura-cloud', 'state.json')
    fs.chmodSync(state, 0o444); fs.chmodSync(path.dirname(state), 0o555)
    try {
      const { reply, lines } = await screen(KEEP)
      expect(reply.ok).toBe(false)
      expect(lines.slice(0, 3)).toEqual([STOPPED, APP_LINE, `${WHY}\n再度破棄してください。\n記録を保存できませんでした。`])
      expect(reply.message.split('再度破棄してください。').length - 1).toBe(1)
    } finally { fs.chmodSync(path.dirname(state), 0o755); fs.chmodSync(state, 0o644) }
  })

  it('★★ 保存場所の段まで済み、記録の保存だけに失敗した回は、案内まで言う（ほかに言う行が無い）', async () => {
    if (isRoot) return
    setup(dir, { env: [], resources: [APP], meta: { registryName: 'myreg' } })
    const state = path.join(dir, '.sakura-cloud', 'state.json')
    fs.chmodSync(state, 0o444); fs.chmodSync(path.dirname(state), 0o555)
    try {
      const { reply } = await screen(KEEP)
      expect(reply).toMatchObject({ ok: false, message: '記録を保存できませんでした。再度破棄してください。' })
    } finally { fs.chmodSync(path.dirname(state), 0o755); fs.chmodSync(state, 0o644) }
  })
})

describe('A1-25 鍵を無効にできなかった行: 起きたこと → 次の操作。原文は詳細へ', () => {
  it('★★★ 保存場所0件・記録の鍵だけの無効化に失敗: 「: 原因」でつなげず、この画面を開き直せとも言わない', async () => {
    setup(dir, { env: [], resources: [APP], meta: { storagePermissionId: 'perm-1', registryName: 'myreg' } as any })
    h.registryRows = [REGISTRY_ROW]
    h.fail['deletePermission perm-1'] = 'throw'
    const { lines } = await screen({ deleteRegistry: true, registryName: 'myreg' })
    expect(lines).toContain('アクセスキーを無効にできませんでした。コントロールパネルのオブジェクトストレージで、パーミッション「koto-myapp」を削除してください。')
    expect(lines).toContain('詳細を表示')
    expect(lines.join('\n')).not.toMatch(/テスト用の失敗|この画面を開き直して/)
    expect(stateMeta(dir)).toMatchObject({ storagePermissionId: 'perm-1' }) // 鍵の記録を残す判断は変わらない
  })

  it('★★ 保存場所2件を消した回: 行は保存場所ごとに1つ、鍵の行は最後に1つ', async () => {
    setup(dir, { env: [A, B], resources: [APP, bucketRef(A), bucketRef(B)], meta: { storagePermissionId: 'perm-1', registryName: 'myreg' } as any })
    h.registryRows = [REGISTRY_ROW]
    h.fail['deletePermission perm-1'] = 'throw'
    const { lines } = await screen({ deleteRegistry: true, registryName: 'myreg' })
    expect(lines.filter(l => l.includes('のデータを削除しました'))).toEqual([ALL_GONE(A), ALL_GONE(B)])
    expect(lines.filter(l => l.startsWith('アクセスキーを無効にできませんでした'))).toHaveLength(1)
  })
})
