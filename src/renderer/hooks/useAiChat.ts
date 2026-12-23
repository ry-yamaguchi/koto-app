// AIチャットの送信パイプライン（ChatApp / ChatPanel 共通）。
// 予算チェック → visionモデル自動切替 → Web参照/検索の添付 → ストリーミング → エージェントループ
// （ツール実行・自己修復・モデル割り振り）までを1本のフックに集約する。
// 表示先（セッション内 / フラット配列）や承認フロー等の差分は引数のコールバックで吸収する。
//
// ── B'-3a（2026-08-28）─────────────────────────────────────────────
// AI Engine 経路の本体（利用上限チェック〜エージェントループ）は src/shared/chatTurn.ts の
// runEngineTurn / runCompact へ切り出した（React / window / electron に依存しない形にするため。
// 次段 B'-3b でこのループを main プロセスで動かす下準備）。このフックは、その入力（spec）と
// 外部への接点（ports）を組み立てて呼ぶだけになっている。Claude頭脳モード（sendViaClaude）は
// 従来どおりこのファイルに残る。
//
// ── B'-3b（2026-08-28）─────────────────────────────────────────────
// runEngineTurn のループ本体は main プロセス（src/main/chat/turnRunner.ts）へ移した。
// send() は window.electronAPI.chatTurn.start() を呼ぶだけになり、renderer は
// (1)出来事（emit）を受けて画面に当てる (2)main からの問い合わせ（ask）に答える、の2役だけになる。
// ask の振り分けは src/renderer/chatTurnBridge.ts の dispatchAsk（buildPorts の実装をそのまま
// handlers として使う・二重実装しない）。runCompact（compactNow が使う）と buildPorts（handlers
// の元・compactNow が使う）は今日も renderer に残る。

import { useState, useRef, useEffect, useCallback, useSyncExternalStore } from 'react'
import { checkBeforeRequest, recordUsage, estimateTokens, getDefaultVisionModel, modelLabel, pickBestModel } from '../usage'
import { shouldTryImagesDirectly, recordVisionSupport, isImageUnsupportedError } from '../visionSupport'
import { extractUrls, fetchPagesBlock, autoSearchBlock, wantsWebSearch } from '../webContext'
import { toolsFor, isToolUnsupportedError, executeTool, toolStatusLabel, getSearchConfig, formatChatError, formatClaudeError, condenseReasoning, hasTextToolMarkup, stripToolMarkup, unexecutedToolWarning, claimsFileChange, unexecutedChangeWarning, stripRepeatedGuidance, WRITING_TOOLS, isToolArgsComplete, type ToolContext } from '../aiTools'
import { handleOpenPreviewNotice } from '../claudeOpenPreview'
import { shouldSendTools, isKnownToolCapable, recordToolSupport } from '../toolSupport'
import { planSend, planCompact, planManualCompact, compactPrompt, acceptSummary, compactSource, type CompactMark } from '../historyCompact'
import { searchStatusContext } from '../aiContext'
import { getAnthropicToken } from '../components/CredentialsModal'
import { hasClaudeConsent, isClaudeConsentReconfirm, claudeConsentBody, recordClaudeConsent, recordClaudeCost, claudeToolLabel, claudeCostFooter, claudeNoProjectGuidance, claudeConsentDeclinedGuidance, isClaudeUsageBlockedError, getClaudeCostThisMonth, getClaudeWarnUsd } from '../claudeMode'
import { claudeChatWarningText } from '../../shared/usageBudget'
import { aiChoiceInputsNow, resolveAiChoice, rememberProjectBrain } from '../projectAi'
import { standardInstructionNow } from '../standardInstructions'
import { withStandardInstruction } from '../../shared/standardInstruction'
import { getClaudeSessionId, setClaudeSessionId } from '../claudeSession'
import { takeClaudeTurnCost } from '../claudeTurnCost'
import { beginActivity } from '../activity'
import { applyToMessages, type ChatEvent } from '../../shared/chatEvents'
import { runCompact, type EngineTurnSpec, type EngineTurnPorts } from '../../shared/chatTurn'
import { compactTimeoutMessage } from '../../shared/chatTimeouts'
import { retryRequestOf } from '../../shared/retryOffer'
import { failureBubbleOf, noteWritten, requestBubbleOf, requestTextOf, unexpectedFailureAppends, type WrittenState } from '../../shared/chatFailure'
import type { AskPath } from '../../shared/chatTurnRpc'
import { stripFunctions, dispatchAsk } from '../chatTurnBridge'
import { newClaudeTurn, claudeSendBlocked, markClaudeTurnStarted, markClaudeTurnEnded, CLAUDE_OTHER_BUSY_NOTE } from '../claudeTurn'
import { turnKey, getTurn, updateTurn, resetTurn, subscribe, getSnapshot } from '../chatTurnRegistry'
import type { ConfirmOptions } from '../useConfirm'
import type { WriteFixMark } from '../../shared/securityFindings'

export type ChatMessage = {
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
  /** 書いた中身の点検（⚠️ の吹き出し）で見つけたものの印。ファイル・種類・行だけを持つ。toolNote なので AI へは送らない。 */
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
  summary?: CompactMark
  /** そのやり取りがあった時刻（ISO 8601）。**古い会話には無い**（あとから付けない）。 */
  at?: string
}

