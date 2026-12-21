// agent.ts — Claude Agent SDK の query() ラッパ。C2a（Claude頭脳モードの核心部）。
//
// ── ESM/CJS事情（重要・削除しないこと） ──────────────────────────────────────
// main プロセスは tsconfig.main.json により CommonJS へコンパイルされる。一方 Agent SDK 本体
// （node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs）は ESM 専用モジュールとして配布されている。
// 通常の `import { query } from '@anthropic-ai/claude-agent-sdk'` を CommonJS ファイルの中に書くと、
// TypeScript がこれを `require('@anthropic-ai/claude-agent-sdk')` へ変換してしまい、
// CommonJS の require() は ESM-only パッケージを読み込めず実行時に ERR_REQUIRE_ESM で失敗する。
// これを避けるため、`new Function('specifier', 'return import(specifier)')` で
// 「TypeScript のコンパイラに書き換えさせない、生の動的 import() 式」を作り、実行時にのみ
// Node の ESM ローダー経由で読み込む。
// （`import type {...}` は型情報のみでコンパイル後に完全に消え、require() を一切出力しないため
//   型の参照はこの制約と無関係に通常どおり使える。）
//
// 検証手順（実装者向け・このコメントの下に実証結果も残す）:
//   1. `npm run build` 後、コンパイル結果に静的 require が出ていないことを確認する。
//      **このコメント自体が同じ文字列を含むため、素の grep は常に2件ヒットする**（2026-07-29 に誤解しかけた）。
//      コメント行を除いて数えること:
//        grep -n "require('@anthropic-ai/claude-agent-sdk')" dist/main/claude/agent.js | grep -v '^[0-9]*: *//'
//      これが空なら正常（=静的 require に変換されていない）。
//      決定的なのは手順2（実際に読み込ませる）。静的 require が残っていればそこで ERR_REQUIRE_ESM になる。
//   2. `node -e "require('./dist/main/claude/agent.js')"` 等で dist を実際に読み込ませ、
//      動的 import 自体が実行時に解決できることを確認する（詳細は報告参照）。
const dynamicImportSdk = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<typeof import('@anthropic-ai/claude-agent-sdk')>

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import type { Options, PermissionResult, CanUseTool, HookCallback, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { resolveClaudeBinary } from './client'
import { claudeSdkEnv } from './sdkEnv'
import { isDangerousCommand } from './guard'
import { mapSdkMessage, type UiEvent } from './events'
import { buildIdeToolsServer } from './tools'
import type { RagBudgetCheck } from '../rag/client'
import { ragToolEnabled } from '../../shared/aiToolsCore'
import { IDE_MCP_SERVER_NAME, OFFERED_IDE_TOOL_NAMES, DELEGATION_GUIDANCE, qualifyMcpToolName, resolveIdeTools, type IdeToolBareName } from './toolText'
import { UNTRUSTED_RULE } from '../../shared/untrustedBlock'
import { SECURE_WRITING_RULE } from '../../shared/secureWritingRule'
import { nowContext } from '../../shared/chatTime'
import { standardInstructionBlock } from '../../shared/standardInstruction'
import { snapshotBeforeWrite, snapshotBeforeChange } from '../backup/store'
import { buildUserContent } from './vision'
import { isProtectedWritePath, protectedWriteMessage } from '../../shared/protectedPaths'
import { requiresConfirmation } from '../../shared/aiToolsCore'
// W-18（掟10・安全の歯止め）: 「✋ 毎回確認」の承認は、さくらのAI Engine 経路
// （main/chat/turnRunner.ts の decideApproval）とまったく同じ仕組みを使い回す。新しく作らない。
// 判定・文面は shared/approvalPlan.ts の純関数、駐機（聞いて待つ）は chat/approvalStore.ts。
import { planApproval, writeDenialMessage, runCommandDenialMessage, fetchUrlApprovalLabel, fetchUrlDenialMessage, type WriteMode } from '../../shared/approvalPlan'
import { CONFINED_READ_TOOLS, readTargetOutsideProject, readOutsideDenialMessage } from './readConfinement'
import { requestApproval } from '../chat/approvalStore'
import { DEFAULT_CLAUDE_MODEL } from '../../shared/claudeModelDefault'
import { createWriteWatch, type WriteWatch } from '../../shared/writeWatch'
import { readForWatch } from '../writeWatchRead'

/** Claude頭脳モードの既定モデル（dev-plan.md C2 で指定）。
 *  既定は src/shared/claudeModelDefault.ts の1つ（renderer と同じ値。未指定時のみ使う保険）。 */
export const CLAUDE_DEFAULT_MODEL = DEFAULT_CLAUDE_MODEL

/** resume した番号の会話が SDK 側に無いときの誤りの文（実測: "No conversation found with session ID: <番号>"）。
 *  番号は問わず、大文字小文字も区別しない。 */
const NO_CONVERSATION_FOUND_RE = /no conversation found/i

/** 会話が始まった印になる出来事か（session・error・result 以外＝text・tool など。events.ts の mapSdkMessage が出す kind）。 */
function isConversationContentEvent(event: UiEvent): boolean {
  return event.kind !== 'session' && event.kind !== 'error' && event.kind !== 'result'
}

/** resume のとき、終わりまで手元に貯めてよい出来事か（error と result だけ。session などはすぐ届ける）。 */
function isHeldWhileResuming(event: UiEvent): boolean {
  return event.kind === 'error' || event.kind === 'result'
}

/** C2a で有効化する SDK 内蔵ツール一覧（canUseTool 側の一覧チェック＝ALLOWED_TOOL_NAMES 用）。 */
const BUILTIN_TOOL_NAMES = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'] as const

/**
 * allowedTools に**名前だけで入れてはいけない**ツール（Edit/Write/Bash は検分の指摘1・2026-09-27、Read/Glob/Grep は P42-5）。
 *
 * `options.allowedTools` に名前だけ（`(引数の絞り込み)` の無い bare 指定）で入れると、SDK は canUseTool を呼ぶ**前**に
 * そのツール呼び出し全体を自動許可する（node_modules の SDK 自身が起動時に警告する）。
 * - Edit/Write/Bash: 入れると保護パス判定・危険コマンド判定・W-18 の承認がすべて素通りになる。
 * - Read/Glob/Grep: 入れると**プロジェクトの外の絶対パスも承認なしで読める**（手元の偽 API と同梱の実行体で確かめた）。
 *   外すと、SDK は作業フォルダ（cwd）と additionalDirectories の外を指すときだけ canUseTool へ回す
 *   （中は聞かずに通る）。canUseTool（makeCanUseTool）が、外を断る。
 */

/** 許可するツールの全名（canUseTool 内の一覧チェック用。これ自体は allowedTools には渡さない）。
 *  C2b: IDE固有MCPツール（fetch_url / search_docs / open_preview）は
 *  修飾名 `mcp__koto__<tool名>` で登録する（修飾規則の一次情報は toolText.ts 冒頭コメント参照）。 */
const ALLOWED_TOOL_NAMES: ReadonlySet<string> = new Set([...BUILTIN_TOOL_NAMES, ...OFFERED_IDE_TOOL_NAMES.map(t => qualifyMcpToolName(IDE_MCP_SERVER_NAME, t))])

/** SDK の道具一覧から外す内蔵の Web 道具（CVE-2026-111497 の緩和の一部）。
 *  内蔵の WebFetch・WebSearch は SDK 同梱の実行体が自前で通信する。disallowedTools を渡すとモデルへ渡す道具の一覧から消え、
 *  呼ばれても実行されないことを、手元の偽 API と同梱の実行体で確かめた（実機の Koto ではない）。
 *  Koto の search_web（Brave・Tavily）は固定の API を global fetch で読むので、この対象ではない。 */
export const CLAUDE_DISALLOWED_TOOLS = ['WebFetch', 'WebSearch'] as const

/** SDK の `tools` に渡す、使える内蔵の道具の一覧（BUILTIN_TOOL_NAMES だけ）。
 *  Agent（Task）など、自分で許可を返す内蔵の道具は canUseTool を通らずに動き、下請けの AI（費用のかかる API 呼び出し）を
 *  起動できた。ここに無い内蔵の道具は一覧から消える。IDE の道具（mcp__koto__*）は MCP なので、この一覧の影響を受けない
 *  （手元の偽 API と同梱の実行体で確かめた。同じ試しで、名前が ide の MCP サーバーの道具は、この変更と無関係に
 *  一覧へ出なかったため、確かめには別名のサーバーを使った）。 */
export const CLAUDE_BUILTIN_TOOLS: readonly string[] = BUILTIN_TOOL_NAMES

/**
 * SDK の `query()` に渡す `allowedTools`/`permissionMode` の組（W-18 の配線を固定するために
 * 純関数として切り出した。tests/w-chat-claudeApproval.test.ts から直接呼び、Edit/Write/Bash が
 * 名前だけで allowedTools に戻っていないか・permissionMode が canUseTool より先に
 * Edit/Write を自動許可する 'acceptEdits' に戻っていないかを固定する）。
 *
 * `permissionMode` は明示的に 'default' にする。'acceptEdits' は型定義どおり
 * "Auto-accept file edit operations" であり、Edit/Write を canUseTool の判断より先に
 * 許可しうる（allowedTools の bare-allow と同じ形の迂回）。'default' は
 * 「危険な操作は確認する」標準挙動で、ここでは canUseTool（makeCanUseTool）が
 * 唯一の判定者になる。
 *
 * ⚠️ この関数が正しいだけでは足りない。**query() の options へ実際に展開されていること**は
 * tests/claudeQueryOptionsWiring.test.ts が、偽の SDK（startClaudeChat の第2引数）に渡った options で固定している
 * （上の返り値だけを見るテストは、展開の1行を消しても・後ろのキーで上書きしても通ってしまう）。
 */
export function claudeToolGatingOptions(ideToolNames: readonly string[], writeMode: WriteMode): Pick<Options, 'allowedTools' | 'permissionMode'> {
  // 「✋ 毎回確認」のときは、ページを読む道具（fetch_url）を許可の一覧から外し、canUseTool へ回す（URL を見せて確認する）。
  const fetchUrlName = qualifyMcpToolName(IDE_MCP_SERVER_NAME, 'fetch_url')
  return {
    allowedTools: writeMode === 'confirm' ? ideToolNames.filter(t => t !== fetchUrlName) : [...ideToolNames],
    permissionMode: 'default',
  }
}

export type StartClaudeChatParams = {
  /**
   * **🕘 履歴の退避先**（プロジェクトの絶対パス）。
   *
   * ⚠️ **作業フォルダ（cwd）とは別物**（2026-08-20 で分けた）。
   * 退避は `<projectDir>/.sakuraide-backup` へ行う。ここを作業フォルダにすると
   * **履歴が`public/` の中に入ってしまう**（公開物からは除外されるが、
   * 置き場所として誤り。IDE の 🕘 もプロジェクト直下を見る）。
   */
  projectDir: string
  /**
   * **Claude の作業フォルダ（cwd）と、書き込みを許す範囲**（絶対パス）。
   * `public/`があればその中、無ければプロジェクト直下（＝移行前）。
   * さくらのAI Engine 経路の基準（ChatPanel の aiRoot）と揃えること。
   */
  writeRoot: string
  /** Anthropic APIキー（方式B・呼び出しの子プロセスenvにのみ注入。保存しない）。 */
  apiKey: string
  /** AIのファイル保存・コマンド実行の権限モード（W-18）。'confirm' なら、さくらのAI Engine
   *  経路と同じ承認ダイアログを Write/Edit/Bash の前に必ず出す（ChatPanel.tsx の 🪄/✋ 切替）。 */
  writeMode: WriteMode
  /** さくらのAI Engine のAPIキー（方式B・search_docs ツール用。未登録なら null。保存しない）。 */
  aiEngineKey: string | null
  /** 画面の「📚 資料を使う」の送信時点の設定。使うなら { tags }（絞り込みのタグ。空でも可）、使わないなら null。
   *  必須: 省くと「常に使う」か「常に使わない」に黙って倒れる。使わない／AI Engine のキーが無いなら search_docs は登録しない。 */
  rag: { tags: string[] } | null
  /** 出す IDE 道具の一覧を差し替える口（あとの版・試験用）。省くと OFFERED_IDE_TOOL_NAMES。画面と main をまたぐ値ではないので省ける。 */
  offeredIdeTools?: readonly IdeToolBareName[]
  /** 標準指示の本文（送った瞬間に固定した値。空なら添えない）。**必須**（省くと黙って効かなくなる）。 */
  standardInstruction: string
  /** このターンのユーザー入力（新規メッセージ本文のみ。履歴は resume が担う）。 */
  prompt: string
  /** このターンでユーザーが添付した画像（data URL配列。C2d）。空配列なら画像無し＝従来どおり
   *  `prompt` を文字列のまま query() へ渡す。1枚以上あれば、単一メッセージを yield する
   *  async generator（AsyncIterable<SDKUserMessage>＝ストリーミング入力モード）に切り替え、
   *  Claude自身に画像を直接読ませる（AI Engineの2段階visionへフォールバックしない）。 */
  images: string[]
  /** このAIターンのスナップショットID（.sakuraide-backup 配下、P2-⑧の機構と共通）。delegate_implementation の書き込みもここへ退避する（C3）。 */
  snapshotId: string
  /** 継続する既存セッションID（新規会話なら null）。 */
  resumeSessionId: string | null
  /** 使用するモデルID（C2c・renderer が送る回のプロジェクトの記憶 → 既定で決めたもの）。空文字なら既定モデルを使う。 */
  model: string
  /** SDK のストリームを変換した UI イベントを都度渡すコールバック。 */
  onEvent: (event: UiEvent) => void
  /** open_preview ツール: renderer へ開く依頼を送り、結果の文を待って返す。プロジェクト相対パスを受け取る。 */
  onOpenPreview: (relPath: string) => Promise<string>
  /** W-85: search_docs（📚 資料の検索）の上限の確認。tools.ts の buildIdeToolsServer へそのまま渡す
   *  （ipc/claude.ts が usageStore.ts の budgetCheckForKey で作る。キーが無ければ常に許可＝search_docs は「キーが要る」と返すため）。
   *  ⚠️ 必須: 任意にすると渡し忘れが型検査を素通りし、上限を超えても資料検索が止まらなくなる。 */
  ragBudgetCheck: RagBudgetCheck
  /** delegate_implementation 実行後の副作用（renderer への通知・usage記録用。C3）。 */
  onDelegated: (info: { model: string; promptTokens: number; completionTokens: number }) => void
  /** Edit/Write・委譲書き込みの成功後にファイルの相対パスを通知（renderer がエディタの開きタブを
   *  ディスクから読み直す。stale tab のオートセーブ上書きによるデータ喪失防止・2026-07-11）。 */
  onFileWritten: (relPath: string) => void
}

export type ClaudeChatHandle = {
  /** 進行中のクエリを中断する。 */
  abort: () => void
  /** このセッションの承認（requestApproval）を束ねる鍵（W-18）。⏹ 停止時に
   *  cancelApprovalsForTurn(turnId) を呼んで、承認待ちで固まらないようにする。 */
  turnId: string
}

/** projectDir 配下に閉じ込めた相対パスを返す（プロジェクト外を指す絶対パスは null）。 */
function relPathInProject(projectDir: string, absPath: string): string | null {
  if (!absPath) return null
  const rel = path.relative(projectDir, absPath)
  if (!rel || rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel
}

/**
 * Claude の Write/Edit の書き込み先を点検する純関数（canUseTool と PreToolUse の hook が**同じ関数を呼ぶ**・掟10）。
 * 必ず断るのは3つ: file_path が無い・空／プロジェクトのフォルダ（scopeDir）の外／管理領域（isProtectedWritePath）。
 * `~` と `~/…` は展開し、相対パスは writeRoot 基準で解く（SDK の cwd と同じ）。
 * ok のとき rel はプロジェクト直下からの相対パス、abs は絶対パス。
 */
export function claudeWriteTarget(
  scopeDir: string, writeRoot: string, rawPath: unknown,
): { ok: true; rel: string; abs: string } | { ok: false; message: string } {
  if (typeof rawPath !== 'string' || rawPath === '') {
    return { ok: false, message: '書き込み先のパス（file_path）が分からないため、書き込めません。' }
  }
  const expanded = rawPath === '~' || rawPath.startsWith('~/')
    ? path.join(os.homedir(), rawPath.slice(1))
    : rawPath
  const abs = path.resolve(writeRoot, expanded)
  const rel = relPathInProject(scopeDir, abs)
  if (rel === null) {
    return { ok: false, message: `プロジェクトのフォルダの外（${abs}）には書き込めません。プロジェクトの中のファイルだけを書き換えられます。` }
  }
  if (isProtectedWritePath(rel)) return { ok: false, message: protectedWriteMessage(rel) }
  return { ok: true, rel, abs }
}

/** claudeWriteTarget が断る書き込みなら、その断りの文。通るなら null。 */
export function claudeWriteDenialOf(scopeDir: string, writeRoot: string, rawPath: unknown): string | null {
  const t = claudeWriteTarget(scopeDir, writeRoot, rawPath)
  return t.ok ? null : t.message
}

/**
 * Bash の危険コマンドを拒否し、「✋ 毎回確認」（W-18）では Write/Edit/Bash の前に許可を求める canUseTool。
 * 有効化するツール（ALLOWED_TOOL_NAMES = SDK内蔵6種＋IDE固有MCP3種の修飾名）以外は、
 * `tools`/`allowedTools` を絞らずともここで一律拒否する（スコープ最小化という設計を安全網としても徹底するため）。
 * 戻り値は必ず `{behavior:'allow'|'deny', ...}` の具体的な PermissionResult を返す
 * （SDKの型定義注記どおり、`null` を返すのは呼び出し元が control_response を別経路で
 *   送った場合専用のため、ここでは絶対に使わない）。
 *
 * @param scopeDir  🕘履歴の退避先＝プロジェクト直下（承認ダイアログを出す先・install依存名の読み取り元）。
 *                  さくらのAI Engine 経路の decideApproval の scopeDir（payload.spec.toolsProjectDir）と同じ役割。
 * @param writeRoot Claude の作業フォルダ（書き込みを許す範囲）。パスの相対化・commandScopeNote に使う。
 * @param writeMode 'confirm' なら W-18 の承認を必ず通す（さくらのAI Engine 経路と同じ判定・同じ文面）。
 * @param turnId    承認の駐機を束ねる鍵。⏹（claude:chatCancel）で cancelApprovalsForTurn(turnId) を呼び、
 *                  承認待ちのまま固まらないようにする（2026-09-23 の教訓と同じ形）。
 */
export function makeCanUseTool(scopeDir: string, writeRoot: string, writeMode: WriteMode, turnId: string): CanUseTool {
  return async (toolName, input, sdkOptions) => {
    if (!ALLOWED_TOOL_NAMES.has(toolName)) {
      const result: PermissionResult = {
        behavior: 'deny',
        message: `このモードでは "${toolName}" は利用できません（対応ツール: Read/Glob/Grep/Edit/Write/Bash とIDEツール）。`,
      }
      return result
    }
    // 読み取り（Read / Glob / Grep）の閉じ込め（P42-5）。allowedTools に入れていないので、SDK は cwd と additionalDirectories の
    // 外を指すときだけここへ回す（decisionReason・blockedPath が付く）。Koto 自身も realpath で解いてプロジェクトの中かを見る。
    // どちらかが外なら断る。利用者には聞かない（確認の窓を増やさない）。中なら聞かずに許可。writeMode は問わない。
    if (CONFINED_READ_TOOLS.has(toolName)) {
      const flagged = (sdkOptions as { blockedPath?: unknown; decisionReason?: unknown } | undefined)
      const sdkOutside = typeof flagged?.blockedPath === 'string' && flagged.blockedPath !== ''
        ? flagged.blockedPath
        : flagged?.decisionReason ? '(SDK が外と判定したパス)' : null
      const outside = readTargetOutsideProject(toolName, input, scopeDir, writeRoot) ?? sdkOutside
      if (outside !== null) {
        const result: PermissionResult = { behavior: 'deny', message: readOutsideDenialMessage(outside) }
        return result
      }
      const result: PermissionResult = { behavior: 'allow' }
      return result
    }
    // ページを読む道具（fetch_url）。「✋ 毎回確認」のときだけここへ回る（claudeToolGatingOptions が許可の一覧から外す）。
    // 取得する**前**に URL を見せて確認する。おまかせ（auto）は許可の一覧に残るので、ここへは来ない（来ても確認なしで通す）。
    if (toolName === qualifyMcpToolName(IDE_MCP_SERVER_NAME, 'fetch_url') && writeMode === 'confirm') {
      const url = typeof (input as any)?.url === 'string' ? (input as any).url as string : ''
      const approved = await requestApproval({ turnId, dir: scopeDir, label: fetchUrlApprovalLabel(url) })
      if (!approved) {
        const result: PermissionResult = { behavior: 'deny', message: fetchUrlDenialMessage(url) }
        return result
      }
      const result: PermissionResult = { behavior: 'allow' }
      return result
    }
    // 書き込み先の点検（Write / Edit）。順番が大事なので、番号の順に必ず通す。
    //
    // (1) パスを絶対パスに直す。SDK の相対パスは cwd（＝writeRoot）基準で解かれるので、こちらも同じ基準にする。
    //     パスが分からない書き込みは許さない。
    // (2) **プロジェクト直下（scopeDir）を基準に**「中か外か」を見て、外は断る（2026-10-23）。
    //     以前は writeRoot（public/ があればその中）を基準にし、外を指すと点検を飛ばして承認の判定へ進んでいた。
    //     おまかせ（auto）では承認の判定が「許可」を返すため、プロジェクトの外の任意のファイル
    //     （~/.zshrc など）に書けた。public/ のあるプロジェクトでは、直下の管理領域（.sakuraide.json・
    //     .sakuraide-backup/・.git/hooks/・.env）も点検の外だった。さくらのAI Engine 経路
    //     （shared/toolExecCore.ts の resolveInProject / resolveForWrite）は絶対パスと .. を断ってプロジェクトの
    //     中に閉じており、Claude 経路だけ抜けていた。Agent SDK が canUseTool の前に自分で止めるかは確かめて
    //     いないが、止めていても Koto の守りとして塞ぐ（多重の守り）。
    //     限界（直さない）: 「中か外か」は大文字小文字を区別して比べる（macOS で大文字小文字だけ違うプロジェクトのパスは
    //     「外」とみなして断る＝安全側）。管理領域の名前（.GIT・.Sakuraide.json など）は isProtectedWritePath が区別せずに比べる。
    //     シンボリックリンクは解決しない（AI Engine 経路と同じ限界）。
    //     どちらも writeMode を問わず、承認より先に断る（承認しても書けない領域と同じ扱い）。
    // (3) Koto の管理領域（🕘履歴・チャット履歴・設定・.git・.env）は、**プロジェクト直下からの相対パス**で点検する。
    //     特に .sakuraide-backup を書き換えられると「AIの失敗を取り消す仕組み」自体が壊れ、
    //     .git/hooks へ書けると commandGuard を迂回して任意のコードが実行されてしまう。
    //     判定は shared/protectedPaths.ts に一本化（write_file / delegate と共通・2026-08-05）。
    // (4) プロジェクトの中で writeRoot の外（public/ の外。例 <project>/server.js）は、これまでどおり
    //     おまかせなら許可・毎回確認なら承認（振る舞いを広げも狭めもしない）。
    if (toolName === 'Write' || toolName === 'Edit') {
      // 断る3つ（file_path が無い・空／プロジェクトの外／管理領域）の判断は claudeWriteTarget に一本化。
      // PreToolUse の hook（makePreToolUseHook）も同じ関数を呼ぶ（断る書き込みを🕘履歴に残さないため・P-143）。
      const target = claudeWriteTarget(scopeDir, writeRoot, (input as any)?.file_path)
      if (!target.ok) {
        const result: PermissionResult = { behavior: 'deny', message: target.message }
        return result
      }
      const relProject = target.rel
      // W-18: さくらのAI Engine 経路（shared/approvalPlan.ts の planApproval）と同じ判定・同じ文面を
      // 使い回す。「✋ 毎回確認」のときは、保存の前に必ずここで止まる（tests/w-chat-claudeApproval.test.ts）。
      // 承認の文に出すパス（と、断ったときの文に入るパス）は、**いつもプロジェクト直下からの相対**（relProject）。
      // writeRoot 基準にすると、作業フォルダが <project>/public のとき <project>/index.html と
      // <project>/public/index.html がどちらも「index.html」になり、利用者に区別がつかない（2026-10-23）。
      // public/ の無いプロジェクト（writeRoot＝プロジェクト直下）では、これまでと表示は変わらない。
      const mappedName = toolName === 'Write' ? 'write_file' : 'edit_file'
      const argsJson = JSON.stringify({ path: relProject })
      const plan = planApproval(mappedName, argsJson, { writeMode })
      if (plan) {
        const approved = await requestApproval({ turnId, dir: scopeDir, label: plan.label })
        if (!approved) return { behavior: 'deny', message: writeDenialMessage(mappedName, argsJson) }
      }
    }
    if (toolName === 'Bash') {
      const command = typeof (input as any)?.command === 'string' ? (input as any).command as string : ''
      if (isDangerousCommand(command)) {
        const result: PermissionResult = {
          behavior: 'deny',
          message: `危険と判定されたコマンドのため実行を拒否しました: ${command}`,
        }
        return result
      }
      // W-18: run_command 側も同じ仕組み。危険コマンドは上で既に拒否済みなので、ここに来るのは
      // 「確認すれば実行してよい」コマンドだけ（planApproval が writeMode==='confirm' か
      // requiresConfirmation(cmd) のときだけ承認要と判定する。おまかせでも危険寄りのコマンドは駐機する）。
      // **プロジェクト直下（scopeDir）を必ず渡す**: プロジェクトの中を指す絶対パスを「外」に数えないため（渡し忘れると
      // 絶対パスがすべて外になり、おまかせが承認だらけになる。planApproval にも同じ scopeDir を渡している・
      // tests/commandWritesOutsideRoutes.test.ts が固定）。
      let deps: string[] = []
      if (writeMode === 'confirm' || requiresConfirmation(command, { projectDir: scopeDir })) {
        try {
          if (scopeDir && /\b(install|i|add)\b/.test(command)) {
            const raw = fs.readFileSync(`${scopeDir}/package.json`, 'utf-8')
            const d = JSON.parse(raw)?.dependencies
            deps = d && typeof d === 'object' ? Object.keys(d) : []
          }
        } catch { /* 読めなければ名前なしで確認する */ }
      }
      const argsJson = JSON.stringify({ command })
      const plan = planApproval('run_command', argsJson, { writeMode, scopeDir, scopeRoot: writeRoot, deps })
      if (plan) {
        const approved = await requestApproval({ turnId, dir: scopeDir, label: plan.label })
        if (!approved) return { behavior: 'deny', message: runCommandDenialMessage(argsJson) }
      }
    }
    const result: PermissionResult = { behavior: 'allow' }
    return result
  }
}

/**
 * Edit/Write の実行前に、P2-⑧のスナップショット機構（backup/store.ts の snapshotBeforeWrite /
 * snapshotBeforeChange。内部は src/main/backup/plan.ts の純関数を利用）へ旧内容を退避させる。
 * Write は tool_input.content に最終内容が入っているため「変化なしなら省略」の最適化が効く
 * snapshotBeforeWrite を使い、Edit は最終内容が事前に分からないため snapshotBeforeChange
 * （既存内容があれば常に退避）を使う。
 * パスは projectDir 配下に限定し（relPathInProject）、外を指す場合は何もしない。
 * あわせて、書く直前の旧内容を writeWatch へ控える（ターンの終わりの点検用）。退避とは別の try にして、
 * どちらが失敗してももう一方と書き込み自体は止めない。
 */
export function makePreToolUseHook(projectDir: string, writeRoot: string, snapshotId: string, snapshotLabel: string, writeWatch: Pick<WriteWatch, 'touch'>): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return { continue: true }
    const toolInput = (input.tool_input ?? {}) as Record<string, unknown>
    // canUseTool が必ず断る書き込み（file_path 無し・プロジェクトの外・管理領域）は、書かれないので退避も控えもしない（P-143）。
    // それ以外は（✋ で利用者が拒否したものも含め）今までどおり必ず書く前に退避する。
    const target = claudeWriteTarget(projectDir, writeRoot, toolInput.file_path)
    if (target.ok) {
      const rel = target.rel
      try {
        if (input.tool_name === 'Write' && typeof toolInput.content === 'string') {
          snapshotBeforeWrite(projectDir, snapshotId, rel, toolInput.content, snapshotLabel)
        } else if (input.tool_name === 'Edit') {
          snapshotBeforeChange(projectDir, snapshotId, rel, snapshotLabel)
        }
      } catch {
        // スナップショット失敗でチャット自体は止めない（履歴機能の欠落よりチャット継続を優先）
      }
      if (input.tool_name === 'Write' || input.tool_name === 'Edit') {
        try {
          const abs = target.abs
          let before: string | null = null
          try { before = fs.readFileSync(abs, 'utf8') } catch { before = null }
          writeWatch.touch(abs, before)
        } catch {
          // 控えの失敗で書き込みは止めない
        }
      }
    }
    return { continue: true }
  }
}

