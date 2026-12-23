// P-235: main の失敗の数（turnRunner.ts の mainCompactFailures）が、会話ごと・鍵ごとに分かれていること（掟11）。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as os from 'os'

const handlers = vi.hoisted(() => new Map<string, (...args: any[]) => any>())
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: any[]) => any) => { handlers.set(channel, fn) } },
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd(), getVersion: () => '0.0.0-test', on: () => {} },
  BrowserWindow: class {},
  safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.from(''), decryptString: () => '' },
  shell: { openExternal: async () => {}, openPath: async () => '' },
  dialog: {},
}))

import * as fs from 'fs'
import * as path from 'path'
import OpenAI from 'openai'
import { mainCompactFailures, resetCompactFailuresForTest, resetCompactWarnedForTest } from '../src/main/chat/turnRunner'
import { registerChatStoreHandlers } from '../src/main/ipc/chatStore'
import { resetConversations, dropConversation } from '../src/main/chat/convStore'
import { compactFailureKey, COMPACT_FAILURE_LIMIT, runEngineTurn } from '../src/shared/chatTurn'
import { splitFailureDetail } from '../src/shared/failureDetail'
import { buildMainPorts } from '../src/main/chat/turnRunner'
import { createAskBridge } from '../src/main/chat/askBridge'

describe('main の自動まとめの失敗の数', () => {
  beforeEach(() => resetCompactFailuresForTest())

  it('同じ鍵で3回失敗すると blocked になる（2回まではならない）', async () => {
    const k = compactFailureKey('/projA', 'modelA', 0)
    for (let i = 0; i < COMPACT_FAILURE_LIMIT - 1; i++) { await mainCompactFailures.failed(k); expect(await mainCompactFailures.blocked(k)).toBe(false) }
    await mainCompactFailures.failed(k)
    expect(await mainCompactFailures.blocked(k)).toBe(true)
  })

  it('別の会話・別のモデル・別の plan.from の失敗では止まらない', async () => {
    const a = compactFailureKey('/projA', 'modelA', 0)
    for (let i = 0; i < 3; i++) await mainCompactFailures.failed(a)
    expect(await mainCompactFailures.blocked(a)).toBe(true)
    expect(await mainCompactFailures.blocked(compactFailureKey('/projB', 'modelA', 0))).toBe(false)
    expect(await mainCompactFailures.blocked(compactFailureKey('/projA', 'modelB', 0))).toBe(false)
    expect(await mainCompactFailures.blocked(compactFailureKey('/projA', 'modelA', 8))).toBe(false)
    expect(await mainCompactFailures.blocked(compactFailureKey(null, 'modelA', 0))).toBe(false)
  })

  it('convDir が無い回は @chat-app の鍵になる', () => {
    expect(JSON.parse(compactFailureKey(null, 'm', 3))).toEqual(['@chat-app', 'm', 3])
  })

  it('リセットで数え直しになる', async () => {
    const k = compactFailureKey('/p', 'm', 0)
    for (let i = 0; i < 3; i++) await mainCompactFailures.failed(k)
    resetCompactFailuresForTest()
    expect(await mainCompactFailures.blocked(k)).toBe(false)
  })
})

