// tests/claudeTurnCostFlow.test.ts — Claude の費用を、本物の startClaudeChat ＋ 偽の SDK ＋ 本物の useAiChat で通す。
//
// SDK の total_cost_usd は会話の合計。resume ありの2回目以降は、行と recordClaudeCost の引数が「その回の分」になること、
// 自己修復のやり直し（resume なし）の回は合計＝その回の分になること、resumedFrom が main から届いていること
// （偽物の出来事を手で作らず、startClaudeChat が送ったものをそのまま画面へ渡す）。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

const rt = vi.hoisted(() => ({ slots: [] as any[], i: 0 }))
vi.mock('react', async () => {
  const actual = await vi.importActual<any>('react')
  const useRef = (init: unknown) => { const s = (rt.slots[rt.i] ??= { current: init }); rt.i++; return s }
  const useState = (init: unknown) => {
    const idx = rt.i++
    const s = (rt.slots[idx] ??= { v: typeof init === 'function' ? (init as () => unknown)() : init })
    return [s.v, (n: unknown) => { s.v = typeof n === 'function' ? (n as (p: unknown) => unknown)(s.v) : n }]
  }
  const useCallback = (fn: unknown) => { rt.i++; return fn }
  const useEffect = () => { rt.i++ }
  const useSyncExternalStore = (_sub: unknown, snap: () => unknown) => { rt.i++; return snap() }
  const hooks = { useRef, useState, useCallback, useEffect, useSyncExternalStore }
  return { ...actual, ...hooks, default: { ...(actual.default ?? actual), ...hooks } }
})
vi.mock('../src/renderer/components/CredentialsModal', () => ({
  getAnthropicToken: async () => 'sk-ant-test-key',
}))
// 費用の記録の回数と額を数える（中身は本物のまま）
vi.mock('../src/renderer/claudeMode', async () => {
  const actual = await vi.importActual<any>('../src/renderer/claudeMode')
  return { ...actual, recordClaudeCost: vi.fn(actual.recordClaudeCost) }
})
vi.mock('../src/main/ipc/sakura', () => ({
  sakuraClient: () => ({ chat: { completions: { create: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '' } }], usage: { prompt_tokens: 0, completion_tokens: 0 } }) } } }),
  isContextLimitError: () => false,
  safeMaxTokens: () => null,
}))
vi.mock('../src/main/ipc/web', () => ({ fetchUrlPage: async () => { throw new Error('このテストでは使わない') } }))

import { useAiChat, type ChatMessage } from '../src/renderer/hooks/useAiChat'
import { CLAUDE_CONSENT_VERSION_KEY, CLAUDE_CONSENT_VERSION, recordClaudeCost } from '../src/renderer/claudeMode'
import { forgetClaudeTurnCost } from '../src/renderer/claudeTurnCost'
import { resetTurn, turnKey } from '../src/renderer/chatTurnRegistry'
import type { ChatEvent } from '../src/shared/chatEvents'
import { startClaudeChat, type ClaudeSdkModule } from '../src/main/claude/agent'
import type { UiEvent } from '../src/main/claude/events'

const PROJECT = '/work/koto-turn-cost-flow'
const S = 'sess-S'
const ONE = 0.0015

let store: Map<string, string>
let ops: ChatEvent<ChatMessage>[]
let streamListener: ((ev: any) => void) | null
let projectDir = ''
let delivered: UiEvent[]
let resumes: (string | null)[]

