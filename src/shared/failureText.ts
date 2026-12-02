// 失敗の判定と、画面に出す日本語の文（純関数のみ・electron 非依存）。
// 回線断・時間切れ・安全な接続・フォルダの権限や空きを、投げられた値から見分けて、利用者向けの1文にする。
// 回線断の errno 表と状態番号の見分けは shared/connectionFailure.ts が唯一の定義で、ここはそれを読む。
//
// 判定の順序は固定（tests/failureText.test.ts が固める）:
//  1. IPC の頭（「Error invoking remote method '…': Error: 」）を落とす
//  2. status が数値なら（HTTP の応答が返った失敗）回線断・時間切れに数えない
//  3. 構造の印（code・cause.code・cause.cause.code・cause.errors[0].code・name・構成子名）
//  4. 文面（日本語を含む文は判定にかけない。英語の定型だけを見る）
//  5. どれにも当たらなければ原文のまま
// 時間切れは中断（abort）より先に見る。'The operation was aborted due to timeout' は中断の文面を含む。
import {
  errorCodesOf, isJudgeableMessage, connectionHitOfCode, hitOfCliMessage,
} from './connectionFailure'
import { joinFailureDetail, splitFailureDetail } from './failureDetail'
import { maskSecretShapes } from './secretShapes'
import { maskHomePath } from './homePath'

export type FailureKind = 'offline' | 'tls' | 'interrupted' | 'timeout' | 'fs-denied' | 'fs-full' | 'fs-missing' | 'unknown'
/** 要求が相手に出たか。'no' と言い切れるのは、名前が引けない・つながらない失敗だけ。 */
export type FailureSent = 'no' | 'maybe'

export interface FailureInfo {
  kind: FailureKind
  sent: FailureSent
  code?: string
  status?: number
  /** フォルダ・ファイルの失敗で、例外か文面から読めたパス。 */
  path?: string
  /** IPC の頭を落とした原文。 */
  original: string
}

export interface FailureTextOptions {
  /** 接続テスト・一覧などの読み取り。省略時は書き込み側の慎重な文（操作が済んだかは分からない）。 */
  readOnly?: boolean
  /** 再試行を促す言い方（既定は「再度お試しください」。チャットは「もう一度送信してください」）。 */
  tail?: string
  /** 書き込みの途中で切れたとき、状態を確かめる場所（例: ファイル一覧）。無ければ「この画面を開き直して」と言う。 */
  checkAt?: string
  /** 作る操作で「まだ作られていない」と言える回に、文の後ろへ添える事実（例: 保存場所は作られていません）。 */
  notMade?: string
  /** true: 失敗の種類によらず、この操作ではまだ書き込みの要求を1本も出していない（書き込みより前の、読むだけの段で失敗した）。
   *  つなぐ前の時間切れ（UND_ERR_CONNECT_TIMEOUT）の書き込みで「済んだか」の断りを外せるのは、この回だけ。notMade と組で使う。 */
  requestNotSent?: boolean
  /** true: この操作は、失敗した要求より前の段ですでに書き込んだ（例: 保存場所を作ったあとの一覧の確かめ）。
   *  失敗した1本が届いていなくても「まだ済んでいない」とは言えないので、つながらなかった失敗（ENOTFOUND など）でも「済んだかは確かめられていません」と言う（notMade は添えない）。
   *  つなぐ前の時間切れは、requestNotSent を渡さない回は priorWrite が無くても断りを残す（requestNotSent と priorWrite が両方あれば priorWrite が勝つ）。 */
  priorWrite?: boolean
  /** false: 詳細の行を付けない。呼び出し元が自分で詳細を運ぶとき（既定は true）。 */
  detail?: boolean
}

/** 詳細の最大の長さ（これを超えたら切って … を付ける）。 */
export const FAILURE_DETAIL_MAX = 240

const REMOTE_HEAD = /^Error invoking remote method '[^']*':\s*(?:[A-Za-z]*Error:\s*)?/

/** 失敗の値から message を読む（Error でない値も壊れない）。 */
function rawMessageOf(e: unknown): string {
  return (e && typeof e === 'object' && 'message' in e) ? String((e as { message?: unknown }).message) : String(e)
}

