// tests/standardInstructionSend.test.ts — 標準指示は send の冒頭で1回だけ読んで固定し、両方の経路へ渡す（掟11）。
//
// 本物の useAiChat を偽の React・偽の localStorage・偽の window で動かし、
//   - AI Engine の回: main へ渡る buildSystemPrompt の答えの先頭に塊が入ること
//   - Claude の回: chatStart の最後の引数に本文が渡ること
//   - 送ったあとに選びを変えても、走っている回の答えは変わらないこと
//   - scope 'chat' はチャットの記憶を読むこと・使わないなら塊が無いこと
// を確かめる。ソースの文字列は見ない。

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const rt = vi.hoisted(() => ({
  slots: [] as any[],
  i: 0,
  /** getAnthropicToken の答え（Promise を返す関数。外から解けるようにできる）。 */
  token: (() => Promise.resolve(null)) as () => Promise<string | null>,
}))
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
  getAnthropicToken: () => rt.token(),
}))

import { useAiChat } from '../src/renderer/hooks/useAiChat'
import { CLAUDE_CONSENT_VERSION_KEY, CLAUDE_CONSENT_VERSION } from '../src/renderer/claudeMode'
import { rememberProjectAi, rememberProjectInstruction } from '../src/renderer/projectAi'
import { writeStandardInstructionSlot, writeDefaultStandardInstruction, rememberChatStandardInstruction } from '../src/renderer/standardInstructions'
import { standardInstructionBlock } from '../src/shared/standardInstruction'
import { resetTurn, turnKey } from '../src/renderer/chatTurnRegistry'

const A = '/work/project-a'
const B = '/work/project-b'

let store: Map<string, string>
/** chatStart の引数（呼ばれた順）。claudeModel は8番目（index 7）。 */
let chatStartArgs: unknown[][]
/** chatTurn.start の payload（呼ばれた順）。 */
let engineStarts: any[]
let streamListener: ((ev: any) => void) | null
/** main が renderer へ問い合わせる口（chatTurn.start の第2引数の onAsk）。回ごとに1つ。 */
let askers: ((path: string, args: unknown[]) => unknown)[]

beforeEach(() => {
  store = new Map()
  chatStartArgs = []
  engineStarts = []
  askers = []
  streamListener = null
  rt.slots = []
  rt.i = 0
  rt.token = () => Promise.resolve('sk-ant-test')
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
  })
  vi.stubGlobal('window', {
    dispatchEvent: () => true,
    electronAPI: {
      win: { setBusy: () => {} },
      chatTurn: {
        start: async (payload: any, cbs: any) => { engineStarts.push(payload); askers.push(cbs.onAsk); return { ok: true } },
        abort: async () => {},
      },
      claude: {
        onStream: (cb: (ev: any) => void) => { streamListener = cb; return () => { if (streamListener === cb) streamListener = null } },
        chatCancel: () => {},
        chatStart: async (...args: unknown[]) => {
          chatStartArgs.push(args)
          const turn = args[10] as string // 11番目が回の印（最後は標準指示）
          setTimeout(() => { streamListener?.({ kind: 'result', totalCostUsd: 0, sessionId: null, resumedFrom: null, durationMs: 1, isError: false, turn }) }, 0)
          return { ok: true }
        },
      },
    },
  })
  // さくらの一覧の予備（キャッシュ）と、同意済み
  store.set('sakura_models_cache', JSON.stringify(['m', 'm2', 'm3']))
  store.set(CLAUDE_CONSENT_VERSION_KEY, CLAUDE_CONSENT_VERSION)
})
afterEach(() => {
  resetTurn(turnKey(A, 'x'))
  resetTurn(turnKey(B, 'x'))
  resetTurn(turnKey(null, 'x'))
  vi.unstubAllGlobals()
})

const tick = () => new Promise<void>(r => setTimeout(r, 0))
async function waitUntil(cond: () => boolean, label: string) {
  for (let i = 0; i < 400; i++) { if (cond()) return; await tick() }
  throw new Error(`時間切れ: ${label}`)
}

