import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { screenLines } from './teardownScreenLines'

// ── 破棄・削除の画面の「組み立て」（どの回に、何が、どの順で出るか）の固定。0.6.41 の検分の指摘 A1-1〜A1-3・A1-20〜A1-24・A1-32・A1-47・A1-49 ──────────
// 文を1つずつではなく、画面に出る行を全部並べて突き合わせる。専有型は本物の teardownFlow を偽の API サーバに流し、
// プロジェクトの削除は本物の trashProjectFs（実フォルダ）→ 本物の moveProjectToTrash → 本物の結果の欄（ProjectDeleteResults）まで通す。
// 期待の文は書き下す。共用型の破棄（A1-10〜A1-12・A1-25・A1-36・A1-37）は tests/teardownScreenAssemblyShared.test.ts。

vi.mock('../src/renderer/components/StorageNotice', () => ({ default: () => null }))
vi.mock('../src/renderer/components/SecurityCheckSection', () => ({ default: () => null }))
vi.mock('../src/renderer/components/UnusedFilesSection', () => ({ default: () => null }))
vi.mock('../src/renderer/components/AppRunPanel', () => ({ default: () => null }))
vi.mock('../src/renderer/components/HanamiiPanel', () => ({ default: () => null }))
vi.mock('../src/renderer/components/VercelPanel', () => ({ default: () => null }))
vi.mock('../src/renderer/components/VpsPanel', () => ({ default: () => null }))
vi.mock('../src/renderer/components/AppRunDedicatedPanel', () => ({ default: () => null }))
vi.mock('../src/renderer/publishRootRenderer', () => ({ resolvePublishRoot: async () => '' }))

import * as ops from '../src/main/projectOps'
import { teardownFlow } from '../src/main/cloud/apprunDedicatedApply'
import { writeApprunDedicatedRecordFs } from '../src/main/publishMetaFs'
import { runTeardownShell, type TeardownShellSpec } from '../src/main/cloud/teardownShell'
import { trashProjectFs, FS_TRASH_MESSAGES, TRASH_FAILED_SENTENCE } from '../src/main/ipc/fsTrash'
import { publishedRecordsFs } from '../src/main/ipc/fs'
import { OpFinishedCard } from '../src/renderer/components/PublishModal'
import TeardownResultView, { type TeardownResultLook } from '../src/renderer/components/teardown/TeardownResultView'
import ProjectDeleteResults from '../src/renderer/components/teardown/ProjectDeleteResults'
import { moveProjectToTrash, trashFailureText } from '../src/renderer/teardown/projectDelete'
import { runTeardownFlow } from '../src/renderer/teardown/flow'
import { dedicatedTeardownSpec, DEDICATED_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/dedicated'
import { SHARED_TEARDOWN_WORDS, sharedTeardownSpec } from '../src/renderer/teardown/targets/shared'
import { hanamiiTeardownSpec } from '../src/renderer/teardown/targets/hanamii'
import { joinFailureDetail, splitFailureDetail } from '../src/shared/failureDetail'
import { HANAMII_ACCEPTED_MARK_FAILED_LINE, HANAMII_DELETION_REVIEW_WARNING } from '../src/shared/hanamiiDeletionText'
import { storageMarksUnreadableText, storageSettingsCallFailedText, storageSettingsUnreadableText } from '../src/shared/teardownSupport'
import { hanamiiMarkLeftText, hanamiiMarksUnreadableText } from '../src/main/ipc/hanamiiStorageMarks'
import type { TeardownResumedNote } from '../src/renderer/teardown/watch'

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el)
const count = (s: string, part: string) => s.split(part).length - 1
let tmp = ''
beforeEach(() => { ops.resetProjectOpsForTests(); tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'koto-assembly-'))) })
afterEach(() => { ops.resetProjectOpsForTests(); fs.rmSync(tmp, { recursive: true, force: true }) })

