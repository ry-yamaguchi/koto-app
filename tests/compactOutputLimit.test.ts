// 返事が出力の上限（finish_reason: length）で止まったとき、まとめは返事を受け入れず失敗にする。
// 手動の【🗂 まとめる】（runCompact の結果）と自動のまとめ（runEngineTurn → compactIfNeeded の警告）の両方。
import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { runCompact, runEngineTurn, COMPACT_AUTO_FAILURE_TEXT, type EngineTurnPorts, type TurnMessage } from '../src/shared/chatTurn'
import * as chatCompact from '../src/shared/chatCompact'
import { outputLimitCompactText } from '../src/shared/outputLimit'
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

const HISTORY = [{ role: 'user', content: 'アプリを作りたい' }, { role: 'assistant', content: 'どんなアプリですか' }] as TurnMessage[]
const PLAN = { base: null, from: 0, to: 2, mark: 'm1' }
const GOOD = '## まとめ\nこれまでの要点です。20文字以上の本文が必要なので伸ばしています。'

type Log = { emits: any[]; recorded: Array<[string, number, number]>; chatOnceCalls: number }

function portsOf(finishReason: string | null | undefined, log: Log, extra: Partial<EngineTurnPorts> = {}): EngineTurnPorts {
  return {
    emit: (ev: any) => { log.emits.push(ev) },
    chatOnce: async () => {
      log.chatOnceCalls++
      return { content: GOOD, usage: { prompt_tokens: 10, completion_tokens: 20 }, ...(finishReason === undefined ? {} : { finishReason }) }
    },
    usage: { check: () => ({ allowed: true }), record: (m: string, p: number, c: number) => { log.recorded.push([m, p, c]) }, estimate: (t: string) => t.length },
    h: {
      compactPrompt: () => ({ system: 's', user: 'u' }),
      // 見出し付きの正しいまとめは受け入れる（本物の acceptSummary と同じ向き）
      acceptSummary: (t: string) => (t.startsWith('## まとめ') ? t : ''),
      compactSource: () => '',
      modelLabel: (m: string) => `ラベル:${m}`,
      formatChatError,
    },
    ...extra,
  } as unknown as EngineTurnPorts
}
const newLog = (): Log => ({ emits: [], recorded: [], chatOnceCalls: 0 })

describe('runCompact: 出力の上限で止まった返事は、まとめとして受け入れない', () => {
  it('見出し付きの正しいまとめでも length なら、上限の文の error と called: true', async () => {
    const log = newLog()
    const r: any = await runCompact({ apiKey: 'k', model: 'm' }, portsOf('length', log), HISTORY, PLAN)
    expect(r.msg).toBeUndefined()
    expect(r.called).toBe(true)
    const { text, detail } = splitFailureDetail(r.error)
    expect(text).toBe(outputLimitCompactText('ラベル:m'))
    expect(text).toBe('「ラベル:m」の返事が出力の上限で止まり、まとめを作れませんでした。別のモデルでお試しください。')
    expect(detail).toBe('finish_reason: length')
  })

  it('利用量は記録する（呼んだ分は課金される）。status は前後で2回', async () => {
    const log = newLog()
    await runCompact({ apiKey: 'k', model: 'm' }, portsOf('length', log), HISTORY, PLAN)
    expect(log.recorded).toEqual([['m', 10, 20]])
    expect(log.emits).toEqual([
      { kind: 'status', value: 'これまでの内容をまとめています…' },
      { kind: 'status', value: '' },
    ])
  })

  for (const fr of [undefined, null, 'stop'] as const) {
    it(`finishReason が ${String(fr)} なら今のまま受け入れる`, async () => {
      const r: any = await runCompact({ apiKey: 'k', model: 'm' }, portsOf(fr, newLog()), HISTORY, PLAN)
      expect(r.error).toBeUndefined()
      expect(r.msg.content).toBe(GOOD)
      expect(r.msg.summary).toEqual({ upTo: 2, mark: 'm1' })
    })
  }

  it('キー無し・利用額の上限で断る回は、status を出さず、頼まず、called も付けない', async () => {
    const a = newLog()
    const r1: any = await runCompact({ apiKey: '', model: 'm' }, portsOf('length', a), HISTORY, PLAN)
    expect(r1.error).toContain('キーが登録されていない')
    expect(r1.called).toBeUndefined()
    const b = newLog()
    const r2: any = await runCompact({ apiKey: 'k', model: 'm' }, portsOf('length', b, { usage: { check: () => ({ allowed: false }), record: () => {}, estimate: () => 0 } } as any), HISTORY, PLAN)
    expect(r2.error).toContain('利用額が上限に達している')
    expect(r2.called).toBeUndefined()
    expect(a.emits).toEqual([])
    expect(b.emits).toEqual([])
    expect(a.chatOnceCalls + b.chatOnceCalls).toBe(0)
  })
})

