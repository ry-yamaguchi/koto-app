// chatCompact.ts — 【🗂 まとめる】と自動のまとめの、さくらへ頼む部分（runCompact から切り出した）。
//
// ここは emit を呼ばない（掟7）。画面に出す status の2つの emit は、chatTurn.ts の runCompact が持つ。
// chatTurn.ts からは型だけを import type で引く（値を引くと循環する）。
//
// 返事が出力の上限（finish_reason が 'length'）で止まったときは、その返事をまとめとして受け入れず、
// 失敗にする（途中で切れた返事を、会話の古い部分の代わりに送り続けないため）。

import type { EngineTurnPorts, EngineTurnSpec, TurnMessage, CompactPlanLike } from './chatTurn'
import { isSdkTimeoutError } from './chatTimeouts'
import { stripRemoteHead, classifyFailure } from './failureText'
import { joinFailureDetail } from './failureDetail'
import { isOutputLimit, outputLimitCompactText } from './outputLimit'

/**
 * ⏹ 停止による例外かどうか（main/sakura/engine.ts の runSakuraStream の catch とまったく同じ判定）。
 *
 * ── なぜここに複製するか（0.3.50・roadmap「次の改善2件」その1）─────────────
 * shared は main（electron 依存）を import できないので、判定ロジックをここへ複製する。
 * まとめが呼ぶ ports.chatOnce の実体（main/sakura/engine.ts の runSakuraChat）は、
 * ⏹ 停止時に openai SDK の APIUserAbortError を **catch せずそのまま投げる**設計にした
 * （engine.ts のコメント参照）。ここで「それはエラーではなく⏹停止」と判定し直す。
 * main 側の判定を直したら、ここも合わせて直すこと。
 */
export function isAbortError(e: any): boolean {
  return e?.name === 'APIUserAbortError' || /abort/i.test(e?.message ?? '')
}

/**
 * まとめ作りが**待ち時間の上限**で終わったかどうか（2026-09-23 検分の指摘1）。
 *
 * ── なぜ要るか ────────────────────────────────────────────────
 * runSakuraChat に NON_STREAM_TIMEOUT_MS を入れたことで、まとめ作りが初めて時間切れで
 * 終わるようになった。そのとき投げられるのは openai の APIConnectionTimeoutError で、
 * message は 'Request timed out.'。上の isAbortError（/abort/i）には当たらないので、
 * そのまま formatChatError へ落ち、画面に **英語のまま**「⚠️ エラー: Request timed out.」と
 * 出ていた（手動の【🗂 まとめる】は r.error を直接吹き出しにする）。
 * 判定は shared/chatTimeouts.ts の一元定義（isSdkTimeoutError）を使う。
 */
export function isCompactTimeout(e: any): boolean {
  return isSdkTimeoutError(e)
}

/** まとめ作りの結果。手動で押したときは**理由も見せる**ので、失敗を文言で返す。
 *  ⏹ 停止（isAbortError）はエラー文言にせず別枠で返す：呼び出し元がターンごと終える判断をする。
 *  時間切れ（timedOut）も別枠：文言は chatTimeouts.ts の一元定義から作る（秒数を手で書かない）。 */
export type CompactOutcome = { msg: TurnMessage } | { error: string; called?: boolean } | { aborted: true } | { timedOut: true }
// error・timedOut のうち、API を実際に呼んだうえでの失敗は called: true（timedOut は常にそう）。
// 呼ぶ前に断った回（キーが無い・利用額の上限）は called を付けない＝失敗の数に入れない。

/** 自動のまとめを、同じ鍵で続けて何回失敗したら止めるか（P-235。1か所）。 */
export const COMPACT_FAILURE_LIMIT = 3

/** 失敗を数える鍵（会話・モデル・plan.from）。plan.from はまとめが成功すると変わるので、成功・モデルの変更で数え直しになる。
 *  JSON にするので、パスに `|` などが入っていても会話の部分を取り違えない（main の compactState.ts が会話の分だけを捨てる）。 */
export function compactFailureKey(convDir: string | null, model: string, from: number): string {
  return JSON.stringify([convDir ?? '@chat-app', model, from])
}

