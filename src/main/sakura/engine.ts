// engine.ts — さくらのAI Engine 呼び出しの実体（electron 非依存）。
//
// ── なぜ ipc/sakura.ts から出したか（B'-3b）───────────────────────────
// これまでは LLM 呼び出しのロジックが ipcMain.handle のコールバックの中に直接書かれており、
// main プロセス（renderer から呼ばれる形）でしか動かせなかった。次の段（chat/turnRunner.ts）で
// このループを main プロセス内で直接走らせるには、呼び出しの実体を electron に依存しない
// 普通の関数として取り出す必要がある。
//
// ロジックはコンテキスト上限の縮小再試行・temperature/top_p・stream_options・streamDelta の
// 畳み込み・abort 時の catch 判定を含め、ipc/sakura.ts にあったものを一字一句そのまま移した。
// 違いは「renderer へイベントを送る（wc.send）」だった箇所を「呼び出し側へ返す（コールバック／
// 戻り値）」に変えただけ。ipc/sakura.ts はこの関数を呼んで wc.send する薄い包みに書き直した。
import OpenAI from 'openai'
import { newStreamState, applyChunk, finishedToolCalls } from '../../shared/streamDelta'
import { pickContent } from '../../shared/chatContent'
import { foldSystemForModel, estimateTokens } from '../../shared/modelInfo'
import { lightEffortOf, type LightEffort } from '../../shared/modelSpecs'
import { readContextLimit } from '../../shared/contextLimit'
import { isModelUnavailableMessage } from '../../shared/modelUnavailable'
import { forEachChunkWithIdleTimeout } from '../../shared/streamIdle'
import { classifyFailure } from '../../shared/failureText'
import type { SakuraChatResult, SakuraStreamResult } from '../../shared/sakuraResult'
import {
  STREAM_FIRST_CHUNK_TIMEOUT_MS, STREAM_IDLE_TIMEOUT_MS, STREAM_MAX_RETRIES,
  NON_STREAM_TIMEOUT_MS, NON_STREAM_MAX_RETRIES, isSdkTimeoutError,
} from '../../shared/chatTimeouts'

// 時間切れ（openai SDK の APIConnectionTimeoutError）の判定は shared/chatTimeouts.ts に
// 一本化した（掟10）。かつてここにあった `/timed out/i` は message 全体を見ていたため、
// **さくら側や gateway が即座に返す 504 の本文**まで「自分の時間切れ」に化けさせ、
// 本当の原因（サーバ側の異常）を隠していた（2026-09-23 検分の指摘8・14）。

// 変えたら docs/security-checks.md の一覧も同じ作業で直す（網は tests/securityChecksDoc.test.ts）
export const SAKURA_BASE_URL = 'https://api.ai.sakura.ad.jp/v1'
// C3: delegate_implementation（claude/tools.ts）からも同じクライアント生成を再利用する。
// baseURL は既定でさくらの本番エンドポイント。第2引数は tests/sakuraEngine.test.ts が
// ローカルの http サーバへ向けるためだけの差し替え口（本番の呼び出し側は渡さないので挙動は変わらない）。
// opts.fetch は runSakuraChat の trackedClient だけが渡す（試みごとの「届いたかもしれない」を覚える包み）。
// **client を作るのはここの1か所**（双子にしない。ここへ足した設定が runSakuraChat にも効くように）。
export function sakuraClient(apiKey: string, baseURL: string = SAKURA_BASE_URL, opts?: { fetch?: unknown }) {
  return new OpenAI(opts?.fetch ? { apiKey, baseURL, fetch: opts.fetch as any } : { apiKey, baseURL })
}

/**
 * 試みごとに「さくらへ届いたかもしれないか」を覚える fetch の包み（P-235b・R3-1）。
 * SDK の自動の再試行（maxRetries）は、**最後の試みの失敗だけ**を投げる。1回目が届いたあとで切れ、
 * 2回目が「つながらなかった」で終わると、投げられた値だけを見る判定は「届かなかった」と読んでしまう。
 * 応答が返った、または失敗が sent !== 'no'（classifyFailure の1か所）だった試みが1つでもあれば reached。
 * 投げる値には mayHaveReached = true を付ける（shared/chatTurn.ts の runCompact が読む）。
 */
function trackedClient(apiKey: string, baseURL: string | undefined) {
  const base: any = (sakuraClient(apiKey, baseURL) as any).fetch
  const state = { reached: false }
  const wrapped = async (...a: any[]) => {
    try {
      const r = await base.call(undefined, ...a)
      state.reached = true
      return r
    } catch (e) {
      if (classifyFailure(e).sent !== 'no') state.reached = true
      throw e
    }
  }
  // 包む元は SDK の既定の fetch（Node では node-fetch。失敗の形を classifyFailure がそのまま読む）。
  const client = sakuraClient(apiKey, baseURL, { fetch: wrapped })
  return { client, state }
}

