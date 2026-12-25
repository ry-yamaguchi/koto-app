// aiToolsCore.ts — AIツール（Function Calling）定義・チャットの純粋な補助関数のうち、
// window/localStorage/electron に依存しない部分（renderer の aiTools.ts / aiContext.ts
// から実体を移した）。
//
// なぜ shared にあるか（B'-3b）: 次の段で main プロセスで動くループ（chatTurn.ts）の
// ports.h を、renderer からも main からも同じ実装で組み立てられるようにするため。
//
// ── B'-3d-3（2026-08-30）: 承認の要否判定に使う関数を renderer/aiTools.ts から移した ──────
// requiresConfirmation / confirmReason / installTargetsFromCommand / isSensitiveCommand は、
// 承認（approveToolCall）を main へ一元化する（掟10）ための材料。main（turnRunner.ts）・
// renderer（aiTools.ts が re-export・互換維持）の両方から同じ実装を呼べるようにする。
import { isDangerousCommand, leavesWorkingDir, writesOutsideWorkingDir, type WritesOutsideOptions } from './commandGuard'
import { OPEN_PREVIEW_DESCRIPTION, OPEN_PREVIEW_PATH_DESCRIPTION } from './toolExecCore'
import { PUBLISH_DIR_LABEL } from './publishRoot'
import { isConnectionFailureMessage } from './connectionFailure'
import { classifyFailure, failureText, stripRemoteHead, withFailureDetail } from './failureText'
import { joinFailureDetail, splitFailureDetail } from './failureDetail'
import { isModelUnavailableMessage } from './modelUnavailable'
import { readContextLimit } from './contextLimit'

const FETCH_URL_TOOL = {
  type: 'function',
  function: {
    name: 'fetch_url',
    description:
      '指定したURLのWebページ本文を取得する。ユーザーが参照を求めたページや、回答に必要なドキュメントを読むときに使う。' +
      '検索エンジンではないため、URLが分からない情報には使えない（その場合はユーザーにURLを依頼する）。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '取得するページのURL（http/httpsのみ）' },
      },
      required: ['url'],
    },
  },
}

const LIST_FILES_TOOL = {
  type: 'function',
  function: {
    name: 'list_files',
    description: '作業フォルダ（public/ があればその中）のファイル一覧を、作業フォルダからの相対パスで取得する。構成を把握したいときに最初に使う。',
    parameters: { type: 'object', properties: {} },
  },
}

const READ_FILE_TOOL = {
  type: 'function',
  function: {
    name: 'read_file',
    description:
      '作業フォルダ内のファイルの中身を読む。コードの調査・修正・デバッグの前に、推測せず必ず実際の内容を読むこと。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '作業フォルダ（public/ があればその中）からの相対パス（例: index.html、js/app.js）。public/ を頭に付けない' },
      },
      required: ['path'],
    },
  },
}

const WRITE_FILE_TOOL = {
  type: 'function',
  function: {
    name: 'write_file',
    description:
      '作業フォルダ内にファイルを作成・上書き保存する。コードの作成や修正はユーザーに頼まず、このツールで自分で保存すること。' +
      '【厳守】content にはファイルの完全な全文を入れること（断片・差分・省略は禁止。「...existing code...」のような省略も禁止）。' +
      '既存ファイルを修正するときは、必ず先に read_file で現在の内容を読み、変更箇所を反映した全文を書き戻すこと。' +
      '【重要】既存ファイルの部分修正には、全文を書き直すこのツールではなく edit_file を使うこと（新規作成・全面書き換えのときだけ write_file を使う）。' +
      '保存したファイルはエディタとファイルツリーに自動反映される。上書き時は旧内容が自動バックアップされ、ユーザーは画面上部の「🕘 元に戻す」から前の状態に戻せる。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '作業フォルダ（public/ があればその中）からの相対パス（例: index.html、js/app.js）。public/ を頭に付けない' },
        content: { type: 'string', description: 'ファイルの完全な内容（差分ではなく全文）' },
      },
      required: ['path', 'content'],
    },
  },
}

const EDIT_FILE_TOOL = {
  type: 'function',
  function: {
    name: 'edit_file',
    description:
      '作業フォルダ内の既存ファイルを部分的に修正する（差分置換）。既存ファイルの一部を直すときは、' +
      '全文を書き直す write_file ではなく必ずこちらを使うこと（write_file は新規作成・全面書き換えのときだけ使う）。' +
      'old_string はファイル内で一意に決まる長さにすること（周囲の行を含めて、他の箇所と混同しない範囲まで広げる）。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '作業フォルダ（public/ があればその中）からの相対パス（例: index.html、js/app.js）。public/ を頭に付けない' },
        old_string: { type: 'string', description: '置き換える現在の文字列。周囲の行を含め、ファイル内で一意に決まる長さにすること' },
        new_string: { type: 'string', description: '置き換え後の文字列（削除したい場合は空文字）' },
        replace_all: { type: 'boolean', description: '一致箇所すべてを置換する場合は true（省略時は false。一致が複数あるとエラーになる）' },
      },
      required: ['path', 'old_string', 'new_string'],
    },
  },
}

const RUN_COMMAND_TOOL = {
  type: 'function',
  function: {
    name: 'run_command',
    description:
      '作業フォルダ内でシェルコマンドを実行し、終了コードと出力を得る。ビルド・テスト・構文チェック・エラー調査に使う。' +
      '実行後は出力を必ず読み、エラーがあれば自分でコードを修正して再実行すること。' +
      '【注意】60秒でタイムアウトするため、サーバーの常駐起動（npm start, php -S 等）には使わないこと（動作確認はユーザーに【試す】を案内する）。',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '実行するコマンド（例: node --check main.js）' },
      },
      required: ['command'],
    },
  },
}

const OPEN_PREVIEW_TOOL = {
  type: 'function',
  function: {
    name: 'open_preview',
    description: OPEN_PREVIEW_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: OPEN_PREVIEW_PATH_DESCRIPTION },
      },
    },
  },
}

const SEARCH_WEB_TOOL = {
  type: 'function',
  function: {
    name: 'search_web',
    description:
      'Webを検索して結果一覧（タイトル・URL・抜粋）を得る。最新情報・知らない事柄・URLが不明な情報を調べるときに使う。' +
      '結果の抜粋だけで足りない場合は、有望なURLを fetch_url で読むこと。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '検索クエリ（日本語可）' },
      },
      required: ['query'],
    },
  },
}

