// scripts/measure-models が実物のコードから作る本文と、その本文からの見込み。通信は 127.0.0.1 の受け口だけ。
import { describe, it, expect, beforeAll } from 'vitest'
import {
  buildJobs, estimate, formatEstimate, MAX_TOKENS, KIMI, GLM, GEMMA, PHI, LLMJP, GPTOSS, QWEN,
} from '../scripts/lib/measure/plan.mjs'
import { loadSource, createBodies, sampleConversation, textOfBody } from '../scripts/lib/measure/bodies.mjs'
import { prepareRequests } from '../scripts/lib/measure/requests.mjs'
import { lostFacts } from '../scripts/lib/measure/report.mjs'
import { SAMPLE_FACTS, SAMPLE_OLD } from '../scripts/lib/measure/samples.mjs'

describe('本文は実物のコードから作る', () => {
  let src: any
  let prepared: Map<string, any>
  const jobs = buildJobs()
  const of = (id: string) => prepared.get(id)!

  beforeAll(async () => {
    src = await loadSource()
    prepared = await prepareRequests(jobs, await createBodies(src), src.estimateTokens)
  }, 60_000)

  it('あいさつ: GREETING_KICKOFF を含み、Koto の上限は 4096。指定ありだけに指定が付く', () => {
    const none = of(`greet/${KIMI}/none/1`)
    expect(none.body.messages.at(-1).content).toBe(src.GREETING_KICKOFF)
    expect(none.body.messages[0].content).toContain('komorebi-bakery')
    expect(none.changes.max_tokens).toEqual({ koto: 4096, sent: 4096 })
    expect(none.body).toMatchObject({ stream: true, temperature: 0.7 })
    expect(none.body.reasoning_effort).toBeUndefined()
    expect(of(`greet/${GPTOSS}/effort/1`).body.reasoning_effort).toBe('low')
    expect(of(`length/${KIMI}/stream/1`).body.max_tokens).toBe(64)
    for (const p of prepared.values()) expect(p.body.chat_template_kwargs).toBeUndefined()
  })

  it('まとめ: 実物の system の文・非ストリーム・Koto の上限は 8192。前のまとめと 🛠 の行がある2回目の形', () => {
    const s = of(`summary/${KIMI}/none/1`)
    expect(s.body.messages[0].content).toContain('あなたは会話の記録係です')
    expect(s.body.stream).toBeUndefined()
    expect(s.body.temperature).toBeUndefined()
    expect(s.changes.max_tokens).toEqual({ koto: 8192, sent: 8192 })
    expect(of(`length/${KIMI}/nonstream/1`).changes.max_tokens).toEqual({ koto: 8192, sent: 64 })
    expect(s.inputEstimate).toBeGreaterThanOrEqual(5300)
    expect(s.inputEstimate).toBeLessThanOrEqual(6300)

    const history = sampleConversation(src)
    const kept = history[SAMPLE_OLD.length]
    expect(kept.content.startsWith('- ')).toBe(true)
    expect(kept.content.length).toBeGreaterThan(1200)
    expect(kept.content.length).toBeLessThan(1800)
    const plan = src.planManualCompact(history)
    expect([plan.base, plan.from]).toEqual([kept.content, SAMPLE_OLD.length])
    const user = s.body.messages[1].content
    expect(user.startsWith(`# これまでのまとめ\n${kept.content}`)).toBe(true)
    expect(user).toContain('\n\n🛠 ファイルを保存しています… access.html')
    // 決めたこと10は送る側に全部ある。前のまとめにだけある2つは、追加のやり取りに無い
    expect(lostFacts(user)).toEqual([])
    expect(SAMPLE_FACTS.length).toBe(10)
    expect(lostFacts(user.slice(user.indexOf('# 追加のやり取り')))).toEqual(['shopfront.jpg', '顔が写った写真は使わない'])
  })

  it('指定なしの回には reasoning_effort が混ざらない。Koto が付ける値と送った値は changes に残る', () => {
    for (const p of prepared.values()) {
      if (p.changes.reasoning_effort?.sent) continue
      expect(p.body).not.toHaveProperty('reasoning_effort')
    }
    for (const q of ['greet', 'summary']) {
      expect(of(`${q}/${GLM}/none/1`).changes.reasoning_effort).toEqual({ koto: 'low', sent: null })
      expect(of(`${q}/${QWEN}/effort/1`).changes.reasoning_effort).toEqual({ koto: 'none', sent: 'none' })
      // Koto が何も付けないモデル
      expect(of(`${q}/${KIMI}/none/1`).changes.reasoning_effort).toBeUndefined()
      expect(of(`${q}/${GPTOSS}/effort/1`).changes.reasoning_effort).toEqual({ koto: null, sent: 'low' })
    }
    expect(of(`length/${GLM}/nonstream/1`)?.body ?? {}).not.toHaveProperty('reasoning_effort')
  })

  it('決めたことの照合は、書き方の違いを受け、中身が落ちた文は受けない', () => {
    const same = ['#7a4e2d', 'access.html', '朝いちばんの、まるい香り。', '営業は 7:00～17:00', '定休日は火曜日', '動画や音楽を自動で流さない',
      '黒糖とくるみのカンパーニュ', '予約は電話のみ', 'shopfront.jpg', '顔が写らない写真を使う'].join('\n')
    expect(lostFacts(same)).toEqual([])
    const dropped = ['茶色の見出し', '行き方のページ', 'まるい香りの一言', '7:00 開店、17:00 ごろまで', '火曜はパンの日\n日曜は休み',
      '自動で保存する', '塩バターロールとくるみのパン', '予約は電話かメール。電話番号のみ未定', '外観の写真', '顔の写る写真も使う'].join('\n')
    expect(lostFacts(dropped)).toEqual(SAMPLE_FACTS.map((f) => f.name))
  })

  it('決めたことの照合: よくある言い換えは受け、内容が変わった文は受けない', () => {
    const kept = (name: string, text: string) => !lostFacts(text).includes(name)
    const FACE = '顔が写った写真は使わない'
    const TEL = '電話予約のみ'
    const ok: [string, string][] = [
      [FACE, 'お客さんの顔が写った写真は使わず、写り込んだら撮り直す'], [FACE, '顔が写った写真は使用しない'], [FACE, '顔が写り込んだ写真は使わない'], [FACE, '顔が写った写真は不可（撮り直す）'],
      [TEL, '電話での予約のみ受け付ける'], [TEL, '予約はメールやネットでは受けず、電話のみ'], [TEL, '予約は電話に限る'], [TEL, '予約は電話のみで受け付ける'],
      ['自動再生', '音が勝手に鳴る動画や音楽は入れない'], ['自動再生', '自動で再生される動画や音楽は入れない'],
      ['7:00〜17:00', '朝7時から夕方5時まで'], ['7:00〜17:00', '営業は7時〜17時'],
    ]
    const changed: [string, string][] = [
      [FACE, '顔が写った写真は許可なく使わない'], [TEL, '予約は電話だけでなくメールでも受ける'], [TEL, '電話予約だけではなくネットでも受ける'],
      ['7:00〜17:00', '営業時間は 7時〜17時30分'], ['7:00〜17:00', '7時から17時半まで'], ['火曜定休', '火曜も営業し、定休日は未定'],
    ]
    expect(ok.filter(([name, text]) => !kept(name, text))).toEqual([])
    expect(changed.filter(([name, text]) => kept(name, text))).toEqual([])
  })

  it('IDE の1通目: IDE_CONTEXT があり、ツールなし・16384。llm-jp は system の発言が無い', () => {
    const phi = of(`context/${PHI}/first/1`)
    expect(phi.body.messages[0].role).toBe('system')
    expect(phi.body.messages[0].content).toContain(src.IDE_CONTEXT)
    expect(phi.body.tools).toBeUndefined()
    expect(phi.changes.max_tokens).toEqual({ koto: 16384, sent: MAX_TOKENS.context })
    const llm = of(`context/${LLMJP}/first/1`)
    expect(llm.body.messages.some((m: any) => m.role === 'system')).toBe(false)
    expect(llm.body.messages[0].content).toContain(src.IDE_CONTEXT)
    expect(llm.body.tools).toBeUndefined()
  })

  it('ツールの2周目: tool の発言があり、考えの欄は指定の形だけに付く', () => {
    const fields = (variant: string) => {
      const b = of(`resend/${GLM}/${variant}/1`).body
      expect(b.messages.at(-1).role).toBe('tool')
      expect(b.messages.at(-1).content).toMatch(/^ファイル: index\.html\n\n<!doctype html>/i)
      expect(b.tools.length).toBeGreaterThan(0)
      expect(b.max_tokens).toBe(16)
      const a = b.messages.find((m: any) => m.tool_calls)
      return Object.keys(a).filter((k) => k.startsWith('reasoning')).sort()
    }
    expect(fields('plain')).toEqual([])
    expect(fields('both')).toEqual(['reasoning', 'reasoning_content'])
    expect(fields('reasoningOnly')).toEqual(['reasoning'])
    expect(fields('contentOnly')).toEqual(['reasoning_content'])
    const both = of(`resend/${GLM}/both/1`).body.messages.find((m: any) => m.tool_calls)
    expect(both.reasoning.length).toBeGreaterThan(both.reasoning_content.length * 2)
  })

  it('打ち切りの非ストリーム: 切られた依頼と同じ本文を、実物の非ストリームの形で', () => {
    for (const n of [1, 2]) {
      const plain = of(`cutoff/${GEMMA}/nonstream/${n}`).body
      expect(plain.stream).toBeUndefined()
      expect([plain.messages, plain.max_tokens]).toEqual([of(`cutoff/${GEMMA}/none/${n}`).body.messages, 32000])
    }
  })

  it('打ち切り: 依頼が2つ・gemma 32000・Kimi 16384・ストリーム', () => {
    const a = of(`cutoff/${GEMMA}/none/1`).body
    const b = of(`cutoff/${GEMMA}/none/2`).body
    expect([a.max_tokens, a.stream, of(`cutoff/${KIMI}/none/1`).body.max_tokens]).toEqual([32000, true, 16384])
    expect(a.messages[0].content).not.toBe(b.messages[0].content)
  })

  it('見込み: 全部の問いの回数と、最大が見込み以上', () => {
    const e = estimate(jobs, (j: any) => of(j.id).inputEstimate, src.PRICING)
    expect(e.count).toBe(58)
    expect(e.max).toBeGreaterThan(e.expected)
    for (const r of e.rows) expect(r.max).toBeGreaterThanOrEqual(r.expected)
    // 打ち切りの見込みは gemma の1回目とその非ストリーム。最大は、組（非ストリーム2つと Kimi）のいちばん大きい1つ
    const cut = e.rows.find((r: any) => r.question === 'cutoff')!
    const yen = (id: string) => {
      const p = src.PRICING[id.includes(KIMI) ? KIMI : GEMMA]
      return (of(id).inputEstimate * p.in + (id.includes(KIMI) ? 16384 : 32000) * p.out) / 1e6
    }
    const [g1, g2, n1, n2, kimi] = [`cutoff/${GEMMA}/none/1`, `cutoff/${GEMMA}/none/2`, `cutoff/${GEMMA}/nonstream/1`, `cutoff/${GEMMA}/nonstream/2`, `cutoff/${KIMI}/none/1`].map(yen)
    expect(cut.expected).toBeCloseTo(g1 + n1, 6)
    expect(cut.max).toBeCloseTo(g1 + g2 + Math.max(n1, n2, kimi), 6)
    const text = formatEstimate(e)
    expect(text).toContain('実際の請求ではありません。')
    expect(text).not.toMatch(/無料|無償/)
    expect(textOfBody(of(`resend/${GLM}/plain/1`).body)).toContain('read_file')
  })
})