// コンテキスト長が小さいモデル（例: llm-jp-3.1-8x13b は 4096＝入力+出力の合計）では、
// max_tokens=4096 が「コンテキスト超過」で 400 になる。エラー文に書かれた上限から安全値を割り出す。
// C3: delegate_implementation（claude/tools.ts）でも同じフォールバックを再利用するため export する。
export function isContextLimitError(msg: string): boolean {
  return /max_tokens|max_completion_tokens|maximum context length/i.test(msg)
}
/**
 * 「長さが超えた」400 の文から、送り直しの出力の上限を割り出す。割り出せなければ null。返す値はいつも requested 未満。
 * 入力の長さが文に無いとき（max_model_len の形）は、estimatedInput（手元の見積り）で計算する。
 * どちらも無ければ入力を 0 とみなす。
 */
export function safeMaxTokens(errMsg: string, requested: number, estimatedInput?: number): number | null {
  const ctx = readContextLimit(errMsg)
  if (!ctx) return null
  const room = (input: number) => ctx.limit - input - 32 // 余白を引いた安全な出力上限
  const fit = (n: number) => (n >= 64 && n < requested ? n : null)
  if (ctx.input != null || estimatedInput == null) return fit(room(ctx.input ?? 0))
  // 見積りは実際より大きめに出ることが多い（実測では、実際の値は見積りの 0.6〜1.0 倍）。
  // そのまま引いて足りないときは、0.6 倍に直して、短い返事の分だけを頼む。0.6 は下の端なので、それでも入らないことがある。
  const a = room(estimatedInput)
  if (a >= 256) return fit(a)
  const b = room(Math.ceil(estimatedInput * 0.6))
  return b >= 64 ? fit(Math.min(b, 256)) : null
}

/** 送る入力の見積り（発言の文字と、道具の定義）。content が配列なら text の部分だけを数える。 */
function estimateInput(messages: any[], tools?: any[]): number {
  const parts: string[] = []
  for (const m of messages) {
    if (typeof m?.content === 'string') parts.push(m.content)
    else if (Array.isArray(m?.content)) {
      for (const p of m.content) if (typeof p?.text === 'string') parts.push(p.text)
    }
  }
  if (tools?.length) parts.push(JSON.stringify(tools))
  return estimateTokens(parts.join('\n'))
}

/** 縮めて送り直すのは、この回数まで。 */
const MAX_SHRINKS = 2

/**
 * 1回の要求を送り、直せる 400 のときだけ直して送り直す（非ストリーミングとストリーミングで同じもの）。
 *  - 読める長さの超過: 上限を縮める（MAX_SHRINKS 回まで）
 *  - 考える量の指定を付けていて、ほかの理由の 400（使えないモデルは除く）: 指定を外す（1回まで）
 * それ以外（⏹ の中断を含む）は、そのまま投げる。
 */
async function createAdjusting<T>(
  req: { requested: number; effort: LightEffort | null; messages: any[]; tools?: any[] },
  create: (maxTokens: number, extra: Record<string, any>) => PromiseLike<T>,
): Promise<T> {
  let maxTokens = req.requested
  let effort = req.effort
  let shrinks = 0
  for (;;) {
    try {
      return await create(maxTokens, effort ? { reasoning_effort: effort } : {})
    } catch (err: any) {
      const msg: string = err?.message ?? ''
      // 先に「縮められたか」で分ける。文に max_tokens の語があるだけでは、長さの超過と決めない
      // （考える量の指定を断る文が、送った本文を写して返すことがある）。
      const safe = shrinks < MAX_SHRINKS ? safeMaxTokens(msg, maxTokens, estimateInput(req.messages, req.tools)) : null
      if (safe != null) {
        maxTokens = safe
        shrinks++
      } else if (effort && err?.status === 400 && !readContextLimit(msg) && !isModelUnavailableMessage(msg)) {
        effort = null // 一度外したら付け直さないので、外すのは1回だけ
      } else {
        throw err
      }
    }
  }
}