const SEARCH_DOCS_TOOL = {
  type: 'function',
  function: {
    name: 'search_docs',
    description:
      'ユーザーが事前登録した資料（さくらのAI Engine）を検索して抜粋を得る。資料に関する質問や、資料を根拠にすべき回答の前に使う。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '検索したい内容（日本語可）' },
      },
      required: ['query'],
    },
  },
}

const SEARCH_IN_FILES_TOOL = {
  type: 'function',
  function: {
    name: 'search_in_files',
    description:
      '作業フォルダ内のファイルを横断して文字列を検索し、該当ファイル・行番号・該当行を得る。' +
      'どのファイルに何があるか分からないときは、list_files と read_file を何度も繰り返す前に、まずこれで場所を特定すること。' +
      '単純な部分一致（大文字小文字は区別しない）。正規表現は使えない。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '探す文字列（単純な部分一致・大文字小文字を区別しない）' },
        path_pattern: { type: 'string', description: '省略可。対象を絞る単純なパターン（例: *.css, css/）。正規表現は不可' },
      },
      required: ['query'],
    },
  },
}

/**
 * 📚 資料を探す道具（search_docs）を出すか。「このプロジェクトで資料を使う」設定が有効 かつ さくらのAI Engine のキーがある、のときだけ。
 * さくらのAI Engine の経路（ChatPanel の ragEnabled → toolsFor の hasRag）と Claude の経路（main の道具の登録）が、同じこの判断を通る。
 */
export function ragToolEnabled(useDocs: boolean, hasAiEngineKey: boolean): boolean {
  return useDocs && hasAiEngineKey
}

/** 利用可能なツール一覧。プロジェクト・検索設定・資料設定の有無に応じて変える。 */
export function toolsFor(projectDir?: string | null, hasSearch?: boolean, hasRag?: boolean) {
  const tools: any[] = [FETCH_URL_TOOL]
  if (hasSearch) tools.push(SEARCH_WEB_TOOL)
  if (hasRag) tools.push(SEARCH_DOCS_TOOL)
  if (projectDir) tools.push(LIST_FILES_TOOL, READ_FILE_TOOL, WRITE_FILE_TOOL, EDIT_FILE_TOOL, RUN_COMMAND_TOOL, OPEN_PREVIEW_TOOL, SEARCH_IN_FILES_TOOL)
  return tools
}

// モデルのツール（Function Calling）対応判定は src/renderer/toolSupport.ts へ移行した
// （旧: モデル名の正規表現によるハードコードで、新モデルが preview/・kimi 等の語に一致して
//   誤って非対応判定されていた。2026-07-30、実測から学習する方式に置き換え）。

/** パッケージを取得して入れるコマンド（isSensitiveCommand と confirmReason が同じ表を読む・P-142）。
 *  単語（add・get・require）だけでは当てない: JavaScript の require( などコードの中の語に当たって理由を取り違えた。 */
const INSTALL_COMMAND_RE = /\b(npm|pnpm|yarn)\s+(i|install|add|exec|dlx)\b|\bnpx\b|\b(pip|pip3)\s+install\b|\bbrew\s+(install|tap)\b|\bgem\s+install\b|\bcargo\s+install\b|\bgo\s+(install|get)\b|\bcomposer\s+(require|install)\b|\bpoetry\s+add\b|\bapt(-get)?\s+install\b/i
/** 札の理由だけが読む「取得」の表（isSensitiveCommand は読まない・札を出すかどうかは変えない）。
 *  INSTALL_COMMAND_RE に、installTargetsFromCommand が知っている bun と、従来は単語で当たっていた pipx・uv・npm ci を足す。 */
const FETCH_REASON_RE = new RegExp(
  INSTALL_COMMAND_RE.source + String.raw`|\bbun\s+(i|install|add|x)\b|\bpipx\s+(install|run)\b|\buv\s+(add|pip\s+install|tool\s+install)\b|\b(npm|pnpm)\s+ci\b`,
  'i',
)
/** インタープリタの -c/-e（コードの直接実行の理由を取得より先に言う。`eval` の語はパッケージ名にも出るのでここに含めない）。 */
const INTERPRETER_INLINE_RE = /\b(python3?|node|ruby|perl|php)\s+-(c|e)\b/i
/** コードの直接実行（ワンライナー）。 */
const INLINE_CODE_RE = /\b(python3?|node|ruby|perl|php)\s+-(c|e)\b|\bosascript\b|\beval\b|\bbase64\s+-{1,2}d\b/i

/** インストール・通信・コード直接実行・システム設定変更など、おまかせモードでも確認すべきコマンドか
 *  （旧 renderer/aiTools.ts から移した・B'-3d-3）。 */
export function isSensitiveCommand(cmd: string): boolean {
  return (
    // パッケージインストール（postinstall等で任意コード実行の恐れ）
    INSTALL_COMMAND_RE.test(cmd) ||
    // ネットワーク通信
    /\bcurl\b|\bwget\b|\bnc\b|\bncat\b|\bssh\b|\bscp\b|\bsftp\b|\btelnet\b/i.test(cmd) ||
    // コードの直接実行（ワンライナー）
    INLINE_CODE_RE.test(cmd) ||
    // システム/ホーム設定の変更。`>>?\s*~` は writesOutsideWorkingDir と重なって見えるが、重複ではない:
    // 文字列のどこにあっても当たる安全網で、scanShell が読まない heredoc・パイプの中（`bash <<EOF … > ~/x`・
    // `echo "… > ~/x" | bash`）の `> ~/…` も拾う。外さないこと。
    />>?\s*~|~\/\.(zshrc|bashrc|bash_profile|zprofile|profile|ssh)|\bcrontab\b|\blaunchctl\b|\bdefaults\s+write\b/i.test(cmd)
  )
}

