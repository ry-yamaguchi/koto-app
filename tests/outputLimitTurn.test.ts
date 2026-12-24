// 返事が出力の上限（finish_reason: length）で止まった回の、チャットの本文の扱い。
// 本物の runEngineTurn を偽の ports で駆動し、出てくる出来事の列を見る。

import { describe, it, expect } from 'vitest'
import { runEngineTurn, type EngineTurnSpec, type EngineTurnPorts, type TurnHelpers, type TurnMessage } from '../src/shared/chatTurn'
import { applyToMessages } from '../src/shared/chatEvents'
import { stopNoteOf, OUTPUT_LIMIT_CHAT_TEXT, isOutputLimit } from '../src/shared/outputLimit'
import { streamTimeoutMessage } from '../src/shared/chatTimeouts'
import { splitFailureDetail } from '../src/shared/failureDetail'
import {
  formatChatError, condenseReasoning, hasTextToolMarkup, stripToolMarkup, unexecutedToolWarning,
  claimsFileChange, unexecutedChangeWarning, stripRepeatedGuidance, isToolArgsComplete, isToolUnsupportedError,
  toolStatusLabel, WRITING_TOOLS, toolsFor,
} from '../src/renderer/aiTools'
import { isImageUnsupportedError } from '../src/renderer/visionSupport'
import { modelLabel, pickBestModel, estimateTokens } from '../src/renderer/usage'
import { extractUrls, wantsWebSearch } from '../src/renderer/webContext'
import { planSend, planCompact, compactPrompt, acceptSummary, compactSource } from '../src/renderer/historyCompact'
import { searchStatusContext } from '../src/renderer/aiContext'

const helpers: TurnHelpers = {
  formatChatError, condenseReasoning, hasTextToolMarkup, stripToolMarkup, unexecutedToolWarning,
  claimsFileChange, unexecutedChangeWarning, stripRepeatedGuidance, isToolArgsComplete, isToolUnsupportedError,
  isImageUnsupportedError, toolStatusLabel, modelLabel, pickBestModel, writingTools: WRITING_TOOLS,
  extractUrls, wantsWebSearch, toolsFor, planSend, planCompact, compactPrompt, acceptSummary, compactSource,
  searchStatusContext,
}

function spec(over: Partial<EngineTurnSpec> = {}): EngineTurnSpec {
  return {
    rawText: 'text.txt を直して', images: [], assetBlock: '', apiKey: 'k', model: 'modelA',
    models: [{ id: 'modelA' }], maxRounds: 5, toolsProjectDir: '/proj', convDir: '/proj',
    errorPrefix: '', twoStageVision: false, routedModel: null, hasRag: false, turnOpts: {},
    snapshotId: 's1', snapshotLabel: 'text.txt を直して', ...over,
  }
}

type Script = { content: string; thinking?: string; finishReason?: string | null; toolCalls?: any[] | null }

function makePorts(stream: Script[]) {
  const log: any[] = []
  const calls = { chatStream: 0, visionRecord: 0, toolRecord: 0 }
  const ports: EngineTurnPorts = {
    emit: ev => { log.push(ev) },
    chatStream: async (_req, onDelta, onAbortReady, onThinking) => {
      const s = stream[calls.chatStream++]
      if (!s) throw new Error('stream script exhausted')
      onAbortReady(() => {})
      if (s.thinking) onThinking(s.thinking)
      if (s.content) onDelta(s.content)
      return { usage: null, toolCalls: s.toolCalls ?? null, reasoningText: s.thinking ?? null, finishReason: s.finishReason }
    },
    chatOnce: async () => ({ content: '', usage: null }),
    getHistory: () => [],
    buildSystemPrompt: () => 'システム',
    executeTool: async () => 'ok',
    getSearchConfig: async () => null,
    fetchPagesBlock: async () => '',
    autoSearchBlock: async () => '',
    notifyActivity: () => {},
    setAbort: () => {},
    usage: { check: () => ({ allowed: true }), record: () => {}, estimate: t => estimateTokens(t) },
    toolSupport: { shouldSendTools: () => true, isKnownToolCapable: () => true, record: () => { calls.toolRecord++ } },
    vision: { shouldTryDirect: () => true, record: () => { calls.visionRecord++ }, defaultModel: () => 'vision-model' },
    compactWarnOnce: () => false,
    compactFailures: { blocked: () => false, failed: () => {} },
    writeWatch: { finish: async () => null },
    h: helpers,
  }
  return { ports, log, calls }
}

function shown(log: any[]): TurnMessage[] {
  let msgs: TurnMessage[] = []
  for (const ev of log) if (['append', 'replaceLast', 'removeLast'].includes(ev.kind)) msgs = applyToMessages(msgs, ev)
  return msgs
}