describe('A1-20 確認の材料を読めなかった回: 同じことを2回言わず、何もしていないと言い、原因は詳細へ', () => {
  const NONE = { confirm: 0, invoke: 0, auth: 0, activity: 0 }
  const run = async (spec: any, why: unknown) => {
    const n = { ...NONE }
    const out: any = await runTeardownFlow('/tmp/p', spec, {
      loadFacts: async () => { throw why },
      confirm: async () => { n.confirm++; return true },
      confirmWithChoices: async () => { n.confirm++; return { confirmed: true, choices: {} } },
      loadAuth: async () => { n.auth++; return {} },
      invoke: async () => { n.invoke++; return { ok: true } },
      beginActivity: () => { n.activity++; return () => {} },
      keyMissingMessage: 'キーがありません',
    } as any)
    return { out, n }
  }
  it.each([
    ['共用型', sharedTeardownSpec, new Error('env.json がありません'), '破棄するものの記録を読めませんでした。何も破棄していません。', 'env.json がありません'],
    ['HANAMII', hanamiiTeardownSpec, new Error('公開の記録を読めませんでした'), '破棄するものの記録を読めませんでした。何も破棄していません。', '公開の記録を読めませんでした'],
    ['専有型', dedicatedTeardownSpec, new Error('state の形が違います'), '削除するものの記録を読めませんでした。何も削除していません。', 'state の形が違います'],
    ['共用型（原因が本文と同じことしか言わない）', sharedTeardownSpec, new Error('破棄するものの記録を読めませんでした'), '破棄するものの記録を読めませんでした。何も破棄していません。', ''],
  ])('★★★ %s: 確認・キー・実行・活動レジストリは0。本文は1文ずつ、原因は詳細だけ', async (_n, spec, why, text, detail) => {
    const { out, n } = await run(spec, why)
    expect(n, '確認の前に、要求もキーの読み出しも出ない').toEqual(NONE)
    expect(out.cancelled).toBe(false)
    expect(out.result.ok).toBe(false)
    expect(splitFailureDetail(out.result.message)).toEqual({ text, detail })
    expect(count(out.result.message, '記録を読めませんでした。')).toBe(1)
  })
})

describe('A1-21 フォルダをゴミ箱へ移せなかった回: 「削除できませんでした: 削除できません」と2回言わない', () => {
  const project = (files: Record<string, string> = {}) => {
    const dir = path.join(tmp, 'SAKURAIDE', 'p'); fs.mkdirSync(dir, { recursive: true })
    for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), body)
    return dir
  }
  /** 本物の main（trashProjectFs）→ 画面の trash 口（ProjectDeleteDialog と同じ変換）→ 本物の moveProjectToTrash → 本物の結果の欄。 */
  const screen = async (dir: string, trashItem: (p: string) => Promise<void> = async () => {}, skipped: any = []) => {
    const run: any = await moveProjectToTrash(dir, [], {
      runningOp: async () => null,
      exists: async () => true,
      trash: async p => {
        const r: any = await trashProjectFs(p, { confirmed: true, skippedForTwins: skipped }, { home: tmp, trashItem })
        if (r.ok !== true) throw new Error(r.message)
      },
    }, [])
    expect(run.phase).toBe('trashFailed')
    expect(fs.existsSync(dir), 'フォルダは残る').toBe(true)
    return screenLines(html(createElement(ProjectDeleteResults, { run, showBlockNote: true })))
  }

  it('★★★ macOS が断った回: 画面は、移せなかったことと次の操作の1文＋詳細（原文）', async () => {
    const lines = await screen(project(), async () => { throw new Error('ファイル“p”をゴミ箱に入れることができませんでした。') })
    expect(lines).toEqual([TRASH_FAILED_SENTENCE, '詳細を表示', 'コピー'])
  })
  it.each([
    ['公開の記録が壊れている', { '.sakuraide.json': '{ 壊れた' }, [], FS_TRASH_MESSAGES.metaUnreadable, '公開の記録（.sakuraide.json）を読めないため、削除できません。記録を修正し、再度削除してください。'],
    ['専有型のリソースが残っている', { '.sakuraide.json': JSON.stringify({ publish: { apprunDedicated: { clusterID: 'c1' } } }) }, [], FS_TRASH_MESSAGES.dedicated, '専有型のリソースが残っているため、削除していません。'],
    ['指定の形が違う', {}, 'x', FS_TRASH_MESSAGES.skippedInvalid, '削除の指定が正しくないため、削除していません。'],
  ] as const)('★★★ %s: main の文だけが、そのまま1回出る', async (_n, files, skipped, constant, text) => {
    const lines = await screen(project(files as Record<string, string>), undefined, skipped)
    expect(lines).toEqual([text, 'コピー'])
    expect(constant).toBe(text)
    expect(count(lines[0], '削除でき') + count(lines[0], '削除していません')).toBe(1)
  })
  it('★★★ 英語の原文しか無い失敗は、日本語の1文を出し、原文は詳細に残す（前置きを外したぶんを失わない）', () => {
    expect(splitFailureDetail(trashFailureText(new Error("Error invoking remote method 'fs:trashProject': Error: boom")))).toEqual({ text: '削除できませんでした。', detail: 'boom' })
  })
})