/** run_command 実行前にユーザー確認が必要か（破壊的 or 上記カテゴリ）（旧 renderer/aiTools.ts から移した・B'-3d-3）。 */
export function requiresConfirmation(cmd: string, opts?: WritesOutsideOptions): boolean {
  // 作業フォルダの外へ出るコマンドも一度は目に入れる（止めはしない・2026-08-20）。
  // 外へ**書き込む**コマンドは、cd も ../ も使わない形（>> /abs、mv a ~/b）も含めて writesOutsideWorkingDir が見る
  // （2026-10-23。Claude の Bash と AI Engine の run_command はどちらもここを通る）。
  // opts.projectDir（プロジェクト直下の絶対パス）を渡すと、その配下を指す絶対パスは「外」に数えない。
  // 渡さないと絶対パスはすべて外（安全側）。呼び出し元は必ず渡す（tests/commandWritesOutsideRoutes.test.ts が固定）。
  return isDangerousCommand(cmd) || isSensitiveCommand(cmd) || leavesWorkingDir(cmd) || writesOutsideWorkingDir(cmd, opts)
}

/**
 * インストールするライブラリの名前をコマンドから読み取る（純関数）（旧 renderer/aiTools.ts から移した・B'-3d-3）。
 *
 * ── なぜ要るか（2026-08-18 Ryosuke 指摘）────────────────────────────
 * 「インターネットからプログラムを取得して実行します」とだけ出しても、
 * **何が入るのかが分からない**。名前が分かるなら見せる。
 * `npm install`（名前なし）は package.json を見ないと分からないので、
 * その場合は呼び出し側が渡す。
 */
export function installTargetsFromCommand(cmd: string): string[] {
  const t = String(cmd ?? '').trim()
  const m = /^(?:npm|pnpm|yarn|bun)\s+(?:install|i|add)\s+(.+)$/i.exec(t)
  if (!m) return []
  return m[1]
    .split(/\s+/)
    .filter(a => a && !a.startsWith('-'))   // オプションは名前ではない
    .slice(0, 20)
}

/** なぜ確認するのかを初心者向けに一言で説明する（旧 renderer/aiTools.ts から移した・B'-3d-3）。 */
export function confirmReason(cmd: string, opts?: { dependencies?: readonly string[] } & WritesOutsideOptions): string {
  if (isDangerousCommand(cmd)) return 'この操作はファイルやシステムを壊す可能性があります。'
  // 外へ書き込むコマンドは、`install` などの語で下の「取得して実行」と取り違えないよう先に言う。
  if (writesOutsideWorkingDir(cmd, opts)) return 'プロジェクトのフォルダの外に書き込みます。'
  // コードの直接実行は取得の判定より先（`node -e "require('./x')"` の require を取得と取り違えない・P-142）。
  // `eval`・osascript・base64 -d は取得の判定より後ろ（下の末尾）: `npm install eval-source-map` を取り違えない。
  if (INTERPRETER_INLINE_RE.test(cmd)) return 'コードを直接実行します。'
  if (FETCH_REASON_RE.test(cmd)) {
    // **何が入るのかを見せる**（2026-08-18 Ryosuke 指摘）
    const named = installTargetsFromCommand(cmd)
    const names = named.length > 0 ? named : (opts?.dependencies ?? [])
    const list = names.length > 0
      ? `（${names.slice(0, 5).join('、')}${names.length > 5 ? ` ほか${names.length - 5}件` : ''}）`
      : ''
    return `インターネットからプログラム${list}を取得して実行します。`
  }
  if (/\bcurl\b|\bwget\b|\bnc\b|\bssh\b|\bscp\b|\bsftp\b|\btelnet\b/i.test(cmd)) return '外部と通信します。'
  // 止めはしないが、一度は目に入れる（2026-08-20）。
  if (leavesWorkingDir(cmd)) return `作業フォルダ（${PUBLISH_DIR_LABEL}）の外を操作しようとしています。`
  if (INLINE_CODE_RE.test(cmd) || /-(c|e)\b|\bbase64\b/i.test(cmd)) return 'コードを直接実行します。'
  return 'システムやホームの設定を変更する可能性があります。'
}

// サーバがツール呼び出しに非対応のときの 400 エラー文言を判定する（実測前の楽観送信が外れたときの救済用）。
export function isToolUnsupportedError(message?: string): boolean {
  return /tool[-_ ]?call[-_ ]?parser|enable[-_ ]?auto[-_ ]?tool[-_ ]?choice|tool[-_ ]?choice|does not support tools|tools? .*not .*support/i.test(message ?? '')
}

/** 読める長さ（トークン）がこれ以下のモデルは、「長くなりすぎた」ではなく「モデルの読める量が足りない」と言う。 */
const SMALL_CONTEXT_LIMIT = 8192
/** チャットの失敗の文のうち、「もう一度」の言い方（共通の層 shared/failureText.ts の tail に渡す）。 */
const CHAT_RETRY = '再度送信してください'
/** formatChatError の用途。'compact' は【🗂 まとめる】・自動のまとめの失敗（文の「再度送信してください」だけを替える。判定は同じ）。 */
export type ChatErrorPurpose = 'chat' | 'compact'
/** 回線断の文を得るために共通の層へ渡す、openai SDK の回線断の文面（'Connection error.'）。 */
const OFFLINE_SAMPLE = 'Connection error.'

/** 通信そのものの失敗（回線断・時間切れ・安全な接続）を、チャットの言い方の1文にする。当たらなければ null。
 *  判定と文は共通の層（shared/failureText.ts）。接続テストの失敗文（main/ipc/sakura.ts）と同じ表を読む。
 *  チャットは送り直しても二重にはならないので、読み取りと同じ文（「操作が済んだかは…」とは言わない）にする。
 *  thrown は投げられた値そのもの。openai の APIConnectionError は message が 'Connection error.' だけで、
 *  証明書の失敗などの印（cause.code）は値の中にしか無いので、渡されたら文面より先にそれを見る。 */
