// chatTurn.ts — AI Engine 経路の1ターン（予算チェック〜vision判断〜まとめ〜ストリーミング〜
// エージェントループ）を、React / window / electron に依存しない形に切り出したもの（B'-3a）。
//
// ── なぜ（B'-3）───────────────────────────────────────────────
// これまでは useAiChat.ts の send() の中に、この一連の処理がそのままぶら下がっていた。
// 次の段（B'-3b）でこのループを main プロセスで動かす。切り出した時点でループの振る舞い
// （出来事の並び）を node のテストで固定できるので、「main へ移しても何も変わらない」ことを
// 同じテストで保証できる。
//
// このループを動かすのは main プロセスの chat/turnRunner.ts（`chatTurn:start` が runEngineTurn を呼ぶ）。
// renderer の useAiChat.ts は、手動の【🗂 まとめる】で runCompact を呼ぶだけで、ループは動かさない。
// 利用者から見える振る舞いは1ミリも変えていない——外部への接点（画面更新・API呼び出し・使用量記録・
// ツール実行など）をすべて「差し込み口（ports）」にして、呼び出し側（turnRunner.ts の buildMainPorts）が
// 本物の実装から組み立てて渡す。画面に触るのは ports.emit だけ。
//
// 大原則: 対象コードはコピーして、識別子の置き換えだけを行っている。ロジックの「改善」は
// 一切していない。おかしいと思う箇所があってもそのまま移し、報告に書く。
// コメントもそのまま持ってきている（このリポジトリのコメントは「なぜ」を記録した資産）。

import { type ChatEvent } from './chatEvents'
// 失敗の吹き出し（「もう一度送る」の印つき・表示専用）は、ここ1か所で作る。
import { failureBubbleOf, undoEmptyBubble, requestTextOf, requestBubbleOf } from './chatFailure'
import { streamTimeoutMessage, compactTimeoutDetail, isSdkTimeoutError, type StreamTimeoutKind } from './chatTimeouts'
import { isToolError } from './toolExecCore'
import { stripRemoteHead, classifyFailure } from './failureText'
import { joinFailureDetail, foldFailureIntoDetail } from './failureDetail'
// 実行できなかった操作の呼び名は、実行中の見出しと**同じ表**から作る（掟10）。
import { toolActionName, unexecutedToolsNote } from './aiToolsCore'
// W-47: 既定モデル（Kimi K2.7 Code）を使っている最中は、その名前を「切り替えて」の案内に出さない。
import { DEFAULT_MODEL } from './modelInfo'
// W-21: 「上限を超えています」の知らせを、同じ会話・同じキー・同じ月で1度だけにするための鍵（下の usageWarned）。
import { hashKey, thisMonth } from './usageBudget'
import type { WriteFixMark, WriteCheckNotice } from './securityFindings'

// メッセージの形（renderer の ChatMessage と構造的に同じ。shared から renderer を import しない）
export type TurnMessage = {
  role: 'user' | 'assistant'
  content: string
  hidden?: boolean // AIへの内部指示など、画面に出さないメッセージ
  toolNote?: boolean // ツール実行状況の表示専用バブル。AIへは送らない（結果が伴わずモデルが混乱するため）
  images?: string[] // ユーザーが添付した画像（data URL）
  /** Claudeが請求・クレジット不足等で使えないとき、「さくらのAI Engineに切り替えて同じ内容を送り直す」
   *  ボタンをこのバブルに出すためのペイロード（ユーザー要望2026-07-12・確認方式のフォールバック）。 */
  offerAiEngineFallback?: { text: string; images?: string[] }
  /** ツール実行の回数上限で中断したとき、「続ける」ボタンをこのバブルに出す
   *  （従来は利用者が「続けて」と手入力する必要があった・ユーザー要望2026-07-23）。 */
  offerContinue?: boolean
  /** 公開先を変えたあとの案内の吹き出しに、「この公開先で動くか AI に確かめる」ボタンを出す印。
   *  確かめるのは押した時点の公開先なので、公開先の値は持たない。会話の保存に残る。 */
  offerTargetCheck?: true
  /** 失敗・時間切れ・画像の読み取りの失敗の吹き出しに、「もう一度送る」ボタンを出す印。
   *  付けるのは failureBubbleOf（chatFailure.ts）だけ。送り直す材料（依頼の文と画像）は持たない
   *  （画像のデータ URL を会話の保存に二重に入れないため）。会話の保存に残る。 */
  offerRetry?: true
  /** 書いた中身の点検（⚠️ の吹き出し）で見つけたものの印。ファイル・種類・行だけを持ち、値・文字数・見本は持たない。
   *  toolNote なので AI へは送らない。会話の保存に残る。 */
  writeFix?: WriteFixMark[]
  /** 推論モデル（Kimi K2.7 / gpt-oss 等）が本文を出す前に流してくる「思考」。
   *  待っている間に「いま何をしているか」を見せるための表示専用（2026-08-03 ユーザー要望）。
   *  **AIへは送り返さない**（費用が増え、モデルも混乱する）。**履歴ファイルにも保存しない**
   *  （本文の何倍にもなり chat.json が膨らむため。chatStorage.ts の保存時に落とす）。 */
  thinking?: string
  /** 🗂 これまでのやり取りのまとめ（content がまとめ本文）。
   *  会話が長くなったとき、古いぶんを**捨てずに**1件へ畳んだもの。
   *  画面には「🗂 ここまでの内容をまとめました」とだけ出し、本文は折りたたむ（CompactNote.tsx）。
   *  AIへは、この1件だけを履歴の先頭に置いて送る（historyCompact.ts）。 */
  summary?: { upTo: number; mark: string }
  /** そのやり取りがあった時刻（ISO 8601）。**古い会話には無い**（あとから付けない）。 */
  at?: string
}

// APIへ送る1メッセージ（tool_calls / tool 結果を含む OpenAI 互換形）。useAiChat.ts の ApiMsg と同じ形。
type ApiMsg = { role: string; content: any; tool_calls?: any[]; tool_call_id?: string }

// ストリーミング1回の要求と結果（window.electronAPI.sakura.chatStream と同じ形）
export type StreamRequest = { apiKey: string; model: string; messages: any[]; maxTokens: number; tools?: any[] }
// ⚠️ 仕様書は usage を `{...} | undefined` としていたが、実体（global.d.ts の sakura.chatStream /
// sakura.chat）は `{...} | null` を返す。呼び出し側（window.electronAPI.sakura.*）の実際の型に合わせた。
export type StreamResult = {
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null
  aborted?: boolean
  /** 待ち時間の上限（shared/chatTimeouts.ts）で打ち切ったとき。⏹ 停止（aborted）とは**別物**で、
   *  画面に出す言葉も分ける（押してもいないのに「停止しました」と出さないため・2026-09-23 実機）。 */
  timedOut?: StreamTimeoutKind
  toolCalls?: any[] | null
  reasoningText?: string | null
}

/** ターンの入力（送信の瞬間に確定する値）。 */
export type EngineTurnSpec = {
  rawText: string
  images: string[]
  assetBlock: string
  apiKey: string
  model: string
  models: { id: string }[]
  maxRounds: number
  toolsProjectDir: string | null
  /** 会話の置き場（main の convStore.ts が読み書きする dir キー）。ChatPanel は projectDir、
   *  ChatApp はセッション擬似 dir（shared/appChatDirs.ts の sessionDir）を渡す（B'-3e-b）。
   *  ツールの根 toolsProjectDir とは別物（例: ChatApp は toolsProjectDir が常に null でも、
   *  convDir は必ず持つ）。**必須**にしているのは、渡し忘れを型で止めるため
   *  （CLAUDE.md 掟10「任意の引数で機能を繋ぐと渡し忘れても誰も気づかない」の教訓）。 */
  convDir: string | null
  errorPrefix: string
  twoStageVision: boolean
  routedModel: string | null
  hasRag: boolean
  turnOpts: Record<string, unknown>
  snapshotId: string
  snapshotLabel: string
}

/** まとめ直す範囲（renderer の historyCompact.ts の CompactPlan と構造的に同じもの。名前は import しない）。 */
export type CompactPlanLike = { base: string | null; from: number; to: number; mark: string }