type Script = () => AsyncGenerator<unknown>
const init = (id = S) => ({ type: 'system', subtype: 'init', session_id: id })
const ok = (total: number, id = S) => ({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: total, duration_ms: 5, session_id: id })
const failed = (total: number, id = S) => ({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', total_cost_usd: total, duration_ms: 5, session_id: id })
const failedAssistant = { type: 'assistant', error: 'server_error', api_error_status: 500, message: { content: [{ type: 'text', text: 'API Error: 500' }] } }
const okScript = (total: number, id = S): Script => async function* () { yield init(id); yield ok(total, id) }
const failScript = (total: number): Script => async function* () { yield init(); yield failedAssistant; yield failed(total) }

beforeEach(() => {
  store = new Map()
  ops = []
  rt.slots = []
  rt.i = 0
  streamListener = null
  delivered = []
  resumes = []
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-cost-flow-'))
  fs.mkdirSync(path.join(projectDir, 'public'), { recursive: true })
  vi.mocked(recordClaudeCost).mockClear()
  forgetClaudeTurnCost(PROJECT)
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
  })
  vi.stubGlobal('window', {
    electronAPI: {
      win: { setBusy: () => {} },
      chatTurn: { start: async () => ({ ok: true }), abort: async () => {} },
      claude: {
        onStream: (cb: (ev: any) => void) => { streamListener = cb; return () => { if (streamListener === cb) streamListener = null } },
        chatCancel: () => {},
      },
    },
  })
  store.set(CLAUDE_CONSENT_VERSION_KEY, CLAUDE_CONSENT_VERSION)
})
afterEach(() => {
  resetTurn(turnKey(PROJECT, 'x'))
  fs.rmSync(projectDir, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

/** query の呼び出しごとに順に script を使う偽の SDK。 */
function makeSdk(scripts: Script[]) {
  let n = 0
  return {
    query: (arg: { options: Record<string, any> }) => { resumes.push(arg.options.resume ?? null); return scripts[n++]() },
    tool: (name: string, description: string, schema: unknown, handler: unknown) => ({ name, description, schema, handler }),
    createSdkMcpServer: (opts: any) => ({ type: 'sdk', name: opts.name, instance: {}, tools: opts.tools }),
  } as unknown as ClaudeSdkModule
}

/** 1回の送信。resume は、画面（useAiChat）が chatStart へ渡した番号をそのまま使う。 */
async function runTurn(scripts: Script[], opts: { switchViewedTo?: string } = {}) {
  ;(window as any).electronAPI.claude.chatStart = vi.fn(async (...args: unknown[]) => {
    const turn = args[10] // 11番目が回の印（最後は標準指示）
    const resume = (args[5] as string | null) ?? null
    // 回の途中で別のプロジェクトへ切り替えた状態にする（いま見ているプロジェクトを覚える ref を書き換える）
    if (opts.switchViewedTo) for (const slot of rt.slots) if (slot && slot.current === PROJECT) slot.current = opts.switchViewedTo
    startClaudeChat({
      projectDir, writeRoot: path.join(projectDir, 'public'), apiKey: 'k', writeMode: 'auto', aiEngineKey: null,
      prompt: 'p', images: [], snapshotId: 's', resumeSessionId: resume, model: '',
      onEvent: e => { delivered.push(e); streamListener?.({ ...e, turn }) },
      onOpenPreview: () => {}, ragBudgetCheck: () => ({ allowed: true }), onDelegated: () => {}, onFileWritten: () => {},
    }, makeSdk(scripts))
    return { ok: true }
  })
  rt.i = 0
  const chat = useAiChat({
    apiKey: '', model: 'm', models: [{ id: 'm' }], maxRounds: 3,
    buildSystemPrompt: () => '',
    toolsProjectDir: PROJECT, convDir: PROJECT, sessionId: 'x',
    buildExecuteOpts: () => ({ writeMode: 'auto' }),
    getHistory: () => [],
    updateShown: () => {},
    onMessageEvent: (ev: ChatEvent<ChatMessage>) => { ops.push(ev) },
    confirm: async () => true,
  } as any)
  await chat.send('これを直して', [])
}

const appended = () => ops.filter(o => o.kind === 'append').map(o => (o as any).msg as ChatMessage)
const footers = () => appended().filter(m => m.content.includes('今回の利用額')).map(m => m.content)
const recorded = () => vi.mocked(recordClaudeCost).mock.calls.map(c => c[0])

describe('Claude の費用は、その回の分だけが記録され表示される（本物の main と画面）', () => {
  it('★★★ 新しい会話 → resume の2回目: 2回目の額は差だけ・resumedFrom が届く', async () => {
    await runTurn([okScript(ONE)])
    expect(delivered.find(e => e.kind === 'result')).toMatchObject({ resumedFrom: null, sessionId: S, totalCostUsd: ONE })
    expect(recorded()).toEqual([ONE])
    expect(footers()).toHaveLength(1)

    delivered = []
    await runTurn([okScript(ONE * 2)])
    expect(resumes.at(-1)).toBe(S)
    expect(delivered.find(e => e.kind === 'result')).toMatchObject({ resumedFrom: S, totalCostUsd: ONE * 2 })
    expect(recorded()).toHaveLength(2)
    expect(recorded()[1]).toBeCloseTo(ONE, 8)
    // 行は「その回の分」（$0.0015）で、合計（$0.0030）ではない
    const last = footers().at(-1)!
    expect(last).toContain('$0.0015')
    expect(last).not.toContain('$0.0030')
  })

  it('★★★ 失敗の回は 0 を足し、行を出さず、次の回の差は正しい', async () => {
    await runTurn([okScript(ONE)])
    await runTurn([failScript(ONE)])
    expect(recorded()[1]).toBe(0)
    expect(footers()).toHaveLength(1) // 失敗で 0 の回は行を出さない
    await runTurn([okScript(ONE * 2)])
    expect(recorded()[2]).toBeCloseTo(ONE, 8)
    expect(footers()).toHaveLength(2)
  })

  it('★★★ 自己修復のやり直し（resume なし）の回は、合計＝その回の分', async () => {
    await runTurn([okScript(ONE * 3)]) // 覚えた合計は 0.0045
    const notFound: Script = async function* () {
      yield { type: 'result', subtype: 'error_during_execution', is_error: true, errors: [`No conversation found with session ID: ${S}`], total_cost_usd: 0, duration_ms: 0 }
    }
    await runTurn([notFound, okScript(ONE, 'sess-new')])
    expect(resumes.slice(-2)).toEqual([S, null])
    expect(delivered.filter(e => e.kind === 'result').at(-1)).toMatchObject({ resumedFrom: null, sessionId: 'sess-new', totalCostUsd: ONE })
    expect(recorded().at(-1)).toBeCloseTo(ONE, 8)
    expect(footers().at(-1)).toContain('$0.0015')
  })

  it('覚えの無い resume は分からない: 0 を足し、「取得できませんでした」の行', async () => {
    await runTurn([okScript(ONE)]) // 番号 S を覚えさせる
    forgetClaudeTurnCost(PROJECT) // この直しの前からの会話（覚えが無い）
    await runTurn([okScript(ONE * 5)])
    expect(recorded().at(-1)).toBe(0)
    expect(appended().at(-1)!.content).toContain('取得できませんでした')
    expect(footers()).toHaveLength(1) // 利用額の行は増えない
  })

  it('★★★ 回の途中で別のプロジェクトへ切り替えても、覚えるのはその回を始めたプロジェクト（掟11）', async () => {
    const OTHER = '/work/other-project'
    await runTurn([okScript(ONE)], { switchViewedTo: OTHER })
    expect(store.has(`sakura_claude_session_cost:${PROJECT}`)).toBe(true)
    expect(store.has(`sakura_claude_session_cost:${OTHER}`)).toBe(false)
  })
})