// 本番の道（buildMainPorts → runEngineTurn → compactIfNeeded）。失敗の数・compactWarnOnce・h は本物のまま、
// 入出力の口（chatOnce・chatStream・getHistory・usage など）だけを偽に替える。
describe('本物の buildMainPorts と runEngineTurn（P-235 の配線）', () => {
  let tmp = ''
  beforeEach(() => {
    resetCompactFailuresForTest(); resetCompactWarnedForTest(); resetConversations()
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-compact-'))
    registerChatStoreHandlers({ getMainWindow: () => null } as never)
  })
  afterEach(() => { resetConversations(); fs.rmSync(tmp, { recursive: true, force: true }) })
  const big = 'あ'.repeat(400)
  const history = Array.from({ length: 25 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: big })) as any[]
  const wc = { isDestroyed: () => true, send: () => {} } as any

  function spec(convDir: string, toolsProjectDir: string | null, model = 'modelA') {
    return {
      rawText: 'こんにちは', images: [], assetBlock: '', apiKey: 'key-1', model, models: [{ id: 'modelA' }, { id: 'modelB' }],
      maxRounds: 5, toolsProjectDir, convDir, errorPrefix: '', twoStageVision: false, routedModel: null, hasRag: false,
      turnOpts: {}, snapshotId: 's', snapshotLabel: 'x',
    } as any
  }

  type Thrown = () => unknown
  const down: Thrown = () => new Error('network down')
  async function run(convDir: string, toolsProjectDir: string | null, model = 'modelA', thrown: Thrown = down, returned?: unknown, over: { apiKey?: string; usageCheck?: () => unknown } = {}) {
    const sp = { ...spec(convDir, toolsProjectDir, model), ...(over.apiKey !== undefined ? { apiKey: over.apiKey } : {}) }
    const entry = { bridge: createAskBridge(() => {}), abort: null, stopRequested: false, written: { request: false, failure: false } } as any
    const real = buildMainPorts('t', wc, { turnId: 't', spec: sp, caps: {} } as any, entry)
    let once = 0, stream = 0
    const emitted: any[] = []
    const ports = {
      ...real,
      emit: (ev: any) => { emitted.push(ev) },
      chatOnce: async () => { once++; if (returned !== undefined) return returned; throw thrown() },
      chatStream: async (_r: any, onDelta: (d: string) => void, onAbortReady: (f: () => void) => void) => { stream++; onAbortReady(() => {}); onDelta('本文'); return { usage: null, aborted: false, toolCalls: null, reasoningText: null } },
      getHistory: () => history,
      buildSystemPrompt: () => 'システム',
      getSearchConfig: async () => null,
      fetchPagesBlock: async () => '',
      autoSearchBlock: async () => '',
      usage: { check: over.usageCheck ?? (() => ({ allowed: true })), record: () => {}, estimate: (t: string) => Math.ceil(t.length) },
      toolSupport: { shouldSendTools: () => true, isKnownToolCapable: () => false, record: () => {} },
      vision: { shouldTryDirect: () => true, record: () => {}, defaultModel: () => 'v' },
    } as any
    await runEngineTurn(sp, ports)
    const warnings = emitted.filter(ev => ev.kind === 'append' && ev.msg?.toolNote && String(ev.msg.content).includes('古いやり取りの一部はAIへ送れていません')).length
    const warningTexts = emitted.filter(ev => ev.kind === 'append' && ev.msg?.toolNote).map(ev => String(ev.msg.content))
    return { once, stream, warnings, warningTexts }
  }

  it('同じ会話・モデルで3回失敗すると、4回目はまとめの依頼が0回で、送信は進む', async () => {
    for (let i = 0; i < 3; i++) expect((await run('/c1', '/c1')).once).toBe(1)
    const r = await run('/c1', '/c1')
    expect(r.once).toBe(0)
    expect(r.stream).toBe(1)
  })

  it('toolsProjectDir が null の別々の会話（チャットモード）は、互いの失敗で止まらない', async () => {
    for (let i = 0; i < 3; i++) await run('/chatA', null)
    expect((await run('/chatA', null)).once).toBe(0)
    expect((await run('/chatB', null)).once).toBe(1)
  })

  it('別のモデルでは、また依頼する', async () => {
    for (let i = 0; i < 3; i++) await run('/c1', '/c1')
    expect((await run('/c1', '/c1', 'modelB')).once).toBe(1)
  })

  // ── P-235b ────────────────────────────────────────────────────────────────
  const enotfound = () => new OpenAI.APIConnectionError({ cause: new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND api.example'), { code: 'ENOTFOUND' }) }) })
  // 本番の Electron main の openai 4.104.0（node-fetch の shim）が投げる形: APIConnectionError → FetchError{code}
  const fetchError = (code: string) => new OpenAI.APIConnectionError({ cause: Object.assign(new Error(`request to http://x/v1/chat/completions failed, reason: ${code}`), { name: 'FetchError', type: 'system', code }) })
  const econnreset = () => new OpenAI.APIConnectionError({ cause: new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) }) })
  const clearOps = (dir: string) => handlers.get('chat:ops')!(null, dir, [{ kind: 'replaceAll', messages: [] }])
  const dirs = () => ({ a: fs.mkdirSync(path.join(tmp, 'a'), { recursive: true }) && path.join(tmp, 'a'), b: fs.mkdirSync(path.join(tmp, 'b'), { recursive: true }) && path.join(tmp, 'b') })

  it('名前が引けない失敗（APIConnectionError の cause に ENOTFOUND）は数えない: 3回続けても4回目の送信でまとめの依頼が出る', async () => {
    const { a } = dirs()
    for (let i = 0; i < 3; i++) expect((await run(a, a, 'modelA', enotfound)).once).toBe(1)
    const r = await run(a, a, 'modelA', enotfound)
    expect(r.once).toBe(1)
    expect(r.stream).toBe(1)
  })

  it('本番の形（FetchError の code）でも、ENOTFOUND・ECONNREFUSED は数えず、ECONNRESET は数える', async () => {
    const { a, b } = dirs()
    for (const code of ['ENOTFOUND', 'ECONNREFUSED']) for (let i = 0; i < 4; i++) expect((await run(a, a, 'modelA', () => fetchError(code))).once).toBe(1)
    for (let i = 0; i < 3; i++) await run(b, b, 'modelA', () => fetchError('ECONNRESET'))
    expect((await run(b, b, 'modelA', () => fetchError('ECONNRESET'))).once).toBe(0)
  })

  it('SDK の再試行で1回目が届いたかもしれない失敗（mayHaveReached）は、最後が ENOTFOUND でも数える', async () => {
    const { a } = dirs()
    const reached = () => Object.assign(enotfound(), { mayHaveReached: true })
    for (let i = 0; i < 3; i++) await run(a, a, 'modelA', reached)
    expect((await run(a, a, 'modelA', reached)).once).toBe(0)
  })

  it('切断（ECONNRESET・届いたか分からない）は数える: 3回続けると4回目は依頼しない', async () => {
    const { a } = dirs()
    for (let i = 0; i < 3; i++) expect((await run(a, a, 'modelA', econnreset)).once).toBe(1)
    expect((await run(a, a, 'modelA', econnreset)).once).toBe(0)
  })

  it('3回失敗して止まったあと、本物の main の口で空の replaceAll を当てると、次の送信で依頼が出て、警告もまた1度出る', async () => {
    const { a } = dirs()
    const first = await run(a, a)
    expect(first.warnings).toBe(1)
    expect((await run(a, a)).warnings).toBe(0) // 警告は1度だけ
    await run(a, a)
    expect((await run(a, a)).once).toBe(0) // 止まっている
    expect((await clearOps(a)).ok).toBe(true)
    const again = await run(a, a)
    expect(again.once).toBe(1)
    expect(again.warnings).toBe(1)
    // 数え直し: 3回目まで依頼し、4回目で止まる
    expect((await run(a, a)).once).toBe(1)
    expect((await run(a, a)).once).toBe(1)
    expect((await run(a, a)).once).toBe(0)
  })

  it('別の会話を空にしても、止まっている会話は止まったまま（数も警告の印も残る）', async () => {
    const { a, b } = dirs()
    for (let i = 0; i < 3; i++) await run(a, a)
    for (let i = 0; i < 3; i++) await run(b, b)
    await clearOps(b)
    const ra = await run(a, a)
    expect(ra.once).toBe(0)
    expect(ra.warnings).toBe(0)
    expect((await run(b, b)).once).toBe(1)
  })

  it('別の会話を空にしても、警告の印は残る（警告が出たあと・まだ止まっていない a で確かめる）', async () => {
    const { a, b } = dirs()
    expect((await run(a, a)).warnings).toBe(1)
    await run(b, b)
    await clearOps(b)
    const ra = await run(a, a)
    expect(ra.once).toBe(1) // まだ止まっていない（2回目）
    expect(ra.warnings).toBe(0) // 印が残っている
  })

  it('中身つきの replaceAll では数え直さない', async () => {
    const { a } = dirs()
    for (let i = 0; i < 3; i++) await run(a, a)
    await handlers.get('chat:ops')!(null, a, [{ kind: 'replaceAll', messages: [{ role: 'assistant', content: 'こんにちは' }] }])
    expect((await run(a, a)).once).toBe(0)
  })

  it('パスに | を含む会話でも、別の会話の数を取り違えない（鍵は JSON）', async () => {
    const x = path.join(tmp, 'x|m|0'); fs.mkdirSync(x)
    const y = path.join(tmp, 'x'); fs.mkdirSync(y)
    for (let i = 0; i < 3; i++) await run(x, x)
    for (let i = 0; i < 3; i++) await run(y, y)
    await clearOps(y)
    expect((await run(x, x)).once).toBe(0)
    expect((await run(y, y)).once).toBe(1)
  })

  // ── P-239: 自動のまとめの警告の文にも「再度送信」が出ない ─────────────────────
  it('警告の文（429・使えないモデル）に「再度送信」が出ない・次の操作は【🗂 まとめる】', async () => {
    const { a, b } = dirs()
    const r429 = await run(a, a, 'modelA', () => Object.assign(new Error('429 Too Many Requests'), { status: 429 }))
    expect(r429.warningTexts).toHaveLength(1)
    expect(r429.warningTexts[0]).toContain('混み合っていて、まとめを作れませんでした。')
    expect(r429.warningTexts[0]).not.toContain('再度送信')
    expect(r429.warningTexts[0]).toContain('【🗂 まとめる】を押してください。')
    const rModel = await run(b, b, 'modelA', () => Object.assign(new Error('400 This model is not available'), { status: 400 }))
    expect(rModel.warningTexts[0]).toContain('選んだモデルは使えませんでした。モデルを選び直してください。')
    expect(rModel.warningTexts[0]).not.toContain('再度送信')
  })

  // ── 0.6.46: 自動のまとめの警告の本文は、どの失敗でも同じ固定の文。理由と原文は詳細へ ─────────
  const FIXED = 'まとめを作れませんでした。古いやり取りの一部はAIへ送れていません。【🗂 まとめる】を押してください。'
  const status = (n: number, m: string) => Object.assign(new Error(m), { status: n })
  const warnCases: Array<[string, Thrown, string[]]> = [
    ['回線断', () => fetchError('ECONNRESET'), ['接続', 'ECONNRESET']],
    ['429', () => status(429, '429 Too Many Requests'), ['混み合っていて', '429 Too Many Requests']],
    ['500 番台', () => status(503, 'Service Unavailable'), ['AI のサービス側で一時的な問題', 'Service Unavailable']],
    ['使えないモデル', () => status(400, '400 This model is not available'), ['選んだモデルは使えませんでした', '400 This model is not available']],
    ['見分けられない英語', () => new Error('something odd'), ['something odd']],
  ]
  for (const [name, make, expected] of warnCases) {
    it(`警告の本文は固定の文・理由と原文は詳細（${name}）`, async () => {
      const { a } = dirs()
      const r = await run(a, a, 'modelA', make)
      expect(r.warningTexts).toHaveLength(1)
      const { text, detail } = splitFailureDetail(r.warningTexts[0])
      expect(text).toBe(FIXED)
      expect(text).not.toContain('送信')
      expect(text).not.toContain('再度お試しください')
      for (const e of expected) expect(detail).toContain(e)
    })
  }

  it('警告の本文は固定の文・理由は詳細（返事からまとめを作れなかった）', async () => {
    const { a } = dirs()
    const r = await run(a, a, 'modelA', down, { content: '', usage: null })
    expect(r.warningTexts).toHaveLength(1)
    const { text, detail } = splitFailureDetail(r.warningTexts[0])
    expect(text).toBe(FIXED)
    expect(detail).toContain('返事からまとめを作れませんでした')
    expect(detail).toContain('別のモデルでお試しください')
  })

  // 呼ぶ前に断った回（数えない）も、警告は同じ固定の文で、理由は詳細に残る
  it('警告の本文は固定の文・理由は詳細（キーが無い）', async () => {
    const { a } = dirs()
    const r = await run(a, a, 'modelA', down, undefined, { apiKey: '' })
    expect(r.once).toBe(0)
    expect(r.warningTexts).toHaveLength(1)
    const { text, detail } = splitFailureDetail(r.warningTexts[0])
    expect(text).toBe(FIXED)
    expect(detail).toContain('キーが登録されていないため、まとめを作れません')
  })

  it('警告の本文は固定の文・理由は詳細（まとめの直前に利用額の上限に達した）', async () => {
    const { a } = dirs()
    let n = 0
    const r = await run(a, a, 'modelA', down, undefined, { usageCheck: () => ({ allowed: n++ === 0, message: '上限' }) })
    expect(r.once).toBe(0)
    expect(r.warningTexts).toHaveLength(1)
    const { text, detail } = splitFailureDetail(r.warningTexts[0])
    expect(text).toBe(FIXED)
    expect(detail).toContain('利用額が上限に達しているため、まとめを作れません')
  })

  it('警告の本文の固定の文は、ソースに1か所だけ（時間切れの枝と同じ定数）', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src/shared/chatTurn.ts'), 'utf-8')
    expect(src.split('古いやり取りの一部はAIへ送れていません').length - 1).toBe(1)
    expect(src).toContain('joinFailureDetail(COMPACT_AUTO_FAILURE_TEXT, compactTimeoutDetail())')
  })

  it('チャットモードの会話ごとの削除（dropConversation）も、その会話の数と警告の印を捨てる', async () => {
    const { a, b } = dirs()
    for (let i = 0; i < 3; i++) await run(a, a)
    for (let i = 0; i < 3; i++) await run(b, b)
    dropConversation(a)
    const ra = await run(a, a)
    expect(ra.once).toBe(1)
    expect(ra.warnings).toBe(1)
    expect((await run(b, b)).once).toBe(0)
  })
})