export type UseAiChatArgs = {
  apiKey: string
  /** 現在選択中のモデル（画面側のセレクタ値） */
  model: string
  /** ライブモデル一覧（ルーティング用） */
  models: { id: string }[]
  /** エージェントループの最大周回数（1周 = AIへの1回の問い合わせ）: ChatApp=12, ChatPanel=25。
   *  2026-07-23 に 3/5 から引き上げた。ファイルを数個読んで直して確認する、という普通の作業でも
   *  5周では即座に使い切っていたため（ユーザー報告「すぐに上限が出る」）。
   *  暴走への歯止めは (1) 同一ツール呼び出しの連続検出（下記 REPEAT_LIMIT）(2) 停止ボタン
   *  (3) 月間予算上限 の3つで担保する。周回数はあくまで最後の保険。 */
  maxRounds: number
  /** システムプロンプトを組み立てる（ChatApp=CHAT_CONTEXT固定 / ChatPanel=IDE_CONTEXT+projectCtx+openFileBlock） */
  buildSystemPrompt: () => string
  /** toolsFor() の第1引数（ChatApp=null / ChatPanel=projectDir） */
  toolsProjectDir: string | null
  /**
   * 標準指示の選びを覚えている場所。ChatPanel（IDE）は 'project'、ChatApp（チャットの画面）は 'chat'。
   * **必須**にしているのは渡し忘れを型で止めるため（掟10）。
   */
  standardInstructionScope: 'project' | 'chat'
  /**
   * 会話の置き場（main の convStore.ts が読み書きする dir キー・B'-3e-b）。
   * ChatPanel は projectDir、ChatApp はセッション擬似 dir（shared/appChatDirs.ts の
   * sessionDir）を渡す。ツールの根 toolsProjectDir とは別物（ChatApp は toolsProjectDir が
   * 常に null でも convDir は必ず持つ）。main の書き主判定（chatTurn:start の emit・
   * getHistory）と、このフックの viewOnlyEmit の「もう画面へは当てない」判定は、両方とも
   * この値の有無で揃える。**必須**にしているのは渡し忘れを型で止めるため
   * （CLAUDE.md 掟10「任意の引数で機能を繋ぐと渡し忘れても誰も気づかない」の教訓）。
   */
  convDir: string | null
  /**
   * 単独チャット（ChatApp）のセッションID（改善2・2026-08-29）。
   *
   * `turnKey(toolsProjectDir, sessionId)` の第2引数に渡り、実行状態
   * （isLoading・statusNote・routedModel・⏹）をセッション別にする。`toolsProjectDir` が
   * あるとき（ChatPanel）は turnKey がプロジェクトを優先するので、この値は使われない。
   * **ChatPanel は渡さない**（省略時は undefined＝従来どおり `CHAT_APP_KEY` 単独の鍵。互換のため）。
   */
  sessionId?: string
  /** executeTool に渡す追加オプションを作る（search は hook が持つので除く）: ChatApp=()=>({}) / ChatPanel=()=>({ projectDir, applyFile: onApplyFile }) */
  buildExecuteOpts: () => Record<string, unknown>
  // ⚠️ ツール実行前の承認（approveToolCall）は B'-3d-3 で main（shared/approvalPlan.ts の
  // 判定＋chat/approvalStore.ts の駐機・turnRunner.ts）が直接持つようになった。renderer は
  // もう承認の要否を判定せず、main が組み立てた文面のダイアログを出して答えるだけの純UI
  // （ChatPanel.tsx が approval:changed を購読する）。このフックへの受け渡しはここから外した。
  /** APIへ送る過去履歴を返す（**加工前の生配列**。表示専用の除外・まとめの適用は hook 内の planSend が行う） */
  getHistory: () => ChatMessage[]
  /** 画面のメッセージ列を関数型更新する（ChatApp はアクティブセッション内、ChatPanel はフラット配列に適用） */
  updateShown: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void
  /** 送信直後にユーザー吹き出しを載せた後の追加処理（ChatApp のセッションタイトル生成など）。省略可 */
  onUserMessage?: (text: string, isFirst: boolean) => void
  /** catch 時のエラー文言の接頭辞（ChatApp='⚠️ ' / ChatPanel=''）。省略時は '' */
  errorPrefix?: string
  /** 画像ターンを「視覚モデルで読み取り→本来のモデルで実行」の2段階にする（IDE=true, チャット=false） */
  twoStageVision?: boolean
  /** 📚 資料の自動注入ブロックを作る（ragContext.ts の autoRagBlock 相当）。省略時は資料注入なし（従来と同一動作） */
  buildRagBlock?: (text: string) => Promise<string>
  /** Claudeモード（C2/C3）が main プロセス側でファイルを書き込んだ直後に、該当タブをディスクから
   *  読み直させる（App.tsx の applyRestoreResult 相当。**stale tab のオートセーブ上書きによる
   *  データ喪失防止**・2026-07-11 の致命バグ修正）。ChatApp（プロジェクト無し）は省略可 */
  onExternalFilesChanged?: (relPaths: string[]) => void
  /**
   * B'-3c: message系の出来事（append/replaceLast/removeLast）の行き先を差し替える。
   * 指定があれば emit はこれを呼ぶ（ChatPanel が chatConvClient.ts の client.apply に繋ぎ、
   * 画面反映＋main（convStore.ts）への ops 送信の両方を行う）。省略時は今までどおり
   * updateShown(applyToMessages(...)) を直接呼ぶ（ChatApp・変更なし）。
   */
  onMessageEvent?: (ev: ChatEvent<ChatMessage>) => void
  /**
   * B'-3d-2b: main（io.applyFile）がAIのファイル保存を終えた通知（ChatEvent 'aiFileWritten'）を
   * 受けたら呼ぶ。full はディスク上の絶対パス。ChatApp（プロジェクト無し）は省略可。
   * 掟11: 「いま見ているプロジェクトの分だけ」開く判定は、呼び出し側（ChatPanel）が
   * projectDir と full を突き合わせて行う（このフックは判定せずそのまま渡す）。
   */
  onAiFileWritten?: (full: string) => void
  /** window.confirm の代わりに ConfirmModal（Koto様式）を出す。呼び出し元（ChatPanel/ChatApp）の
   *  useConfirm() をそのまま渡す（判断9・UX-B2・2026-09-11）。任意にすると渡し忘れに気づけない
   *  （CLAUDE.md 掟10）ため必須にする。 */
  confirm: (opts: ConfirmOptions) => Promise<boolean>
}