/**
 * 非ストリーミング（sakura:chat の中身そのまま）。プロジェクト生成・🗂 まとめ作りで使用。
 *
 * ── 「⏹ 停止」の配線（0.3.50・roadmap「次の改善2件」その1）─────────────────
 * 🗂 まとめ作り中は非ストリーミングのこの関数を呼ぶが、これまで abort の配線が無く、
 * まとめ作り中に ⏹ を押しても何も起きなかった（実機で発見）。runSakuraStream と同じ形
 * （呼び出し側が cbs.onAbortReady で中断関数を受け取り、あとから呼べるようにする）で
 * AbortController を足す。
 *
 * runSakuraStream と違い、ここでは abort による例外（openai SDK の APIUserAbortError）を
 * **catch せずそのまま投げる**。呼び出し側（shared/chatTurn.ts の runCompact）が
 * 「これはエラーではなく⏹停止」と判定して { aborted: true } に変換する
 * （runSakuraStream 側は abort しても for-await が例外を投げない openai SDK 4.104.0 の実測を
 * 踏まえてフラグで持つ必要があったが、非ストリーミングの単発リクエストは abort すると
 * 素直に例外が飛ぶことを確認済み。よって二重の対応は不要）。
 *
 * baseURL は tests/sakuraEngine.test.ts がローカルの http サーバへ向けるためだけの差し込み口
 * （本番の呼び出し側は渡さないので挙動は変わらない。runSakuraStream の args.baseURL と同じ形）。
 */
export async function runSakuraChat(
  args: {
    apiKey: string; model: string; messages: any[]; maxTokens?: number; temperature?: number; baseURL?: string
    /** 考える量を減らしてよい要求（まとめ）。送る値はモデルごと（shared/modelSpecs.ts の lightEffortOf）。 */
    lightThinking?: boolean
    /** 待ち時間の上限（ミリ秒）。既定は NON_STREAM_TIMEOUT_MS。
     *  baseURL と同じくテストのための差し込み口で、本番の呼び出し側は渡さない
     *  （渡さなければ shared/chatTimeouts.ts の一元定義がそのまま効く）。 */
    timeoutMs?: number
  },
  cbs?: { onAbortReady?: (abort: () => void) => void },
): Promise<SakuraChatResult> {
  const { client, state: reach } = trackedClient(args.apiKey, args.baseURL)
  const requested = args.maxTokens ?? 4096
  const controller = new AbortController()
  // リクエストを始める前に中断関数を渡す（応答待ちの間に ⏹ が押されても中断できるように）。
  cbs?.onAbortReady?.(() => controller.abort())
  // system が捨てられるモデルは user への畳み込みを通す（roadmap #21・foldSystemForModel のコメント参照）
  const messages = foldSystemForModel(args.model, args.messages)
  // 生成が全部終わるまでが1回の通信なので、上限はストリーミングより長い
  // （短くすると正常な 🗂 まとめ作りが時間切れで壊れる。shared/chatTimeouts.ts のコメント参照）。
  const mk = (maxTokens: number, extra: Record<string, any>) => client.chat.completions.create(
    { model: args.model, messages: messages as any, max_tokens: maxTokens, temperature: args.temperature, ...extra },
    { signal: controller.signal, timeout: args.timeoutMs ?? NON_STREAM_TIMEOUT_MS, maxRetries: NON_STREAM_MAX_RETRIES },
  )
  const mark = (err: any) => {
    if (reach.reached && err && typeof err === 'object') { try { err.mayHaveReached = true } catch { /* 凍結された値は印なし */ } }
    return err
  }
  const effort = args.lightThinking ? lightEffortOf(args.model) : null
  let res
  try {
    res = await createAdjusting({ requested, effort, messages }, mk)
  } catch (err: any) {
    throw mark(err) // abort による例外もここを通ってそのまま投げ直される
  }
  // 推論型モデルは本文が空で、答えが reasoning 側に入ることがある（shared/chatContent.ts）。
  const fr = res.choices?.[0]?.finish_reason
  return { content: pickContent(res.choices?.[0]?.message), usage: res.usage ?? null, finishReason: typeof fr === 'string' ? fr : null }
}

/**
 * ストリーミング（sakura:chat-stream の中身そのまま。イベント送信の代わりにコールバック）。
 *
 * 「⏹ 停止」のため、開始したらすぐ `cbs.onAbortReady` で中断関数を渡す（呼び出し側が
 * ID などで保持して、あとから呼べるようにする）。
 *
 * abort 判定の catch では `{ usage: null, aborted: true }` を **return** する（例外にしない）。
 * それ以外のエラーは throw する（chat-error にするのは呼び出し側＝ハンドラの仕事のまま）。
 *
 * ── なぜ `abortRequested` フラグを持つか（2026-08-28 実測・roadmap 記録）───────────
 * 上のcatchは「abort＝例外を投げる」openai SDKの版を前提にしている。だが 4.104.0 では
 * `stream.controller.abort()` を呼んでも **for-await が例外を投げずに静かに終わる**
 * （ローカルの偽SSEサーバで実証。tests/sakuraEngine.test.ts が同じ形で固定している）。
 * そのため catch に入らず、`aborted` の付かない普通の完了として返っていた
 * （＝「（⏹ 停止しました）」が出ない）。例外に依存せず、abortを要求した事実を
 * フラグで持ち、for-awaitが（例外を投げずに）終わったあとにも見る。
 * 既存のcatch（例外を投げる版のSDKへの対応）は**そのまま残す**（両対応）。
 */