// main が IPC の失敗の message の頭に付ける「種類の印」。IPC を越えると例外は message だけの Error になり、
// 構造の印（code・cause・status）が消えるので、main で判定した結果をここに載せて renderer で読み戻す。
// 印の作りと読みはこのファイルの1か所だけ（messageForIpc が作り、classifyFailure が読み、stripRemoteHead が落とす）。
const CARRIED = /^⟦koto-failure ([^⟧]*)⟧/
const FAILURE_KINDS: readonly FailureKind[] = ['offline', 'tls', 'interrupted', 'timeout', 'fs-denied', 'fs-full', 'fs-missing', 'unknown']

/** IPC の頭だけを落とした message（印は残す）。 */
function withoutRemoteHead(e: unknown): string {
  return rawMessageOf(e).replace(REMOTE_HEAD, '')
}

/** ipcRenderer.invoke が失敗を包む英語の頭（「Error invoking remote method '…': Error: 」。TypeError: など別の型名も）と、
 *  main が付けた種類の印（messageForIpc）を落とす。頭も印も無い・形が違うときはそのまま返す。
 *  Error でない値（文字列・undefined など）を渡しても壊れない。 */
export function stripRemoteHead(e: unknown): string {
  return withoutRemoteHead(e).replace(CARRIED, '')
}

/** e.cause・e.cause.cause・e.cause.errors[0] の message（文字列で空でないもの）。 */
function causeMessagesOf(e: unknown): string[] {
  const err = (e && typeof e === 'object' ? e : {}) as { cause?: unknown }
  const c1 = err.cause as { message?: unknown; cause?: unknown; errors?: unknown } | null | undefined
  const c2 = (c1 && typeof c1 === 'object' ? c1.cause : undefined) as { message?: unknown } | null | undefined
  const errs = c1 && typeof c1 === 'object' && Array.isArray(c1.errors) ? c1.errors : []
  const c3 = errs[0] as { message?: unknown } | null | undefined
  return [c1, c2, c3]
    .map(c => (c && typeof c === 'object' ? (c as { message?: unknown }).message : undefined))
    .filter((m): m is string => typeof m === 'string' && m.trim() !== '')
}

/** 原文に、まだ含まれていない原因の message を ` / ` でつなぐ。 */
function appendCauseMessages(base: string, e: unknown): string {
  let out = base
  for (const m of causeMessagesOf(e)) {
    if (!out.includes(m)) out = out ? `${out} / ${m}` : m
  }
  return out
}

/** main で投げ直す失敗の message。判定の結果（種類・要求が出たか・errno 名・状態番号）を頭に載せ、原文はそのまま続ける。
 *  載せるものが無い失敗（見分けられず状態番号も無い）は原文だけ。renderer の classifyFailure が印を読み戻す。 */
export function messageForIpc(e: unknown): string {
  const info = classifyFailure(e)
  if (info.kind === 'unknown' && info.status === undefined) return info.original
  // IPC を越えると cause が消える（ホスト名などが残らない）ので、種類を言い換える回だけ原因の連なりを原文に足す
  const original = info.kind === 'unknown' ? info.original : appendCauseMessages(info.original, e)
  const fields = [`kind=${info.kind}`, `sent=${info.sent}`]
  if (info.code && /^[A-Za-z0-9_:]+$/.test(info.code)) fields.push(`code=${info.code}`)
  if (info.status !== undefined) fields.push(`status=${info.status}`)
  return `⟦koto-failure ${fields.join(' ')}⟧${original}`
}

/** 印を読み戻す。形が違う・知らない種類なら null。 */
function carriedOf(e: unknown): Omit<FailureInfo, 'original' | 'path'> | null {
  const m = CARRIED.exec(withoutRemoteHead(e))
  if (!m) return null
  const f = Object.fromEntries(m[1].split(' ').map(kv => kv.split('=') as [string, string]))
  if (!FAILURE_KINDS.includes(f.kind as FailureKind)) return null
  const info: Omit<FailureInfo, 'original' | 'path'> = { kind: f.kind as FailureKind, sent: f.sent === 'no' ? 'no' : 'maybe' }
  if (f.code) info.code = f.code
  if (/^\d+$/.test(f.status ?? '')) info.status = Number(f.status)
  return info
}