export function useAiChat(args: UseAiChatArgs) {
  const {
    apiKey, model, models, maxRounds, buildSystemPrompt, toolsProjectDir, standardInstructionScope, convDir, sessionId,
    buildExecuteOpts, getHistory, updateShown, onUserMessage,
    errorPrefix = '', twoStageVision = false, buildRagBlock, onExternalFilesChanged,
    onMessageEvent, onAiFileWritten, confirm,
  } = args

  // ── B-1b: 実行状態はプロジェクト別の置き場（chatTurnRegistry.ts）から読む ─────────────
  //
  // 以前はここに isLoading/statusNote/routedModel の useState があった。ChatPanel は
  // projectDir が切り替わっても**同じフックインスタンスのまま**（コンポーネントは再マウントしない）
  // ため、useState では「画面全体で1つ」にしかならず、ターン中に別プロジェクトへ切り替えると
  // 「考えています…」が付いてきて、入力欄もロックされたままになっていた（実機で確認）。
  //
  // useSyncExternalStore（React 18）で registry を購読する。返り値（版数）自体は使わず、
  // 呼ぶこと自体で「registry が変わるたびにこのコンポーネントを再描画する」購読を張るだけにする
  // （実際の値は、購読しているかぎり毎回 getTurn(viewKey) で読み直せば常に最新になる）。
  useSyncExternalStore(subscribe, getSnapshot)
  // 「いま見ているプロジェクト」の鍵。画面に出す isLoading/statusNote/routedModel・⏹・経過秒は
  // すべてこの鍵のもの（進行中のターン自身が縛られている鍵とは別物。ターンの鍵は send() 側で固定する）。
  const viewKey = turnKey(toolsProjectDir, sessionId)
  const { isLoading, statusNote, routedModel } = getTurn(viewKey)
  // setRoutedModel はモデル選択欄からの手動リセットなど、画面の操作から直接呼ばれる。
  // 「いま見ているプロジェクト」の鍵へ書く（画面から呼ばれる操作なので、現在の view の話でよい）。
  const setRoutedModel = useCallback((value: string | null) => {
    updateTurn(turnKey(toolsProjectDir, sessionId), { routedModel: value })
  }, [toolsProjectDir, sessionId])
  // 停滞検知・経過秒は表示専用のローカル状態のまま（登録先を増やす必要が無いため）。
  // 中身は「いま見ているプロジェクト」の startedAt/lastActivityAt から毎秒計算し直す（下の effect）。
  const [stalled, setStalled] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  // Claude頭脳モード（C2a）: 継続会話用のセッションID。プロジェクト単位で永続化し（所見10）、
  // アプリ再起動・プロジェクト再オープンをまたいで会話の続きを resume できるようにする
  // （失効時は main 側 agent.ts が新規セッションへ自動フォールバックするため行き止まりにならない）。
  const claudeSessionRef = useRef<string | null>(null)
  // いま見ているプロジェクト（props の toolsProjectDir の最新）。ターンの途中で届く 'session' が、
  // そのターンを始めたプロジェクトの番号を共有の claudeSessionRef へ入れてよいかの判定に使う
  // （onStream の中の閉包は送信した瞬間の値のままなので、最新の値はここから読む。掟11）。
  const toolsProjectDirRef = useRef<string | null>(toolsProjectDir)

  // 応答開始からの経過秒数（待ち時間の見える化・2026-08-03 ユーザー要望）。
  // 推論モデルは数十秒沈黙することがあり、「あと少し待つ／止める」の判断材料になる。
  //
  // ── B-1b: 「いま見ている鍵」から毎秒計算し直す ─────────────────────────────
  // 以前は isLoading が true になった瞬間の Date.now() をローカル変数に閉じ込めて計算していた
  // （画面全体で1つの状態だったので、それで足りた）。いまは複数のプロジェクトが同時に走りうるので、
  // registry 側（chatTurnRegistry.ts）が startedAt/lastActivityAt をプロジェクト別に持つ。
  // ここは「いま見ているプロジェクト」の値を読むだけにする。viewKey が変わるたび
  // （＝プロジェクトを切り替えるたび）にこの effect が張り直され、**戻ってきたときにそのターンの
  // 経過秒・停滞判定が正しく見える**（切り替えて戻ってきても古い値のまま、という取りこぼしが無い）。
  useEffect(() => {
    if (!isLoading) { setStalled(false); setElapsedSec(0); return }
    const tick = () => {
      const t = getTurn(viewKey)
      setStalled(Date.now() - t.lastActivityAt > 20000)
      setElapsedSec(t.startedAt ? Math.floor((Date.now() - t.startedAt) / 1000) : 0)
    }
    tick() // 切り替えた瞬間にも正しい値を見せる（1秒待たない）
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [viewKey, isLoading])

  // 見てほしい合図（⚠️）は、見た時点で役目を終える（B-2）。エラーの印は会話を開いたら消す。
  // 'approval' はダイアログへの回答で消える（ChatPanel が書く）ので、ここでは消さない。
  useEffect(() => {
    if (getTurn(viewKey).attention === 'error') updateTurn(viewKey, { attention: null })
  }, [viewKey])

  // プロジェクトが変わったら、そのプロジェクトに保存済みのセッションIDを読み込む（所見10）。
  // 単独チャット（toolsProjectDir=null）は Claude 経路を使わないため常に null。
  useEffect(() => {
    toolsProjectDirRef.current = toolsProjectDir
    claudeSessionRef.current = getClaudeSessionId(toolsProjectDir)
  }, [toolsProjectDir])

  // 「🗑 会話をクリア」で、そのプロジェクトの Claude の覚えた会話の番号も忘れる（2026-10-24 の実機・rc.1）。
  // 画面の会話を消すだけだと、番号が残ったまま毎回 resume へ渡り、保存されていない会話の番号だと
  // 「No conversation found」で Claude が使えないままになる（クリアでも直らない）。
  // 呼ぶのは会話の削除が確定したときだけ（ChatPanel の clear の中。キャンセルでは呼ばない）。
  // 掟7: チャットの状態（番号の ref と保存）はこのフックが持つ。単独チャット（toolsProjectDir=null）は
  // Claude 経路を使わないので、ref を空にするだけで保存には触れない（projectDir が null なら setClaudeSessionId は何もしない）。
  // 共有の claudeSessionRef を空にするのは、いま見ているプロジェクトが、この関数を作ったときのプロジェクトと
  // 同じときだけ（確認の窓の間に別のプロジェクトへ切り替わっていたら、切り替え先の番号を消さない。掟11）。
  const forgetClaudeSession = useCallback(() => {
    if (toolsProjectDirRef.current === toolsProjectDir) claudeSessionRef.current = null
    setClaudeSessionId(toolsProjectDir, null)
  }, [toolsProjectDir])

  // ⏹ は「いま見ているプロジェクトのターン」を止める（abortRef は廃止。registry に登録された
  // 関数を、いま見ている鍵から呼ぶ。登録が無ければ何もしない）。
  const abort = useCallback(() => { getTurn(viewKey).abort?.() }, [viewKey])

  // ── emit と viewOnlyEmit の2本立て（B'-3c・B-1a で viewOnlyEmit の中身を見直した）───────
  //
  // なぜ2つあるか: 「画面がどう変わるか」（shared/chatEvents.ts）は1本のままだが、
  // 「出来事の**書き主**（persistence の主体）が誰か」が出来事の出どころによって違う。
  //
  //   - sendViaClaude / compactNow / abortWithGuidance / 予算超過 などフック内から出す
  //     message系の出来事は、**renderer が書き主**。まだどこにも保存されていないので、
  //     画面反映と同時に main（convStore.ts）へ ops として送らないと消えてしまう。
  //     → emit を使う（onMessageEvent があればそれを呼ぶ＝ChatPanel・ChatApp とも
  //       client.apply（getConvClient(...).apply）に繋ぎ、main へ ops を送るだけ。画面反映は
  //       chat:applied 側で行う。onMessageEvent が無い呼び出し元だけ、従来どおり updateShown
  //       直行にフォールバックする）。
  //
  //   - AI Engine のターン（main の turnRunner.ts で走っている）の message系の出来事は、
  //     **convDir があるとき**（ChatPanel・B'-3e-b からは ChatApp も）は main が既にストアへ
  //     直接当てている（buildMainPorts.emit・payload.spec.convDir で判定）。この出来事が
  //     renderer 側の chatTurn.start の onEvent として戻ってきたときにここでも当ててしまうと、
  //     「main のストアの押し出し」（chat:applied）と二重になり、しかも「見ているものが何か」を
  //     確かめずに当てるため、ターン中に会話を切り替えると誤配される（B-1a が直した不具合そのもの）。
  //     → viewOnlyEmit を使い、convDir があるときは message系を捨てる（画面反映は
  //       chat:applied 一本に任せる）。
  //     **convDir が無いとき**（会話の置き場が定まっていない読み込み中などの異常系）は、
  //     main は convStore に一切書かない（turnRunner.ts の payload.spec.convDir ガード）ため
  //     chat:applied も届かない。そのときだけここが唯一の反映経路として当てる（フォールバック）。
  //
  // どちらも「画面がどう変わるか」自体は applyToMessages（同じ純粋関数）に委ねる。
  //
  // ── B-1b: scalar（loading/status/routed）の書き先 ────────────────────────
  // ここで turnKey(toolsProjectDir, sessionId) を読んでいるのは「いま見ているプロジェクト」ではなく、
  // **この emit/viewOnlyEmit を作った render の toolsProjectDir・sessionId**（この関数が生きている間
  // ずっと変わらない）。emit・viewOnlyEmit はどちらかが変わるたびに作り直される（下の依存配列）ので、
  // send() が呼ばれた瞬間に使われる emit は、その後ユーザーが別のプロジェクトへ切り替えても、
  // 送信した瞬間の鍵を指したまま変わらない（JS のクロージャは作られた後で書き換わらないため。
  // useAiChat.ts の send() 冒頭で turnOpts を固定するのと同じ理屈）。
  const emit = useCallback((ev: ChatEvent<ChatMessage>) => {
    const key = turnKey(toolsProjectDir, sessionId)
    switch (ev.kind) {
      case 'append':
      case 'replaceLast':
      case 'removeLast':
        if (onMessageEvent) onMessageEvent(ev)
        else updateShown(prev => applyToMessages(prev, ev))
        break
      case 'loading':
        // 新しいターンが始まったら前回の ⚠️ は役目を終える
        if (ev.value) updateTurn(key, { isLoading: true, startedAt: Date.now(), lastActivityAt: Date.now(), attention: null })
        else resetTurn(key)
        break
      case 'status': updateTurn(key, { statusNote: ev.value }); break
      case 'routed': updateTurn(key, { routedModel: ev.value }); break
      case 'attention': updateTurn(key, { attention: ev.value }); break
    }
  }, [onMessageEvent, updateShown, toolsProjectDir, sessionId])

  // main が書き主のターン（chatTurn.start の onEvent）専用。ops を送り返さない（上のコメント参照）。
  const viewOnlyEmit = useCallback((ev: ChatEvent<ChatMessage>) => {
    // scalar の鍵の決め方は emit と同じ（このコールバックが生きている間の toolsProjectDir で固定）。
    const key = turnKey(toolsProjectDir, sessionId)
    switch (ev.kind) {
      case 'append':
      case 'replaceLast':
      case 'removeLast':
        // convDir があるとき（ChatPanel・ChatApp とも）は convStore.ts への書き込み＋
        // chat:applied の押し出しに一本化したので、ここでは何もしない。無いとき
        // （会話の置き場が定まっていない異常系）だけ、唯一の反映経路として当てる（上のコメント参照）。
        if (!convDir) updateShown(prev => applyToMessages(prev, ev))
        break
      case 'loading':
        // 新しいターンが始まったら前回の ⚠️ は役目を終える
        if (ev.value) updateTurn(key, { isLoading: true, startedAt: Date.now(), lastActivityAt: Date.now(), attention: null })
        else resetTurn(key)
        break
      case 'status': updateTurn(key, { statusNote: ev.value }); break
      case 'routed': updateTurn(key, { routedModel: ev.value }); break
      case 'attention': updateTurn(key, { attention: ev.value }); break
      case 'aiFileWritten':
        // B'-3d-2b: main の io.applyFile が保存を終えた通知。エディタへの反映は呼び出し側
        // （ChatPanel）に委ねる（掟11: 「いま見ているプロジェクトの分だけ」の判定は
        // projectDir を持つ ChatPanel 側でしかできない。このフックは判定せずそのまま渡す）。
        onAiFileWritten?.(ev.full)
        break
    }
  }, [toolsProjectDir, sessionId, convDir, updateShown, onAiFileWritten])

  // 末尾の吹き出し操作ヘルパー（emit を呼ぶだけの薄い包み。呼び出し側は書き換えない）
  const appendBubble = useCallback((msg: ChatMessage) => emit({ kind: 'append', msg }), [emit])
  const replaceLast = useCallback((msg: ChatMessage) => emit({ kind: 'replaceLast', msg }), [emit])
  const removeLast = useCallback(() => emit({ kind: 'removeLast' }), [emit])

  /** 「まとめ失敗の警告は1度だけ」の印。chatTurn.ts の runEngineTurn/runCompact へ ports.compactWarnOnce
   *  として渡す（実体は chatTurn.ts へ移った compactIfNeeded が使う）。 */
  const compactWarnedRef = useRef(false)

  /**
   * AI Engine 経路（src/shared/chatTurn.ts の runEngineTurn / runCompact）へ渡す差し込み口を組み立てる。
   *
   * ── なぜここで組み立てるか（B'-3a）─────────────────────────────
   * 以前はループの中で直接これらの値・関数を呼んでいた。ここで束ねているものは
   * **呼び出し先を変えただけ**で、値の鮮度は変わらない
   * （getSearchConfig 等は関数のまま渡すので、呼ばれた瞬間に読み直される。
   * apiKey・model 等はこの関数が呼ばれた時点の値を閉じ込める＝以前と同じ）。
   *
   * ── B-1b: key を引数で受け取る ────────────────────────────────────
   * notifyActivity/setAbort は abortRef（廃止）の代わりに registry（chatTurnRegistry.ts）へ書く。
   * 書き先の鍵は、呼び出し側（send()/compactNow()）が**呼び出し時点の toolsProjectDir**で
   * 固定して渡す（emit と同じ理屈。呼び出し後に画面が別のプロジェクトへ切り替わっても動かない）。
   */
  const buildPorts = (key: string): EngineTurnPorts => ({
    emit,
    chatStream: (req, onDelta, onAbortReady, onThinking) =>
      window.electronAPI.sakura.chatStream(req, onDelta, onAbortReady, onThinking),
    // 🗂 まとめ作り（非ストリーミング）の ⏹ もここで配線する（2026-09-25 検分の指摘4）。
    // preload の chat は **invoke より先に**この関数を呼ぶので、返事を待ち始める前に登録が終わる
    // （engine.ts の「先に中断関数を渡す」と同じ形。あとから渡すと、いちばん止めたい
    //  「返ってこない」場面で空振りする）。書き先は setAbort と同じ鍵。
    chatOnce: (req) => window.electronAPI.sakura.chat(req, (fn) => { updateTurn(key, { abort: fn }) }),
    getHistory,
    buildSystemPrompt,
    onUserMessage,
    // ⚠️ approveToolCall は B'-3d-3 で main が直接持つようになり、renderer の ports には
    // もう無い（EngineTurnPorts.approveToolCall は optional なので省略してよい）。
    executeTool: (name, argsJson, opts) => executeTool(name, argsJson, opts as ToolContext),
    buildRagBlock,
    getSearchConfig,
    fetchPagesBlock,
    autoSearchBlock: (text, search) => autoSearchBlock(text, search as any),
    notifyActivity: () => { updateTurn(key, { lastActivityAt: Date.now() }) },
    setAbort: (fn) => { updateTurn(key, { abort: fn }) },
    usage: {
      check: () => checkBeforeRequest(apiKey),
      record: (m, i, o) => recordUsage(apiKey, m, i, o),
      estimate: (t) => estimateTokens(t),
    },
    toolSupport: {
      shouldSendTools,
      isKnownToolCapable,
      record: recordToolSupport,
    },
    vision: {
      shouldTryDirect: shouldTryImagesDirectly,
      record: recordVisionSupport,
      defaultModel: getDefaultVisionModel,
    },
    compactWarnOnce: () => {
      if (compactWarnedRef.current) return false
      compactWarnedRef.current = true
      return true
    },
    // 失敗の数は main（turnRunner.ts）が持つ。この buildPorts は手動の【🗂 まとめる】（runCompact）と main からの ask の答えに使われ、
    // どちらも compactFailures を呼ばない（ASK_PATHS に無い・手動は止めない・数えない＝P-235）ので、型を満たすだけの実装。
    compactFailures: { blocked: () => false, failed: () => {} },
    // 本番の書き込みは main 側が持つ。型のための何もしない実装。
    writeWatch: { finish: async () => null },
    h: {
      formatChatError,
      condenseReasoning,
      hasTextToolMarkup,
      stripToolMarkup,
      unexecutedToolWarning,
      claimsFileChange,
      unexecutedChangeWarning,
      stripRepeatedGuidance,
      isToolArgsComplete,
      isToolUnsupportedError,
      isImageUnsupportedError,
      toolStatusLabel,
      modelLabel,
      pickBestModel,
      writingTools: WRITING_TOOLS,
      extractUrls,
      wantsWebSearch,
      toolsFor,
      planSend,
      planCompact,
      compactPrompt,
      acceptSummary,
      compactSource,
      searchStatusContext,
    },
  })

  /**
   * 🗂 手動で「ここまでをまとめる」（2026-08-20 Ryosuke 要望）。
   *
   * 自動は本文95件（約47往復）を超えないと働かないので、**ほとんどの人は一度も見ない**。
   * 区切りたいときに自分で押せるようにする。直近3往復はそのまま残す。
   * **押した人には失敗も伝える**（自動と違い、待っている人がいるため）。
   */
  const compactNow = useCallback(async () => {
    if (isLoading) return
    const history = getHistory()
    const plan = planManualCompact(history)
    if (!plan) return
    // 呼び出し時点の toolsProjectDir・sessionId の鍵（emit の scalar と同じものへ書くための
    // buildPorts 引数。詳しい理由は send() 冒頭のコメント参照）。
    const key = turnKey(toolsProjectDir, sessionId)
    emit({ kind: 'loading', value: true })
    try {
      const r = await runCompact({ apiKey, model }, buildPorts(key), history, plan)
      // ⏹ 停止（{ aborted: true }）: buildPorts の chatOnce が中断関数を registry へ登録するので
      // （2026-09-25 検分の指摘4。0.3.50 では main のターン経路にしか配線が無く、この手動まとめは
      //  画面が「⏹ で停止できます」と出しているのに押しても何も起きなかった）、
      // まとめ作りの途中で ⏹ を押すと、ここに { aborted: true } が返る。
      if ('msg' in r) appendBubble(r.msg)
      else if ('aborted' in r) appendBubble({ role: 'assistant', content: '（⏹ 停止しました）', toolNote: true })
      // 時間切れ（2026-09-23 検分の指摘1）: SDK の 'Request timed out.' をそのまま出さない。
      // 文言は shared/chatTimeouts.ts の一元定義（秒数は定数から作られる）。
      else if ('timedOut' in r) appendBubble({ role: 'assistant', toolNote: true, content: compactTimeoutMessage() })
      else appendBubble({ role: 'assistant', toolNote: true, content: r.error })
    } finally {
      emit({ kind: 'loading', value: false })
    }
  }, [isLoading, getHistory, apiKey, model, appendBubble, emit, toolsProjectDir, sessionId])

  // Claude頭脳モード（C2a/C2b/C2d）: Agent SDK 経路での1ターン送信。SDK のストリームイベント
  // （session/text/tool/result/error/openPreview）をチャットの吹き出しへ反映する。
  // aiEngineKey は search_docs ツール用（C2b・方式B: 使う瞬間に読んで main へ引数で渡す。無ければ null）。
  // images は C2d: このターンでユーザーが添付した画像（data URL配列・空配列可）。main側 agent.ts が
  // 1枚以上ならストリーミング入力モードへ切り替え、Claude自身に直接読ませる（2段階visionを経由しない）。
  const sendViaClaude = useCallback(async (text: string, images: string[], claudeKey: string, snapshotId: string, projectDir: string, aiEngineKey: string | null, claudeModel: string, writeMode: string, rag: { tags: string[] } | null, standardInstruction: string) => {
    // 呼び出し時点の projectDir（send() から渡された、送信した瞬間のプロジェクト）の鍵。
    // このターンの ⏹ 登録・活動通知はここへ書く（emit の scalar も、この呼び出しの間は
    // 同じ値の toolsProjectDir を指しているので一致する。詳しくは send() 冒頭のコメント参照）。
    // ※ Claude経路は toolsProjectDir が無いと呼ばれない（send() の分岐）ので sessionId は
    //   実質使われないが、鍵の作り方は他と揃える（turnKey は projectDir があれば優先するので
    //   結果は変わらない）。
    const key = turnKey(projectDir, sessionId)
    // この送信の印。main が出来事へ載せて返すので、受け取りは自分の印のものだけ当てる（ほかの回の出来事を当てない）。
    const turn = newClaudeTurn()
    // 同じプロジェクトの新しい回に止められて終わったか（真なら、終わりに応答中の印を下ろさない）
    let superseded = false
    emit({ kind: 'loading', value: true })
    let assistantOpen = false
    let textAcc = ''
    // 失敗した回の費用の行・⚠️。結果は失敗の知らせより先に届くので、知らせの吹き出しのあとへ回す。
    let afterFailure: string[] = []
    // このターンで使うClaudeモデルは引数 claudeModel（send() が送った瞬間に固定した値）。
    // chatStart に渡し、終端の costFooter にも同じモデルのラベルを付ける。回の途中で記憶や既定を読み直さない。
    // Claude 経路のエラー表示。Claudeが「利用できない」状態（請求・クレジット不足等）で、かつ
    // さくらのAI Engineキーがある場合は、その旨を伝えて「切り替えて続ける」提案バブルを出す
    // （ユーザー要望2026-07-12・自動切替はせず確認方式）。それ以外は従来どおり案内文を出す。
    const showClaudeError = (rawMessage: string) => {
      if (isClaudeUsageBlockedError(rawMessage) && apiKey) {
        appendBubble({
          role: 'assistant',
          toolNote: true,
          content: 'Claude が使えないようです。料金・請求の設定を確認してください。',
          offerAiEngineFallback: { text, images },
        })
      } else {
        appendBubble(failureBubbleOf(errorPrefix + formatClaudeError(rawMessage)))
      }
      // 呼び出し元2箇所（'error' イベント・chatStart の catch）を一度にカバーする（B-2）
      emit({ kind: 'attention', value: 'error' })
    }
    // 回の印を立てる（chatStart より前）。下ろすのは下の finally の1か所で、どの終わり方でも通る。
    markClaudeTurnStarted(projectDir, turn)
    try {
      await new Promise<void>(resolve => {
        let unsubscribe: (() => void) | null = null
        const finish = () => { unsubscribe?.(); resolve() }

        unsubscribe = window.electronAPI.claude.onStream((ev: ClaudeUiEvent) => {
          if (ev.turn !== turn) return
          updateTurn(key, { lastActivityAt: Date.now() })
          switch (ev.kind) {
            case 'session':
              // 継続会話用に、プロジェクト単位で永続化する（所見10・再起動後も resume できる）。保存はそのターンの
              // プロジェクト（projectDir）へ。共有の claudeSessionRef（いま見ているプロジェクトの番号）へ入れるのは、
              // そのターンのプロジェクトがいまも見ているプロジェクトのときだけ。別のプロジェクトへ切り替えたあとに
              // 前のプロジェクトのターンの session が届いても、切り替え先の次の chatStart へ渡さない（掟11）。
              // 戻ってきたときは、上の effect が保存済みの番号を読み直す。
              setClaudeSessionId(projectDir, ev.sessionId)
              if (projectDir === toolsProjectDirRef.current) claudeSessionRef.current = ev.sessionId
              break
            case 'text':
              if (!assistantOpen) {
                textAcc = ev.text
                appendBubble({ role: 'assistant', content: textAcc })
                assistantOpen = true
              } else {
                textAcc += ev.text
                replaceLast({ role: 'assistant', content: textAcc })
              }
              break
            case 'tool':
              assistantOpen = false
              textAcc = ''
              appendBubble({ role: 'assistant', content: claudeToolLabel(ev.name, ev.detail), toolNote: true })
              break
            case 'result': {
              assistantOpen = false
              // 費用は、成功でも失敗でも、受け取りをやめる前に必ず1回記録する（失敗した回も今月の利用額に入る）。
              // SDK の値は会話の合計なので、覚えた合計との差をその回の額にする（⏹ で止めた回の扱いは claudeTurnCost.ts）。
              // 分からない回（null）は足さない。覚える先は、その回を始めたプロジェクト（projectDir・掟11）。
              const cost = takeClaudeTurnCost(projectDir, ev)
              recordClaudeCost(cost ?? 0)
              // W-102: エラーで終わり、かつ実際にはかかっていない（cost<=0）ときは
              // claudeCostFooter が空文字を返す。その場合は吹き出しを出さない。
              const tail: string[] = []
              const footer = claudeCostFooter(cost ?? 0, claudeModel, ev.isError)
              if (footer) tail.push(footer)
              // W-53（2026-09-27決定・別案）: 今月のClaude利用額が目安額を超えたら、設定画面だけでなく
              // チャット欄にも⚠️を出す（送信は止めない）。判定・文面は shared/usageBudget.ts に一元化。
              const claudeWarning = claudeChatWarningText(getClaudeCostThisMonth(), getClaudeWarnUsd())
              if (claudeWarning) tail.push(claudeWarning)
              if (ev.isError) {
                // 失敗の回は、main が結果のすぐあとに失敗の知らせを1つ送る。まだ終えず、知らせの吹き出しのあとに出す。
                afterFailure = tail
                break
              }
              for (const line of tail) appendBubble({ role: 'assistant', content: line, toolNote: true })
              finish()
              break
            }
            case 'error':
              assistantOpen = false
              // Claude 経路のエラーは Claude のキー/請求への案内に出し分ける（所見9）。
              // 請求・クレジット不足でさくらのAI Engineキーがあれば切替提案を出す（#31）。
              showClaudeError(ev.message)
              for (const line of afterFailure) appendBubble({ role: 'assistant', content: line, toolNote: true })
              afterFailure = []
              finish()
              break
            case 'superseded':
              // 同じプロジェクトの次の送信に、この回が止められた。吹き出しも費用も出さずに終える。
              // 応答中の印と ⏹ は、同じ鍵（プロジェクト）の新しい回のものなので、この回は下ろさない。
              superseded = true
              finish()
              break
            case 'openPreview':
              // C2b: open_preview ツール。従来経路（AI Engineループ）の open_preview と完全に同じ処理＝
              // aiTools.ts executeTool の open_preview 分岐（拡張子・存在の確認→既定ブラウザで開く）を、
              // **知らせに載った送信時のプロジェクト**で実行し、結果の文を main へ返す（道具の返事はそれを待つ）。
              void handleOpenPreviewNotice(ev, {
                execute: (name, argsJson, ctx) => executeTool(name, argsJson, ctx),
                reply: (id, result) => window.electronAPI.claude.openPreviewResult(id, result),
              })
              break
            case 'delegated':
              // C3: delegate_implementation の実行後。AI Engine 側の使用量として usage.ts へ記録する
              // （Claude自身のusage/コストとは別枠。フックの apiKey プロップ＝AI Engineキーが無ければ記録をスキップ）。
              if (apiKey) recordUsage(apiKey, ev.model, ev.promptTokens, ev.completionTokens)
              break
            case 'fileWritten':
              // Claude/委譲が main プロセス側でファイルを書いた直後。開きタブをディスクから読み直す
              // （stale tab のオートセーブ上書きによるデータ喪失防止・2026-07-11 の致命バグ修正）。
              onExternalFilesChanged?.([ev.path])
              break
            case 'writeCheck':
              // 書いた中身の点検で残った問題（成功で終わる回の result の前）。⚠️ の吹き出し1つ。AI へは送らない。
              // ほかの回の点検は、入口の印の確かめ（`ev.turn !== turn`）で落ちている。
              appendBubble({ role: 'assistant', toolNote: true, content: ev.text, writeFix: ev.marks })
              break
          }
        })

        updateTurn(key, {
          abort: () => {
            window.electronAPI.claude.chatCancel(turn)
            appendBubble({ role: 'assistant', content: '（⏹ 停止しました）', toolNote: true })
            finish()
          },
        })

        window.electronAPI.claude.chatStart(projectDir, claudeKey, text, images, snapshotId, claudeSessionRef.current, aiEngineKey, claudeModel, writeMode, rag, turn, standardInstruction)
          .then(r => {
            // 画面の判断を抜けた送信を main が断った（ほかのプロジェクトの作業中・印の不正）。受け取る出来事は無いので、ここで終える。
            if (!r.ok) {
              if (r.busy) appendBubble({ role: 'assistant', toolNote: true, content: CLAUDE_OTHER_BUSY_NOTE })
              else showClaudeError(r.message ?? '')
              finish()
            }
          })
          .catch((e: any) => {
            showClaudeError(e?.message ?? String(e))
            finish()
          })
      })
    } finally {
      markClaudeTurnEnded(turn)
      // abort の登録解除は不要（直後の loading:false → emit 内の resetTurn(key) が
      // abort ごとアイドルへ戻す。chatTurnRegistry.ts の resetTurn 参照）。
      // 新しい回に止められて終わったときは下ろさない（同じ鍵の、新しい回の応答中と ⏹ を消してしまうため）。
      if (!superseded) {
        emit({ kind: 'loading', value: false })
        emit({ kind: 'status', value: '' })
      }
    }
  }, [appendBubble, replaceLast, errorPrefix, buildExecuteOpts, apiKey, onExternalFilesChanged, emit, sessionId])

  /**
   * @param aiOnlyNote 画面には出さず、AI にだけ添える一言（2026-08-19）。
   *   例: 「画像を images/hero.jpg に入れました」。**入力欄に文を入れてから送らせない**
   *   ため（利用者が打った文とKotoの説明が混ざって読みにくかった）、送信のときに添える。
   *   pagesBlock / searchBlock / ragBlock と同じ扱い（吹き出しには出さない）。
   */
  const send = useCallback(async (rawText: string, images: string[], aiOnlyNote?: string) => {
    const hasImages = images.length > 0
    // 送信ガード: 「いま見ている鍵が実行中か」だけを見る（画面全体の isLoading ではない）。
    // → 待っていない別プロジェクトからはそのまま送信できる（並列の解禁。同じプロジェクト内は
    //   従来どおり isLoading が立っている間は弾かれるので1ターンずつ）。
    if ((!rawText.trim() && !hasImages) || isLoading) return
    // ── B-1b: このターンの行き先（登録鍵）を送信した瞬間に固定する ─────────────────
    //
    // なぜ send() の冒頭で固定するか: このあとの処理は非同期（await が並ぶ）で、その間に
    // 利用者が別のプロジェクトへ切り替えると toolsProjectDir（このフックの props）は
    // 新しい値に変わる。もし ⏹ の登録や「トークンが届いた」の通知を、そのつど
    // turnKey(toolsProjectDir, sessionId) で決め直していたら、切替後は**新しいプロジェクトの鍵**に
    // 書いてしまい、こっちのターンの ⏹ が消える／別プロジェクトの実行状態を乱してしまう
    // （turnOpts を送信時に固定するのと同じ理由＝2026-08-24「A の作業が B に付いてくる」の
    // 実害と同じ形）。ここで一度だけ読み、以後はこの key を使い続けることで、
    // **始めたプロジェクトの中で終わる**（並列に走らせる形の土台でもある）。
    const key = turnKey(toolsProjectDir, sessionId)
    // 回の使う AI とモデルを、送った瞬間に1回だけ読んで固定する（掟11）。
    // 同意の窓・キーの読み込みの間に記憶や既定が変わっても、この回は変わらない。
    // 読むのは回のプロジェクト（送った描画の toolsProjectDir）の記憶。いま見ているプロジェクトではない。
    const aiAtSend = aiChoiceInputsNow(toolsProjectDir)
    // 標準指示も同じく、送った瞬間に1回だけ読んで固定する（回の途中で読み直さない・掟11）。
    const instructionAtSend = standardInstructionNow(standardInstructionScope === 'chat' ? { kind: 'chat' } : { kind: 'project', dir: toolsProjectDir }).body ?? ''
    // B'-3d-3: AI応答は main でターンが走り、窓を閉じても完走する（approveToolCall も main が
    // 駐機する）。「実行中」には引き続き数える（自動更新の再起動ゲートはアプリごと終了するため
    // 対象のまま）が、閉じる前の確認ダイアログの対象からは外す（blocksClose: false）。
    const endActivity = beginActivity('AIが応答中', { blocksClose: false })
    try {

      // このAIターンのスナップショットID（send 1回＝1ターン）。同一ターン内の複数 write_file の
      // 上書き前バックアップが同じスナップショットdir（.sakuraide-backup/<ISO日時>/）にまとまる。
      const snapshotId = new Date().toISOString().replace(/[:.]/g, '-')
      // 履歴（🕘）の見出し。「どの指示でこうなったか」が分かると「3つ前の状態に戻す」を選べる
      // （利用者からの要望・2026-08-05）。Claude経路の見出しは main 側が prompt から作る。
      const snapshotLabel = rawText.trim() || (hasImages ? '画像についての依頼' : '')
      /**
       * このターンが**どのプロジェクトのものか**を、送信した瞬間に固定する。
       *
       * ── なぜ要るか（2026-08-24 の実害と点検・Ryosuke 指摘）─────────────
       * これまでは道具を呼ぶ**たびに** `buildExecuteOpts()` を読み直していた。
       * Koto は同時に1つしか動かないが、**同じ画面のまま projectDir が差し替わる**ので、
       * 作業中にプロジェクトを切り替えると、**書き込み先も実行先も切り替え先へ移る**。
       * つまり **A の作業が B に付いてくる**。
       *
       * 送信した時点の行き先で最後まで通す。利用者が切り替えても、
       * **始めたプロジェクトの中で終わる**。並列に走らせる形（第2段階）の土台でもある。
       */
      const turnOpts = buildExecuteOpts()
      // 画面には出さず、AI にだけ添える一言（Koto が画像をどこへ入れたか等）
      const assetBlock = aiOnlyNote ? `\n\n${aiOnlyNote}` : ''

      // 未送信のまま行き止まりにするとき（プロジェクト未選択・同意キャンセル、いずれもモードB）に、
      // ユーザーの発言を残しつつ案内を返すための小さなヘルパー。
      const abortWithGuidance = (message: string) => {
        const text = requestTextOf(rawText, hasImages)
        appendBubble(requestBubbleOf(rawText, images))
        appendBubble({ role: 'assistant', content: message, toolNote: true })
      }

      // Claude頭脳モード（C2a/C2d）: プロジェクトが開かれていて（cwdが必要）・Anthropicキーが登録済みで・
      // モードが無効化されていなければ Claude 経路へ分岐する。画像添付ターンも Claude 自身が直接読む（C2d）。
      // プロジェクト未オープン時（ChatApp、またはIDEモードでプロジェクト未選択）は従来のAI Engine経路のまま
      // （AI Engineキーが無い＝モードBの場合のみ、行き止まりを避けるため下で案内する）。
      // AI Engine の2段階vision（視覚モデルで読み取り→本来モデルで実行）はモードC（Claude未接続）専用になった。
      const claudeKey = await getAnthropicToken()
      const ai = resolveAiChoice({ ...aiAtSend, hasClaudeKey: !!claudeKey, hasEngineKey: !!apiKey })
      const claudeReady = ai.brain === 'claude'

      if (toolsProjectDir && claudeReady) {
        // Claude は同時に1つの作業しか持てない。ほかのプロジェクトで AI が作業中なら、同意の確認も出さず、依頼の吹き出しも足さずに断る。
        if (claudeSendBlocked(toolsProjectDir)) {
          appendBubble({ role: 'assistant', toolNote: true, content: CLAUDE_OTHER_BUSY_NOTE })
          return
        }
        // 送信してよいか: すでに同意済み、またはいま「はい」と答えた。記録の成否には依存させない
        // （保存領域が書けない環境でも、同意した回は送る。次回はまた確認が出る）。
        let consented = hasClaudeConsent()
        if (!consented) {
          // 所見7: 料金発生（Anthropicへ直接課金・AI Engineの月間上限とは別枠）と、設定での切替可否を明記する。
          const agreed = await confirm({
            title: 'Claudeモードを使いますか',
            body: claudeConsentBody(isClaudeConsentReconfirm(), !!apiKey),
            sameQuestion: 'claude-consent',
            confirmLabel: '同意して使う',
            danger: false,
            initialFocus: 'cancel',
          })
          if (agreed) { recordClaudeConsent(); consented = true }
        }
        if (consented) {
          // 画像のみの送信は従来経路と同じ既定文言を付ける（空のユーザー吹き出し・空テキスト送信を避ける）
          const text = requestTextOf(rawText, hasImages)
          const historyBefore = getHistory()
          const isFirst = historyBefore.length === 0
          appendBubble(requestBubbleOf(rawText, images))
          onUserMessage?.(text, isFirst)
          // aiEngineKey = さくらのAI Engine のキー（delegate_implementation / search_docs ツール用）。
          // B-1（2026-07-13）: AI Engine の月間予算が上限に達している場合はキーを渡さない＝
          // このターンは委譲ツール自体が無効化され、上限超過後も委譲経由でAI Engine課金が
          // 続いてしまうのを確実に止める（AI Engine直接経路の送信前チェックと同じ判定を使う）。
          let delegateKey: string | null = apiKey || null
          if (delegateKey) {
            const delegateBudget = checkBeforeRequest(delegateKey)
            if (!delegateBudget.allowed) {
              delegateKey = null
              appendBubble({
                role: 'assistant', toolNote: true,
                // W-50: 「委譲」「このターン」は非エンジニアに通じない → 「今回」に言い換える（2026-10-09: 「任せず」は短くして外した）。
                // W-6: 止まる基準はキーごとの上限なので、案内先も ⚙️ 設定ではなく 認証情報 にそろえる。
                content: '今月のさくらのAI Engine の利用額が上限に達しているため、今回は Claude だけで進めます。上限は認証情報で変えられます。',
              })
            } else if (delegateBudget.warning) {
              // W-21（2026-09-27決定・別案）: 「上限に達したら停止」がオフでも、実効上限を超えていれば
              // 止めずに続ける代わり、作業中にも知らせる（設定画面を開いたときだけ分かる、をやめる）。
              // 文面は shared/usageBudget.ts の checkBeforeRequestOf が作る（ここでは言い換えない）。
              appendBubble({ role: 'assistant', toolNote: true, content: delegateBudget.warning })
            }
          }
          // W-18: 送信時点の writeMode（turnOpts のスナップショット）を Claude 経路にもそのまま渡す
          // （さくらのAI Engine 経路の decideApproval と同じ「送信時点で固定」・掟10）。
          await sendViaClaude(text + assetBlock, images, claudeKey as string, snapshotId, toolsProjectDir, delegateKey, ai.claudeModel, (turnOpts as { writeMode?: string }).writeMode ?? 'auto', (turnOpts as { rag?: { tags: string[] } | null }).rag ?? null, instructionAtSend)
          return
        }
        // 同意ダイアログをキャンセルした場合：AI Engineキーがあれば（モードA）従来どおり黙ってAI Engine経路へ
        // フォールバックする。無ければ（モードB）フォールバック先が無く空キーのまま送信してしまうため中断を伝える。
        const declineMsg = claudeConsentDeclinedGuidance(!!apiKey)
        if (declineMsg) { abortWithGuidance(declineMsg); return }
      }

      // プロジェクト未選択のままではClaudeのツール（ファイル操作等）が使えない。AI Engineキーが無ければ
      // （モードB）送信のしようがないため、黙って何もしないのではなくIDEモードへの案内を出す。
      const noProjectMsg = claudeNoProjectGuidance(!!toolsProjectDir, !!apiKey, claudeReady)
      if (noProjectMsg) { abortWithGuidance(noProjectMsg); return }

      if (!apiKey) return

      // AI Engine のループは main で走る（B'-3b）。renderer は
      // (1)出来事を受けて emit する (2)問い合わせ（ask）に答える、の2役だけ。
      const spec: EngineTurnSpec = {
        rawText, images, assetBlock, apiKey, model: toolsProjectDir ? ai.sakuraModel : model, models, maxRounds, toolsProjectDir, convDir,
        errorPrefix, twoStageVision, routedModel, hasRag: !!buildRagBlock, turnOpts, snapshotId, snapshotLabel,
      }
      const turnId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
      const ports = buildPorts(key) // ask への回答の実体（chatStream/chatOnce は main が直接呼ぶので使われない）
      // main からの ask（chatTurnBridge.ts の dispatchAsk）へ渡す薄い橋。buildPorts の実装を
      // そのまま使い、二重実装しない（呼び先を付け替えているだけで、値の鮮度は変わらない）。
      const handlers = {
        buildSystemPrompt: async () => withStandardInstruction(await ports.buildSystemPrompt(), instructionAtSend),
        onUserMessage: ports.onUserMessage,
        buildRagBlock: ports.buildRagBlock,
        getSearchConfig: ports.getSearchConfig,
        fetchPagesBlock: ports.fetchPagesBlock,
        autoSearchBlock: ports.autoSearchBlock,
        // ⚠️ toolSupport.* / vision.* は B'-3d-1a で main（learningStore.ts）が直接持つように
        // なり、ask ではなくなった（chatTurnBridge.ts の dispatchAsk にはもう対応する case が
        // 無い）。usage.check / usage.record / compactWarnOnce も B'-3d-1b で main
        // （usageStore.ts・モジュール内 Set）が直接持つようになり、同じく ask ではなくなった。
        // executeTool も B'-3d-2b で main（buildMainIo・turnRunner.ts）が直呼びするようになり、
        // 同じく ask ではなくなった（ports.executeTool 自体は buildPorts に残る。EngineTurnPorts
        // の型完全性のためと、sendViaClaude の openPreview 処理が renderer の aiTools.executeTool
        // を直接使う現行が無変更のため）。approveToolCall も B'-3d-3 で main
        // （shared/approvalPlan.ts の判定＋chat/approvalStore.ts の駐機）が直接持つようになり、
        // 同じく ask ではなくなった（ports にそもそも無い・上のコメント参照）。getHistory も
        // B'-3e-b で main（convStore.ts を convDir で直読み・turnRunner.ts）が直接持つように
        // なり、同じく ask ではなくなった。
        // ここから handlers への受け渡しだけを外す。ports.getHistory / ports.toolSupport /
        // ports.vision / ports.usage / ports.compactWarnOnce も同様に buildPorts に残る
        // （ports.getHistory は EngineTurnPorts の型完全性のため必ず必要な項目・compactNow は
        // main のターンを経由せず renderer だけで完結する処理のため ports.usage /
        // ports.compactWarnOnce を直接使う）。
      }
      // ⚠️ ターンの間ずっと main への abort 送信関数を this ターンの鍵（key）に登録する。
      // 今日は「ストリーム中だけ」だったが、main 側は abort 関数が未登録なら何もしないので、
      // 観測できる振る舞いは同じ（abortRef は廃止。registry（chatTurnRegistry.ts）が持つ）。
      updateTurn(key, { abort: () => { void window.electronAPI.chatTurn.abort(turnId) } })
      // main が会話に入れた依頼・失敗の吹き出し（届いた出来事で数える）。start が reject したとき、足りないものだけを足す。
      const written: WrittenState = { request: false, failure: false }
      try {
        const result = await window.electronAPI.chatTurn.start(
          {
            turnId,
            spec: { ...spec, turnOpts: stripFunctions(turnOpts) },
            // ⚠️ approveToolCall は B'-3d-3 で TurnStartPayload.caps から外れた（main が承認を
            // 常に直接持つため、renderer 側の対応可否という概念自体が無い）。
            caps: { onUserMessage: !!onUserMessage, buildRagBlock: !!buildRagBlock },
          },
          {
            // main が書き主のターン。main は既に convStore.ts へ当てているので、ここは
            // 画面へ映すだけの viewOnlyEmit を通す（emit だと onMessageEvent 経由で
            // ops を送り返してしまい、二重書きになる。上の「emit と viewOnlyEmit」コメント参照）。
            onEvent: (ev) => { noteWritten(written, ev as any); viewOnlyEmit(ev as any) },
            onActivity: () => { updateTurn(key, { lastActivityAt: Date.now() }) },
            onAsk: (path, args) => dispatchAsk(handlers, path as AskPath, args),
          },
        )
        // ── エラーで終わったターンの ⚠️ は、invoke の結果からも重ねて立てる（B-2）──────
        // main は catch で 'attention' の出来事を送るが、完了（invoke の解決）が末尾の出来事を
        // 追い越すと、preload が購読を先に外して出来事が失われる（下の finally の loading:false と
        // 同じ理由・同じ作法。実際に偽サーバ e2e ではこちらの経路しか届かなかった）。
        if (result?.endedWithError) emit({ kind: 'attention', value: 'error' })
      } catch (e) {
        // 通信そのものの失敗（main のハンドラは投げない作り）。届かなかった回は、main は依頼の吹き出しも
        // 会話に入れていない（runEngineTurn の中で入る）ので、依頼もここで足す。書き主はこちら:
        // emit は ops を main へ送り、画面へは chat:applied で届く。viewOnlyEmit だと、convDir が
        // ある会話では捨てられて何も出ない。原文は英語の頭が付くので画面には出さず、ログに残す。
        console.error('[chatTurn.start] failed', e)
        for (const ev of unexpectedFailureAppends({ rawText, images, errorPrefix, written })) emit(ev)
        emit({ kind: 'attention', value: 'error' })
      } finally {
        // abort の登録解除は不要（このあとの emit の loading:false → resetTurn(key) が
        // abort ごとアイドルへ戻す。chatTurnRegistry.ts の resetTurn 参照）。
        // ── 終端の状態はここでも確定させる（2026-08-28 実機で「時間がかかっています」が
        // 消えない事象を確認）────────────────────────────────────────────
        // main はターンの最後に loading=false / status='' の出来事を送ってから完了を返すが、
        // **完了（invoke の解決）が最後の出来事を追い越して届く**と、preload が購読を先に
        // 外してしまい、出来事が失われて「実行中」の表示が残り続ける（Electron は
        // webContents.send と invoke の返事の到着順を保証しない）。
        // chatTurn の finally が送るのと同じ値を重ねるだけなので、二重に届いても見た目は変わらない。
        emit({ kind: 'loading', value: false })
        emit({ kind: 'status', value: '' })
      }
    } finally {
      endActivity()
    }
  }, [
    isLoading, apiKey, model, models, maxRounds, buildSystemPrompt, toolsProjectDir, standardInstructionScope, convDir, sessionId,
    buildExecuteOpts, getHistory, updateShown, onUserMessage, errorPrefix,
    twoStageVision, routedModel, appendBubble, buildRagBlock, sendViaClaude, emit, viewOnlyEmit,
  ])

  // #31: 「さくらのAI Engine に切り替えて続ける」提案ボタンのハンドラ。回のプロジェクトの記憶だけを
  // さくらのAI Engineへ切り替え（記憶は localStorage へ同期に書くため、直後の send() は送った瞬間に
  // 読んで AI Engine 経路になる。設定の既定と、ほかのプロジェクトは変えない。上の 🧠 ⇄ でいつでも戻せる）、
  // 同じ内容をそのまま送り直す。
  const switchToAiEngineAndResend = useCallback((text: string, images: string[]) => {
    if (toolsProjectDir) rememberProjectBrain(toolsProjectDir, 'sakura')
    void send(text, images)
  }, [send, toolsProjectDir])

  // 「もう一度送る」ボタンのハンドラ。材料（依頼の文と画像）は押した時点の会話から取り出し、
  // 既存の send に渡す（送信の入口は send の1か所）。aiOnlyNote は付けない（上の切替と同じ）。
  // 押している間は ref の印で二重押しを止める（send が isLoading を立てるまでの隙間に2回押されても1回だけ送る）。
  const retryingRef = useRef(false)
  const retryLast = useCallback(async () => {
    if (retryingRef.current) return
    const req = retryRequestOf(getHistory())
    if (!req) return
    retryingRef.current = true
    try {
      await send(req.text, req.images)
    } finally {
      retryingRef.current = false
    }
  }, [getHistory, send])

  return { isLoading, statusNote, stalled, elapsedSec, routedModel, setRoutedModel, send, abort, switchToAiEngineAndResend, retryLast, compactNow, forgetClaudeSession }
}