/** 純粋関数の束。呼び出し側が本物の実装（renderer の各モジュール）から組み立てて渡す。 */
export type TurnHelpers = {
  /** thrown は catch で受けた値そのもの。message だけでは、回線断と証明書の失敗（cause.code）を見分けられない。 */
  /** purpose: 'compact' は【🗂 まとめる】・自動のまとめの失敗（次にすることが「送信」でない文）。既定は 'chat'。 */
  formatChatError(msg: string, engine?: 'sakura' | 'claude', thrown?: unknown, purpose?: 'chat' | 'compact'): string
  condenseReasoning(text: string): string
  hasTextToolMarkup(text: string): boolean
  stripToolMarkup(text: string): string
  // currentModel は W-47（既定モデルのときは名前を出さない）。
  unexecutedToolWarning(sawMarkup: boolean, usedTools: boolean, currentModel?: string): string | null
  claimsFileChange(text: string): boolean
  unexecutedChangeWarning(claims: boolean, wrote: boolean, currentModel?: string): string | null
  /** 直前の返事と同一の案内段落（【試す】等の定型文）を取り除く（2026-08-30・aiToolsCore.ts）。 */
  stripRepeatedGuidance(content: string, prevAssistant: string | null | undefined): string
  // ⚠️ 仕様書は (name, argsJson) の2引数としていたが、実体（aiTools.ts）は
  // isToolArgsComplete(args) の1引数。呼び出し側（tc.function?.arguments のみ渡す）に合わせた。
  isToolArgsComplete(argsJson: string | undefined | null): boolean
  isToolUnsupportedError(msg?: string): boolean
  isImageUnsupportedError(msg?: string): boolean
  toolStatusLabel(name: string, argsJson: string): string
  modelLabel(id: string): string
  // ⚠️ 仕様書は string | null としていたが、実体（usage.ts）は候補が無くても既定モデルの
  // 文字列を返すため null にならない。呼び出し側（isKnownToolCapable(best) に渡す）に合わせた。
  pickBestModel(ids: string[]): string
  writingTools: readonly string[]           // WRITING_TOOLS
  extractUrls(text: string): string[]
  wantsWebSearch(text: string): boolean
  toolsFor(projectDir: string | null, hasSearch: boolean, hasRag: boolean): any[]
  planSend(history: TurnMessage[]): { role: string; content: string }[]
  planCompact(history: TurnMessage[]): CompactPlanLike | null
  // ⚠️ 仕様書は compactPrompt の第2引数・compactSource の返り値を string としていたが、
  // 実体（historyCompact.ts）は「本文列（メッセージの配列）」を受け渡す
  // （compactPrompt が内部で transcript() に変換する）。実装に合わせた。
  compactPrompt(base: string | null, source: TurnMessage[]): { system: string; user: string }
  acceptSummary(text: string): string | null
  compactSource(history: TurnMessage[], from: number, to: number): TurnMessage[]
  // ⚠️ 仕様書のTurnHelpers一覧に無いが、エージェントループ本体
  // （apiMessages の system プロンプト組み立て）が使っており、抜けると移せない。
  // aiContext.ts の同名関数をそのまま束ねたもの（純粋関数・renderer 依存無し）。
  searchStatusContext(hasSearch: boolean): string
}

/** 送信前の予算チェックの結果（main/usageStore.ts の checkBeforeRequest・shared/usageBudget.ts の
 *  checkBeforeRequestOf と同じ形）。 */
export type UsageCheckResult = { allowed: boolean; message?: string; warning?: string }

/** 副作用の差し込み口。
 *
 * ── T | Promise<T> について（B'-3b）────────────────────────────────
 * main 実装の ports は IPC 往復（async）になる。そこで、元々は同期だったメンバーの
 * 返り値を `T | Promise<T>` にし、呼び出し側（本文）で必ず `await` する形にした
 * （同期値をそのまま返す renderer の実装は変更不要。`await 値` は値をそのまま返すため）。
 * `emit` / `setAbort` / `notifyActivity` は fire-and-forget のままなので対象外
 *（main 実装は wc.send）。 */
export type EngineTurnPorts = {
  emit(ev: ChatEvent<TurnMessage>): void
  chatStream(req: StreamRequest, onDelta: (d: string) => void, onAbortReady: (abort: () => void) => void, onThinking: (d: string) => void): Promise<StreamResult>
  chatOnce(req: { apiKey: string; model: string; messages: any[]; maxTokens: number }): Promise<{ content?: string; usage?: { prompt_tokens?: number; completion_tokens?: number } | null }>
  getHistory(): TurnMessage[] | Promise<TurnMessage[]>
  buildSystemPrompt(): string | Promise<string>
  onUserMessage?(text: string, isFirst: boolean): void | Promise<void>
  approveToolCall?(name: string, args: string, scope?: { projectDir?: string | null; writeRoot?: string | null }): Promise<string | null>
  executeTool(name: string, argsJson: string, opts: Record<string, unknown>): Promise<string>
  buildRagBlock?: ((text: string) => Promise<string>) | undefined
  getSearchConfig(): Promise<unknown | null>
  fetchPagesBlock(urls: string[]): Promise<string>
  autoSearchBlock(text: string, search: unknown | null): Promise<string>
  notifyActivity(): void
  setAbort(fn: (() => void) | null): void
  /** ⏹ が押された事実を返す。ストリーム中断（setAbort 経由）はストリームの外では空振りするため、
   *  ループが各ラウンド冒頭でこれを見る（2026-09-04 実機）。 */
  stopRequested?: () => boolean
  usage: {
    /** allowed=false は止める（message を出す）。allowed=true で warning があるときは、止めないが
     *  上限を超えている（W-21: 「止める」設定がオフのとき）ので、作業中に1度だけ知らせる。 */
    check(): UsageCheckResult | Promise<UsageCheckResult>
    record(model: string, promptTokens: number, completionTokens: number): void | Promise<void>
    estimate(text: string): number | Promise<number>
  }
  toolSupport: {
    shouldSendTools(model: string): boolean | Promise<boolean>
    isKnownToolCapable(model: string): boolean | Promise<boolean>
    record(model: string, supported: boolean): void | Promise<void>
  }
  vision: {
    shouldTryDirect(model: string): boolean | Promise<boolean>
    record(model: string, supported: boolean): void | Promise<void>
    defaultModel(): string | Promise<string>
  }
  /** 「まとめ失敗の警告は1度だけ」の印。初回だけ true を返し、以後 false。 */
  compactWarnOnce(): boolean | Promise<boolean>
  /** 自動のまとめの失敗の数（P-235・お金の歯止め）。鍵は `compactFailureKey`（会話|モデル|plan.from）。
   *  同じ鍵で COMPACT_FAILURE_LIMIT 回続けて失敗したら blocked が true になり、自動のまとめの依頼を送らない。
   *  実体は main の turnRunner.ts の1か所（永続化しない）。手動の【🗂 まとめる】は見ない・数えない。 */
  compactFailures: {
    blocked(key: string): boolean | Promise<boolean>
    failed(key: string): void | Promise<void>
  }
  /** このターンで AI が書いたファイルの点検。ターンの終わりに1回だけ呼ぶ。問題が残っていなければ null。 */
  writeWatch: { finish(): Promise<WriteCheckNotice | null> }
  h: TurnHelpers
}

/**
 * Array.prototype.find の非同期版（B'-3b）。
 *
 * ── なぜ要るか ──────────────────────────────────────────────────
 * ports.toolSupport.isKnownToolCapable / shouldSendTools が `T | Promise<T>` になったため、
 * `ids.find(id => ports.toolSupport.isKnownToolCapable(id))` のように述語の中で呼ぶと、
 * 素の `.find()` は Promise を（常に truthy として）誤判定してしまう。
 * 先頭から順に await しながら最初の一致を返す、同じ選び方をする代わり。
 */
async function findAsync<T>(items: readonly T[], pred: (item: T) => boolean | Promise<boolean>): Promise<T | undefined> {
  for (const item of items) {
    if (await pred(item)) return item
  }
  return undefined
}

/** まったく同じツール呼び出し（名前＋引数）がこの回数だけ連続したら暴走とみなして中断する。
 *  周回数の上限（maxRounds）を 5→25 に引き上げた代わりの歯止め（2026-07-23）。
 *  2 = 「同じ呼び出しが3回目に入ったら止める」（1回の再試行は正常な挙動として許容する）。 */
export const REPEAT_LIMIT = 2

/**
 * ⏹ 停止による例外かどうか（main/sakura/engine.ts の runSakuraStream の catch とまったく同じ判定）。
 *
 * ── なぜここに複製するか（0.3.50・roadmap「次の改善2件」その1）─────────────
 * shared は main（electron 依存）を import できないので、判定ロジックをここへ複製する。
 * runCompact が呼ぶ ports.chatOnce の実体（main/sakura/engine.ts の runSakuraChat）は、
 * ⏹ 停止時に openai SDK の APIUserAbortError を **catch せずそのまま投げる**設計にした
 * （engine.ts のコメント参照）。ここで「それはエラーではなく⏹停止」と判定し直す。
 * main 側の判定を直したら、ここも合わせて直すこと。
 */