const FS_DENIED_CODES = ['EACCES', 'EPERM', 'EROFS']
const FS_FULL_CODES = ['ENOSPC', 'EDQUOT']
const FS_MISSING_CODES = ['ENOENT', 'ENOTDIR']

type Hit = Pick<FailureInfo, 'kind' | 'sent'>

function hitOfCode(code: string): Hit | null {
  const conn = connectionHitOfCode(code)
  if (conn) return conn
  if (FS_DENIED_CODES.includes(code)) return { kind: 'fs-denied', sent: 'no' }
  if (FS_FULL_CODES.includes(code)) return { kind: 'fs-full', sent: 'maybe' }
  if (FS_MISSING_CODES.includes(code)) return { kind: 'fs-missing', sent: 'no' }
  return null
}

/** Electron の通信の失敗（net::ERR_*）。要求が出ていないと言えるのは、回線が無い・名前が引けないの2つだけ。 */
function hitOfNetError(name: string): Hit {
  if (name === 'INTERNET_DISCONNECTED' || name === 'NAME_NOT_RESOLVED') return { kind: 'offline', sent: 'no' }
  if (/^(?:CERT_|SSL_|TLS_)/.test(name)) return { kind: 'tls', sent: 'maybe' }
  if (/TIMED_OUT$/.test(name)) return { kind: 'timeout', sent: 'maybe' }
  if (/^(?:CONNECTION_(?:RESET|CLOSED|ABORTED)|NETWORK_CHANGED|EMPTY_RESPONSE|ABORTED)$/.test(name)) return { kind: 'interrupted', sent: 'maybe' }
  return { kind: 'offline', sent: 'maybe' }
}

// 'connect ECONNREFUSED 127.0.0.1:443'・'getaddrinfo ENOTFOUND host'・'EACCES: permission denied, open …' の errno 名
const ERRNO_HEAD = /^(?:(?:connect|getaddrinfo|read|write)\s+)?(E[A-Z][A-Z0-9_]*)\b/

/** 構造の印（例外の値そのもの）から見分ける。 */
function hitOfStructure(e: unknown): (Hit & { code?: string }) | null {
  for (const code of errorCodesOf(e)) {
    const hit = hitOfCode(code)
    if (hit) return { ...hit, code }
  }
  const err = (e && typeof e === 'object' ? e : {}) as { name?: unknown; constructor?: { name?: unknown } }
  const ctor = err.constructor?.name
  if (err.name === 'TimeoutError' || ctor === 'APIConnectionTimeoutError') return { kind: 'timeout', sent: 'maybe' }
  if (err.name === 'AbortError') return { kind: 'interrupted', sent: 'maybe' }
  if (ctor === 'APIConnectionError') return { kind: 'offline', sent: 'maybe' }
  return null
}

/** 文面から見分ける。英語の定型だけを見る（日本語を含む文・状態番号で始まる文は見ない。見ない文の決まりは connectionFailure.ts の isJudgeableMessage の1か所）。 */
function hitOfMessage(message: string): (Hit & { code?: string }) | null {
  if (!isJudgeableMessage(message)) return null
  const net = /\bnet::ERR_([A-Z0-9_]+)/.exec(message)
  if (net) return { ...hitOfNetError(net[1]), code: `net::ERR_${net[1]}` }
  const errno = ERRNO_HEAD.exec(message.trim())
  if (errno) {
    const hit = hitOfCode(errno[1])
    if (hit) return { ...hit, code: errno[1] }
  }
  // 時間切れは中断より先。'The operation was aborted due to timeout' は中断の語を含む。
  if (/^request timed out\.?$/i.test(message.trim()) || /aborted due to timeout/i.test(message)) return { kind: 'timeout', sent: 'maybe' }
  if (/\baborted\b/i.test(message)) return { kind: 'interrupted', sent: 'maybe' }
  if (/\bfetch failed\b|\bconnection error\b/i.test(message)) return { kind: 'offline', sent: 'maybe' }
  // 英語の CLI（crane・docker・Claude の CLI・npm）の文。型の定義は connectionFailure.ts
  return hitOfCliMessage(message, hitOfCode)
}

/** 2つのパス「'<src>' -> '<dest>'」を取る操作。これ以外の操作の引用は、丸ごと1つのパス。 */
const TWO_PATH_SYSCALLS = new Set(['rename', 'link', 'symlink', 'copyfile'])

