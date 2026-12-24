import { describe, it, expect } from 'vitest'
import {
  visionSupportOf, shouldTryImagesDirectly, VISION_SUPPORT_TTL_MS, type LearnStore,
} from '../src/shared/modelLearning'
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

// 原本が「画像を捨てる」（vision: ignored）と書くモデルは、覚えた記録より先に「読めない」とする。
const GPT_OSS = 'gpt-oss-120b'
const MEDLLM = 'preview/Weblab-MedLLM-gpt-oss-120b'
const QWEN_VL = 'preview/Qwen3-VL-30B-A3B-Instruct'
const NOW = 1_800_000_000_000
const recent = (supported: boolean): LearnStore => ({
  [GPT_OSS]: { supported, at: NOW - 1000 },
  [MEDLLM]: { supported, at: NOW - 1000 },
})

describe('visionSupportOf: ignored は記録より先', () => {
  it('gpt-oss-120b は記録が無くても false', () => {
    expect(visionSupportOf({}, GPT_OSS, NOW)).toBe(false)
    expect(shouldTryImagesDirectly({}, GPT_OSS, NOW)).toBe(false)
  })
  it('30日以内に「読める」と覚えていても false', () => {
    const store = recent(true)
    expect(store[GPT_OSS].at).toBeGreaterThan(NOW - VISION_SUPPORT_TTL_MS)
    expect(visionSupportOf(store, GPT_OSS, NOW)).toBe(false)
    expect(shouldTryImagesDirectly(store, GPT_OSS, NOW)).toBe(false)
  })
  it('preview/Weblab-MedLLM-gpt-oss-120b は記録が無ければ null、覚えていれば true', () => {
    expect(visionSupportOf({}, MEDLLM, NOW)).toBeNull()
    expect(visionSupportOf(recent(true), MEDLLM, NOW)).toBe(true)
  })
})

const h: TurnHelpers = {
  formatChatError, condenseReasoning, hasTextToolMarkup, stripToolMarkup, unexecutedToolWarning,
  claimsFileChange, unexecutedChangeWarning, stripRepeatedGuidance, isToolArgsComplete, isToolUnsupportedError,
  isImageUnsupportedError, toolStatusLabel, modelLabel, pickBestModel, writingTools: WRITING_TOOLS,
  extractUrls, wantsWebSearch, toolsFor, planSend, planCompact, compactPrompt, acceptSummary, compactSource,
  searchStatusContext,
}

describe('本物の shouldTryImagesDirectly を通した二段構え', () => {
  it('記録に gpt-oss の true が入っていても、最初の chatStream は Qwen3-VL で、二段構えの知らせが出る', async () => {
    const store = recent(true)
    const log: any[] = []
    let idx = 0
    const script = [{ content: '画面の説明' }, { content: '答え' }]
    const ports: EngineTurnPorts = {
      emit: (ev) => { log.push({ tag: 'emit', ev }) },
      chatStream: async (req, onDelta, onAbortReady) => {
        log.push({ tag: 'chatStream', model: req.model })
        const s = script[idx++]
        if (!s) throw new Error('stream script exhausted')
        onAbortReady(() => {})
        onDelta(s.content)
        return { usage: undefined, aborted: false, toolCalls: undefined, reasoningText: undefined }
      },
      chatOnce: async () => ({ content: '', usage: null }),
      getHistory: () => [],
      buildSystemPrompt: () => 'システム',
      onUserMessage: () => {},
      executeTool: async () => 'ok',
      getSearchConfig: async () => null,
      fetchPagesBlock: async () => '',
      autoSearchBlock: async () => '',
      notifyActivity: () => {},
      setAbort: () => {},
      usage: { check: () => ({ allowed: true }), record: () => {}, estimate: (t) => estimateTokens(t) },
      toolSupport: { shouldSendTools: () => true, isKnownToolCapable: () => false, record: () => {} },
      vision: {
        shouldTryDirect: (model) => shouldTryImagesDirectly(store, model, NOW),
        record: () => {},
        defaultModel: () => QWEN_VL,
      },
      compactWarnOnce: () => false,
      compactFailures: { blocked: () => false, failed: () => {} },
      writeWatch: { finish: async () => null },
      h,
    }
    const spec: EngineTurnSpec = {
      rawText: 'この画面を見て', images: ['data:image/png;base64,img0'], assetBlock: '', apiKey: 'key-1',
      model: GPT_OSS, models: [{ id: GPT_OSS }, { id: QWEN_VL }], maxRounds: 5, toolsProjectDir: '/proj',
      convDir: '/proj', errorPrefix: '', twoStageVision: true, routedModel: null, hasRag: false, turnOpts: {},
      snapshotId: 'snap-1', snapshotLabel: 'x',
    }
    await runEngineTurn(spec, ports)
    const streams = log.filter((e) => e.tag === 'chatStream')
    expect(streams[0].model).toBe(QWEN_VL)
    const texts = log.filter((e) => e.tag === 'emit').map((e) => String(e.ev.msg?.content ?? ''))
    expect(texts.some((t) => t.includes('」で読み取り、「'))).toBe(true)
  })
})