function chatNetworkFailureText(message: string, thrown?: unknown, purpose: ChatErrorPurpose = 'chat'): string | null {
  // 【🗂 まとめる】・自動のまとめの失敗は、押したのが送信ではないので「再度送信」と言わず、共通の層の既定（再度お試しください）にする。
  const opts = purpose === 'compact' ? { readOnly: true } : { readOnly: true, tail: CHAT_RETRY }
  const source = thrown ?? message
  const failure = classifyFailure(source)
  // 「接続できなかった」と言うもの: 回線断・errno 名で見分けた切れ／時間切れ（つなぐ段の失敗）・共通の層が知らない回線断の文面
  // （node-fetch の 'request to … failed, reason: …'・'NetworkError when attempting to fetch resource.' など）。
  // 文面が 'aborted' や時間切れの語を含んでいても、同じ文に回線断の語（ECONNRESET・fetch failed など）があれば回線断（種類が決まった後ろの網）。
  const looksOffline = isConnectionFailureMessage(message)
  const connect =
    failure.kind === 'offline' ||
    ((failure.kind === 'interrupted' || failure.kind === 'timeout') && (failure.code !== undefined || looksOffline)) ||
    (failure.kind === 'unknown' && looksOffline)
  // 文は見本（'Connection error.'）から作り、詳細は本物の失敗から付ける（見本の文面を詳細に出さない）。
  if (connect) return withFailureDetail(failureText(OFFLINE_SAMPLE, { ...opts, detail: false }), source)
  // errno 名の無い時間切れ（SDK の 'Request timed out.'・AbortSignal.timeout の TimeoutError の文）と、安全な接続を確かめられなかった失敗。
  // 中断（⏹ や 'aborted' の文）は失敗として言わない（ここでは null）。
  if (failure.kind === 'timeout' || failure.kind === 'tls') return failureText(source, opts)
  return null
}

/** チャットのエラーを、原因に応じた分かりやすい日本語の案内文にする。
 *  認証エラー（401 等）はキーの再発行・確認へ誘導する。回線断・時間切れ・403・404・500 番台・Claude が正常に動かなかったときも、原因ごとの文にする。
 *  engine で頭脳を指定（'sakura'=さくらのAI Engine / 'claude'=Claude）し、認証エラー時の
 *  誘導先（どちらのキーを確認するか）を出し分ける（所見9: Claude経路のエラーに
 *  「さくらのAI Engineのキーを確認」と誤案内していた問題の修正）。
 *  thrown は catch で受けた値そのもの（あれば渡す）。message だけでは、openai の 'Connection error.' の奥にある
 *  証明書の失敗（cause.code）と回線断を見分けられない。 */
export function formatChatError(rawMessage: string, engine: 'sakura' | 'claude' = 'sakura', thrown?: unknown, purpose: ChatErrorPurpose = 'chat'): string {
  const compact = purpose === 'compact'
  // IPC の英語の頭と、main が載せた種類の印は、どの呼び出し元から来ても画面に出さない（最後の分岐は原文を出すため）
  const stripped = rawMessage ? stripRemoteHead(rawMessage) : rawMessage
  // main（Claude の events.ts）が付けた「詳細:」の最後の行は、判定にかけず、最後の行へそのまま運ぶ。
  // 詳細の区分名（billing_error・authentication_failed など）が下の語の判定に当たって、文が別の案内に変わるのを防ぐ。
  // 判定に使う message は詳細を除いた文。詳細の行は withDetail と最後の分岐が付け直す（二重に包まない）。
  const { text: message, detail: carriedDetail } = splitFailureDetail(stripped || '')
  // 状態番号は例外の status（IPC を越えるときは main が message に載せた印）からも読む。文面に番号が無い失敗（'Upstream error' など）も数える。
  const status = classifyFailure(thrown).status
  // 日本語の固定文に置き換える分岐は、原文（投げられた値、無ければ message）を詳細として最後の行に添える。
  const withDetail = (sentence: string) => carriedDetail ? joinFailureDetail(sentence, carriedDetail) : withFailureDetail(sentence, thrown ?? message)
  const m = `${message || ''}${status === undefined ? '' : ` ${status}`}`.toLowerCase()
  // 長さの超過の文。読める長さが読めた回は、状態番号の語より先に返す（文の中の長さが 401・429 と同じ数のことがある）。
  const context = readContextLimit(message || '')
  const tooLong = () => {
    if (compact) return withDetail('まとめる量が多すぎて、まとめを作れませんでした。別のモデルでお試しください。')
    // 読める長さが小さいモデルは、システムの指示や道具の定義だけで上限に近く、会話を消しても直らないことがあるので、
    // モデルの選び直しを案内する（長い会話で超えた回は、会話を消しても直る）。
    if (context && context.limit <= SMALL_CONTEXT_LIMIT) {
      return withDetail('選んだモデルは、一度に読める量が足りません。モデルを選び直して再度送信してください。')
    }
    return withDetail('会話が長くなりすぎました。🗑 で会話をクリアして、続きを頼んでください。')
  }
  if (context) return tooLong()
  // 認証エラー（401 等）。誘導先のキーを engine で出し分ける。
  if (/\b401\b|invalid token|unauthorized|authentication|invalid api key|invalid_api_key/.test(m)) {
    if (engine === 'claude') {
      return withDetail(
        'Claude のAPIキーが認証されませんでした（401）。認証情報で「Claude」のキーを確認し、「🔌 接続テスト」を押してください。' +
        '直らなければ、Claude Console（platform.claude.com）でキーを再発行して入れ直してください。'
      )
    }
    return withDetail(
      'APIキーが認証されませんでした（401）。認証情報で「さくらのAI Engine」のキーを確認し、「🔌 接続テスト」を押してください。' +
      '直らなければ、さくらのAI Engine でキーを再発行して入れ直してください。'
    )
  }
  // Claude の請求・クレジット不足（402 等）。キーは有効だが利用できない状態への案内。
  if (engine === 'claude' && /\b402\b|billing|credit balance|insufficient|payment|quota/.test(m)) {
    return withDetail(
      'Claude を利用できませんでした。Claude Console（platform.claude.com）でクレジット残高・請求設定を確認してください。'
    )
  }
  // 使えないモデル（さくらのAI Engine の 400 "This model is not available"）。403 など状態番号の分岐より前に見る。両経路共通。
  if (isModelUnavailableMessage(message) || isModelUnavailableMessage(carriedDetail)) {
    return withDetail(compact ? '選んだモデルは使えませんでした。モデルを選び直してください。' : '選んだモデルは使えませんでした。モデルを選び直して再度送信してください。')
  }
  // レート制限（429）。さくらのAI Engine だけ、月ごとの利用枠の確認へ誘導する。
  if (/\b429\b|rate limit|too many requests|overloaded/.test(m)) {
    if (compact) return withDetail('混み合っていて、まとめを作れませんでした。続くときは、さくらのコントロールパネルで月ごとの利用枠を確認してください。')
    return withDetail(engine === 'sakura'
      ? '混み合っています。少し待って再度送信し、続くときはさくらのコントロールパネルで月ごとの利用枠を確認してください。'
      : '混み合っています。少し待って、再度送信してください。')
  }
  // コンテキスト（会話）が長くなりすぎた場合。両経路共通。
  if (/context (length|window)|maximum context|too long|token limit|context_length|exceeds? .*token/.test(m)) return tooLong()
  // ここから下は原因ごとの文。どれも engine によらず同じ文（キーの案内は 401 と 403 だけ）。英語の原文・パス・製品名は画面に出さない。
  // 通信の失敗（回線断・時間切れ・安全な接続）を状態番号より先に見る（アドレス・ホスト名の数字〔例 'connect ETIMEDOUT 203.0.113.5:500'〕を状態番号と取り違えないため）。
  // 状態番号で始まる失敗は、本文に network などを含んでも通信の失敗に数えない（connectionFailure.ts・failureText.ts）。
  const network = chatNetworkFailureText(message || '', thrown, purpose)
  if (network) return network
  // 403（キーにその操作の権限が無い。403 はモデルに限らない）。
  if (/\b403\b|forbidden|permission_error/.test(m)) {
    return withDetail('APIキーにこの操作の権限がありません（403）。認証情報（🔑）でキーを確認するか、別のモデルを選んでください。')
  }
  // 404（選んでいるモデルが無い）。
  if (/\b404\b|model_not_found|not_found_error/.test(m)) {
    return withDetail(compact ? '選んだモデルが見つかりません（404）。モデルを選び直してください。' : '選んだモデルが見つかりません（404）。モデルを選び直して再度送信してください。')
  }
  // 500 番台（サービス側の一時的な問題）。
  if (/\b(500|502|503|504)\b|internal server error|bad gateway|service unavailable|gateway timeout/.test(m)) {
    return withDetail(compact ? 'AI のサービス側で一時的な問題が起きています。しばらく待って、再度お試しください。' : 'AI のサービス側で一時的な問題が起きています。しばらく待って、再度送信してください。')
  }
  // Claude が正常に動かなかった（Agent SDK の例外文）。実行ファイルが無い・起動できないときだけでなく、動いたあとで終わったとき
  // （process exited with code N のあとに stderr の末尾が付く）にも出るので、末尾の原因を上で先に見て、どれでもなければこの文にする。
  if (/claude code (native binary|executable|process)/.test(m)) {
    return withDetail('Claude が正常に動きませんでした。Koto を再起動して、再度送信してください。')
  }
  // 見分けられない英語の原文だけの失敗（main が区分名つきの詳細を添えたもの）は、原文を文にせず、一般の日本語の文にする（原文は詳細に残っている）。
  // Claude の経路だけ（さくらのAI Engine の失敗を「Claude の…」と言わない）。
  if (engine === 'claude' && carriedDetail && !/[ぁ-んァ-ヶ一-龠]/.test(message || '')) {
    return joinFailureDetail('Claude の処理が失敗しました。', carriedDetail)
  }
  // Koto 自身の日本語の文（Claude の失敗の表の文など）は、そのまま出す。「エラー: 」も案内の行も付けない（文に再試行の案内がすでにある）。
  if (/[ぁ-んァ-ヶ一-龠]/.test(message || '')) return joinFailureDetail(message, carriedDetail)
  // まとめの失敗: 見分けられない英語の原文は、一般の文にして原文を詳細へ（「エラー: 」も案内の行も付けない）。
  if (compact) return withDetail('まとめを作れませんでした。')
  const keyHint = engine === 'claude' ? 'Claude のAPIキー' : 'APIキーと利用上限'
  return joinFailureDetail(`エラー: ${message}\n\nうまくいかないときは: 再度送信するか、認証情報（🔑）で${keyHint}を確認してください。`, carriedDetail)
}