describe('A1-22・A1-23 開き直しの知らせ（結果欄の上）: 「詳細: 」を本文に出さない。改行を潰さない', () => {
  const note = (over: Partial<TeardownResumedNote>): TeardownResumedNote => ({ startedAt: 1, call: 'failed', headline: '見出し', message: '', warnings: [], ...over }) as TeardownResumedNote
  const render = (notes: TeardownResumedNote[], look: TeardownResultLook) => html(createElement(TeardownResultView, {
    view: null, notes, words: DEDICATED_TEARDOWN_WORDS, retryHint: 'x', serviceConsoleUrl: '', storageConsoleUrl: '', look,
  }))
  const OLD = note({ message: '保存場所『A』を削除できませんでした。\n再度破棄してください。\n詳細: EIO raw-1' })
  const LATEST = note({ startedAt: 2, call: 'done', headline: '最新の見出し', warnings: ['⚠️ 公開の記録を削除できませんでした。\n詳細: EACCES raw-2'] })

  it.each(['box', 'band'] as const)('★★★ %s: 画面の行の並び。原文は閉じた詳細に残り、本文には出ない', look => {
    const out = render([OLD, LATEST], look)
    expect(screenLines(out)).toEqual([
      '見出し',
      '失敗しました。保存場所『A』を削除できませんでした。\n再度破棄してください。', '詳細を表示',
      '最新の見出し',
      '公開の記録を削除できませんでした。', '詳細を表示',
    ])
    expect(out).toContain('詳細: EIO raw-1') // 捨てない（閉じているだけ）
    expect(out).toContain('詳細: EACCES raw-2')
  })
  it.each(['box', 'band'] as const)('★★ %s: 一言の段落は改行を保つ（whitespace-pre-wrap）。4つの色の調子すべて', look => {
    for (const call of ['done', 'inProgress', 'failed', 'stoppedByQuit'] as const) {
      const out = render([note({ call, message: 'あ\nい' }), LATEST], look)
      expect(out, `${look}・${call}`).toMatch(/<p class="[^"]*whitespace-pre-wrap[^"]*">[^<]*あ\nい<\/p>/)
    }
  })
})