/**
 * Edit/Write の実行「後」に、書き込まれたファイルの相対パスを renderer へ通知する（データ喪失バグの修正・2026-07-11）。
 * Claude モードの書き込みは main プロセス（SDK子プロセス）で行われ、renderer のエディタは何も知らない。
 * 通知しないと開きタブが古い内容のまま残り、ユーザーがそのタブに入力した瞬間にオートセーブ
 * （App.tsx の1.5秒デバウンス・終了時保存）が古いバッファでディスクを上書きし、Claude の変更が消える。
 * renderer 側は fileWritten イベントを受けて該当タブをディスクから読み直す（applyRestoreResult と同じ機構）。
 */
export function makePostToolUseHook(projectDir: string, writeRoot: string, onFileWritten: (relPath: string) => void): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PostToolUse') return { continue: true }
    const toolInput = (input.tool_input ?? {}) as Record<string, unknown>
    // Pre の hook・canUseTool と同じ claudeWriteTarget で解く（相対パスは writeRoot 基準・~ 展開。退避先と通知先をずらさない）。
    const target = claudeWriteTarget(projectDir, writeRoot, toolInput.file_path)
    if (target.ok) {
      const rel = target.rel
      try { onFileWritten(rel) } catch { /* 通知失敗でチャットは止めない */ }
    }
    return { continue: true }
  }
}