/**
 * ツール1件の呼び名。**ツールごとの言葉はここ1か所だけ**（掟10）。
 *
 * ── なぜ表にしたか（2026-09-23 実機・Ryosuke）────────────────────────────
 * 実行中の見出し（`toolStatusLabel`）は「いま何をしているか」しか言えない形だった。
 * ところが chatTurn.ts は、**実行できなかった操作**も画面に出す必要がある
 * （実機で「⚠️ 実行できなかった操作があります。」が3回出たが、**何が失敗したのかは
 * 利用者に分からなかった**）。実行中と終わった後で言葉を作り直すと、2か所で
 * 別々のツール名を並べることになるので、同じ表から両方を作る。
 */
type ToolPhrase = {
  /** 実行中の言い方（「…しています」）。見出しに使う。 */
  doing: string
  /** 何の操作だったか（名詞）。実行できなかったときに使う。 */
  noun: string
  /** 見出しの末尾に足す詳細。無いツールもある（`list_files`）。 */
  detail?: (args: any) => string
  /** 「どれに対して」の中身だけ（かぎ括弧などを付けない生の値）。 */
  target?: (args: any) => string
}

const TOOL_PHRASES = new Map<string, ToolPhrase>([
  ['fetch_url', { doing: 'ページを取得しています', noun: 'ページの取得', detail: a => `${a.url ?? ''}`, target: a => `${a.url ?? ''}` }],
  ['search_web', { doing: 'Webを検索しています', noun: 'Webの検索', detail: a => `「${a.query ?? ''}」`, target: a => `${a.query ?? ''}` }],
  ['read_file', { doing: 'ファイルを読んでいます', noun: 'ファイルの読み取り', detail: a => `${a.path ?? ''}`, target: a => `${a.path ?? ''}` }],
  ['write_file', { doing: 'ファイルを保存しています', noun: 'ファイルの保存', detail: a => `${a.path ?? ''}`, target: a => `${a.path ?? ''}` }],
  ['edit_file', { doing: 'ファイルを編集しています', noun: 'ファイルの編集', detail: a => `${a.path ?? ''}`, target: a => `${a.path ?? ''}` }],
  ['list_files', { doing: 'ファイル一覧を確認しています', noun: 'ファイル一覧の確認' }],
  ['run_command', { doing: 'コマンドを実行しています', noun: 'コマンドの実行', detail: a => `${a.command ?? ''}`, target: a => `${a.command ?? ''}` }],
  ['open_preview', { doing: 'プレビューを開いています', noun: 'プレビューを開く操作', detail: a => `${a.path ?? 'index.html'}`, target: a => `${a.path ?? 'index.html'}` }],
  ['search_docs', { doing: '資料を検索しています', noun: '資料の検索', detail: a => `「${a.query ?? ''}」`, target: a => `${a.query ?? ''}` }],
  ['search_in_files', { doing: '内容を検索しています', noun: '内容の検索', detail: a => `「${a.query ?? ''}」`, target: a => `${a.query ?? ''}` }],
])