describe('A1-24 専有型が待ち切れずに止まった回: 「削除中です」「しばらくして再度」を言い直さない（本物の teardownFlow）', () => {
  let server: http.Server | null = null
  afterEach(() => { server?.close(); server = null })
  async function stopped(): Promise<any> {
    const dir = path.join(tmp, 'ws', 'p'); fs.mkdirSync(dir, { recursive: true })
    writeApprunDedicatedRecordFs(dir, { clusterID: 'c1', asgID: 'a1', loadBalancerID: 'l1' })
    const base = await new Promise<string>(resolve => {
      server = http.createServer((req, res) => {
        if (req.method === 'DELETE') { res.writeHead(204); res.end(); return }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ loadBalancers: [{ loadBalancerID: 'l1', name: 'myapp', deleting: true, created: 1, serviceClassPath: 'x' }] }))
      })
      server.listen(0, () => resolve(`http://127.0.0.1:${(server!.address() as any).port}/`))
    })
    return teardownFlow({ token: 't', secret: 's' } as any, dir, { confirmed: true, sleep: async () => {}, intervalMs: 1000, timeoutMs: 3000 }, base)
  }

  it.each([['手順6', '「すべて削除する」'], ['📡', '「🗑 削除」']])('★★★ %s の結果欄: 見出し → 何を削除中か → 再度の案内 → 残りの一覧。案内は1回だけ', async (_n, retryHint) => {
    const r = await stopped()
    expect(r).toMatchObject({ ok: false, message: 'ロードバランサを削除中です。', inProgress: { loadBalancerID: 'l1' } })
    const lines = screenLines(html(createElement(TeardownResultView, {
      view: dedicatedTeardownSpec.toView(r), notes: [], words: DEDICATED_TEARDOWN_WORDS, retryHint, serviceConsoleUrl: '', storageConsoleUrl: '',
    })))
    expect(lines).toEqual(['削除中です', 'ロードバランサを削除中です。', 'コピー', `しばらくして再度${retryHint}を押してください。`, 'ロードバランサ『l1』'])
  })

  it('★★★ 【公開】の上のカード: 本文は何を削除中か、再度の案内は警告が1回だけ', async () => {
    const r = await stopped()
    ops.beginOp('/tmp/koto-assembly', '削除', { target: 'sakura-apprun-dedicated', handler: 'apprunDedicated:teardown' })
    ops.finishOp('/tmp/koto-assembly', { value: r })
    const rec = JSON.parse(JSON.stringify(ops.getOps('/tmp/koto-assembly').last!))
    const t = screenLines(html(createElement(OpFinishedCard, { rec }))).join('\n')
    expect(t).toContain('ロードバランサを削除中です。')
    expect(t).toContain('削除の途中で、待ち切れずに止まりました。しばらくして再度削除してください。続きから進みます。')
    expect(count(t, 'しばらくして')).toBe(1)
  })
})

describe('A1-1〜A1-3・A1-32 HANAMII の結果: 何を削除していないか・確認したあと何をすれば続くか・今回は続かないことを言い、無いボタンの名前を言わない', () => {
  const render = (raw: Record<string, unknown>) => screenLines(html(createElement(TeardownResultView, {
    view: hanamiiTeardownSpec.toView(raw as any), notes: [], words: hanamiiTeardownSpec.words, retryHint: '「🗑 破棄」', serviceConsoleUrl: '', storageConsoleUrl: '',
  })))
  it('★★★ 確認が要ると答えた回で、受け付けの印も書けなかった: 「開き直すと続きます」のすぐ下で「ただし今回は」と受ける。ボタンの名前は言わない', () => {
    const lines = render({ ok: false, deletionAccepted: true, deletionReview: true, message: HANAMII_DELETION_REVIEW_WARNING, executed: [joinFailureDetail(HANAMII_ACCEPTED_MARK_FAILED_LINE, 'EACCES')] })
    expect(lines).toEqual([
      '破棄の途中です',
      'HANAMII が削除の確認を求めているため、保存場所と記録は残っています。管理画面で確認し、Koto を開き直すと続きます。', 'コピー',
      'ただし今回は、自動では続きません。しばらくして再度破棄してください。', '詳細を表示',
    ])
    expect(HANAMII_ACCEPTED_MARK_FAILED_LINE.startsWith('⚠️ '), '警告へ移るデータの印').toBe(true)
    expect(lines.join('')).not.toContain('🗑')
  })
  it('★★★ 保存場所の設定を読めなかった回（名前も分からない）: 削除していないのは保存場所だと言う（消えたプロジェクトまで残っていると読ませない）。原因は詳細', () => {
    const lines = render({ ok: false, appDeleted: true, executed: [], message: storageSettingsUnreadableText('JSON を読めません') })
    expect(lines.slice(0, 2)).toEqual(['破棄できませんでした', '保存場所の設定を読めないため、保存場所は削除していません。残っていると月額が続くため、コントロールパネルで確認してください。'])
    expect(splitFailureDetail(storageSettingsCallFailedText('x', ['A'])).text).toBe('保存場所の設定を確認できなかったため、保存場所『A』は削除していません。残っていると月額が続くため、コントロールパネルで確認してください。')
  })
  it('★★ 前回残した保存場所の案内は HANAMII の言葉（破棄）で言い、削除を無条件に勧めない。専有型は「削除」のまま', () => {
    expect(hanamiiMarkLeftText(['A'])).toBe('前回の破棄で残った保存場所『A』は設定（.sakura-cloud/env.json）に無いため、Koto から削除できません。残っていると月額が続きます。コントロールパネルで確認してください。')
    expect(hanamiiMarksUnreadableText()).toContain('前回の破棄で残った保存場所の記録を読めないため、保存場所は削除していません。')
    expect(storageMarksUnreadableText(['A'])).toContain('前回の削除で残った保存場所『A』の記録を読めないため、保存場所は削除していません。')
  })
})