/**
 * C2d: 画像添付ターン用に、単一のユーザーメッセージだけを yield する async generator を作る。
 * query() の prompt に `AsyncIterable<SDKUserMessage>` を渡すと SDK は「ストリーミング入力モード」で
 * 起動する。ここでは1メッセージ送ったら generator が終端する＝実質「テキストのみ入力の代わりに
 * マルチモーダル content を1回送るだけ」の最小構成。resume・model 等の Options は文字列prompt時と
 * 同じフィールドで機能する（sdk.d.ts 上、resume 等は Options 側の宣言でありprompt の型に依存しない。
 * ストリーミング入力モード専用の追加機能は Query インターフェースの setModel 等の制御メソッド側に
 * あるだけで、こちらは使わない）。
 */
async function* singleUserMessage(text: string, images: string[]): AsyncGenerator<SDKUserMessage> {
  yield {
    type: 'user',
    message: { role: 'user', content: buildUserContent(text, images) },
    parent_tool_use_id: null,
  }
}

/**
 * startClaudeChat が SDK から実際に使うもの（query／tool／createSdkMcpServer）。
 * テストが偽の SDK を渡すときの型（tests/claudeQueryOptionsWiring.test.ts）。
 */
export type ClaudeSdkModule = Pick<typeof import('@anthropic-ai/claude-agent-sdk'), 'query' | 'tool' | 'createSdkMcpServer'>