/**
 * 「実際にやったこと」（書き込み・実行）の実況の頭。会話のまとめ（historyCompact.ts の workLines）が、この文で行を見分ける。
 * 実況の文（下の toolStatusLabel と、同じ文を使う claudeToolLabel）を変えたら、ここも同じ表から変わる。
 */
export const WORK_LABEL_HEADS: readonly string[] =
  ['write_file', 'edit_file', 'run_command'].map(name => `${TOOL_PHRASES.get(name)!.doing}…`)

/** ツール実行中にUIへ表示する短い説明文 */
export function toolStatusLabel(name: string, argsJson: string): string {
  try {
    const args = JSON.parse(argsJson || '{}')
    const p = TOOL_PHRASES.get(name)
    if (p) return `${p.doing}…${p.detail ? ` ${p.detail(args)}` : ''}`
  } catch { /* 引数が壊れていてもラベルは出す */ }
  // W-101: 表に無い道具（例: create_directory）を AI が呼ぶと、英語の内部名がそのまま出ていた。
  // Claude 側（claudeMode.ts の claudeToolLabel 既定枝）と同じ「🔧 作業しています…」に揃える。
  return '作業しています…'
}

/** 操作の対象（ファイル名・コマンド等）をこの長さで切る。長いコマンドで画面が流れないように。 */
export const TOOL_TARGET_MAX = 40

/**
 * 「何の操作だったか」の1行（例: `ファイルの保存（server.js）`）。
 *
 * 実行できなかった操作を利用者に伝えるために使う。見出し（`toolStatusLabel`）と
 * **同じ表・同じ絵文字**から作るので、成功した行と並べても読み方が変わらない。
 * 対象が長いときは途中で切る（切ったことが分かるよう「…」を付ける）。
 */
export function toolActionName(name: string, argsJson: string): string {
  const p = TOOL_PHRASES.get(name)
  // 表に無いツール名は**英語の内部名を出さない**（2026-09-23 検分）。
  // AI が存在しないツール名を呼ぶと toolExecCore が「未対応のツールです」を返し、
  // その行がここを通って「⚠️ 実行できなかった操作… ・🔧 create_directory」と出ていた。
  // 仕様は「利用者向けの日本語。内部用語を書かないこと」。claudeMode.ts の
  // 『🔧 作業しています…』と同じ考えで、日本語の汎用文言へ丸める。
  if (!p) return 'その他の操作'
  let target = ''
  try {
    const args = JSON.parse(argsJson || '{}')
    target = p.target ? String(p.target(args) ?? '').trim() : ''
  } catch { /* 引数が壊れていても、何の操作かは伝える */ }
  if (target.length > TOOL_TARGET_MAX) target = target.slice(0, TOOL_TARGET_MAX) + '…'
  return target ? `${p.noun}（${target}）` : p.noun
}

/** 実行できなかった操作を画面に並べる上限。これを超えたぶんは件数だけ伝える。 */
export const UNEXECUTED_LIST_MAX = 5

/**
 * 実行できなかった操作を知らせる文（純関数）。
 *
 * ── なぜ名前まで出すか（2026-09-23 実機・Ryosuke）──────────────────────
 * 以前は「⚠️ 実行できなかった操作があります。」の1行だけだった。実機の画面で3回出たが、
 * **どの操作が失敗したのか利用者には分からず**、何を直せばよいかも分からなかった。
 * 成功した操作の見出しと同じ枠に並ぶので、対照して読めるようにする。
 *
 * エラーの生の文字列（`EACCES: permission denied` など）は出さない。
 * 利用者が読むのは「何ができなかったか」であって、英語の内部メッセージではない。
 *
 * @param actions `toolActionName` が作った行（失敗した順）
 */
export function unexecutedToolsNote(actions: readonly string[]): string {
  const list = (actions ?? []).map(a => String(a ?? '').trim()).filter(Boolean)
  if (!list.length) return '実行できなかった操作があります。' // 名前が分からないときも黙らない
  const shown = list.slice(0, UNEXECUTED_LIST_MAX)
  const rest = list.length - shown.length
  return [
    `実行できなかった操作があります（${list.length}件）。`,
    ...shown.map(a => `　・${a}`),
    ...(rest > 0 ? [`　・ほか ${rest}件は省略しました。`] : []),
  ].join('\n')
}

// 推論(CoT)を回答へフォールバック表示する際、暴走（同じ段落の無限反復）や過長を抑えて要約する。
export function condenseReasoning(text: string): string {
  const raw = (text ?? '').trim()
  if (!raw) return raw
  const paras = raw.split(/\n+/).map(s => s.trim()).filter(Boolean)
  const seen = new Set<string>()
  const out: string[] = []
  let looped = false
  for (const p of paras) {
    if (p.length > 20 && seen.has(p)) { looped = true; break } // 反復検出→打ち切り
    seen.add(p)
    out.push(p)
  }
  let result = out.join('\n')
  const CAP = 1500
  let capped = false
  if (result.length > CAP) { result = result.slice(0, CAP).trim() + '…'; capped = true }
  if (looped || capped) {
    result = '（モデルが思考過程だけを返したため、要約を表示します）\n\n' + result
  }
  return result
}