function isAbortError(e: any): boolean {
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
function isCompactTimeout(e: any): boolean {
  return isSdkTimeoutError(e)
}

/** まとめ作りの結果。手動で押したときは**理由も見せる**ので、失敗を文言で返す。
 *  ⏹ 停止（isAbortError）はエラー文言にせず別枠で返す：呼び出し元がターンごと終える判断をする。
 *  時間切れ（timedOut）も別枠：文言は chatTimeouts.ts の一元定義から作る（秒数を手で書かない）。 */
type CompactOutcome = { msg: TurnMessage } | { error: string; called?: boolean } | { aborted: true } | { timedOut: true }
// error・timedOut のうち、API を実際に呼んだうえでの失敗は called: true（timedOut は常にそう）。
// 呼ぶ前に断った回（キーが無い・利用額の上限）は called を付けない＝失敗の数に入れない。

/** 自動のまとめを、同じ鍵で続けて何回失敗したら止めるか（P-235。1か所）。 */
export const COMPACT_FAILURE_LIMIT = 3

/** 失敗を数える鍵（会話・モデル・plan.from）。plan.from はまとめが成功すると変わるので、成功・モデルの変更で数え直しになる。
 *  JSON にするので、パスに `|` などが入っていても会話の部分を取り違えない（main の compactState.ts が会話の分だけを捨てる）。 */
export function compactFailureKey(convDir: string | null, model: string, from: number): string {
  return JSON.stringify([convDir ?? '@chat-app', model, from])
}

/**
 * 決めた範囲を1件の「まとめ」に畳む（**元の会話は消さない**）。
 *
 * ── なぜ（2026-08-20 Ryosuke 指摘）────────────────────────────────
 * これまでは直近ぶんだけを送り、それより前は黙って捨てていた。
 * 長い相談ほど「さっき決めたこと」を忘れ、利用者からは物覚えを失ったように見える。
 *
 * ・**まとめは「いま選んでいるモデル」で作る**（利用者の知らない経路・料金を使わない）。
 * ・**黙ってやらない。** 会話に「🗂 ここまでの内容をまとめました」を残す。
 * ・**失敗しても送信は止めない。** まとめが無いだけで、従来どおり動く。
 */
export async function runCompact(
  spec: Pick<EngineTurnSpec, 'apiKey' | 'model'>,
  ports: EngineTurnPorts,
  history: TurnMessage[],
  plan: CompactPlanLike,
): Promise<CompactOutcome> {
  const { apiKey, model } = spec
  if (!apiKey || !model) return { error: 'さくらのAI Engine のキーが登録されていないため、まとめを作れません。' }
  // 予算の上限に達しているときは作らない（まとめのために上限を超えない）。
  if (!(await ports.usage.check()).allowed) {
    // W-6: 止まる基準はキーごとの上限なので、案内先も ⚙️ 設定ではなく 認証情報 にそろえる。
    return { error: '利用額が上限に達しているため、まとめを作れません。上限は認証情報で変えられます。' }
  }
  // 材料には**書き込み・実行の実況も混ぜる**（どのファイルを変えたかは本文に残らない）。
  const { system, user } = ports.h.compactPrompt(plan.base, ports.h.compactSource(history, plan.from, plan.to))
  ports.emit({ kind: 'status', value: 'これまでの内容をまとめています…' })
  try {
    const res = await ports.chatOnce({
      apiKey,
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      // 推論型モデルは考えるだけで上限に達し、本文にたどり着けないことがある
      // （2026-08-20 実機: 2048 では思考の途中で打ち切られていた）。余裕を持たせる。
      maxTokens: 4096,
    })
    await ports.usage.record(
      model,
      res.usage?.prompt_tokens ?? (await ports.usage.estimate(system + user)),
      res.usage?.completion_tokens ?? (await ports.usage.estimate(res.content ?? '')),
    )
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
  } finally {
    ports.emit({ kind: 'status', value: '' })
  }
}

/** 自動のまとめが失敗したときの警告の本文。すべての失敗（時間切れを含む）で同じ文。理由と原文は詳細へ（作者 2026-12-15）。 */
export const COMPACT_AUTO_FAILURE_TEXT = 'まとめを作れませんでした。古いやり取りの一部はAIへ送れていません。【🗂 まとめる】を押してください。'

/** 送るものが予算を超えていたら、送信の前に自動で畳む。**自動の失敗は黙る**（利用者は
 *  そもそも「まとめが要る状態」を知らないため）。ただし**実際に送れなくなったときは1度だけ伝える**。 */
async function compactIfNeeded(
  spec: Pick<EngineTurnSpec, 'apiKey' | 'model' | 'convDir'>,
  ports: EngineTurnPorts,
  history: TurnMessage[],
): Promise<TurnMessage | { aborted: true } | null> {
  const plan = ports.h.planCompact(history)
  if (!plan) return null
  // P-235: 同じ鍵で続けて失敗していたら、さくらへ何も送らず「まとめが作れなかった」ときと同じ道（黙って続ける）へ進む。
  // 警告は、失敗が続いた最初の回にすでに1度出ている。
  const failKey = compactFailureKey(spec.convDir, spec.model, plan.from)
  if (await ports.compactFailures.blocked(failKey)) return null
  const r = await runCompact(spec, ports, history, plan)
  // ⏹ 停止はそのまま呼び出し元（runEngineTurn）へ伝える。まとめ以外の失敗（下）とは違い、
  // 「黙って続ける」対象ではない——利用者が止めた以上、ターンごと終える判断は呼び出し元がする。
  if ('aborted' in r) return r
  if ('msg' in r) return r.msg
  // 時間切れも「まとめが作れなかった」ぶんは同じ扱い（黙って続ける・1度だけ警告）。
  // 違うのは理由の文言だけなので、ここで日本語に直してから同じ道へ合流させる。
  // 本文はすべての失敗で同じ固定の文（COMPACT_AUTO_FAILURE_TEXT）。理由の文（「再度お試しください」で終わる）は本文に載せない——次の操作が2回出るため。
  // 理由の文と原文（時間切れは秒数と回数）は詳細へ送る（原文を捨てない）。
  const timedOutNow = 'timedOut' in r
  const reason = timedOutNow ? '' : (r as { error: string }).error
  // 数えるのは、API を実際に呼んだうえでの失敗だけ（呼ぶ前に断った回・⏹ 停止は数えない）。
  if (timedOutNow || (r as { called?: boolean }).called) await ports.compactFailures.failed(failKey)
  // ここへ来た時点で、送る量は予算を超えている＝**古いやり取りの一部が送れていない**。
  // 黙って忘れられるより、やり直せる手があることを1度だけ伝える。
  if (await ports.compactWarnOnce()) {
    ports.emit({
      kind: 'append',
      msg: {
        role: 'assistant', toolNote: true,
        // 原文（詳細）は最後の行に残す。
        content: timedOutNow
          ? joinFailureDetail(COMPACT_AUTO_FAILURE_TEXT, compactTimeoutDetail())
          : foldFailureIntoDetail(reason, COMPACT_AUTO_FAILURE_TEXT),
      },
    })
  }
  return null
}

// ── W-21: 「止めない設定」で上限を超えたときの知らせは、同じ会話で1度だけ ────────────────
// 「上限に達したら さくらのAI Engine を止める」をオフにした人にも、超えたことは作業中に知らせる
// （設定画面を開いたときだけ分かる、では「警告は出る」と信じたまま使いすぎる）。ただし超えている間は
// **毎ターン**同じ警告が並ぶことになり、会話が警告だらけになって読み飛ばされる（本当に見てほしい
// 1回目まで埋もれる）。そこで、まとめ失敗の警告（compactWarnOnce）と同じく1度だけにする。
//
// 「1度」の単位は 会話（convDir）× キー（指紋。生のキーは保持しない・掟4）× 月。
//   ・会話ごと: 別の会話を開いたときは、そこで初めて見る人のために、もう一度出す。
//   ・キーごと: 会話の途中で別のキー（別の上限）へ切り替えたときは、そのキーの超過を新しく知らせる。
//   ・月ごと: 月が変われば実績は0に戻り、超過は別の出来事になる（アプリを起動したままでも、来月また超えたら出す）。
// 寿命はこのモジュールのメモリ（アプリ起動ごと・main では main プロセスの寿命）。ファイルには残さない
// （再起動後の最初の1回が出るのは、むしろ「まだ超えている」ことの再確認になって都合がよい）。
// ⚠️ 履歴（getHistory）の中に警告が残っているかで判断する案は採らなかった: 月をまたぐ会話で、
// 先月の警告が今月の超過を黙らせてしまう。
const usageWarned = new Set<string>()

/** テスト用: 「1度だけ」の印をリセットする。本番コードはこれを呼ばない。 */
export function resetUsageWarnedForTest(): void {
  usageWarned.clear()
}

/** 初めてなら true を返して印を付ける（以後 false）。 */
function claimUsageWarning(apiKey: string, convDir: string | null): boolean {
  const key = `${thisMonth()}|${hashKey(apiKey)}|${convDir ?? '@chat-app'}`
  if (usageWarned.has(key)) return false
  usageWarned.add(key)
  return true
}

/**
 * AI Engine 経路の1ターン（send() の AI Engine 部分）。
 *
 * @param aiOnlyNote は spec.assetBlock として渡されている（画面には出さず、AI にだけ添える一言）。
 */
/**
 * 返り値 `endedWithError`: このターンがエラーで終わったか（B-2）。
 * catch は 'attention' の出来事も送るが、main 実行のターンでは**完了（invoke の解決）が
 * 末尾の出来事を追い越して届くと、preload が購読を先に外して出来事が失われる**
 * （preload.ts の chatTurn.start・useAiChat.ts の finally の loading:false と同じ競合）。
 * そのため結末は invoke の結果としても返し、呼び出し側（useAiChat の send）が重ねて立てる。
 */
export async function runEngineTurn(spec: EngineTurnSpec, ports: EngineTurnPorts): Promise<{ endedWithError: boolean }> {
  const {
    rawText, images, assetBlock, apiKey, model, models, maxRounds, toolsProjectDir,
    errorPrefix, twoStageVision, routedModel, hasRag, turnOpts, snapshotId, snapshotLabel,
  } = spec
  const hasImages = images.length > 0

  // 利用上限チェック
  const budget = await ports.usage.check()
  if (!budget.allowed) {
    const userMsg: TurnMessage = requestBubbleOf(rawText, images)
    const budgetMsg: TurnMessage = { role: 'assistant', content: `🛑 ${budget.message}` }
    ports.emit({ kind: 'append', msg: userMsg })
    ports.emit({ kind: 'append', msg: budgetMsg })
    return { endedWithError: false } // 上限到達は案内であってエラーではない（⚠️ は立てない）
  }

  // 画像があり選択中モデルが画像非対応な場合の扱い：
  // - twoStageVision 有効時は「視覚モデルで読み取り→本来のモデルで実行」の2段階にする（ツールを使えるようにするため）。
  // - 無効時（従来）は、このターンだけvisionモデルに丸ごと切り替える。
  // ── まず今のモデルで試す（2026-08-19 Ryosuke 提案）────────────────────
  // 名前の一覧（isVisionModel）で決め打ちすると、**一覧に載っていない対応モデルは
  // 永久に二段構え**になり、1回分よけいに時間と費用がかかる。
  // ツール対応と同じで、**未確認は楽観的にそのまま渡し、結果から学習する**。
  // 既知で非対応のときだけ二段構えにする。
  const needsVisionHandoff = hasImages && !(await ports.vision.shouldTryDirect(model))
  const twoStage = needsVisionHandoff && twoStageVision
  let useModel = needsVisionHandoff && !twoStage ? await ports.vision.defaultModel() : model
  // B: この会話で既にツール作業へ割り振り済みなら、最初からツール対応モデルで実行（再試行を省く）
  if (!hasImages && routedModel && !(await ports.toolSupport.shouldSendTools(model))) useModel = routedModel
  const switched = useModel !== model

  const text = requestTextOf(rawText, hasImages)
  const historyBefore = await ports.getHistory()
  const isFirst = historyBefore.length === 0
  const userMsg: TurnMessage = requestBubbleOf(rawText, images)
  ports.emit({ kind: 'append', msg: userMsg })
  await ports.onUserMessage?.(text, isFirst)
  // W-21: 「止める」設定がオフで上限を超えているときは、止めずに続ける代わりに知らせる（同じ会話では1度だけ）。
  // 利用者の吹き出しの**あと**に出す（自分の発言より前に警告が来ると、何への警告か分からない）。
  // 表示専用（toolNote）なので AI へは送らない。文面は shared/usageBudget.ts の checkBeforeRequestOf が作る。
  if (budget.warning && claimUsageWarning(apiKey, spec.convDir)) {
    ports.emit({ kind: 'append', msg: { role: 'assistant', toolNote: true, content: budget.warning } })
  }
  ports.emit({ kind: 'loading', value: true })

  try {
    // 会話が長くなっていたら、ここで古いぶんをまとめる（送信に使う履歴もこれに差し替える）。
    // 先にユーザーの吹き出しを出してから行うので、待っている間も「送れている」ことが分かる。
    //
    // ── ⏹ 停止（0.3.50・roadmap「次の改善2件」その1）─────────────────────
    // まとめ作りは、この try のいちばん先頭で行う。まとめ中に ⏹ が押された
    // （compactIfNeeded が { aborted: true } を返す）ときは、ここで打ち切ってターンを終える
    // （chatStream には一切進まない）。後片付け（loading/status を戻す）は下の finally がやる
    // ——try の中の早期 return でも finally は必ず走るので、わざわざここで繰り返さない。
    // まとめ以外の失敗（ネットワーク断・空応答等）は従来どおり「黙って続ける・警告は1度だけ」の
    // ままで変えていない（分岐は compactIfNeeded／runCompact 側で既に済んでいる）。
    let history = historyBefore
    // 直前のアシスタントの返事（案内定型文の重複除去 stripRepeatedGuidance の比較対象）。
    // toolNote（実況・⚠️等）は案内の持ち主ではないので飛ばす。
    let prevAssistantContent = [...historyBefore].reverse()
      .find(m => m.role === 'assistant' && !m.toolNote && m.content)?.content ?? null
    const summaryMsg = await compactIfNeeded(spec, ports, historyBefore)
    if (summaryMsg && 'aborted' in summaryMsg) {
      ports.emit({ kind: 'append', msg: { role: 'assistant', content: '（⏹ 停止しました）' } })
      return { endedWithError: false } // ⏹ 停止はエラーではない
    }
    if (summaryMsg) {
      ports.emit({ kind: 'append', msg: { role: 'assistant', content: summaryMsg.content, summary: summaryMsg.summary } })
      history = [...historyBefore, summaryMsg]
    }

    const systemPrompt = await ports.buildSystemPrompt()
    // 費用の見積りは「実際に送るもの」で行う（まとめたのに元の全文で数えると合わない）。
    // 送る履歴は1度だけ組み立てて使い回す（下のエージェントループでも同じものを使う）。
    const pastMessages = ports.h.planSend(history)
    const inputText = systemPrompt + pastMessages.map(m => m.content).join('\n') + text + assetBlock

    // ── 開始時の「文脈の飾り」系 ask は、失敗してもターンを殺さない（2026-08-31 実機）────
    // 「今の時刻にして下さい」の「今の」が wantsWebSearch に一致 → renderer が実 Web 検索
    // （HTTP 1〜3秒）を実行中に ⌘W で画面が閉じられ、ask の全滅（rejectAll）がターンごと
    // エラーにした。検索結果・参照ページ・資料の自動注入・検索設定は**無くても依頼の本体は
    // 成立する飾り**なので、取れなければ諦めて続行する（B'-3d「窓を閉じても作業が続く」の一部。
    // buildSystemPrompt だけは内容の質が変わるため対象外＝同期的で露出は ms 単位）。
    const quiet = async <T>(fn: () => Promise<T> | T, fallback: T): Promise<T> => {
      try { return await fn() } catch { return fallback }
    }
    const search = await quiet(() => ports.getSearchConfig(), null as unknown) // Web検索設定（未設定なら検索ツールは出さない）
    // ユーザーのメッセージにURLがあれば、IDEがページ本文を取得してこのターンだけAIに添付する
    const pagesBlock = await quiet(() => ports.fetchPagesBlock(ports.h.extractUrls(text)), '')
    // 実際にIDEが検索するときだけ「🔍 Web検索中…」を出す（autoSearchBlock の起動条件と一致させる）
    const willSearch = !!search && ports.h.extractUrls(text).length === 0 && ports.h.wantsWebSearch(text)
    if (willSearch) ports.emit({ kind: 'status', value: 'Web検索中…' })
    const searchBlock = await quiet(() => ports.autoSearchBlock(text, search), '')
    ports.emit({ kind: 'status', value: '' })
    // 📚 資料の自動注入（設定されていれば）。searchBlock と同じ「取得中はstatusNoteを出す」パターン。
    if (ports.buildRagBlock) ports.emit({ kind: 'status', value: '資料を確認しています…' })
    const ragBlock = ports.buildRagBlock ? await quiet(() => ports.buildRagBlock!(text), '') : ''
    ports.emit({ kind: 'status', value: '' })

    // 現在ターンの content（画像があればOpenAI互換のマルチモーダル配列）
    const apiText = text + assetBlock + pagesBlock + searchBlock + ragBlock
    let userContent: any = hasImages
      ? [
          ...(apiText ? [{ type: 'text', text: apiText }] : []),
          ...images.map(url => ({ type: 'image_url', image_url: { url } })),
        ]
      : apiText

    let imageReadTimedOut = false // 時間切れの吹き出しを出したか（出したなら、このあとの書き換えで上書きさせない）
    /**
     * 画像を「文章」にする（視覚モデルに読み取らせる）。
     *
     * 二段構えの1段目で使うほか、**ツールを扱えないモデルに当たって
     * 差し替えるとき**にも使う（2026-08-19）。画像をそのまま渡している
     * ターンは、文章にしてからでないと差し替えられない（画像が失われる）。
     *
     * @param attemptIsEmpty 末尾が、中身が空のままの吹き出し（直前の試行）か。時間切れの吹き出しは
     *   そこに差し替える（足すだけだと、空の吹き出しが会話に残る）
     * @returns 読み取れた説明文。失敗・中断なら null
     */
    const readImagesAsText = async (attemptIsEmpty = false): Promise<string | null> => {
      const visionModel = await ports.vision.defaultModel()
      ports.emit({ kind: 'status', value: '画像を読み取っています…' })
      const visionMessages: ApiMsg[] = [
        { role: 'system', content: 'あなたは画像読み取り係です。添付画像の内容を客観的に詳しく説明してください（画面の構成要素、表示されている文言やエラーメッセージ、状態、気になる点）。修正案や次の行動の提案は書かないでください。' },
        {
          role: 'user',
          content: [
            ...(text ? [{ type: 'text', text }] : []),
            ...images.map(url => ({ type: 'image_url', image_url: { url } })),
          ],
        },
      ]
      let acc = ''
      const { usage: u, aborted, timedOut } = await ports.chatStream(
        { apiKey, model: visionModel, messages: visionMessages, maxTokens: 1024, tools: undefined },
        (delta) => { ports.notifyActivity(); acc += delta },
        (abortFn) => { ports.setAbort(abortFn) },
        () => { ports.notifyActivity() },
      )
      ports.emit({ kind: 'status', value: '' })
      await ports.usage.record(visionModel, u?.prompt_tokens ?? (await ports.usage.estimate(text)), u?.completion_tokens ?? (await ports.usage.estimate(acc)))
      // ── 時間切れは黙って終わらせない（2026-09-23 検分の指摘9）──────────────
      // 直す前は timedOut を受け取っておらず（aborted は false・acc は空）、ここで黙って
      // null を返していた。利用者には「画像かモデルが悪い」としか見えず、同じ操作を
      // 繰り返すことになる。⏹ とは違う言葉を、一度だけ吹き出しに残す。
      if (timedOut) {
        ports.emit({ kind: attemptIsEmpty ? 'replaceLast' : 'append', msg: failureBubbleOf(streamTimeoutMessage(timedOut)) })
        imageReadTimedOut = true
        return null
      }
      if (aborted || !acc.trim()) return null
      return acc
    }

    if (twoStage) {
      // 2段階visionハンドオフ：まず視覚モデルに画像だけ読み取らせ（ツール無し）、
      // その説明文を本来のモデル（ツール使用可）へのプレーンテキストとして渡す。
      const visionModel = await ports.vision.defaultModel()
      ports.emit({ kind: 'append', msg: { role: 'assistant', content: `画像を「${ports.h.modelLabel(visionModel)}」で読み取り、「${ports.h.modelLabel(useModel)}」で実行します。`, toolNote: true } })
      ports.emit({ kind: 'status', value: '画像を読み取っています…' })
      const visionMessages: ApiMsg[] = [
        { role: 'system', content: 'あなたは画像読み取り係です。添付画像の内容を客観的に詳しく説明してください（画面の構成要素、表示されている文言やエラーメッセージ、状態、気になる点）。修正案や次の行動の提案は書かないでください。' },
        {
          role: 'user',
          content: [
            ...(text ? [{ type: 'text', text }] : []),
            ...images.map(url => ({ type: 'image_url', image_url: { url } })),
          ],
        },
      ]
      let descAcc = ''
      const { usage: visionUsage, aborted: visionAborted, timedOut: visionTimedOut } = await ports.chatStream(
        { apiKey, model: visionModel, messages: visionMessages, maxTokens: 1024, tools: undefined },
        (delta) => { ports.notifyActivity(); descAcc += delta }, // 差分は表示しない（statusNoteのみ表示のまま）
        (abortFn) => { ports.setAbort(abortFn) },
        // 画像読み取り（2段階処理の1段目）は statusNote だけを見せる作りなので、思考は表示しない。
        // 停滞判定のリセットだけ行う（推論モデルが読み取り役のときに「止まった」と誤表示しないため）。
        () => { ports.notifyActivity() },
      )
      ports.emit({ kind: 'status', value: '' })
      await ports.usage.record(
        visionModel,
        visionUsage?.prompt_tokens ?? (await ports.usage.estimate(text)),
        visionUsage?.completion_tokens ?? (await ports.usage.estimate(descAcc)),
      )
      if (visionAborted) {
        ports.emit({ kind: 'replaceLast', msg: { role: 'assistant', content: '（⏹ 停止しました）' } })
        return { endedWithError: false } // ⏹ 停止はエラーではない
      }
      // ── 時間切れ（2026-09-23 検分の指摘9）────────────────────────────
      // 直す前はここも timedOut を見ていなかったので、視覚モデルが黙ると下の
      // 「（画像の読み取りに失敗しました…）」だけが出て、時間切れだと分からなかった。
      // ⏹ とは違う言葉を出す（押してもいないのに「停止しました」と出さない）。
      if (visionTimedOut) {
        ports.emit({ kind: 'replaceLast', msg: failureBubbleOf(streamTimeoutMessage(visionTimedOut)) })
        return { endedWithError: false } // やり直しの案内で終える（⚠️ を立てるほどではない）
      }
      if (!descAcc.trim()) {
        ports.emit({ kind: 'replaceLast', msg: failureBubbleOf('画像を読み取れませんでした。再度送信してください。') })
        return { endedWithError: false } // やり直しの案内で終える（⚠️ を立てるほどではない）
      }
      userContent = apiText + '\n\n# 添付画像の内容（AIによる読み取り）\n' + descAcc
    } else if (switched) {
      // 自動切替をユーザーに知らせる（画面のみ・AIには送らない）
      ports.emit({
        kind: 'append',
        msg: hasImages
          ? { role: 'assistant', content: `画像があるため、このメッセージは「${ports.h.modelLabel(useModel)}」で処理します。` }
          : { role: 'assistant', content: `ツールが使える「${ports.h.modelLabel(useModel)}」で実行します。`, toolNote: true },
      })
    }

    // 1回分のストリーミングを実行して本文を返す（吹き出しを1つ追加して流し込む）
    const streamOnce = async (apiMessages: ApiMsg[], noTools = false): Promise<{ content: string; aborted?: boolean; timedOut?: StreamTimeoutKind; toolCalls?: any[] | null; toolFailed?: boolean; hadToolMarkup?: boolean }> => {
      let acc = ''
      let thinkingAcc = '' // 推論モデルの思考（表示専用。APIにも履歴にも渡さない）
      // ツールの一覧は、吹き出しを足す前に決める。ここで投げても空の吹き出しが残らないように、
      // 足したあとで投げうるのは chatStream だけにする（その分は末尾の .catch が取り除く）。
      const tools = (!noTools && (await ports.toolSupport.shouldSendTools(useModel))) ? ports.h.toolsFor(toolsProjectDir, !!search, hasRag) : undefined
      ports.emit({ kind: 'append', msg: { role: 'assistant', content: '' } })
      // 投げたときは、中身が空のままの吹き出しをここで取り除く（空の assistant を履歴に残さない。末尾の .catch）
      const { usage, aborted, timedOut, toolCalls, reasoningText } = await ports.chatStream(
        // maxTokens=16384: 推論型モデル（Kimi 等）は推論でトークンを消費してから write_file の引数として
        // ファイル全文を吐くため、4096 だと引数JSONが途中で切れて 400 になっていた（2026-07-14）。
        // 上限を超えるモデルは main 側（sakura.ts）が context-limit を検出して自動で縮めて再試行する。
        { apiKey, model: useModel, messages: apiMessages, maxTokens: 16384, tools },
        (delta) => {
          ports.notifyActivity()
          acc += delta
          ports.emit({ kind: 'replaceLast', msg: { role: 'assistant', content: acc, thinking: thinkingAcc || undefined } })
        },
        (abortFn) => { ports.setAbort(abortFn) },
        (delta) => {
          // 思考も「進行中」の証拠なので停滞判定をリセットする（従来は本文の到着だけを見ていたため、
          // 思考中の推論モデルが「⏳ 時間がかかっています」と表示され、止まったように見えていた）。
          ports.notifyActivity()
          thinkingAcc += delta
          ports.emit({ kind: 'replaceLast', msg: { role: 'assistant', content: acc, thinking: thinkingAcc } })
        },
      ).catch(async (err) => {
        // 応答を待つ間に別の書き主が吹き出しを足していたら取り除かない（会話の末尾を見て決める）。
        // 後片づけが投げても、元の失敗を隠さない（利用者に見せるのは元の失敗）。
        try {
          const undo = undoEmptyBubble(acc, await ports.getHistory())
          if (undo) ports.emit(undo)
        } catch { /* 元の失敗を優先する */ }
        throw err
      })
      // 時間切れの文（待ち時間の上限で打ち切ったとき）。AI が途中まで書いた本文には足さず、最後に別の吹き出し
      // （失敗の吹き出し＝表示専用・「もう一度送る」の印つき）として出す。途中の本文は AI の発言のまま残る。
      let timeoutNote: string | null = null
      if (aborted) {
        acc += '\n\n（⏹ 停止しました）'
        ports.emit({ kind: 'replaceLast', msg: { role: 'assistant', content: acc, thinking: thinkingAcc || undefined } })
      } else if (timedOut) {
        // 待ち時間の上限で打ち切った（2026-09-23 実機）。**⏹ とは違う言葉**を出す——
        // 押してもいないのに「停止しました」と出ると、利用者が自分の操作と取り違える。
        // 黙って終わらせないこと（直す前は、固まったまま画面に何も出なかった）。
        timeoutNote = streamTimeoutMessage(timedOut)
      }
      // 失敗の兆候：本文もツール呼び出しも無い（reasoningフォールバックがaccを書き換える前に判定する）。
      // 時間切れは理由が分かっているので、兆候に数えない（ツール無しの再試行も、推論の本文化もしない）
      const toolFailed = !acc.trim() && !toolCalls?.length && !timeoutNote
      // 推論型モデル対策：本文が空でツール呼び出しも無い場合、reasoningに出た回答を本文として使う
      if (!acc.trim() && !toolCalls?.length && !timeoutNote && reasoningText?.trim()) {
        acc = ports.h.condenseReasoning(reasoningText)
        ports.emit({ kind: 'replaceLast', msg: { role: 'assistant', content: acc, thinking: thinkingAcc || undefined } })
      }
      // テキスト形式のツール呼び出し（Kimi 等が本文に吐く特殊トークン）を除去して生マークアップを見せない
      const hadToolMarkup = ports.h.hasTextToolMarkup(acc)
      if (hadToolMarkup) {
        acc = ports.h.stripToolMarkup(acc)
        ports.emit({ kind: 'replaceLast', msg: { role: 'assistant', content: acc, thinking: thinkingAcc || undefined } })
      }
      if (timeoutNote) {
        // 途中の本文があればその後ろに足す。無ければ、空の吹き出し（思考だけのこともある）を時間切れの文に差し替える
        ports.emit(acc.trim()
          ? { kind: 'append', msg: failureBubbleOf(timeoutNote) }
          : { kind: 'replaceLast', msg: failureBubbleOf(timeoutNote, { thinking: thinkingAcc || undefined }) })
      }
      // 利用量を記録（usageが無ければ文字数から見積り）
      await ports.usage.record(
        useModel,
        usage?.prompt_tokens ?? (await ports.usage.estimate(inputText)),
        usage?.completion_tokens ?? (await ports.usage.estimate(acc)),
      )
      return { content: acc, aborted, timedOut, toolCalls, toolFailed, hadToolMarkup }
    }

    // ── まとめ等の system 行は、先頭の system に畳み込む（2026-08-31 実機・Ryosuke）────
    // planSend は 🗂まとめ・省略の注記を role:'system' で返すが、これをそのまま並べると
    // system が2つ目以降にも現れる形になり、厳格な OpenAI 互換サーバ（実測: preview/
    // Qwen3.6-35B）が「400 System message must be at the beginning.」で**会話全体を拒否**する
    // （寛容なモデルでは通っていたため、まとめ機能の実装以来ずっと潜在していた）。
    // 意味の順序（まとめは履歴より前）は、先頭 system の末尾へ足すことで保たれる。
    const sysExtras = pastMessages.filter(m => m.role === 'system').map(m => m.content)
    const pastNonSystem = pastMessages.filter(m => m.role !== 'system')

    // エージェントループ：ツール呼び出しがあれば実行して結果を返し、続きを生成
    let apiMessages: ApiMsg[] = [
      {
        role: 'system',
        content: systemPrompt + ports.h.searchStatusContext(!!search)
          + (sysExtras.length ? '\n\n' + sysExtras.join('\n\n') : ''),
      },
      // 過去ターンはテキストのみで送る（画像は再送しない）。長くなった会話は、
      // 古いぶんが「まとめ」に畳まれた形で**先頭 system の末尾**に入る（historyCompact.ts＋上記）。
      ...pastNonSystem,
      { role: 'user', content: userContent },
    ]

    let retriedNoTools = false
    /** 画像を受け取れず、視覚モデルへ回したか（1回だけ）。 */
    let triedVisionFallback = false
    let routed = false
    let sawToolMarkup = false
    let usedTools = false // このターンで実際にツールを実行したか
    let wroteFiles = false // **ファイルを書き換えたか**（読み取りだけでは変わっていない）
    let askedToActuallyWrite = false // 「実際に変更して」と促したのは1回だけ
    // 暴走検出: まったく同じツール呼び出し（名前＋引数）が連続したら、周回数の上限を待たずに中断する。
    // 周回数の上限を引き上げた（5→25）ぶん、無意味なループを早く止める歯止めをここで持つ。
    let lastCallSig = ''
    let repeatCount = 0
    for (let round = 0; round <= maxRounds; round++) {
      // ⏹ 停止のラッチ確認（各ラウンドの冒頭・2026-09-04 実機）───────────────
      // main の chatTurn:abort は「いま流れているストリームの中断関数」を呼ぶだけなので、
      // ツール実行中・ラウンドの合間に押すと中断対象が無く空振りする（ループはそれを知らない
      // まま次のラウンドへ進んでしまい、最大 maxRounds 回のエージェント作業が止まらなかった）。
      // ここでラッチ（stopRequested）を見て、各ラウンドの冒頭で確実に止める。
      if (ports.stopRequested?.()) {
        ports.emit({ kind: 'append', msg: { role: 'assistant', content: '（⏹ 停止しました）' } })
        break
      }
      let r
      try {
        r = await streamOnce(apiMessages)
      } catch (e: any) {
        // サーバがツール非対応で 400 を返す等 → ツールを外して1回だけ再試行（通常チャットとして応答させる）。
        // 400で判明した以上は既知の事実として記録し、次回以降このモデルへは無駄な400を出さない。
        if ((await ports.toolSupport.shouldSendTools(useModel)) && !retriedNoTools && ports.h.isToolUnsupportedError(e?.message)) {
          await ports.toolSupport.record(useModel, false)
          retriedNoTools = true
          // 投げた試行の空の吹き出しは streamOnce が取り除いている（ここで消すと利用者の吹き出しまで消える）
          r = await streamOnce(apiMessages, /* noTools */ true)
        } else if (hasImages && !triedVisionFallback && ports.h.isImageUnsupportedError(e?.message)) {
          // ── 画像を受け付けなかった（2026-08-19）────────────────────────
          // **その事実を記録して、次回からは最初から二段構えにする。**
          // 混雑や通信の失敗は記録しない（isImageUnsupportedError が弾く）。
          // 今回は視覚モデルへ回して、利用者の手を止めない。
          await ports.vision.record(useModel, false)
          triedVisionFallback = true
          const fallback = await ports.vision.defaultModel()
          ports.emit({
            kind: 'append',
            msg: {
              role: 'assistant',
              content: `「${ports.h.modelLabel(useModel)}」は画像を受け取れませんでした。`
                + `「${ports.h.modelLabel(fallback)}」で読み取ります（次からは最初からそうします）。`,
              toolNote: true,
            },
          })
          useModel = fallback
          r = await streamOnce(apiMessages)
        } else {
          throw e
        }
      }
      if (r.aborted) break
      // 時間切れ（2026-09-23 実機）。理由は streamOnce が既に吹き出しへ書いているので、
      // ここは**次のラウンドへ進まない**ことだけを引き受ける（再試行で更に待たせない）。
      if (r.timedOut) break
      // 成功の記録：構造化ツール呼び出しが返った＝ツール対応の決定的証拠。次回以降は迷わず送る。
      if (r.toolCalls?.length) await ports.toolSupport.record(useModel, true)
      // 画像を渡して本文が返った＝**このモデルは画像を受け取れる**という証拠。
      // 次回からは二段構えを挟まない（2026-08-19）
      if (hasImages && !twoStage && !triedVisionFallback && r.content.trim()) await ports.vision.record(useModel, true)
      // 自己修復：ツールを送ったのに本文もツール呼び出しも無い（=ツール非対応/暴走の兆候）。
      // ツール無しで1回だけ再試行し、通常のテキスト応答を得る。
      // ここでは非対応と記録しない：本文もツール呼び出しも無いのは一時的な失敗（暴走・タイムアウト等）の
      // 可能性もあり、非対応と断定できないため（記録は400のような決定的な証拠があるときだけ行う）。
      if ((await ports.toolSupport.shouldSendTools(useModel)) && r.toolFailed && !retriedNoTools) {
        retriedNoTools = true
        ports.emit({ kind: 'removeLast' })
        ports.emit({ kind: 'status', value: '応答をやり直しています…' })
        r = await streamOnce(apiMessages, /* noTools */ true)
        ports.emit({ kind: 'status', value: '' })
        if (r.aborted) break
        if (r.timedOut) break
      }
      if (r.hadToolMarkup) sawToolMarkup = true
      // モデル割り振り：テキスト形式のツールコールを吐いた＝構造化ツールを扱えない
      // → そのターンだけツール対応モデルに切り替え、正規の構造化ツールで実際に実行する。
      // 切替は必ず明示する（黙ってすり替えない）。画像ターンは vision 優先のため除外。
      // **構造化ツール呼び出しが1件でも返っていれば切り替えない**: そのモデルは実際に動いており、
      // 本文に混じったマークアップは stripToolMarkup で除去済みの見た目の問題にすぎない。
      // ここを分けないと、動いているモデルを「非対応」と誤って記録し、勝手に別モデルへ移してしまう。
      // ── 画像ターンでも切り替える（2026-08-19 実機・Ryosuke 報告）──────────
      // 「画像ターンは vision 優先」として除外していたが、**二段構えで画像が
      // 文章になっていれば、あとはただのテキスト依頼**であり、切り替えても
      // 画像は失われない。除外したままだと、ツールを扱えないモデルが
      // 「差し替えました」と書くだけで**ファイルは変わらない**（実機で発生）。
      // 画像をそのまま渡している（配列の）ターンだけは、切り替えると画像を
      // 落としてしまうので従来どおり見送る。
      let imageIsText = typeof userContent === 'string'
      // 画像をそのまま渡しているターンでも、**先に文章にしてから**差し替える
      //（2026-08-19 実機: Kimi は画像を直接読めるので二段構えにならず、
      //  ツールを扱えないまま「差し替えました」とだけ答えていた）
      if (r.hadToolMarkup && !r.toolCalls?.length && !routed && hasImages && !imageIsText) {
        const desc = await readImagesAsText(!r.content.trim())
        if (desc) {
          userContent = apiText + '\n\n# 添付画像の内容（AIによる読み取り）\n' + desc
          apiMessages[apiMessages.length - 1] = { role: 'user', content: userContent }
          imageIsText = true
        } else if (imageReadTimedOut) {
          // 時間切れの文は末尾に出した。このあとの「最終応答」の書き換え（replaceLast）が上書きするので、
          // ここで終える（応答の時間切れで次のラウンドへ進まないのと同じ。再試行で更に待たせない）
          break
        }
      }
      if (r.hadToolMarkup && !r.toolCalls?.length && !routed && (!hasImages || imageIsText)) {
        // ツールを送っていた（=構造化ツールを扱えないという決定的な証拠）場合だけ非対応を記録する。
        if (await ports.toolSupport.shouldSendTools(useModel)) await ports.toolSupport.record(useModel, false)
        const ids = models.map(m => m.id)
        const best = ports.h.pickBestModel(ids)
        // 切替先は「既知で対応」を優先し、無ければ「既知で非対応ではない（未確認）」モデルを試す。
        // 直前に非対応と記録した useModel 自身と、既知で非対応のモデルは避ける。
        const capable = (await ports.toolSupport.isKnownToolCapable(best))
          ? best
          : ((await findAsync(ids, id => ports.toolSupport.isKnownToolCapable(id)))
            ?? (await findAsync(ids, async id => id !== useModel && (await ports.toolSupport.shouldSendTools(id))))
            ?? best)
        if (capable !== useModel) {
          routed = true
          useModel = capable
          ports.emit({ kind: 'routed', value: capable }) // B: この会話では以降もこのモデルで実行（再試行を省く）
          ports.emit({ kind: 'removeLast' }) // 試行の吹き出しを除去
          // 切替を明示（表示のみ・APIへは送らない）
          ports.emit({ kind: 'append', msg: { role: 'assistant', content: `ツールが使える「${ports.h.modelLabel(capable)}」で実行します。`, toolNote: true } })
          continue // 同じ依頼(apiMessages)を、ツール対応モデル＋構造化ツールで正規ループ実行
        }
      }
      const tcs = r.toolCalls ?? []
      if (!tcs.length) {
        // 最終応答。空ならその旨を表示（空の吹き出しを残さない）
        if (!r.content.trim()) {
          // 利用者に「もう一度」を勧める失敗の文なので、失敗の吹き出し（「もう一度送る」の印つき・表示専用）で出す。
          ports.emit({
            kind: 'replaceLast',
            // W-47: いま使っているモデル（useModel）が既定（Kimi K2.7 Code）なら、その名前は出さない
            // （もう選んでいるのに、と迷わせるため）。「ツールを使えるもの」という条件は残す。
            msg: failureBubbleOf(sawToolMarkup
              ? `（このモデルはファイル操作などに対応していません。${useModel === DEFAULT_MODEL ? '別のモデルに切り替えてください' : 'モデルを「Kimi K2.7 Code」などに切り替えてください'}）`
              : '（応答が空でした。再度送るか、モデルを変えてください）'),
          })
        } else {
          // ── 「変えた」と言っているのに、書き込みが1度も走っていない ──────────
          // 2026-08-19 実機（Ryosuke）: 会話には「📄 ファイルを読んでいます」だけが出て、
          // 「✏️ 保存しています」は無いのに「✅ 反映しました」と答えていた。
          // 読み取りは正しく実行できているので**ツール非対応ではない**。
          // 言っただけである。まず**実際にやらせる**（1回だけ促す）。
          //
          // ⚠️ この判定は**誤検知しうる**（2026-08-30 実機・Ryosuke・v0.4.5 で改めた）:
          // 「lsを実行して」への返答（実行結果の報告）が、過去のターンの話として
          // 「保存しました」等の完了表現を含んだだけで真になった。かつての形
          // （removeLast で返答を消す＋「いますぐ変更を実行して」と命じる）は、
          // 誤検知のとき**本物の答えを消し**、さらに**頼まれていない書き込みの
          // でっち上げ**を誘発した（モデルは命令に従って text.txt へ追記した）。
          // だから守りを非破壊にする: (1)返答は消さない（下に確認中の印を添える）
          // (2)指示に「変更が不要なら実行せず、その旨を答える」逃げ道を用意する。
          // 真陽性（嘘の完了報告）への効き目は変わらない——促されて書けば実行され、
          // 書かなければ下の unexecutedChangeWarning が従来どおり本文に付く。
          if (ports.h.claimsFileChange(r.content) && !wroteFiles && !askedToActuallyWrite
              && toolsProjectDir && (await ports.toolSupport.shouldSendTools(useModel))) {
            askedToActuallyWrite = true
            // 確認中の印は吹き出しでなく一時ステータスで（2026-08-30 実機・v0.4.5 の作り直し:
            // ⚠️ の吹き出しが確認のたび会話に積まれてうるさかった。結末は下の分岐——実行・
            // 標準の警告・ℹ️ の事実——が必ず何かを残すので、途中経過は消えてよい）
            ports.emit({ kind: 'status', value: '変更が必要か確認しています…' })
            apiMessages.push({ role: 'assistant', content: r.content })
            // 答え直し（この下の continue）のあとの返事は、**このターン内の1回目の返事**とも比較して
            // 案内定型文を取り除く（roadmap #12。stripRepeatedGuidance の比較相手は従来「前のターンの
            // 返事」だけで、促し→答え直しの2通とも同じ案内が付くと2回表示された・2026-08-30 実機で観測）。
            prevAssistantContent = [prevAssistantContent, r.content].filter(Boolean).join('\n\n')
            apiMessages.push({
              role: 'user',
              content: '（Koto より）このターンでは、ファイルへの書き込みはまだ実行されていません。'
                + '本当にファイルの変更が必要なら、説明や手順を書かず、write_file または edit_file でいま実行してください。'
                // ⚠️ 逃げ道の例に「過去のターンで済んでいる」の形を**入れない**（2026-08-30 実機:
                // 「今の時刻を記載して」への嘘の完了報告を促したら、モデルがその例を
                // 悪用して「前のターンで更新済みです」と答え、実行を逃げた。
                // 文言の固定は tests/unexecutedTool.test.ts——注釈に同じ語を書くと
                // not.toContain が注釈に当たるので、ここでは言い換えている）
                + '変更が不要な場合（結果の報告や説明だけで、ファイルの変更を求められていないとき）は、ファイルを変更せず、その旨を短く答えてください。',
            })
            continue
          }
          // 直前の返事と同一の案内定型文（【試す】等）は取り除く（2026-08-30 実機・Ryosuke 指摘:
          // プロンプトの「連続で繰り返さない」指示を Kimi K2.7 が無視して毎ターン付けてきた。
          // 判定はコードで＝stripToolMarkup と同じ発想。h.stripRepeatedGuidance のコメント参照）。
          const shown = ports.h.stripRepeatedGuidance(r.content, prevAssistantContent)
          if (shown !== r.content) ports.emit({ kind: 'replaceLast', msg: { role: 'assistant', content: shown } })
          // 促してもやらなかった場合は、**黙って成功に見せない**
          // W-47: 現在のモデル（useModel）が既定（Kimi K2.7 Code）なら、その名前は出さない。
          // ただし書き込みのツールを渡していないターン（単独チャット＝toolsProjectDir が無い）では見ない。
          // AI はファイルを書けないので、「作成しました」は返事の中の文章のことである
          // （2026-10-14 実機・0.6.21-rc.2: 「お店の紹介文を考えて」への返事の「紹介文を作成しました」に
          // 「書き込みが行われていません」が付いた。上の促しは toolsProjectDir を見ていたが、ここは見ていなかった）。
          const warn = (toolsProjectDir ? ports.h.unexecutedChangeWarning(ports.h.claimsFileChange(r.content), wroteFiles, useModel) : null)
            ?? ports.h.unexecutedToolWarning(sawToolMarkup, usedTools, useModel)
          if (warn) {
            ports.emit({ kind: 'replaceLast', msg: { role: 'assistant', content: `${shown}\n\n${warn}` } })
          } else if (askedToActuallyWrite && !wroteFiles) {
            // 促しに対して「変更は不要」等で書かずに終えた。正しい辞退か嘘の逃げかは
            // Koto には判定できないので、**事実だけ**を短く添える（利用者が
            // 「更新済みです」という答えと突き合わせて矛盾に気づける・2026-08-30 実機）。
            // W-50: 「ターン」は内部用語で通じない → 「今回の依頼」に言い換える。
            ports.emit({ kind: 'append', msg: { role: 'assistant', content: 'ファイルは変わっていません。', toolNote: true } })
          }
        }
        break
      }
      usedTools = true
      // ツール引数のJSONが途中で切れていないか検証する。推論型モデルが write_file の引数として
      // 大きなファイル内容を吐く途中で出力上限に達すると引数が未終端になり、これをそのまま実行/送り返すと
      // サーバーが「400 Unterminated string」で失敗する（2026-07-14 Kimi K2.6 で発生）。事前に検出して中断する。
      if (tcs.some(tc => !ports.h.isToolArgsComplete(tc.function?.arguments))) {
        ports.emit({
          kind: 'replaceLast',
          msg: {
            role: 'assistant',
            content: (r.content ? r.content + '\n\n' : '') +
              'ファイルが大きすぎて、AIの一度の出力に収まりませんでした。' +
              // W-47: いま使っているモデルが既定（Kimi K2.7 Code）なら、その名前は出さない。
              `変更を小さく分けて頼むか、${useModel === DEFAULT_MODEL ? '別のモデルに切り替えてください。' : '別のモデル（Kimi K2.7 Code など）に切り替えてください。'}`,
          },
        })
        break
      }
      // 1件ずつの行を残しておく（実行しなかったぶんを後で取り除くため・2026-09-23 実機）
      const noteLines = tcs.map(tc => ports.h.toolStatusLabel(tc.function?.name ?? '', tc.function?.arguments ?? ''))
      const note = noteLines.join('\n')
      // 暴走検出: 同じツールを同じ引数で REPEAT_LIMIT 回連続で呼んだら中断する
      // （周回数の上限まで無駄に回して費用と時間を使うのを防ぐ）。
      const sig = JSON.stringify(tcs.map(tc => [tc.function?.name ?? '', tc.function?.arguments ?? '']))
      repeatCount = sig === lastCallSig ? repeatCount + 1 : 0
      lastCallSig = sig
      if (repeatCount >= REPEAT_LIMIT) {
        ports.emit({
          kind: 'replaceLast',
          msg: {
            role: 'assistant',
            content: (r.content ? r.content + '\n\n' : '') +
              'AIが同じ操作を繰り返したため中断しました。' +
              `依頼を具体的にするか、${useModel === DEFAULT_MODEL ? '別のモデルに切り替えてください。' : '別のモデル（Kimi K2.7 Code など）に切り替えてください。'}`,
          },
        })
        break
      }
      if (round === maxRounds) {
        // ツール実行の上限に達した。空の吹き出しを残さず理由を表示し、ワンクリックで続けられるようにする
        ports.emit({
          kind: 'replaceLast',
          msg: {
            role: 'assistant',
            content: (r.content ? r.content + '\n\n' : '') + '（作業が長くなったので区切りました）',
            offerContinue: true,
          },
        })
        break
      }
      // 本文が空（ツール呼び出しのみ）の吹き出しは、実行状況の表示に置き換える
      ports.emit({ kind: 'replaceLast', msg: { role: 'assistant', content: r.content ? r.content + '\n\n' + note : note, toolNote: true } })
      apiMessages = [...apiMessages, { role: 'assistant', content: r.content ?? '', tool_calls: tcs }]
      /** その操作が**成功したか**（1件ずつ・noteLines と同じ並び）。
       *  ── なぜ「executeTool を呼べたか」ではないか（2026-09-23 検分の指摘3・6）──────
       *  executeToolCore は失敗を例外にせず `エラー: …` の文字列で返すので、
       *  「戻ってきた＝実行できた」と記録すると、保存に失敗しても
       *  「✏️ ファイルを保存しています…」が画面に残る（＝今回の発端と同じ見え方）。 */
      const ran: boolean[] = tcs.map(() => false)
      let deniedAny = false
      /** 実行できなかった操作の呼び名（失敗した順）。**何が失敗したのかを画面に出すため**
       *  （2026-09-23 実機: 「⚠️ 実行できなかった操作があります。」が3回出たが、
       *  どの操作なのか利用者には分からなかった）。 */
      const failedActions: string[] = []
      let stoppedInTools = false
      for (let i = 0; i < tcs.length; i++) {
        const tc = tcs[i]
        // ── ラウンドの途中でも ⏹ を見る（2026-09-23 実機）────────────────
        // ラッチを読むのはラウンドの冒頭1か所だけだったので、1ラウンドに複数のツールが
        // 積まれていると**全部終わるまで ⏹ が効かなかった**。ここで残りを実行せずに抜ける。
        // **既に実行したぶんの結果（apiMessages の role:'tool'）は捨てない**——捨てると
        // tool_calls に対応する結果が欠けた履歴になり、AIへの送信が壊れる。
        if (ports.stopRequested?.()) { stoppedInTools = true; break }
        const toolName = tc.function?.name ?? ''
        const toolArgs = tc.function?.arguments ?? ''
        // 実行前の承認フック（ChatPanel の write_file/run_command 確認UIなど）。
        // 文字列が返ったら実行せず、その文字列をツール結果としてAIへ返す。
        if (ports.approveToolCall) {
          const denial = await ports.approveToolCall(toolName, toolArgs, turnOpts as { projectDir?: string | null; writeRoot?: string | null })
          if (denial !== null) {
            // ── ⏹ による取り消しは「拒否」ではない（2026-09-23 検分の指摘2・12）────────
            // main の cancelApprovalsForTurn は保留を **resolve(false)＝拒否**として解くので、
            // 利用者が「許可しない」を押していなくても拒否の文言が返ってくる。そのまま
            // deniedAny を立てると、⏹ を押しただけなのに画面には
            // 「⛔ 許可されなかったため、実行していない操作があります。」が出る。
            // しかもそれがラウンド最後の1件だと stoppedInTools が立たず ⛔ だけが残り、
            // ⏹ の文言は次ラウンド冒頭から遅れて出るので、順序も読み取れなかった。
            // 停止ラッチが立っているなら ⏹ の道筋へ寄せる（ループの冒頭の停止と同じ扱い）。
            if (ports.stopRequested?.()) { stoppedInTools = true; break }
            deniedAny = true
            apiMessages.push({ role: 'tool', tool_call_id: tc.id, content: denial })
            continue
          }
        }
        const result = await ports.executeTool(toolName, toolArgs, { ...turnOpts, search, snapshotId, snapshotLabel })
        // 失敗（`エラー: …`）は「実行できなかった」として扱う。判定は shared/toolExecCore.ts の
        // 一元定義（isToolError）を使う——文字列の形を2か所で決めない（掟10）。
        const ok = !isToolError(result)
        ran[i] = ok
        // 失敗の中身（`エラー: …` の生文字列）は画面に出さない。利用者に要るのは
        // **どの操作ができなかったか**（toolActionName が作る利用者向けの呼び名）。
        if (!ok) failedActions.push(toolActionName(toolName, toolArgs))
        // 失敗した書き込みで wroteFiles を立てない（立てると「ファイルは変更されていません」の
        // 警告まで抑止され、何も変わっていないのに変わったように見える）。
        if (ok && (ports.h.writingTools as readonly string[]).includes(toolName)) wroteFiles = true
        apiMessages.push({ role: 'tool', tool_call_id: tc.id, content: result })
      }
      // ── 実行しなかった操作の見出しを、画面に残さない（2026-09-23 実機・Ryosuke）──────
      // 「ファイルの確認しか実施していないのに『✏️ ファイルを保存しています…』が2件出ていた」。
      // この見出しは**実行前**に出しており、承認も実行もまだ済んでいない。拒否された・
      // ⏹ で止めた操作の行が残ると、起きていないことが起きたように読めてしまう。
      // 「実行できなかった」（＝ツールが `エラー: …` を返した）ぶんも、同じくここで取り除く。
      if (ran.some(done => !done)) {
        const body = [
          ...noteLines.filter((_, i) => ran[i]),
          ...(deniedAny ? ['許可されなかったため、実行していない操作があります。'] : []),
          // 「⛔ 許可されなかった」「⏹ 停止した」との書き分けは保つ（別の出来事である）。
          ...(failedActions.length ? [unexecutedToolsNote(failedActions)] : []),
          ...(stoppedInTools ? ['停止したため、残りの操作は実行していません。'] : []),
        ].join('\n')
        ports.emit({ kind: 'replaceLast', msg: { role: 'assistant', content: r.content ? r.content + '\n\n' + body : body, toolNote: true } })
      }
      if (stoppedInTools) {
        ports.emit({ kind: 'append', msg: { role: 'assistant', content: '（⏹ 停止しました）' } })
        break
      }
      if (!(await ports.usage.check()).allowed) break // 上限到達時はループを止める
    }
    // 書いたファイルの点検。ループの外で1回だけ（⏹・周回の上限・上限到達で抜けた回もここを通る）。
    // 点検の失敗でターンを失敗にしない。
    try {
      const notice = await ports.writeWatch.finish()
      if (notice) {
        ports.emit({ kind: 'append', msg: { role: 'assistant', toolNote: true, content: notice.text, writeFix: notice.marks } })
      }
    } catch { /* 点検できなかったときは何も出さない */ }
  } catch (err: any) {
    ports.emit({ kind: 'append', msg: failureBubbleOf(errorPrefix + ports.h.formatChatError(err?.message ?? String(err), 'sakura', err)) })
    ports.emit({ kind: 'attention', value: 'error' }) // 見ていない会話でも気づけるよう ⚠️ の印を付ける（B-2）。見ている会話では UI が出さない
    return { endedWithError: true } // 出来事は追い越しで失われうるので、結末は返り値でも伝える（関数コメント参照）
  } finally {
    ports.setAbort(null)
    ports.emit({ kind: 'loading', value: false })
    ports.emit({ kind: 'status', value: '' })
  }
  return { endedWithError: false }
}
