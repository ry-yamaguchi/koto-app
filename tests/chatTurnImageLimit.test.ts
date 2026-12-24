import { describe, it, expect } from 'vitest'
import {
  runEngineTurn, type EngineTurnSpec, type EngineTurnPorts, type TurnHelpers,
} from '../src/shared/chatTurn'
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

// 画像を受け取るモデルが Qwen3-VL 30B のとき、4枚以上は送らずに止める（P1〜P3 の3か所）。
// 偽の ports は chatTurn.test.ts の makePorts の形を写している。

const QWEN_VL = 'preview/Qwen3-VL-30B-A3B-Instruct'
const GPT_OSS = 'gpt-oss-120b'
const GLM = 'preview/GLM-5.3-Flash'
const STOP = '画像は1回に3枚まで送れます。3枚以下にして再度送信してください。'
const img = (n: number) => Array.from({ length: n }, (_, i) => `data:image/png;base64,img${i}`)
const markup = '<|tool_calls_section_begin|>functions.write_file:0{}<|tool_calls_section_end|>'

const h: TurnHelpers = {
  formatChatError, condenseReasoning, hasTextToolMarkup, stripToolMarkup, unexecutedToolWarning,
  claimsFileChange, unexecutedChangeWarning, stripRepeatedGuidance, isToolArgsComplete, isToolUnsupportedError,
  isImageUnsupportedError, toolStatusLabel, modelLabel, pickBestModel, writingTools: WRITING_TOOLS,
  extractUrls, wantsWebSearch, toolsFor, planSend, planCompact, compactPrompt, acceptSummary, compactSource,
  searchStatusContext,
}

type Script = { content: string; throwMessage?: string }

function makePorts(cfg: { stream: Script[]; visionDirect?: Record<string, boolean> }) {
  const log: any[] = []
  let idx = 0
  const ports: EngineTurnPorts = {
    emit: (ev) => { log.push({ tag: 'emit', ev }) },
    chatStream: async (req, onDelta, onAbortReady) => {
      log.push({ tag: 'chatStream', model: req.model })
      const script = cfg.stream[idx++]
      if (!script) throw new Error('stream script exhausted')
      onAbortReady(() => {})
      if (script.content) onDelta(script.content)
      if (script.throwMessage) throw new Error(script.throwMessage)
      return { usage: undefined, aborted: false, toolCalls: undefined, reasoningText: undefined }
    },
    chatOnce: async (req) => { log.push({ tag: 'chatOnce', model: req.model }); return { content: '', usage: null } },
    getHistory: () => [],
    buildSystemPrompt: () => 'システム',
    onUserMessage: (text, isFirst) => { log.push({ tag: 'onUserMessage', text, isFirst }) },
    executeTool: async () => 'ok',
    getSearchConfig: async () => null,
    fetchPagesBlock: async () => '',
    autoSearchBlock: async () => '',
    notifyActivity: () => {},
    setAbort: () => {},
    usage: {
      check: () => ({ allowed: true }),
      record: () => {},
      estimate: (t) => estimateTokens(t),
    },
    toolSupport: {
      shouldSendTools: () => true,
      isKnownToolCapable: () => false,
      record: (model, supported) => { log.push({ tag: 'toolSupport.record', model, supported }) },
    },
    vision: {
      shouldTryDirect: (model) => cfg.visionDirect?.[model] ?? true,
      record: (model, supported) => { log.push({ tag: 'vision.record', model, supported }) },
      defaultModel: () => QWEN_VL,
    },
    compactWarnOnce: () => false,
    compactFailures: { blocked: () => false, failed: () => {} },
    writeWatch: { finish: async () => null },
    h,
  }
  return { ports, log }
}

function makeSpec(overrides: Partial<EngineTurnSpec> = {}): EngineTurnSpec {
  return {
    rawText: 'この画面を見て', images: [], assetBlock: '', apiKey: 'key-1', model: GLM,
    models: [{ id: GLM }, { id: GPT_OSS }, { id: QWEN_VL }], maxRounds: 5, toolsProjectDir: '/proj', convDir: '/proj',
    errorPrefix: '', twoStageVision: false, routedModel: null, hasRag: false, turnOpts: {},
    snapshotId: 'snap-1', snapshotLabel: 'x', ...overrides,
  }
}

const streams = (log: any[]) => log.filter((e) => e.tag === 'chatStream')
const emits = (log: any[]) => log.filter((e) => e.tag === 'emit').map((e) => e.ev)