/**
 * isToolArgsComplete — ツール呼び出しの引数（JSON文字列）が「途中で切れていない」完全なJSONか。
 * 推論型モデル（Kimi 等）が write_file の引数として大きなファイル内容を吐く途中で出力トークン上限に
 * 達すると、引数JSONが未終端（例: `{"path":"a.css","content":"...` の閉じ引用符欠落）になる。
 * この壊れた tool_calls をそのままサーバーへ送り返すと「400 Unterminated string」で失敗するため、
 * 実行・送り返しの前にこれで検証して安全に中断する（2026-07-14 ユーザー報告・Kimi K2.6 で発生）。
 */
export function isToolArgsComplete(args: string | undefined | null): boolean {
  if (typeof args !== 'string') return false
  const s = args.trim()
  if (s === '') return true // 引数を取らないツール（空文字）は正常扱い
  try { JSON.parse(s); return true } catch { return false }
}

// 一部のモデル（Kimi-K2 等）は、ツールを渡していなくても独自の特殊トークン形式で
// 「ツール呼び出し」を本文テキストとして出力する。IDE はこれをツールとして実行できず、
// 生のマークアップ（<|tool_calls_section_begin|> 等）が表示され、モデルは結果待ちで
// 止まったように見える。これを検出・除去・自己修復するためのヘルパー。
const TOOL_MARKUP_RE = /<\|tool_call|<\|tool_outputs?_section/i

/** 本文に「テキスト形式のツール呼び出し」マークアップが含まれるか。 */
export function hasTextToolMarkup(text?: string): boolean {
  return TOOL_MARKUP_RE.test(text ?? '')
}

/** ファイルを書き換えるツール（これが走っていなければ、中身は変わっていない）。 */
export const WRITING_TOOLS = ['write_file', 'edit_file'] as const

/**
 * その返事は「ファイルを変えた」と言っているか（純関数）。
 *
 * ── なぜ要るか（2026-08-19 実機・Ryosuke 報告）──────────────────────────
 * AI が「✅ 反映しました／プレースホルダーを差し替え」と答えたのに、
 * **ファイルは変わっていなかった**。会話には「📄 ファイルを読んでいます」しか
 * 出ておらず、**書き込みは1度も走っていなかった**。
 *
 * つまり原因は「ツールを扱えない」ではない（読み取りは正しく実行できている）。
 * **やっていないことを、やったと書いた**だけである。原因が何であれ、
 * 「言っていること」と「実際に起きたこと」の食い違いは、ここで捕まえられる。
 */
export function claimsFileChange(text: string | null | undefined): boolean {
  const t = String(text ?? '')
  // 「〜しました」「〜済み」のような**完了**の言い方だけを見る。
  // 「変更しますか？」「差し替えましょうか」は、まだやっていないので対象外。
  //
  // ── 文ごとに見て、過去の作業への言及は除外する（2026-08-30 実機・v0.4.5）────────
  // 「lsを実行して」への返答が「text.txt は先ほど更新した内容が保存されています」の
  // ような**過去のターンの話**を含むだけで真になり、誤検知の確認往復が毎ターン走った
  // （Kimi 系は直前の作業に触れる癖がある）。「先ほど」「前のターンで」等を含む文は、
  // このターンの完了報告ではないので数えない。
  // ⚠️ トレードオフ: 「すでにあるファイルを更新しました」のような本物の報告も
  // 除外されうる（偽陰性）。守りの主目的は「露骨な嘘の完了報告」であり、そちらは
  // ふつう過去参照を伴わないため、うるささ（毎ターンの誤検知）の解消を優先した。
  const PAST_REF = /先ほど|さっき|前のターン|以前|すでに|既に|過去に/
  const DONE = /(反映|差し替え|置き換え|書き換え|変更|修正|更新|保存|追加|作成)(を)?(し|いたし)(まし|た)/
  const DONE2 = /(に|へ)(差し替え|置き換え)ました/
  return t.split(/[。\n]/).some(s => (DONE.test(s) || DONE2.test(s)) && !PAST_REF.test(s))
}

/**
 * 「変えたと言っているのに、書き込みが1度も走っていない」ときの注意書き（純関数）。
 *
 * **黙って成功に見せない。** 直し方（やり直す・モデルを変える）まで書く。
 *
 * @param currentModel いまは文に使わない（モデル名を出さず「別のモデル」と言うため。呼び出し側の互換のために残す）。
 */
export function unexecutedChangeWarning(claims: boolean, wrote: boolean, currentModel?: string): string | null {
  if (!claims || wrote) return null
  // ── 矛盾に見えないように書く（2026-08-19 実機・Ryosuke 報告）──────────
  // AI が「✏️ style.css を保存しました」と書いた直後に「変更されていません」と
  // 出るため、**どちらが本当か分からない**という見え方になっていた。
  // Koto が確かめた事実である、と分かる書き方にする。
  // W-48: 強調したい文（実際には書き込みが行われていません）を「**」で囲んでいたが、
  // 吹き出しはマークダウンを解釈しないため記号がそのまま出ていた。「**」は外し、
  // 「保存しました」で既に使っている「」を重ねる代わりに、行を分けて強調する。
  // 2026-10-14 実機（0.6.21-rc.2）: AI が書いたのは「作成しました」なのに「保存しました」と引用していた。
  // AI の言葉を決め打ちで引用しない。文の途中の改行もやめた（掟5: 画面の文は短く）。
  return 'AI は変更したと書いていますが、ファイルは変わっていません。再度「実際に変更して」と伝えるか、別のモデルに切り替えてください。'
}

/**
 * 「やったように書かれているが、実際には何も実行されていない」ときの注意書き（純関数）。
 *
 * ── なぜ要るか（2026-08-19 実機・Ryosuke 報告）──────────────────────────
 * 画像を添付したターンで、AI は「✅ 画像を反映しました。プレースホルダーを
 * 差し替えました」と答えたのに、**ファイルは何も変わっていなかった**。
 *
 * このモデル（Kimi 系）は構造化のツール呼び出しができず、本文に特殊トークンで
 * 「ツールを呼んだつもり」の文字を吐く。Koto はそれを取り除いて読める文だけを
 * 見せるので、**見た目は成功の報告そのもの**になる。いちばん困る形である。
 *
 * @param sawMarkup 本文にテキスト形式のツール呼び出しがあったか
 * @param usedTools このターンで実際にツールを実行したか
 * @param currentModel いまは文に使わない（unexecutedChangeWarning と同じ）。
 */