describe('出力の上限で止まったチャットの回', () => {
  it('本文が空で length: 上限の文の失敗の吹き出しに差し替え、考えは thinking に残す。再試行・次の周回・記録はしない', async () => {
    const { ports, log, calls } = makePorts([{ content: '', thinking: '考えの途中です', finishReason: 'length' }])
    await runEngineTurn(spec({ images: ['data:image/png;base64,xxx'] }), ports)
    const msgs = shown(log)
    expect(msgs.map(m => m.role)).toEqual(['user', 'assistant'])
    const last = msgs[msgs.length - 1]
    expect(last).toMatchObject({ offerRetry: true, toolNote: true, thinking: '考えの途中です' })
    const { text, detail } = splitFailureDetail(last.content as string)
    expect(text).toBe(OUTPUT_LIMIT_CHAT_TEXT)
    expect(detail).toBe('finish_reason: length')
    expect(JSON.stringify(msgs.map(m => m.content))).not.toContain('考えの途中です')
    expect(calls.chatStream).toBe(1)
    expect(calls.visionRecord).toBe(0)
    expect(calls.toolRecord).toBe(0)
  })

  it('途中の本文があって length: 本文は残り、後ろに失敗の吹き出し。chatStream は1回', async () => {
    const { ports, log, calls } = makePorts([{ content: 'こんにち', finishReason: 'length' }])
    await runEngineTurn(spec(), ports)
    const msgs = shown(log)
    expect(msgs.map(m => m.role)).toEqual(['user', 'assistant', 'assistant'])
    expect(msgs[1]).toMatchObject({ content: 'こんにち' })
    expect(msgs[1].offerRetry).toBeUndefined()
    expect(splitFailureDetail(msgs[2].content as string).text).toBe(OUTPUT_LIMIT_CHAT_TEXT)
    expect(msgs[2].offerRetry).toBe(true)
    expect(calls.chatStream).toBe(1)
  })

  for (const finishReason of [undefined, null, 'stop']) {
    it(`finishReason が ${String(finishReason)}: 今のまま考えの文が本文になる`, async () => {
      // 今の動き: 本文が空なので、ツールなしで1回やり直し、考えの文が本文になる
      const one: Script = { content: '', thinking: '考えの途中です', finishReason }
      const { ports, log, calls } = makePorts([one, one])
      await runEngineTurn(spec(), ports)
      const msgs = shown(log)
      expect(msgs.some(m => m.offerRetry && String(m.content).includes('出力の上限'))).toBe(false)
      expect(msgs[msgs.length - 1].content).toContain('考えの途中です')
      expect(calls.chatStream).toBe(2)
    })
  }

  it('ツールなしの再試行の後ろで length: そこで周回を打ち切る（上限の文の失敗の吹き出しが最後・chatStream は2回）', async () => {
    const first: Script = { content: '', thinking: '考えの途中です' } // finishReason なし → ツールなしで再試行
    const second: Script = { content: '', thinking: '考えの途中です', finishReason: 'length' }
    const { ports, log, calls } = makePorts([first, second])
    await runEngineTurn(spec(), ports)
    const msgs = shown(log)
    const last = msgs[msgs.length - 1]
    expect(last).toMatchObject({ offerRetry: true, toolNote: true })
    expect(splitFailureDetail(last.content as string).text).toBe(OUTPUT_LIMIT_CHAT_TEXT)
    expect(JSON.stringify(msgs.map(m => m.content))).not.toContain('考えの途中です')
    expect(calls.chatStream).toBe(2)
  })

  it('ツールの呼び出しがあれば length でも今のまま（上限の文を出さない）', async () => {
    const call = { id: 'a', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'a.txt' }) } }
    const { ports, log } = makePorts([{ content: '', toolCalls: [call], finishReason: 'length' }, { content: '終わり', finishReason: 'stop' }])
    await runEngineTurn(spec(), ports)
    expect(shown(log).some(m => String(m.content).includes('出力の上限'))).toBe(false)
  })
})

describe('stopNoteOf の表', () => {
  it('⏹ は文を作らない（時間切れ・length より優先）', () => {
    expect(stopNoteOf({ aborted: true, timedOut: 'idle', finishReason: 'length' })).toEqual({ note: null, outputLimit: false })
  })
  it('時間切れは待ち時間の文', () => {
    expect(stopNoteOf({ timedOut: 'idle', finishReason: 'length' })).toEqual({ note: streamTimeoutMessage('idle'), outputLimit: false })
  })
  it('length でツール呼び出しなしだけ上限の文。詳細に finish_reason: length', () => {
    const r = stopNoteOf({ finishReason: 'length' })
    expect(r.outputLimit).toBe(true)
    expect(splitFailureDetail(r.note as string)).toEqual({ text: OUTPUT_LIMIT_CHAT_TEXT, detail: 'finish_reason: length' })
    expect(stopNoteOf({ finishReason: 'length', hasToolCalls: true })).toEqual({ note: null, outputLimit: false })
  })
  it('length 以外・届かない回は何もしない', () => {
    for (const f of ['stop', 'tool_calls', '', null, undefined]) expect(stopNoteOf({ finishReason: f })).toEqual({ note: null, outputLimit: false })
    expect(isOutputLimit('LENGTH')).toBe(false)
  })
})