describe('自動のまとめ: 警告の本文は固定の文・上限の文は詳細にある', () => {
  const big = 'あ'.repeat(400)
  const history25: TurnMessage[] = Array.from({ length: 25 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: big }))
  const realH: any = {
    formatChatError, condenseReasoning, hasTextToolMarkup, stripToolMarkup, unexecutedToolWarning, claimsFileChange,
    unexecutedChangeWarning, stripRepeatedGuidance, isToolArgsComplete, isToolUnsupportedError, isImageUnsupportedError,
    toolStatusLabel, modelLabel, pickBestModel, writingTools: WRITING_TOOLS, extractUrls, wantsWebSearch, toolsFor,
    planSend, planCompact, compactPrompt, acceptSummary, compactSource, searchStatusContext,
  }
  const spec: any = {
    rawText: 'こんにちは', images: [], assetBlock: '', apiKey: 'key-1', model: 'modelA',
    models: [{ id: 'modelA' }], maxRounds: 5, toolsProjectDir: '/proj', convDir: '/proj', errorPrefix: '',
    twoStageVision: false, routedModel: null, hasRag: false, turnOpts: {}, snapshotId: 's', snapshotLabel: 'こんにちは',
  }

  async function autoTurn(finishReason: string | null) {
    const emits: any[] = []
    let onceCalls = 0
    let failed = 0
    const ports: any = {
      emit: (ev: any) => { emits.push(ev) },
      chatStream: async (_r: any, onDelta: (d: string) => void) => { onDelta('本文'); return { usage: null, toolCalls: null, reasoningText: null } },
      chatOnce: async () => { onceCalls++; return { content: GOOD, usage: { prompt_tokens: 1, completion_tokens: 1 }, finishReason } },
      getHistory: () => history25,
      buildSystemPrompt: () => 'sys',
      executeTool: async () => 'ok',
      getSearchConfig: async () => null,
      fetchPagesBlock: async () => '',
      autoSearchBlock: async () => '',
      notifyActivity: () => {},
      setAbort: () => {},
      usage: { check: () => ({ allowed: true }), record: () => {}, estimate: (t: string) => estimateTokens(t) },
      toolSupport: { shouldSendTools: () => true, isKnownToolCapable: () => false, record: () => {} },
      vision: { shouldTryDirect: () => true, record: () => {}, defaultModel: () => 'v' },
      compactWarnOnce: () => true,
      compactFailures: { blocked: () => false, failed: () => { failed++ } },
      writeWatch: { finish: async () => null },
      h: realH,
    }
    await runEngineTurn(spec, ports)
    const warn = emits.find((e) => e.kind === 'append' && e.msg.toolNote && String(e.msg.content).includes('古いやり取りの一部はAIへ送れていません'))
    return { onceCalls, failed, warn, emits }
  }

  it('length の回は COMPACT_AUTO_FAILURE_TEXT の警告になり、詳細に上限の文と finish_reason: length が入る・失敗の数に入る', async () => {
    const r = await autoTurn('length')
    expect(r.onceCalls).toBe(1)
    expect(r.failed).toBe(1)
    expect(r.warn).toBeTruthy()
    const { text, detail } = splitFailureDetail(r.warn.msg.content)
    expect(text).toBe(COMPACT_AUTO_FAILURE_TEXT)
    expect(detail).toContain(outputLimitCompactText(modelLabel('modelA')))
    expect(detail).toContain('finish_reason: length')
  })

  it('finishReason が stop なら今のまま受け入れ、警告も失敗の数も出ない', async () => {
    const r = await autoTurn('stop')
    expect(r.failed).toBe(0)
    expect(r.warn).toBeUndefined()
  })
})

describe('配線: 上限の判定は chatCompact.ts の1か所', () => {
  const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
  it('chatCompact.ts は、利用量の記録のあと・acceptSummary の前で isOutputLimit を見る。emit は呼ばず 400 行以下', () => {
    const src = read('src/shared/chatCompact.ts')
    const rec = src.indexOf('await ports.usage.record(')
    const lim = src.indexOf('if (isOutputLimit(res.finishReason))')
    const acc = src.indexOf('ports.h.acceptSummary(')
    expect(rec).toBeGreaterThan(-1)
    expect(lim).toBeGreaterThan(rec)
    expect(acc).toBeGreaterThan(lim)
    expect(src).toContain("joinFailureDetail(outputLimitCompactText(ports.h.modelLabel(model)), 'finish_reason: length')")
    expect(src).not.toContain('emit(')
    expect(src.split('\n').length).toBeLessThanOrEqual(400)
  })
  it('切り出した先（chatTurnImages.ts・toolRoute.ts）は emit を呼ばず 400 行以下。chatTurn.ts は 1,102 行以下', () => {
    // コメントの中の「emit」の語に当たらないよう、コメントを除いてから呼び出しの形（emit に続く括弧）を探す
    const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
    for (const rel of ['src/shared/chatTurnImages.ts', 'src/shared/toolRoute.ts']) {
      expect(code(rel), rel).not.toMatch(/\bemit\s*\(/)
      expect(read(rel).split('\n').length, rel).toBeLessThanOrEqual(400)
    }
    expect(read('src/shared/chatTurn.ts').split('\n').length).toBeLessThanOrEqual(1102)
  })
  it('chatTurn.ts に判定や文を複製しない・名前は chatCompact.ts の同じものを再公開する', () => {
    const src = read('src/shared/chatTurn.ts')
    expect(src).not.toContain('isOutputLimit')
    expect(src).not.toContain('outputLimitCompactText')
    expect(src).not.toContain('function compactFailureKey')
    expect(src).not.toContain('function isAbortError')
    const { compactFailureKey, COMPACT_FAILURE_LIMIT } = chatCompact
    expect(typeof compactFailureKey).toBe('function')
    expect(COMPACT_FAILURE_LIMIT).toBe(3)
  })
})