export function unexecutedToolWarning(sawMarkup: boolean, usedTools: boolean, currentModel?: string): string | null {
  if (!sawMarkup || usedTools) return null
  // W-48: 強調したい文（上の説明どおりには変わっていません。）を「**」で囲んでいたが、
  // 吹き出しはマークダウンを解釈しないため記号がそのまま出ていた。「**」を外し、行を分ける。
  return 'このモデルはファイルを書き換えられませんでした。説明どおりには変わっていません。別のモデルに切り替えてください。'
}

/**
 * 直前の返事と**同一の案内段落**（「【試す】で確認してみてください」等の定型文）を取り除く（純関数）。
 *
 * ── なぜ（2026-08-30 実機・Ryosuke 指摘）──────────────────────────────
 * システムプロンプトは初心者向けに「作業がひと区切りしたら次にやることを案内」と指示している。
 * 「同じ案内を連続で繰り返さない」という指示も足したが、モデル（Kimi K2.7）は**無視して**
 * 毎ターン一字一句同じ定型文を付けてきた。プロンプトで従わせるのは諦め、Koto 側で機械的に
 * 抑止する（stripToolMarkup と同じ発想: モデル任せにせず、判定はコードで）。
 *
 * 消すのは「(1)案内の形をした段落（GUIDANCE_RE）で、かつ (2)直前のアシスタントの返事に
 * **同じ段落がそのまま**在るもの」だけ。新しい内容の案内（初出）は残る。
 * 全段落が消える場合は元のまま返す（空の返事にしない）。
 */
// 「画面上部の【試す】」「画面上部の【公開】」（いまの呼び方）と、古い版の返事に残る「画面上部の【② 試す】」
// 「画面上部の【③ 公開】」（丸数字つき・2026-10-07 に廃止）の両方を案内として扱う。
// 古い版の返事（会話履歴）と同じ段落を繰り返したときも抑止できるよう、丸数字の形は残す。
const GUIDANCE_RE = /画面上部の【(?:[②③]|試す】|公開】)|次にやることを1つ案内します/
export function stripRepeatedGuidance(content: string, prevAssistant: string | null | undefined): string {
  if (!content || !prevAssistant) return content
  const prevParas = new Set(prevAssistant.split(/\n{2,}/).map(p => p.trim()).filter(Boolean))
  const paras = content.split(/\n{2,}/)
  const kept = paras.filter(p => {
    const t = p.trim()
    return !(GUIDANCE_RE.test(t) && prevParas.has(t))
  })
  if (kept.length === paras.length) return content // 何も消さないなら原文をそのまま（空行の形も保つ）
  const next = kept.join('\n\n').trim()
  return next === '' ? content : next
}

/** モデルが本文に吐いたツール呼び出しの特殊トークン／マークアップを除去し、人が読める本文だけにする。 */
export function stripToolMarkup(text: string): string {
  if (!text) return text
  let out = text
  // 完結したツールコール／ツール出力セクションを丸ごと除去
  out = out.replace(/<\|tool_calls?_section_begin\|>[\s\S]*?<\|tool_calls?_section_end\|>/gi, '')
  out = out.replace(/<\|tool_outputs?_section_begin\|>[\s\S]*?<\|tool_outputs?_section_end\|>/gi, '')
  // 未終端（モデルが途中で止まった）→ セクション開始以降を末尾まで除去
  out = out.replace(/<\|tool_(calls?_section|call)_begin\|>[\s\S]*$/gi, '')
  // 残った特殊トークン（<|...|>）を除去
  out = out.replace(/<\|[^|>]*\|>/g, '')
  // 孤立した functions.name:N（直後に引数JSONが続くことがある）を除去
  out = out.replace(/functions\.[A-Za-z0-9_]+:\d+\s*(\{[\s\S]*?\})?/g, '')
  // 余分な空白・空行を畳む
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 📚 資料トグル（ChatPanel.tsx の toggleRag）が、押されたときに何をすべきかを決める（純関数・W-44）。
 *
 * ⚠️ 保存済みの設定（storedEnabled）から先に「オン→オフ」の next を決めてはいけない。
 * さくらのAI Engine のキーが無いと、画面に出る状態（ragEnabled）は常に false（オフ）になる
 * （ChatPanel.tsx: `!!ragSettings?.enabled && !!apiKey`）。そのため、キーが無いまま一度でも
 * enabled:true が保存されたことがある人（このバグ自体が起こしうる状態）は storedEnabled===true
 * のままであり、storedEnabled から先に next（=!storedEnabled）を決めると next=false になって
 * しまう。next=false のときは「キーが無い」の案内を出さずに false を上書き保存するだけになり、
 * 表示は変わらないまま＝「押しても何も起きない」に戻る（検分の指摘8・2026-09-27）。
 * **画面に見えている状態は、キーが無い限り常にオフ**なので、押した人の意図は常に
 * 「オンにしたい」である。保存状態を見る前に、まずキーの有無だけで判定する。
 */
export type RagToggleDecision =
  | { kind: 'needsKey' }
  | { kind: 'toggle'; next: boolean }

export function decideRagToggleAction(hasApiKey: boolean, storedEnabled: boolean): RagToggleDecision {
  if (!hasApiKey) return { kind: 'needsKey' }
  return { kind: 'toggle', next: !storedEnabled }
}

// Web検索は IDE 主導（autoSearchBlock）で結果を注入する方式に変更したため、モデル非依存で機能する。
// ここではキーの有無だけをモデルに伝える（捏造防止）。
export function searchStatusContext(hasSearchKey: boolean): string {
  return hasSearchKey
    ? '\n【Web検索】検索が必要そうな質問では、IDEが自動でWeb検索を行い「検索結果」をこのプロンプトに添付します（どのモデルでも機能します）。検索結果が添付されていればそれを根拠に回答すること。添付が無い事実や最新情報を推測で創作せず、「検索しました」と偽らないこと。\n'
    : '\n【Web検索】現在Web検索は利用できません（検索用APIキーが未登録）。最新情報やWeb上の事実を推測で創作したり「検索しました」と偽ったりせず、「Web検索は未設定です。認証情報（⇧⌘,）の『Web検索』で Tavily または Brave の無料APIキーを登録すると、どのモデルでも検索できます」と案内すること。\n'
}