export async function runSakuraStream(
  args: {
    apiKey: string; model: string; messages: any[]; maxTokens?: number; tools?: any[]; baseURL?: string
    /** 考える量を減らしてよい要求（最初のあいさつ）。非ストリーミングの同じ名前の欄と同じ。 */
    lightThinking?: boolean
    /** 「返事の先頭が届くまで」の上限（ミリ秒）。既定は STREAM_FIRST_CHUNK_TIMEOUT_MS。 */
    timeoutMs?: number
    /** 「返事が始まったあとの無音」の上限（ミリ秒）。既定は STREAM_IDLE_TIMEOUT_MS。
     *  timeoutMs と同じく、baseURL と並ぶテストのための差し込み口（本番は渡さない）。 */
    idleMs?: number
  },
  cbs: { onDelta(d: string): void; onReasoning(d: string): void; onAbortReady(abort: () => void): void },
): Promise<SakuraStreamResult> {
  let abortRequested = false
  try {
    const client = sakuraClient(args.apiKey, args.baseURL)
    const requested = args.maxTokens ?? 4096
    // system が捨てられるモデルは user への畳み込みを通す（roadmap #21・foldSystemForModel のコメント参照）
    const messages = foldSystemForModel(args.model, args.messages)
    // ── ⏹ を「通信を投げる前」から効かせる（2026-09-23 実機・Ryosuke）─────────
    // かつてはリクエストを投げた**あと**に onAbortReady を呼んでいたため、
    // 「返事が始まる前」に ⏹ を押すと止める相手がまだ存在せず、turnRunner の e.abort?.() は
    // **1つ前のラウンドの、すでに終わった通信**の中断関数を呼ぶだけで空振りしていた。
    // 同じ問題は runSakuraChat で一度直されていたのに、チャット本体へ適用されないまま残っていた。
    // ここは runSakuraChat と同じ形にする——先に中断関数を渡し、リクエストにも signal を通す。
    const controller = new AbortController()
    const mk = (maxTokens: number, extra: Record<string, any>) => client.chat.completions.create({
      model: args.model,
      messages: messages as any,
      max_tokens: maxTokens,
      // Qwen推奨のサンプリング設定。既定より出力が安定し、
      // 他言語トークンの混入（日本語にハングル等が混じる現象）も抑えられる
      temperature: 0.7,
      top_p: 0.8,
      ...extra,
      stream: true as const,
      stream_options: { include_usage: true },
      ...(args.tools?.length ? { tools: args.tools } : {}),
    }, {
      signal: controller.signal,
      // ここで計るのは「**応答ヘッダ**が返るまで」。SDK 4.104.0 はヘッダが返った時点で
      // この時計を解除する（core.js の fetchWithTimeout・382-401行の
      // `.finally(() => clearTimeout(timeout))`。undici の fetch はヘッダで解決する）。
      // つまり**1文字も届かなくても**ヘッダさえ来れば解除されるので、
      // そのあとの無音は下の forEachChunkWithIdleTimeout が見る。
      timeout: args.timeoutMs ?? STREAM_FIRST_CHUNK_TIMEOUT_MS,
      maxRetries: STREAM_MAX_RETRIES,
    })
    let stream: Awaited<ReturnType<typeof mk>> | null = null
    // ★ リクエストを始める**前**に中断関数を渡す（応答待ちの間に ⏹ が押されても中断できるように）
    cbs.onAbortReady(() => {
      abortRequested = true
      controller.abort() // 返事が始まる前でも、ここで通信ごと切れる
      // ストリームが既に始まっていれば、そちらも明示的に止める（従来の形・両方効かせる）
      try { stream?.controller.abort() } catch { /* 既に閉じている場合は無視 */ }
    })
    const effort = args.lightThinking ? lightEffortOf(args.model) : null
    stream = await createAdjusting({ requested, effort, messages, tools: args.tools }, mk)
    let usage: any = null
    // 推論型モデル（gpt-oss / Kimi 等）は tools 指定時に回答が reasoning_content/reasoning へ流れて
    // 本文が空になることがある。完了時のフォールバック用に蓄積しつつ、**到着した分はそのつど呼び出し側へも流す**
    // （2026-08-03 ユーザー要望: 待っている間「いま何をしているか」を見せる。推論モデルは本文が出るまで
    //  数十秒沈黙することがあり、その間ここだけが唯一の進行の手がかりになる）。
    // デルタの組み立ては純粋ロジックへ切り出してある（src/shared/streamDelta.ts）。
    // ここは「届いた差分を呼び出し側へ流す」ことだけを行う。
    const state = newStreamState()
    // ── 返事が始まったあとの無音にも上限を設ける（2026-09-23 実機）────────────
    // SDK の timeout は**応答ヘッダが返った時点で**解除されるので、ここから先は誰も見張っていない
    // （streaming.js に setTimeout は0件）。素の for-await では「ヘッダだけ返して黙られる」と
    // 永久に戻らない。見張りは shared/streamIdle.ts（偽の時計で試験できるように分けてある）。
    // **推論（reasoning）のチャンクも「届いている」と数える**——中身を見ずにチャンク単位で
    // 数えるので、本文が出るまで数十秒沈黙する推論モデルを誤って切らない。
    const { timedOut, received } = await forEachChunkWithIdleTimeout(
      stream,
      (chunk) => {
        const { contentDelta, reasoningDelta } = applyChunk(state, chunk)
        if (contentDelta) cbs.onDelta(contentDelta)
        if (reasoningDelta) cbs.onReasoning(reasoningDelta)
      },
      {
        idleMs: args.idleMs ?? STREAM_IDLE_TIMEOUT_MS,
        onTimeout: () => { try { stream?.controller.abort() } catch { /* 既に閉じている場合は無視 */ } },
      },
    )
    // ⏹ で押されたわけではないので aborted にはしない（押してもいないのに
    // 「停止しました」と出ると利用者が混乱する）。専用の印で呼び出し側へ伝える。
    //
    // ── 1件も届かないまま打ち切ったら 'first-silent'（2026-09-25 検分の指摘27）──────
    // SDK の時計はヘッダ到着で解除されるので、実機の症状「ヘッダだけ返して黙る」では
    // STREAM_FIRST_CHUNK_TIMEOUT_MS は一度も発火せず、**必ずこちら**へ落ちる。
    // つまりここへ来た人が実際に待ったのは、どちらの場合も idleMs（既定 90秒）だけ。
    //
    // 最初は 'idle' 固定だったので、1文字も届いていないのに「途中までの内容はそのまま
    // 残しています」と出た（2026-09-23 検分の指摘11）。次に 'first' へ寄せたので、こんどは
    // 90秒しか待っていない人に「120秒×2回（合計およそ240秒）」と出た（指摘27）。
    // **どちらの時計で切れたのかを取り違えない**ため、ここは 'first-silent'（＝つながったが
    // 無音のまま）という専用の印で返す。'first'（＝応答ヘッダすら返らない・SDK の時計）は
    // 下の catch（isSdkTimeoutError）だけが返す。文言は shared/chatTimeouts.ts。
    if (timedOut && !abortRequested) return { usage: null, timedOut: received === 0 ? 'first-silent' : 'idle' }
    usage = state.usage
    // SDK が例外を投げずに静かに終わる版への対応（2026-08-28 実測・openai 4.104.0）。
    // for-await が正常終了しても、abort を要求していたなら「止めた」ことにする
    // （でないと本文が空のまま正常終了に見え、renderer が推論フォールバックや
    //  ツール外し再試行など、止めたのに何か続いて見える動きへ進んでしまう）。
    if (abortRequested) return { usage: null, aborted: true }
    return {
      usage,
      toolCalls: finishedToolCalls(state),
      reasoningText: state.reasoning || null,
      finishReason: state.finishReason,
    }
  } catch (err: any) {
    // ユーザーによる停止はエラーではなく正常終了として扱う
    if (abortRequested || err?.name === 'APIUserAbortError' || /abort/i.test(err?.message ?? '')) {
      return { usage: null, aborted: true }
    }
    // 応答ヘッダすら返らないままの時間切れ（SDK の APIConnectionTimeoutError）。
    // ⏹ とは別物なので、別の印で返して別の言葉を出させる。
    // **'first' を返すのはここだけ**（＝120秒×2回の時計で切れた場合だけ）。ヘッダは返ったが
    // 無音、という実機の症状は上の 'first-silent' で、待った時間が違う（指摘27）。
    if (isSdkTimeoutError(err)) return { usage: null, timedOut: 'first' }
    throw err
  }
}