describe('P1: 最初の要求で、画像を受け取るモデルが Qwen3-VL なら4枚で止める', () => {
  it('IDE の二段構えで4枚: chatStream は0回。出来事は依頼の吹き出しと案内の2つだけで、loading も onUserMessage も無い', async () => {
    const { ports, log } = makePorts({ stream: [], visionDirect: { [GPT_OSS]: false } })
    const images = img(4)
    const r = await runEngineTurn(makeSpec({ model: GPT_OSS, images, twoStageVision: true }), ports)
    expect(r).toEqual({ endedWithError: false })
    expect(streams(log)).toHaveLength(0)
    expect(emits(log)).toEqual([
      { kind: 'append', msg: { role: 'user', content: 'この画面を見て', images } },
      { kind: 'append', msg: { role: 'assistant', content: STOP, toolNote: true } },
    ])
    expect(log.some((e) => e.tag === 'onUserMessage')).toBe(false)
  })

  it('チャットモードの切り替えで4枚: chatStream は0回で案内が出る', async () => {
    const { ports, log } = makePorts({ stream: [], visionDirect: { [GPT_OSS]: false } })
    await runEngineTurn(makeSpec({ model: GPT_OSS, images: img(4), twoStageVision: false }), ports)
    expect(streams(log)).toHaveLength(0)
    expect(emits(log).at(-1)).toEqual({ kind: 'append', msg: { role: 'assistant', content: STOP, toolNote: true } })
  })

  it('Qwen3-VL を選んで直に4枚: chatStream は0回', async () => {
    const { ports, log } = makePorts({ stream: [] })
    await runEngineTurn(makeSpec({ model: QWEN_VL, images: img(4) }), ports)
    expect(streams(log)).toHaveLength(0)
    expect(emits(log).at(-1)).toEqual({ kind: 'append', msg: { role: 'assistant', content: STOP, toolNote: true } })
  })

  it('二段構えで3枚: Qwen3-VL へ1回送る（止めない）', async () => {
    const { ports, log } = makePorts({
      stream: [{ content: '画面の説明' }, { content: '答え' }], visionDirect: { [GPT_OSS]: false },
    })
    await runEngineTurn(makeSpec({ model: GPT_OSS, images: img(3), twoStageVision: true }), ports)
    expect(streams(log)[0].model).toBe(QWEN_VL)
    expect(emits(log).some((e) => e.msg?.content === STOP)).toBe(false)
  })

  it('GLM へ直に4枚: 止めずに送る', async () => {
    const { ports, log } = makePorts({ stream: [{ content: '答え' }] })
    await runEngineTurn(makeSpec({ model: GLM, images: img(4) }), ports)
    expect(streams(log).map((e) => e.model)).toEqual([GLM])
    expect(emits(log).some((e) => e.msg?.content === STOP)).toBe(false)
  })
})

describe('P2: 画像を受け取れなかったモデルから Qwen3-VL へ回す所', () => {
  it('直に4枚を渡して画像を受け取らない 400: false は記録するが Qwen3-VL へは送らず、「で読み取ります」も出ない', async () => {
    const { ports, log } = makePorts({
      stream: [{ content: '', throwMessage: '400 image_url is not supported' }, { content: '届いてはいけない' }],
    })
    const r = await runEngineTurn(makeSpec({ model: GLM, images: img(4) }), ports)
    expect(r).toEqual({ endedWithError: false })
    expect(log).toContainEqual({ tag: 'vision.record', model: GLM, supported: false })
    expect(streams(log).map((e) => e.model)).toEqual([GLM])
    expect(emits(log).some((e) => String(e.msg?.content ?? '').includes('で読み取ります'))).toBe(false)
    expect(emits(log).some((e) => e.kind === 'append' && e.msg?.content === STOP && e.msg?.toolNote === true)).toBe(true)
  })

  it('3枚なら回して Qwen3-VL へ送る（「で読み取ります」が出る）', async () => {
    const { ports, log } = makePorts({
      stream: [{ content: '', throwMessage: '400 image_url is not supported' }, { content: '答え' }],
    })
    await runEngineTurn(makeSpec({ model: GLM, images: img(3) }), ports)
    expect(streams(log).map((e) => e.model)).toEqual([GLM, QWEN_VL])
    expect(emits(log).some((e) => String(e.msg?.content ?? '').includes('で読み取ります'))).toBe(true)
  })
})

describe('P3: ツールの崩れで、直に渡した画像を文章にする', () => {
  it('直に4枚を渡したモデルが本文にツールの書式を書く: Qwen3-VL への chatStream は0回', async () => {
    const { ports, log } = makePorts({ stream: [{ content: markup }, { content: '次' }, { content: '次' }] })
    await runEngineTurn(makeSpec({ model: GLM, images: img(4) }), ports)
    expect(streams(log)[0].model).toBe(GLM)
    expect(streams(log).some((e) => e.model === QWEN_VL)).toBe(false)
    // 文は足さない（案内も読み取りの status も出さず、今の「読めなかった」の道を通る）
    expect(emits(log).some((e) => e.kind === 'append' && e.msg?.content === STOP)).toBe(false)
    expect(emits(log).some((e) => e.kind === 'status' && e.value === '画像を読み取っています…')).toBe(false)
  })

  it('3枚なら Qwen3-VL が画像を読む（比較）', async () => {
    const { ports, log } = makePorts({ stream: [{ content: markup }, { content: '画面の説明' }, { content: '次' }, { content: '次' }] })
    await runEngineTurn(makeSpec({ model: GLM, images: img(3) }), ports)
    expect(streams(log).some((e) => e.model === QWEN_VL)).toBe(true)
  })
})