/**
 * Agent SDK の query() を起動し、ストリームメッセージを mapSdkMessage() で UI イベントへ変換して
 * onEvent へ流す。呼び出しはすぐに ClaudeChatHandle を返す（ストリームは非同期に進む）。
 *
 * @param sdkOverride **テスト専用**の差し込み口。SDK 本体は ESM 専用で動的 import するしかなく（冒頭の
 *   ESM/CJS事情）、これまで query() に**実際に何が渡るか**を振る舞いでは確かめられなかった
 *   （claudeToolGatingOptions() の返り値は検査していても、それを query() へ渡す1行を消すと
 *   全部通ってしまう＝「守りの関数は正しいのに呼ばれていない」）。ここへ偽の SDK を渡すと、
 *   動的 import の代わりにそれを使う。**本番の呼び出し元（ipc/claude.ts）は渡さない**——渡さなければ
 *   従来どおり動的 import する（tests/claudeQueryOptionsWiring.test.ts が呼び出し側の引数の数を固定している）。
 */
/** 画面から運ばれた「資料を使う」の設定を読む。渡し忘れ（undefined）・null・形の読めない値は「使わない」（null）。tags は文字列だけの配列として読む。 */
export function ragTagsOf(rag: unknown): string[] | null {
  if (!rag || typeof rag !== 'object') return null
  const tags = (rag as { tags?: unknown }).tags
  return Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : null
}