function renderChat(o: { dir: string | null; scope: 'project' | 'chat'; apiKey?: string; model?: string }) {
  rt.i = 0
  return useAiChat({
    apiKey: o.apiKey ?? 'k',
    model: o.model ?? 'm', models: [{ id: 'm' }, { id: 'm2' }, { id: 'm3' }], maxRounds: 3,
    buildSystemPrompt: () => 'KOTO-PROMPT',
    standardInstructionScope: o.scope,
    toolsProjectDir: o.dir, convDir: o.dir, sessionId: 'x',
    buildExecuteOpts: () => ({ writeMode: 'auto' }),
    getHistory: () => [],
    updateShown: () => {},
    onMessageEvent: () => {},
    confirm: async () => true,
  } as any)
}


const ask = async (i = 0) => (await askers[i]('buildSystemPrompt', [])) as string

describe('標準指示は、送った瞬間に固定して両方の経路へ渡る', () => {
  it('AI Engine の回: main へ渡る buildSystemPrompt の答えの先頭に塊が入り、Koto の指示が後ろに続く', async () => {
    writeStandardInstructionSlot('s1', { name: '英語', body: '英語で答える' })
    rememberProjectAi(A, { brain: 'sakura', sakuraModel: 'm2' })
    rememberProjectInstruction(A, 's1')
    await renderChat({ dir: A, scope: 'project' }).send('こんにちは', [])
    expect(engineStarts).toHaveLength(1)
    expect(await ask()).toBe(standardInstructionBlock('英語で答える') + '\n\nKOTO-PROMPT')
  })

  it('使わない（選びなし・既定なし／選びが none）なら塊が無く、Koto の指示そのまま', async () => {
    writeStandardInstructionSlot('s1', { body: '英語で答える' })
    rememberProjectAi(A, { brain: 'sakura' })
    await renderChat({ dir: A, scope: 'project' }).send('こんにちは', [])
    expect(await ask(0)).toBe('KOTO-PROMPT')
    rememberProjectInstruction(A, 'none')
    writeDefaultStandardInstruction('s1')
    await renderChat({ dir: A, scope: 'project' }).send('もう一度', [])
    expect(await ask(1)).toBe('KOTO-PROMPT')
  })

  it('IDE でプロジェクトを開いていない回（toolsProjectDir が null）は、既定が本文ありでも塊が付かない', async () => {
    writeStandardInstructionSlot('s1', { body: '英語で答える' })
    writeDefaultStandardInstruction('s1')
    await renderChat({ dir: null, scope: 'project' }).send('こんにちは', [])
    expect(engineStarts).toHaveLength(1)
    expect(await ask()).toBe('KOTO-PROMPT')
  })

  it('記憶が無ければ設定の既定を使う', async () => {
    writeStandardInstructionSlot('s2', { body: '丁寧に' })
    writeDefaultStandardInstruction('s2')
    rememberProjectAi(A, { brain: 'sakura' })
    await renderChat({ dir: A, scope: 'project' }).send('こんにちは', [])
    expect(await ask()).toBe(standardInstructionBlock('丁寧に') + '\n\nKOTO-PROMPT')
  })

  it('★ send のあとに選びを変えても、走っている回の buildSystemPrompt の答えは変わらない', async () => {
    writeStandardInstructionSlot('s1', { body: '指示A' })
    writeStandardInstructionSlot('s2', { body: '指示B' })
    rememberProjectAi(A, { brain: 'sakura' })
    rememberProjectInstruction(A, 's1')
    await renderChat({ dir: A, scope: 'project' }).send('こんにちは', [])
    const first = await ask()
    rememberProjectInstruction(A, 's2')
    writeStandardInstructionSlot('s1', { body: '書き換えた' })
    writeDefaultStandardInstruction('s2')
    expect(await ask()).toBe(first)
    expect(first).toContain('指示A')
    // 次に送る回は、新しい選びで読む
    await renderChat({ dir: A, scope: 'project' }).send('次', [])
    expect(await ask(1)).toContain('指示B')
  })

  it('Claude の回: chatStart の最後の引数に本文が渡る（使わなければ空）', async () => {
    writeStandardInstructionSlot('s3', { body: '短く答える' })
    rememberProjectAi(A, { brain: 'claude', claudeModel: 'claude-sonnet-5-5' })
    rememberProjectInstruction(A, 's3')
    await renderChat({ dir: A, scope: 'project' }).send('こんにちは', [])
    expect(chatStartArgs).toHaveLength(1)
    expect(chatStartArgs[0]).toHaveLength(12)
    expect(chatStartArgs[0][11]).toBe('短く答える')
    expect(chatStartArgs[0][10]).toMatch(/^[A-Za-z0-9_-]+$/) // 11番目は回の印のまま
    rememberProjectInstruction(A, 'none')
    await renderChat({ dir: A, scope: 'project' }).send('もう一度', [])
    expect(chatStartArgs[1][11]).toBe('')
  })

  it('Claude の回: 同意の窓を待つ間に選びを変えても、送る本文は send の瞬間のもの', async () => {
    store.delete(CLAUDE_CONSENT_VERSION_KEY)
    writeStandardInstructionSlot('s1', { body: '指示A' })
    writeStandardInstructionSlot('s2', { body: '指示B' })
    rememberProjectAi(A, { brain: 'claude', claudeModel: 'claude-sonnet-5-5' })
    rememberProjectInstruction(A, 's1')
    let answer!: (v: boolean) => void
    rt.i = 0
    const waiting = useAiChat({
      apiKey: 'k', model: 'm', models: [{ id: 'm' }], maxRounds: 3, buildSystemPrompt: () => '', standardInstructionScope: 'project',
      toolsProjectDir: A, convDir: A, sessionId: 'x', buildExecuteOpts: () => ({ writeMode: 'auto' }), getHistory: () => [],
      updateShown: () => {}, onMessageEvent: () => {}, confirm: () => new Promise<boolean>(r => { answer = r }),
    } as any)
    const sent = waiting.send('こんにちは', [])
    await waitUntil(() => !!answer, '同意の確認が出る')
    rememberProjectInstruction(A, 's2')
    answer(true)
    await sent
    expect(chatStartArgs[0][11]).toBe('指示A')
  })

  it("scope 'chat' はチャットの記憶を読み（プロジェクトの記憶は読まない）、既定にも従う", async () => {
    writeStandardInstructionSlot('s1', { body: '既定の指示' })
    writeStandardInstructionSlot('s2', { body: 'チャットの指示' })
    writeDefaultStandardInstruction('s1')
    store.set('koto_project_ai:null', JSON.stringify({ v: 1, instruction: 's1' }))
    await renderChat({ dir: null, scope: 'chat' }).send('こんにちは', [])
    expect(await ask(0)).toContain('既定の指示')
    rememberChatStandardInstruction('s2')
    await renderChat({ dir: null, scope: 'chat' }).send('もう一度', [])
    expect(await ask(1)).toContain('チャットの指示')
    expect(await ask(1)).not.toContain('既定の指示')
    rememberChatStandardInstruction('none')
    await renderChat({ dir: null, scope: 'chat' }).send('三度目', [])
    expect(await ask(2)).toBe('KOTO-PROMPT')
  })

  it("scope 'project' はチャットの記憶を読まない", async () => {
    writeStandardInstructionSlot('s2', { body: 'チャットの指示' })
    rememberChatStandardInstruction('s2')
    rememberProjectAi(A, { brain: 'sakura' })
    await renderChat({ dir: A, scope: 'project' }).send('こんにちは', [])
    expect(await ask()).toBe('KOTO-PROMPT')
  })
})