/** 例外の文面のパス。Node の fs の失敗の形だけを読む（形に合わなければ、誤ったパスを言うより言わない）。
 *  errno 名で始まる文の、1つ: 「<syscall> '<path>'」が文末にある（閉じる ' は文末の最後の1つ。パスの中の ' は逃がされずに出るので、Kids' Photos も Taro's も欠けない）。
 *  2つ（rename など）: 「<syscall> '<src>' -> '<dest>'」。元のパス（src）を返す。
 *  操作名（syscall）を見て分ける: 2つのパスを取る操作（rename・link・symlink・copyfile）だけ ' -> ' で割り、区切りが1つだけのときに元のパスを返す。
 *  それ以外の操作（open・mkdir など）は、引用の中身を丸ごと1つのパスとして返す（名前に ' -> ' を含んでもよい）。
 *  操作名が読めない・errno の形でない・空・区切りの ' -> ' がパスの中にもあって分け方が決まらないときは undefined。 */
function pathOfMessage(message: string): string | undefined {
  const m = /^(?:\w*Error:\s*)?E[A-Z0-9_]+:\s[^']*?,\s(\w+)\s'(.*)'\s*$/.exec(message)
  if (!m) return undefined
  const syscall = m[1]
  const tail = m[2]
  if (tail === '') return undefined
  // 1つのパスを取る操作（open・mkdir など）は、引用の中身が丸ごと1つのパス（名前に「' -> '」を含んでもよい）
  if (!TWO_PATH_SYSCALLS.has(syscall)) return tail
  const parts = tail.split("' -> '")
  if (parts.length === 1) return tail
  // 2つのパス。区切りが1つだけのときだけ決められる（パスの中に ' -> ' が混ざると分け方が複数ある）
  return parts.length === 2 && parts[0] !== '' && parts[1] !== '' ? parts[0] : undefined
}

/** 投げられた値から、失敗の種類・要求が出たか・パスを読む。 */
export function classifyFailure(e: unknown): FailureInfo {
  const original = stripRemoteHead(e)
  const err = (e && typeof e === 'object' ? e : {}) as { status?: unknown; path?: unknown }
  const status = typeof err.status === 'number' ? err.status : undefined
  // HTTP の応答が返った失敗は、回線断・時間切れに数えない
  if (status !== undefined) return { kind: 'unknown', sent: 'maybe', status, original }
  // main で判定して IPC に載せた印があれば、それが判定（IPC を越えた値は構造の印を失っている）
  const carried = carriedOf(e)
  if (carried?.status !== undefined) return { ...carried, original }
  const hit = carried ?? hitOfStructure(e) ?? hitOfMessage(original)
  if (!hit) return { kind: 'unknown', sent: 'maybe', original }
  const info: FailureInfo = { kind: hit.kind, sent: hit.sent, original }
  if (hit.code) info.code = hit.code
  if (hit.kind.startsWith('fs-')) {
    const path = typeof err.path === 'string' && err.path !== '' ? err.path : pathOfMessage(original)
    if (path) info.path = path
  }
  return info
}

const RETRY = '再度お試しください'

/** 書き込みの途中で切れた（または切れたかもしれない）ときの文。「もう一度」とは言わない（二重に作る・二重に課金されるおそれがある）。 */
function interruptedWriteText(checkAt: string | undefined): string {
  return `通信が途中で切れました。${unconfirmedWriteTail(checkAt)}`
}

/** 書き込みで、済んだかを確かめられないときの断り（文の後半）。 */
function unconfirmedWriteTail(checkAt: string | undefined): string {
  const where = checkAt?.trim() ? `${checkAt.trim()}で` : 'この画面を開き直して'
  return `操作が済んだか確認できていません。少し待ってから、${where}状態を確認してください。`
}

/** 失敗を利用者向けの日本語1文にする。見分けられない失敗は原文のまま返す（IPC の頭だけ落とす）。
 *  既定は書き込み側の慎重な文。接続テスト・一覧などの読み取りだけ readOnly: true。 */
export function failureText(e: unknown, opts: FailureTextOptions = {}): string {
  // main がすでに「日本語の文＋詳細: 原文」に直して返した失敗は、もう一度見分けない（詳細の原文を見分けて二重に包むのを避ける）
  const already = stripRemoteHead(e)
  if (splitFailureDetail(already).detail !== '') return already
  const info = classifyFailure(e)
  if (info.kind === 'unknown') return info.original
  const sentence = sentenceOf(info, opts)
  return opts.detail === false ? sentence : joinFailureDetail(sentence, failureDetailOf(e))
}

/** コピーに足す文（API の応答など）の秘密の形とホームのパスを伏せる。 */
export function maskForCopy(text: string): string {
  return maskHomePath(maskSecretShapes(text))
}

/**
 * 見分けられた失敗は failureText の文（権限・空き容量・回線など、次の操作がある文）を、見分けられない失敗（と、ファイルが見つからないだけの失敗）は
 * 呼び出し側の固定の文に原文を詳細として添える。**日本語が含まれるかでは分けない**（パスに日本語が入った英語の失敗も、固定の文＋詳細になる）。
 * main が「文＋詳細」に直して返した失敗は、そのまま返す。見つからない失敗を固定の文に寄せるのは、failureText の文が何の失敗かを言わないため
 * （「ファイルまたはフォルダが見つかりませんでした」だけでは、何を読もうとしたか分からない）。
 */
export function failureTextOr(e: unknown, fixed: string, opts: FailureTextOptions = {}): string {
  const already = stripRemoteHead(e)
  if (splitFailureDetail(already).detail !== '') return already
  const kind = classifyFailure(e).kind
  // 見分けられず、main が書いた日本語の文（「。」で終わる）でもない失敗は、固定の文に原文を添える。main が自分で書いた日本語の文（見分ける印を持たない）は、そのまま出す。
  if (kind === 'unknown') return isMainJapaneseSentence(already) ? already : withFailureDetail(fixed, e)
  return kind === 'fs-missing' ? withFailureDetail(fixed, e) : failureText(e, opts)
}

/** main が自分で書いた日本語の文か。**文字種（パスや名前に日本語が入ったか）では分けない**:
 *  空白のあるパス（/Users/山田 太郎/アプリ）は、パスを取り除く手では取り切れず、英語の原文を日本語の文と取り違える。
 *  main が書いた文は、日本語の字を含み、**「。」で文が終わる**（FS_TRASH_MESSAGES・NOT_CONFIRMED_MESSAGE など）。
 *  errno の文・net::ERR_・パスで終わる英語の原文は「。」で終わらない。迷う文（「。」の無い日本語など）は固定の文＋詳細の側へ倒す（原文は詳細に残る）。
 *  「詳細: 」が付いた文は、呼び出し側（failureTextOr）が先にそのまま返す。 */
export function isMainJapaneseSentence(text: string): boolean {
  const t = text.trim()
  return /[ぁ-んァ-ヶ一-龠]/.test(t) && /。[」』）)”"]*$/.test(t)
}

/** 置き換えた日本語の文に、原文（詳細）を添える。自前の固定文で原文を捨てる所が使う。 */
export function withFailureDetail(sentence: string, e: unknown): string {
  return joinFailureDetail(sentence, failureDetailOf(e))
}

/** HTTP の応答の本文（JSON・文字列）から、相手が言った理由を1つ取り出す。無ければ ''。 */
function reasonOfBody(body: unknown): string {
  if (body === undefined || body === null) return ''
  if (typeof body === 'string') return body
  if (typeof body !== 'object') return String(body)
  const d = body as Record<string, unknown>
  const str = (v: unknown): string => (typeof v === 'string' && v.trim() !== '' ? v : '')
  const err = d.error
  const errObj = err && typeof err === 'object' && !Array.isArray(err) ? err as Record<string, unknown> : null
  const first = Array.isArray(d.errors) ? d.errors[0] : undefined
  const firstMsg = typeof first === 'string' ? first : str((first as { message?: unknown } | undefined)?.message)
  // さくらのクラウドは error_msg、入れ子の errors[0].message の形（apiErrorMessage と同じ）もある
  const nested = Array.isArray(errObj?.errors) ? (errObj.errors[0] as { message?: unknown } | undefined) : undefined
  const picked = str(errObj?.message) || str(nested?.message) || str(err) || str(d.error_msg) || str(d.message) || str(d.detail) || firstMsg || str(errObj?.code)
  if (picked) return picked
  try { return JSON.stringify(body) ?? '' } catch { return '' }
}

/** 状態の番号（401・403 など）で決めた固定の文に、番号と相手の本文（原文）を詳細として添える。
 *  「<文>\n詳細: HTTP <番号> <相手の本文の理由>」。秘密の形とホームのパスは failureDetailOf が伏せる。
 *  状態の番号で固定の文を返す口は、文を作るのをこの1つに寄せる（番号と本文を捨てない）。 */
export function withHttpDetail(sentence: string, r: { status?: number; body?: unknown }): string {
  const reason = reasonOfBody(r.body).replace(/\s+/g, ' ').trim()
  const head = typeof r.status === 'number' && r.status > 0 ? `HTTP ${r.status}` : ''
  const raw = [head, reason].filter(Boolean).join(' ')
  return joinFailureDetail(sentence, raw ? failureDetailOf(new Error(raw)) : '')
}

/** 置き換えた文に添える原文。原因の連なり・符号・状態番号を足し、秘密の形とホームのパスを伏せて、長ければ切る。無ければ ''。 */
export function failureDetailOf(e: unknown): string {
  // 値が無い失敗は、文字にすると 'undefined' になるので詳細を付けない
  if (e === undefined || e === null) return ''
  const info = classifyFailure(e)
  let out = appendCauseMessages(info.original, e)
  const add = (piece: string): void => {
    out = out ? `${out} / ${piece}` : piece
  }
  for (const code of [...errorCodesOf(e), info.code]) {
    if (code && !out.includes(code)) add(code)
  }
  if (typeof info.status === 'number' && !out.includes(String(info.status))) add(`HTTP ${info.status}`)
  // 行頭を前提にする秘密の形（ENV 名 値 など）が当たるよう、改行をまとめる前に伏せる。
  // 伏せてから切る（切れ目にかかった秘密の前半を残さない）。URL のクエリは署名などが入りうるので、原因の見分けに要らない分を落とす。
  const noQuery = maskSecretShapes(out).replace(/(https?:\/\/[^\s?#]+)\?[^\s]*/g, '$1?…')
  const masked = maskHomePath(noQuery).replace(/\s+/g, ' ').trim()
  return masked.length > FAILURE_DETAIL_MAX ? `${masked.slice(0, FAILURE_DETAIL_MAX)}…` : masked
}

// 権限で断られた操作が読み取りか。readOnly は「もう一度押してよいか」の印でもあり（手元のフォルダを作る取得・npm install も readOnly）、
// それだけでは読み書きを決められないので、文面の操作名（Node の「…, mkdir '<path>'」・npm の「syscall mkdir」）を先に見る。
// open は読み書きどちらでも出るので、そのときだけ readOnly に従う。
const READ_SYSCALLS = new Set(['scandir', 'opendir', 'readdir', 'stat', 'lstat', 'readlink', 'read', 'access'])
function isReadingDenied(original: string, opts: FailureTextOptions): boolean {
  const syscall = (/,\s(\w+)\s'[^']*'/.exec(original) ?? /\bsyscall\s+(\w+)/.exec(original))?.[1]
  if (syscall === undefined || syscall === 'open') return opts.readOnly === true
  return READ_SYSCALLS.has(syscall)
}

function sentenceOf(info: FailureInfo, opts: FailureTextOptions): string {
  const sentence = baseSentenceOf(info, opts)
  // 書き込みの要求がまだ1本も出ていないと呼び出し側が言う回（requestNotSent）だけ、作られていないと言い添える。
  // 失敗した1本が届いていないことは、前の段が書いていないことにならない（転送を辿った先の失敗でも最初の要求は届いている）ので、分類（sent）では言い添えない
  const note = opts.notMade?.trim()
  const connKind = info.kind === 'offline' || info.kind === 'interrupted' || info.kind === 'timeout'
  if (note && opts.requestNotSent === true && opts.priorWrite !== true && connKind) {
    const i = sentence.indexOf('。')
    return i < 0 ? sentence : `${sentence.slice(0, i + 1)}${note.replace(/。$/, '')}。${sentence.slice(i + 1)}`
  }
  return sentence
}

/** 書き込みとして「まだ済んでいない」と言えるか（つながらなかった・書き込みより前の段）。前の段がもう書いた回（priorWrite）は、失敗した1本が届いていなくても言えない。
 *  つなぐ前の時間切れ（timeout・sent:'no'）は、この判定に使わない（baseSentenceOf）: 転送を辿った先の時間切れでも最初の要求は届いているので、
 *  呼び出し側が requestNotSent と言った回だけ断りを外す。 */
function unsentOf(info: FailureInfo, opts: FailureTextOptions): boolean {
  return opts.priorWrite !== true && (opts.requestNotSent === true || info.sent === 'no')
}

function baseSentenceOf(info: FailureInfo, opts: FailureTextOptions): string {
  const unsent = unsentOf(info, opts)
  const retry = (opts.tail ?? RETRY).replace(/。$/, '')
  const pathNote = info.path ? `（${info.path}）` : ''
  switch (info.kind) {
    case 'offline':
      // 要求が出ていないと言い切れる失敗は、書き込みでも「もう一度」と言ってよい
      if (opts.readOnly || unsent) return `インターネットに接続できませんでした。接続を確認し、${retry}。`
      // 前の段がもう書いた回（priorWrite）の、つながらなかった失敗。「途中で切れた」とは言わず、つながらなかったことと、済んだかの断りを言う
      if (opts.priorWrite === true && info.sent === 'no') return `インターネットに接続できませんでした。${unconfirmedWriteTail(opts.checkAt)}`
      return interruptedWriteText(opts.checkAt)
    case 'tls':
      return '安全な接続を確認できませんでした。社内ネットワークやセキュリティソフトの設定を確認してください。'
    case 'interrupted':
    case 'timeout':
      {
        // つなぐ前の時間切れは、最初の文を事実どおり「つながりませんでした」にする（つなぐ前に止まったので、返事を待ってはいない）
        const connectTimeout = info.kind === 'timeout' && info.sent === 'no'
        // 通信が切れた回（interrupted）は、返事を待ったのではなく切れたので「通信が途中で切れました」（時間切れ（timeout）だけが「返事がありませんでした」）。
        // 書き込みで要求が出ていない回（requestNotSent）も、読み取り（readOnly）も同じ。
        const cutOff = info.kind === 'interrupted' && (opts.requestNotSent === true || opts.readOnly === true)
        const lead = connectTimeout ? '時間内につながりませんでした。' : cutOff ? '通信が途中で切れました。' : '時間内に返事がありませんでした。'
        // 読み取り・書き込みの要求がまだ1本も出ていない回（requestNotSent）だけ、書き込みでも「済んだか」を言わない
        // 切れた回（cutOff）には「混み合っているかもしれません」を付けない（切れた原因は混雑とは限らない。付けてよいのは時間切れの回だけ）
        if (opts.readOnly || (opts.requestNotSent === true && opts.priorWrite !== true)) return `${lead}少し待って、${retry}。`
        // fetch のつなぐ前の時間切れ（UND_ERR_CONNECT_TIMEOUT）は、前の段がもう書いたかもしれない（転送の先でつなぐ前に切れた回の最初の要求は届いている）ので、断りを残す
        if (connectTimeout && info.code === 'UND_ERR_CONNECT_TIMEOUT') return `${lead}${unconfirmedWriteTail(opts.checkAt)}`
        // 英語の道具（crane・docker の push・内蔵ビルダー）の dial tcp … i/o timeout・TLS handshake timeout は、前からの「もう一度」のまま（push は送り直しても害が無い）
        if (connectTimeout) return `${lead}少し待って、${retry}。`
        return interruptedWriteText(opts.checkAt)
      }
    case 'fs-denied':
      // 読み取りで断られたのに「書き込めません」「別の場所を選ぶか」と言うと、原因も直し方も取り違える
      if (isReadingDenied(info.original, opts)) return `読み込めませんでした${pathNote}。Finder で権限を確認してください。`
      return `フォルダに書き込めません${pathNote}。別の場所を選ぶか、Finder で権限を確認してください。`
    case 'fs-full':
      return `ディスクの空きが足りません。空きを作ってから、${retry}。`
    case 'fs-missing':
      return `ファイルまたはフォルダが見つかりませんでした${pathNote}。`
    default:
      return info.original
  }
}