/** systemPrompt.append の組み立て。標準指示の塊（先）・Koto の決まり・SECURE_WRITING_RULE・nowContext() を、空を除いて '\n\n' でつなぐ。 */
export function systemPromptAppend(standardInstruction: string, delegationGuidance: boolean): string {
  return [
    standardInstructionBlock(standardInstruction),
    delegationGuidance ? `${UNTRUSTED_RULE}\n\n${DELEGATION_GUIDANCE}` : UNTRUSTED_RULE,
    SECURE_WRITING_RULE,
    nowContext(),
  ].filter(x => x !== '').join('\n\n')
}

export function startClaudeChat(params: StartClaudeChatParams, sdkOverride?: ClaudeSdkModule): ClaudeChatHandle {
  const { projectDir, writeRoot, apiKey, aiEngineKey, prompt, images, snapshotId, resumeSessionId, model, writeMode, onEvent, onOpenPreview, ragBudgetCheck, onDelegated, onFileWritten } = params
  const ragTags = ragTagsOf(params.rag)
  const ragEnabled = ragToolEnabled(ragTags !== null, !!aiEngineKey)
  const ideTools = resolveIdeTools({ hasAiEngineKey: !!aiEngineKey, ragEnabled, offered: params.offeredIdeTools })
  const abortController = new AbortController()
  // W-18: このセッションの承認（requestApproval）を束ねる鍵。approvalStore.ts の nextId() と
  // 同じ形（連番の代わりに時刻＋乱数。衝突しなければ形は問わない・1セッション1本なので連番は不要）。
  const turnId = `claude-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  // 🕘 履歴の見出し（このターンのユーザーの指示文。長さの整形は ipc/backup.ts 側で行う）。
  // 「どの指示でこうなったか」が一覧に出ることで「3つ前の状態に戻す」を選べるようにする（2026-08-05）。
  const snapshotLabel = prompt.trim() || (images.length > 0 ? '画像についての依頼' : '')
  // C2d: 画像が無ければ従来どおり文字列プロンプト。1枚以上あれば、Claude自身に画像を直接読ませる
  // ため、単一メッセージのストリーミング入力（AsyncIterable<SDKUserMessage>）に切り替える。
  // ※ ファクトリにしているのは、resume 失敗時の自己修復リトライ（下記）で再度プロンプトを渡す際、
  //   使い切った AsyncGenerator を再利用しないよう毎回作り直すため。
  const makePromptArg = (): string | AsyncGenerator<SDKUserMessage> =>
    images.length > 0 ? singleUserMessage(prompt, images) : prompt

  // このターンで AI が書いたファイルの控え。成功で終わるターンの終わりに、いまの内容を読み直して点検する。
  // resume のやり直し（runOnce をもう一度呼ぶ）でも同じものを使う。
  const writeWatch = createWriteWatch({ displayRoot: projectDir, read: readForWatch })

  const options: Options = {
    cwd: writeRoot,
    // C2c: renderer で選択されたモデル（claudeMode.ts CLAUDE_MODELS）。未指定時は既定（src/shared/claudeModelDefault.ts の1つ）。
    model: model || CLAUDE_DEFAULT_MODEL,
    resume: resumeSessionId ?? undefined,
    // env は process.env を丸ごと置き換える仕様（マージされない）ため、自分で写してから
    // ANTHROPIC_API_KEY を入れる（方式B: このプロセス呼び出し内でのみ使用・保存しない）。
    // 親の環境の Claude の印（CLAUDE_CODE_ENTRYPOINT など）と ANTHROPIC_ の宛先・認証は外す
    // （sdkEnv.ts。引き継ぐと SDK が自分の印を付けず、Anthropic 側で Claude Code の利用に見える・2026-10-24 の実機）。
    env: claudeSdkEnv(process.env, apiKey),
    // IDE固有MCPツールは修飾名（mcp__koto__<tool名>）で許可する（toolText.ts の修飾規則参照）。
    // 許可・登録・「任せる案内」は、どれも resolveIdeTools（出す道具を決める純関数）の結果から導く。
    // W-18: allowedTools に Edit/Write/Bash を名前だけで入れない・permissionMode を
    // 'acceptEdits' にしない（claudeToolGatingOptions() のコメント参照。どちらも
    // canUseTool より先にツール呼び出しを自動許可してしまい、「✋ 毎回確認」が効かなくなる）。
    ...claudeToolGatingOptions(ideTools.qualifiedNames, writeMode),
    // Read・Glob・Grep は allowedTools に入れない。SDK は作業フォルダ（cwd）の外だけ canUseTool へ回すので、
    // cwd が public/ のときは、プロジェクト直下を中として扱わせるためにプロジェクトを足す（足さないと直下の Read が外扱いになる）。
    ...(path.resolve(writeRoot) !== path.resolve(projectDir) ? { additionalDirectories: [projectDir] } : {}),
    // 内蔵の道具は BUILTIN_TOOL_NAMES だけにする（Agent など canUseTool を通らない内蔵の道具を一覧から外す）。
    // MCP（mcp__koto__*）はこの一覧の対象外。
    tools: [...CLAUDE_BUILTIN_TOOLS],
    // 内蔵の WebFetch・WebSearch も一覧から外す（CVE-2026-111497 の緩和。SDK 同梱の実行体の通信を使わせない）。
    // 上の tools で既に外れるが、tools が将来変わっても残るよう明示する。canUseTool の断りは多重の守りとして残す。
    disallowedTools: [...CLAUDE_DISALLOWED_TOOLS],
    settingSources: [], // ユーザーの ~/.claude 設定・project/local settings を読ませない
    // 書き込みを許すのは作業フォルダの中だけ（退避先の projectDir ではない）。
    // W-18: 承認ダイアログを出す先（dir）は退避先の projectDir（さくらのAI Engine 経路の
    // scopeDir と同じ役割・ChatPanel.tsx の pendingApprovals が dir===projectDir で絞り込む）。
    canUseTool: makeCanUseTool(projectDir, writeRoot, writeMode, turnId),
    hooks: {
      PreToolUse: [{ matcher: 'Edit|Write', hooks: [makePreToolUseHook(projectDir, writeRoot, snapshotId, snapshotLabel, writeWatch)] }],
      // 実行成功後にエディタへ反映を通知（stale tab のオートセーブ上書きによるデータ喪失防止）
      PostToolUse: [{ matcher: 'Edit|Write', hooks: [makePostToolUseHook(projectDir, writeRoot, onFileWritten)] }],
    },
    abortController,
    pathToClaudeCodeExecutable: resolveClaudeBinary() ?? undefined,
    // 外部データの境界ガード（掟10）はモードに関わらず常に付ける（fetch_url は両モードで使えるため）。
    // C3: モードA（AI Engineキーあり）のときだけ委譲指針も追記する。
    // 案内を付けるかは ideTools.delegationGuidance（delegate_implementation を出すときだけ）。
    // 現在日時（この端末のローカル時刻）も添える（AIに今日を推測させない・chatTime.ts の nowContext）。
    // ここは main なので new Date() はエージェント起動＝送信ごとに評価され、常に最新になる。
    // SDK 0.3.267 から systemPrompt は既定で最初の要求の形を記録し、resume ではその記録をそのまま送る
    // （snapshot の既定は true）。Koto は毎ターン resume で立て直し、append に送信時刻を入れるので、
    // snapshot:false にして毎回組み立て直さないと 2 往復目以降に古い時刻が残る。
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      // 標準指示の塊を先頭（Koto の決まりより前）に置く。塊が空なら今までと同じ文字列になる。
      append: systemPromptAppend(params.standardInstruction, !!ideTools.delegationGuidance),
      snapshot: false,
    },
  }

  void (async () => {
    let sdk: any
    try {
      sdk = sdkOverride ?? await dynamicImportSdk('@anthropic-ai/claude-agent-sdk')
    } catch (e: any) {
      if (!abortController.signal.aborted) onEvent({ kind: 'error', message: e?.message ?? String(e) })
      return
    }
    // C2b/C3: IDE固有ツール（fetch_url / search_docs / open_preview / delegate_implementation）を
    // インプロセスMCPサーバとして注入する。createSdkMcpServer / tool も ESM 専用 SDK の関数のため、
    // 動的 import 済みモジュールを渡す。
    // W-18: delegate_implementation（mcp__koto__…）は allowedTools の自動許可で canUseTool を通らないため、
    // 委譲の書き込みの「✋ 毎回確認」は tools.ts 側（writeDelegatedFiles）で取る。そのため
    // makeCanUseTool と**同じ writeMode・同じ turnId**をここで渡す（⏹ の cancelApprovalsForTurn も同じ鍵で効く）。
    // isStopped は ⏹（claude:chatCancel の abort()）の印。AI Engine の応答待ちの最中に ⏹ が押されると、
    // そのとき承認待ちはまだ無く cancelApprovalsForTurn は0件を取り消すだけ。応答が返ったあとに承認待ちを
    // 新しく立てると ⏹ ではもう消せないので、止まっていれば聞かず・書かない（tools.ts の writeDelegatedFiles）。
    options.mcpServers = {
      [IDE_MCP_SERVER_NAME]: buildIdeToolsServer(sdk, { projectDir, writeRoot, aiEngineKey, ragTags: ragTags ?? [], enabledTools: ideTools.bareNames, writeMode, turnId, onOpenPreview, ragBudgetCheck, snapshotId, snapshotLabel, onDelegated, onFileWritten, noteWrite: (p, b) => writeWatch.touch(p, b), isStopped: () => abortController.signal.aborted }),
    }

    // query() を1回実行してストリームを onEvent へ流す。emittedAny=このストリームで何かイベントを
    // 出したか（開始直後の失敗か、途中まで進んで失敗したかを区別するために使う）。
    // renderer は result/error のどちらかで待機を解くため、終端イベントなしにストリームが尽きた場合
    // （子プロセスの異常終了等）は error で補完する。
    //
    // ── resume を渡したときだけ、error と result をいったん貯める（2026-10-24 の実機・rc.1）──────
    // 保存済みの会話が無い番号で resume すると、いまの SDK は例外ではなく**ストリームの中の誤りの結果**
    // （error → result → 終了時に例外）で返す。これを素直に流すと emittedAny=true になり、下の
    // 自己修復（resume 無しのやり直し）が効かず、そのプロジェクトで Claude が二度と使えなくなる。
    // そこで resume のときは、error と result だけを手元に貯める。
    //   - session（会話の番号）は貯めず、来たらすぐ流す。貯めると番号の知らせが数秒〜数十秒遅れ、その間に
    //     「会話をクリア」で番号を忘れたり別のプロジェクトへ切り替えたりしたあとに、古い番号が書き戻されてしまう
    //   - 中身（text・tool など会話が始まった印）が来た → 貯めた error/result を先に順に流し、以後はそのまま流す
    //   - 中身が来ないまま終わり、誤りの文に「No conversation found」がある → 貯めた分を捨てて
    //     「何も出していない失敗」として返す（呼び出し側の自己修復＝resume 無しのやり直しへ合流）。
    //     先に流れた session は失敗した回の番号（renderer はそれを保存する）。やり直しが新しい session を
    //     流せば上書きされる。やり直しが session より前に失敗すると残るが、次の依頼でもう一度ここを通って
    //     自己修復されるので、行き止まりにはならない
    //   - 中身が来ないまま終わり、別の誤り（請求・429 など） → 貯めた分をそのまま流す（やり直さない。
    //     会話の続きを勝手に捨てない）
    // resume を渡さないときは貯めずにすぐ流す。
    const runOnce = async (useResume: boolean): Promise<{ ok: boolean; emittedAny: boolean; error?: any }> => {
      const resumeThisRun = useResume ? (resumeSessionId ?? undefined) : undefined
      let emittedAny = false
      let sawTerminal = false
      // null = 貯めていない（すぐ流す／もう流し始めた）。配列 = 中身の出来事を待って error/result を貯めている最中。
      let pending: UiEvent[] | null = resumeThisRun ? [] : null
      const deliver = (event: UiEvent) => { emittedAny = true; onEvent(event) }
      // 失敗の知らせ（error）は、結果（result・費用つき）が来るまで手元に1つだけ持つ。
      // 画面は最初の error で受け取りをやめるので、error を先に送ると、あとの result の費用が記録されない（P-76）。
      // 失敗した回は「result（isError）→ error 1つ」の順で送る。同じ失敗から出る2つ目以降の error
      // （result 自身の errors・SDK が result のあとに投げる「returned an error result」）は送らない（吹き出しは1つ）。
      let heldFailure: UiEvent | null = null
      let failedResultSeen = false
      const route = (event: UiEvent) => {
        if (pending) {
          if (isHeldWhileResuming(event)) { pending.push(event); return }
          // 中身が来たら、貯めた error/result を先に流す。session はそのまま（貯めずに）流す。
          if (isConversationContentEvent(event)) flushPending()
        }
        deliver(event)
      }
      const releaseFailure = () => {
        if (!heldFailure) return
        const held = heldFailure
        heldFailure = null
        // ⏹ で止めた回は、手元の失敗の知らせを画面へ送らず捨てる（止めたあとに失敗の吹き出しが出ない）。
        if (abortController.signal.aborted) return
        route(held)
      }
      const flushPending = () => {
        if (!pending) return
        const held = pending
        pending = null
        for (const event of held) deliver(event)
      }
      // 貯めたまま終わったとき、「会話の続きが見つからない」失敗か（貯めた誤りの文か、投げられた例外の文）。
      const heldConversationNotFound = (thrown?: any): string | null => {
        if (!pending || abortController.signal.aborted) return null
        for (const event of pending) {
          if (event.kind === 'error' && NO_CONVERSATION_FOUND_RE.test(event.message)) return event.message
        }
        const thrownMessage = thrown?.message ?? (thrown === undefined ? '' : String(thrown))
        return NO_CONVERSATION_FOUND_RE.test(thrownMessage) ? thrownMessage : null
      }
      try {
        const runOptions: Options = { ...options, resume: resumeThisRun }
        const stream = sdk.query({ prompt: makePromptArg(), options: runOptions })
        for await (const message of stream) {
          for (const event of mapSdkMessage(message)) {
            if (event.kind === 'error') { sawTerminal = true; heldFailure ??= event; continue }
            if (event.kind === 'result') {
              sawTerminal = true
              // error を持っている回は、SDK が is_error と言わなくても失敗の回として送る（画面が error で終えられるように）。
              // 途中の失敗のあとに回復して成功で終わる形が実際に来るかは未確認（着手の門の実測では、再試行で成功する回は
              // api_retry の出来事だけで error は出なかった）。来たら失敗として出す（費用は1回記録される）。
              const failed = event.isError || heldFailure !== null
              // 成功で終わる回だけ、残っている問題を ⚠️ の吹き出し1つで先に出す。失敗・⏹ の回は控えを持ち越す。
              if (!failed && !abortController.signal.aborted) {
                let notice: Awaited<ReturnType<WriteWatch['finish']>> = null
                try { notice = await writeWatch.finish() } catch { notice = null }
                if (notice) route({ kind: 'writeCheck', text: notice.text, marks: notice.marks, projectDir })
              }
              route({ ...event, resumedFrom: resumeThisRun ?? null, ...(failed ? { isError: true } : {}) })
              if (failed) { failedResultSeen = true; releaseFailure() }
              continue
            }
            route(event)
          }
        }
        releaseFailure()
        const notFound = heldConversationNotFound()
        if (notFound !== null) {
          pending = null // 捨てる（renderer には何も届けない）
          return { ok: false, emittedAny: false, error: new Error(notFound) }
        }
        flushPending()
        if (!sawTerminal && !abortController.signal.aborted) {
          deliver({ kind: 'error', message: '応答が途中で終了しました。再度送信してください。' })
        }
        return { ok: true, emittedAny }
      } catch (e: any) {
        releaseFailure()
        const notFound = heldConversationNotFound(e)
        if (notFound !== null) {
          pending = null // 捨てる（renderer には何も届けない）
          return { ok: false, emittedAny: false, error: e }
        }
        flushPending()
        // 失敗の result と error をもう送ってあるとき、SDK がそのあとに投げる例外（returned an error result: …）は
        // 同じ失敗の言い直しなので、2つ目の吹き出しにしない。
        if (failedResultSeen) return { ok: true, emittedAny }
        return { ok: false, emittedAny, error: e }
      }
    }

    const first = await runOnce(true)
    if (abortController.signal.aborted) return // 意図した中断はエラー扱いしない
    if (first.ok) return
    // resume（過去セッションの再開）を指定していて、かつ開始直後（何もイベントを出す前）に失敗した場合は、
    // 保存済みセッションIDが失効・不在で復元に失敗した可能性が高い。resume 無し（新規セッション）で
    // 1回だけ自己修復リトライする（同ターンのプロンプトを作り直して再送。開始前失敗のため副作用は無い）。
    // 新しい session イベントが流れれば renderer 側の保存IDも更新される。
    // 「No conversation found」がストリームの中の誤りの結果として返った場合も、runOnce が貯めた分を捨てて
    // emittedAny=false で返すので、ここへ合流する（2026-10-24・rc.1 の実機）。
    if (resumeSessionId && !first.emittedAny) {
      const second = await runOnce(false)
      if (abortController.signal.aborted) return
      if (!second.ok) onEvent({ kind: 'error', message: second.error?.message ?? String(second.error) })
      return
    }
    onEvent({ kind: 'error', message: first.error?.message ?? String(first.error) })
  })()

  return { abort: () => abortController.abort(), turnId }
}
