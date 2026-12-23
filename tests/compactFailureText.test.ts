// P-239: 【🗂 まとめる】・自動のまとめの失敗の文から「送信」を外す。
// 見分けは formatChatError の1か所のまま、用途（'compact'）で文だけを替える。チャット（'chat'・既定）の文は1文字も変えない。
import { describe, it, expect } from 'vitest'
import OpenAI from 'openai'
import * as fs from 'fs'
import * as path from 'path'
import { formatChatError } from '../src/shared/aiToolsCore'
import { splitFailureDetail } from '../src/shared/failureDetail'
import { runCompact, type EngineTurnPorts } from '../src/shared/chatTurn'

const statusError = (status: number, message: string) => Object.assign(new Error(message), { status })
const connection = (code: string) => new OpenAI.APIConnectionError({ cause: new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) }) })

const compactOf = (e: Error) => formatChatError(e.message, 'sakura', e, 'compact')
const chatOf = (e: Error) => formatChatError(e.message, 'sakura', e)

// 分岐ごとの、まとめの文（詳細を除いた本文）の全文
const CASES: Array<[string, () => Error, string]> = [
  ['使えないモデル', () => statusError(400, '400 This model is not available'), '選んだモデルは使えませんでした。モデルを選び直してください。'],
  ['429', () => statusError(429, '429 Too Many Requests'), '混み合っていて、まとめを作れませんでした。続くときは、さくらのコントロールパネルで月ごとの利用枠を確認してください。'],
  ['会話が長すぎる', () => statusError(400, "This model's maximum context length is 4096 tokens"), 'まとめる量が多すぎて、まとめを作れませんでした。別のモデルでお試しください。'],
  ['回線が無い', () => connection('ENOTFOUND'), 'インターネットに接続できませんでした。接続を確認し、再度お試しください。'],
  ['404', () => statusError(404, 'Not Found'), '選んだモデルが見つかりません（404）。モデルを選び直してください。'],
  ['500 番台', () => statusError(503, 'Service Unavailable'), 'AI のサービス側で一時的な問題が起きています。しばらく待って、再度お試しください。'],
  ['見分けられない英語の原文', () => new Error('something odd'), 'まとめを作れませんでした。'],
]

describe("formatChatError の用途 'compact'", () => {
  for (const [name, make, sentence] of CASES) {
    it(`${name}: 文は決めた全文・「送信」を言わない・原文は詳細に残る`, () => {
      const e = make()
      const { text, detail } = splitFailureDetail(compactOf(e))
      expect(text).toBe(sentence)
      expect(text).not.toContain('送信')
      expect(detail).not.toBe('')
      expect(detail).toContain(e.message === 'Connection error.' ? 'ENOTFOUND' : e.message)
      expect(compactOf(e)).not.toContain('エラー:')
      expect(compactOf(e)).not.toContain('うまくいかないときは')
    })
  }

  it('回線断のほか、時間切れ・安全な接続も「再度送信」を言わない', () => {
    for (const code of ['ETIMEDOUT', 'CERT_HAS_EXPIRED', 'ECONNRESET']) {
      expect(compactOf(connection(code))).not.toContain('送信')
      if (code !== 'CERT_HAS_EXPIRED') expect(chatOf(connection(code))).toContain('再度送信してください') // チャットは今までどおり
    }
  })

  it('チャット（既定）の文は変わらない: 同じ失敗で、用途を chat と明示しても既定と同じ・「送信」を言う分岐は言い続ける', () => {
    for (const [, make] of CASES.slice(0, 7)) {
      const e = make()
      expect(formatChatError(e.message, 'sakura', e, 'chat')).toBe(chatOf(e))
    }
    expect(chatOf(statusError(429, '429'))).toContain('再度送信し')
    expect(chatOf(statusError(404, 'Not Found'))).toContain('再度送信してください')
    expect(chatOf(new Error('something odd'))).toContain('エラー: something odd')
  })

  it('401・403・日本語の文のそのまま渡しは、チャットと同じ（もともと「送信」を言わない）', () => {
    for (const e of [statusError(401, 'Unauthorized'), statusError(403, 'Forbidden'), new Error('Koto の日本語の文です。')]) {
      expect(compactOf(e)).toBe(chatOf(e))
      expect(compactOf(e)).not.toContain('送信')
    }
  })
})

describe('runCompact: 手動の【🗂 まとめる】と自動の警告の文に「再度送信」が出ない', () => {
  const HISTORY = [{ role: 'user', content: 'アプリを作りたい' }, { role: 'assistant', content: 'どんなアプリですか' }] as any[]
  const PLAN = { base: null, from: 0, to: 2, mark: 'm1' }
  const portsThrowing = (thrown: unknown): EngineTurnPorts => ({
    emit: () => {},
    chatOnce: async () => { throw thrown },
    usage: { check: () => ({ allowed: true }), record: () => {}, estimate: (t: string) => t.length },
    h: { compactPrompt: () => ({ system: 's', user: 'u' }), acceptSummary: (t: string) => t, compactSource: () => '', modelLabel: (m: string) => m, formatChatError },
  } as unknown as EngineTurnPorts)

  for (const [name, make, sentence] of [CASES[1], CASES[0]]) {
    it(`${name}: runCompact の文は用途 compact の文で、呼んだ数え方は届いた失敗として called: true`, async () => {
      const r: any = await runCompact({ apiKey: 'k', model: 'm' }, portsThrowing(make()), HISTORY, PLAN)
      expect(splitFailureDetail(r.error).text).toBe(sentence)
      expect(r.error).not.toContain('再度送信')
      expect(r.called).toBe(true)
    })
  }

  it('runCompact は第4引数に compact を渡す（chat の文のままだと落ちる）', async () => {
    const seen: unknown[] = []
    const ports = portsThrowing(statusError(429, '429'))
    ;(ports.h as any).formatChatError = (...args: unknown[]) => { seen.push(args[3]); return 'x' }
    await runCompact({ apiKey: 'k', model: 'm' }, ports, HISTORY, PLAN)
    expect(seen).toEqual(['compact'])
  })
})

describe('h を作る双子は同じ formatChatError を渡す', () => {
  it('main（turnRunner.ts）も renderer（useAiChat.ts）も、aiToolsCore の同じ関数（renderer は aiTools.ts の再公開）を h に入れる', () => {
    const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
    expect(read('src/main/chat/turnRunner.ts')).toContain('  formatChatError,\n  condenseReasoning,')
    expect(read('src/renderer/hooks/useAiChat.ts')).toContain('      formatChatError,\n      condenseReasoning,')
    expect(read('src/renderer/aiTools.ts')).toContain('formatChatError')
  })
})