/** さくらへ頼む前の確かめ。通れば null、断るときは called を付けない失敗（失敗の数に入れない）。 */
export async function compactRefusal(
  spec: Pick<EngineTurnSpec, 'apiKey' | 'model'>,
  ports: EngineTurnPorts,
): Promise<{ error: string } | null> {
  if (!spec.apiKey || !spec.model) return { error: 'さくらのAI Engine のキーが登録されていないため、まとめを作れません。' }
  // 予算の上限に達しているときは作らない（まとめのために上限を超えない）。
  if (!(await ports.usage.check()).allowed) {
    // W-6: 止まる基準はキーごとの上限なので、案内先も ⚙️ 設定ではなく 認証情報 にそろえる。
    return { error: '利用額が上限に達しているため、まとめを作れません。上限は認証情報で変えられます。' }
  }
  return null
}

/** 材料には**書き込み・実行の実況も混ぜる**（どのファイルを変えたかは本文に残らない）。 */
export function compactMessagesOf(
  ports: EngineTurnPorts,
  history: TurnMessage[],
  plan: CompactPlanLike,
): { system: string; user: string } {
  return ports.h.compactPrompt(plan.base, ports.h.compactSource(history, plan.from, plan.to))
}

/** まとめ作りの出力の上限（トークン）。考えるだけで上限に届くモデルがあるので、余裕を持たせる。 */
export const COMPACT_MAX_TOKENS = 8192

/** さくらへ頼み、結果を返す（emit しない）。呼ぶ前の確かめ（compactRefusal）は済んでいる前提。 */
export async function compactCall(
  spec: Pick<EngineTurnSpec, 'apiKey' | 'model'>,
  ports: EngineTurnPorts,
  plan: CompactPlanLike,
  prompt: { system: string; user: string },
): Promise<CompactOutcome> {
  const { apiKey, model } = spec
  const { system, user } = prompt
  try {
    const res = await ports.chatOnce({
      apiKey,
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      // 推論型モデルは考えるだけで上限に達し、本文にたどり着けないことがある
      // （2026-08-20 実機: 2048 では思考の途中で打ち切られていた）。上限に余裕を持たせ、考える量も減らす。
      maxTokens: COMPACT_MAX_TOKENS,
      lightThinking: true,
    })
    await ports.usage.record(
      model,
      res.usage?.prompt_tokens ?? (await ports.usage.estimate(system + user)),
      res.usage?.completion_tokens ?? (await ports.usage.estimate(res.content ?? '')),
    )
    // 出力の上限で止まった返事は、見出し付きの正しいまとめに見えても受け入れない（途中で切れている）。
    // API は呼んだので失敗の数に入る。原文は詳細に残す。
    if (isOutputLimit(res.finishReason)) {
      return { error: joinFailureDetail(outputLimitCompactText(ports.h.modelLabel(model)), 'finish_reason: length'), called: true }
    }
    const text = ports.h.acceptSummary(res.content ?? '')
    if (!text) return { error: `「${ports.h.modelLabel(model)}」の返事からまとめを作れませんでした。別のモデルでお試しください。`, called: true }
    return { msg: { role: 'assistant', content: text, summary: { upTo: plan.to, mark: plan.mark } } }
  } catch (e: any) {
    // ⏹ 停止はエラーではない。まとめ以外の失敗（ネットワーク断・空応答等）と区別して返す
    // （呼び出し元の分岐先が全く違う: エラーは「黙って続ける・1度だけ警告」、⏹停止は「ターンごと終える」）。
    if (isAbortError(e)) return { aborted: true }
    // 時間切れは formatChatError へ渡さない（該当分岐が無く、SDK の 'Request timed out.' が
    // **英語のまま**画面に出る）。利用者向けの日本語は chatTimeouts.ts の一元定義から作る。
    if (isCompactTimeout(e)) return { timedOut: true }
    // 呼んだ（＝お金がかかったかもしれない）かは、さくらへ届かなかったと分かる失敗だけ偽（P-235b）。見分けられない・届いたか分からない失敗は数える側。
    // SDK の再試行で、どれか1回の試みが届いたかもしれないときは、投げられた最後の失敗が「届かなかった」でも数える
    // （engine.ts の runSakuraChat が mayHaveReached を付ける）。
    const reached = (e as { mayHaveReached?: unknown } | null)?.mayHaveReached === true
    return { error: ports.h.formatChatError(stripRemoteHead(e), 'sakura', e, 'compact'), called: reached || classifyFailure(e).sent !== 'no' }
  }
}