describe('A1-49 公開の記録を消せなかった行: 理由が無い回は、開いても何も分からない「詳細を表示」を出さない', () => {
  const LINE = '公開の記録を削除できませんでした。📡 公開したもの一覧の「一覧から削除」で記録を消去してください。'
  const run = async (forget: unknown) => {
    const dir = path.join(tmp, 'ws', 'q'); fs.mkdirSync(dir, { recursive: true })
    const spec: TeardownShellSpec<any, any> = {
      target: 'sakura-apprun', handler: 'cloud:teardown', parseAuth: a => a, authMissingMessage: 'x', secretsOf: () => [], twinsOf: () => [],
      run: async () => ({ ok: true, appDeleted: true, executed: ['AppRunアプリ『p』を削除'] }),
      shouldForgetRecord: () => true, forgetRecord: () => forget as any, refused: message => ({ ok: false, message }),
    }
    const r = await runTeardownShell(spec, { projectDir: dir, auth: {}, opts: { confirmed: true } })
    return screenLines(html(createElement(TeardownResultView, { view: sharedTeardownSpec.toView(r), notes: [], words: SHARED_TEARDOWN_WORDS, retryHint: 'x', serviceConsoleUrl: '', storageConsoleUrl: '' })))
  }
  it.each([['message が無い', { ok: false }], ['message が空', { ok: false, message: '' }], ['形が違う', undefined]])('★★★ %s', async (_n, forget) => {
    expect(await run(forget)).toEqual(['破棄しました', 'AppRunアプリ『p』を削除', LINE])
  })
  it('★★ 理由がある回は、詳細に残す（対になる回）', async () => {
    expect(await run({ ok: false, message: 'EACCES' })).toEqual(['破棄しました', 'AppRunアプリ『p』を削除', LINE, '詳細を表示'])
  })
})

describe('A1-47 公開の記録を読み込めない回: 何が起きたかの日本語があり、原文は詳細に残る', () => {
  it('★★★ 一覧を読めない場所（フォルダでない）: 英語の原文だけにしない', () => {
    const file = path.join(tmp, 'file'); fs.writeFileSync(file, 'x')
    const r = publishedRecordsFs(file)
    expect(r.ok).toBe(false)
    const { text, detail } = splitFailureDetail(r.message ?? '')
    expect(text).toBe('公開の記録を読み込めませんでした。')
    expect(detail).toContain('ENOTDIR')
  })
})
