import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// 失敗の原文をそのまま message に入れて返す形（`message: e?.message ?? String(e)`・`message: err.message`・
// `message: String(e)` など）を、残してよい所の一覧と完全に一致させる網。
// 一覧に無い所へ新しく書くと落ちる。直して減らしても落ちる（一覧を下げさせる）。
// 画面へ出す失敗は shared/failureText.ts の failureText(e) を通して日本語の文＋詳細にする。

type Counts = Record<string, number>
const ROOT = path.resolve(__dirname, '..')

const stripComments = (s: string): string => s
  .replace(/(?<![^\s({[,;])\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ''))
  .replace(/(^|\s)\/\/[^\n]*/g, (_m, lead: string) => lead)

// main: message: に、例外の message / String(例外) をそのまま入れる形（後ろに ?? 固定文 が付く形も）
const MAIN_SHAPE = /\bmessage:\s*(?:(?:e|err|error|ex)\??\.message(?:\s*\?\?\s*(?:String\((?:e|err|error|ex)\)|['"`][^'"`]*['"`]))?|String\((?:e|err|error|ex)\))(?=\s*[,}\n])/g
// renderer: set○○(e.message) と set○○(String(e))
const RENDERER_SHAPES: readonly RegExp[] = [
  /set[A-Z]\w*\((?:e|err|error)\??\.message/g,
  /set[A-Z]\w*\(String\((?:e|err)\)\)/g,
]

function files(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(d =>
    d.isDirectory() ? files(path.posix.join(dir, d.name))
      : /\.tsx?$/.test(d.name) ? [path.posix.join(dir, d.name)] : [])
}
function scan(dir: string, shapes: readonly RegExp[]): Counts {
  const out: Counts = {}
  for (const rel of files(dir)) {
    const body = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf-8'))
    const n = shapes.reduce((a, re) => a + (body.match(re)?.length ?? 0), 0)
    if (n > 0) out[rel] = n
  }
  return out
}
const read = (rel: string): string => stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf-8'))

// 残してよい所（ファイル: 数）。理由は右。
const MAIN_KEPT: Counts = {
  'src/main/appSessionsStore.ts': 1, // 置き場所の検証で自前の日本語の文が先に来る（?? 以降は予備）
  'src/main/chatStore/file.ts': 2, // 会話の記録の保存。画面には出さず console.warn だけ
  'src/main/ipc/chatStore.ts': 6, // 会話の記録の口。画面には出さず console.warn だけ
  'src/main/claude/agent.ts': 1, // チャットの経路。受けた先の formatChatError が日本語にする
  'src/main/claude/client.ts': 2, // Claude の起動確認。画面から呼ぶ所が無い（スモークテストのログにだけ出る）
  'src/main/cloud/docker.ts': 2, // docker の起動失敗。imagePublish が imageFailure を通して日本語にする
  'src/main/cloud/imageBuild.ts': 3, // 組み立て。imageFailure が後で原文を見分けるため原文のまま渡す
  'src/main/cloud/imageCleanup.ts': 2, // 掃除。後段が詳細つきの文に直すため原文のまま渡す
  'src/main/cloud/imagePublish.ts': 2, // 公開。手元のパス検証など固定文か、imageFailure が見分ける文字列
  'src/main/backup/store.ts': 1, // 変更前の自動保存。呼び出し側が結果を捨てて画面に出さない
  'src/main/ipc/cloudKeys.ts': 4, // 手元の鍵の保存・読み出し。保存・削除の結果の message を画面で読む所が無い（認証情報の画面は戻り値を見ない）
  'src/main/ipc/fs.ts': 2, // 検索は AI への道具の結果、最終更新の走査は画面に文を出さない
}
const RENDERER_KEPT: Counts = {}

// 直す前の形（今回直した口）。戻したら落ちる
const FIXED_BEFORE: ReadonlyArray<[string, string]> = [
  ['src/main/ipc/publishImport.ts', 'message: e?.message ?? String(e)'],
  ['src/main/ipc/vercel.ts', 'message: e?.message ?? String(e)'],
  ['src/main/ipc/hanamii.ts', 'message: e?.message ?? String(e)'],
  ['src/main/ipc/github.ts', 'message: e?.message ?? String(e)'],
  ['src/main/github/client.ts', 'message: e?.message ?? String(e)'],
  ['src/main/ipc/vps.ts', 'message: e?.message ?? String(e)'],
  ['src/main/ipc/remote.ts', 'message: e?.message ?? String(e)'],
  ['src/main/cloud/apprunDedicated.ts', 'message: e?.message ?? String(e)'],
  ['src/main/projectOps.ts', 'message: e?.message ?? String(e)'],
]

describe('原文をそのまま返す形の網', () => {
  it('main（src/main・src/shared）: 残してよい所の一覧と完全に一致する', () => {
    const actual = { ...scan('src/main', [MAIN_SHAPE]), ...scan('src/shared', [MAIN_SHAPE]) }
    expect(actual).toEqual(MAIN_KEPT)
  })

  it('renderer: set○○(e.message)・set○○(String(e)) は一覧と完全に一致する', () => {
    expect(scan('src/renderer', RENDERER_SHAPES)).toEqual(RENDERER_KEPT)
  })

  it('一覧のファイルは実在する', () => {
    for (const f of [...Object.keys(MAIN_KEPT), ...Object.keys(RENDERER_KEPT)]) {
      expect(fs.existsSync(path.join(ROOT, f)), f).toBe(true)
    }
  })

  for (const [file, before] of FIXED_BEFORE) {
    it(`${file}: 直す前の形（${before}）に戻さない`, () => {
      expect(read(file)).not.toContain(before)
    })
  }

  it('数え方の確かめ: 形を数え、failureText を通した形は数えない', () => {
    const count = (s: string) => stripComments(s).match(MAIN_SHAPE)?.length ?? 0
    expect(count('return { ok: false, message: e?.message ?? String(e) }')).toBe(1)
    expect(count('return { ok: false, message: err.message }')).toBe(1)
    expect(count('return { ok: false, message: String(e) }')).toBe(1)
    expect(count('return { ok: false, message: failureText(e) }')).toBe(0)
    expect(count('// message: e?.message ?? String(e)\nx()')).toBe(0)
  })
})

// ── 状態の番号（401・403）で固定の文を返す口は、番号と相手の本文（原文）を詳細として残す（P-160） ──────────
// 上の網は「例外の形」しか見ないので、`status === 401` で決まった文だけを返して番号と本文を捨てる口が漏れた。
// ここは「401/403 を見て固定の文を返す口」を、ソースで一覧と突き合わせる。文の作りは shared/failureText.ts の withHttpDetail の1つ
// （cloud は src/main/cloud/authFailure.ts の cloudAuthFailure・cloudKeyAuthFailure が包む）。
// 一覧に無いファイルが 401/403 の枝を足しても、直して減らしても落ちる（一覧を下げさせる）。
const STATUS_40X = /\bstatus\s*===\s*40[13]\b/g
const statusCounts = (): Counts => {
  const out: Counts = {}
  for (const rel of [...files('src/main'), ...files('src/shared')]) {
    const n = read(rel).match(STATUS_40X)?.length ?? 0
    if (n > 0) out[rel] = n
  }
  return out
}

// 直した口（ファイル: 401/403 の枝の数）。固定の文に withHttpDetail 系を通して、番号と本文を詳細に残す。
const STATUS_FIXED: Counts = {
  'src/main/claude/client.ts': 2, // describeClaudeError（接続テストの 401・403）
  'src/main/cloud/client.ts': 2, // testConnection
  'src/main/cloud/connectionCheck.ts': 4, // checkRegistry・checkStorage
  'src/main/cloud/registryLoginCheck.ts': 6, // コンテナレジストリの接続テスト。文は detail()（withHttpDetail）を通る
  'src/main/cloud/objectStorage.ts': 1, // listBuckets（403 の固定の Error）
  'src/main/cloud/registryProvision.ts': 2, // lookupExistingRegistry
  'src/main/cloud/rollback.ts': 2, // performRollback
  'src/main/github/client.ts': 6, // testConnection・describeCreateRepoError・describeUserError
  'src/main/hanamii/client.ts': 2, // testConnection
  'src/main/ipc/hanamii.ts': 2, // hanamii:listWorkspaces
  'src/main/webSearchFailure.ts': 4, // Brave・Tavily の検索（search_web と接続テストが通る1か所）
  'src/main/webConnectionTest.ts': 1, // Tavily の接続テスト（401）。文は tavilyKeyInvalidText（withHttpDetail）を通る
  'src/main/vercel/client.ts': 4, // vercelEnvErrorMessage・vercelErrorMessage
}
// 直さない口（番号と本文を、すでに文か詳細に載せている・画面に出す文ではない）
const STATUS_KEPT: Counts = {
  'src/main/cloud/authFailure.ts': 2, // 共通の口 cloudKeyRefused（cloud:cost・appUrl・appHealth・listVersions・getTraffics・getAccessLimit・setAccessLimit が通る）。文は cloudAuthFailure（withHttpDetail）を必ず通る
  'src/main/cloud/apprunDedicated.ts': 2, // 「キーまたは権限の問題です（HTTP n）: <生の応答本文>」（掟10: 生の応答を載せる）
  'src/main/cloud/zones.ts': 2, // 同上
  'src/main/hanamii/aftercare.ts': 2, // 待ちの打ち切りの判定。利用者に出す文は hanamiiStatusTag で番号つき
  'src/main/hanamii/deletionWait.ts': 4, // 破棄の待ち。detailOf が本文を詳細に載せる
  'src/main/ipc/sakura.ts': 2, // 手本（withFailureDetail(…, e)）
  'src/main/rag/client.ts': 2, // 「…HTTP n）: <本文の先頭200字>」と文に載せている
}
// 固定の文の見分け用の語。この語を含む文字列の直前は、必ず詳細を付ける関数の呼び出しでなければならない
const FIXED_SENTENCE_WORDS = /認証に失敗しました|権限不足または認証失敗|APIキーが無効です|保存場所の一覧を見る権限がありません|アクセスが拒否されました|APIキーが認証されませんでした|チームIDの指定が必要|このトークンでは/g
const DETAIL_CALL_BEFORE = /(?:withHttpDetail|cloudAuthFailure|authFailure)\(\s*['"`]$/

describe('401・403 で固定の文を返す口は、番号と本文を詳細に残す（P-160）', () => {
  it('401/403 の枝を持つファイルは、直した口と直さない口の一覧と完全に一致する', () => {
    expect(statusCounts()).toEqual({ ...STATUS_FIXED, ...STATUS_KEPT })
  })

  it('直した口の固定の文は、すべて withHttpDetail 系の呼び出しの直後にある（直す前の形に戻さない）', () => {
    for (const rel of Object.keys(STATUS_FIXED)) {
      const src = read(rel)
      for (const m of src.matchAll(FIXED_SENTENCE_WORDS)) {
        // 文字列の始まり（直前の引用符）まで戻って、その前を見る。**行をまたぐ**（呼び出しの次の行に文が来る）形も見るため、ファイルの頭から
        const before = src.slice(0, m.index!)
        const quoteAt = Math.max(before.lastIndexOf("'"), before.lastIndexOf('"'), before.lastIndexOf('`'))
        const head = before.slice(0, quoteAt + 1)
        expect(head, `${rel}: 「${m[0]}…」が詳細なしの固定の文になっている`).toMatch(DETAIL_CALL_BEFORE)
      }
    }
  })

  const MUST_USE: ReadonlyArray<[string, string]> = [
    ['src/main/ipc/cloud.ts', 'cloudKeyRefused('],
    ['src/main/cloud/authFailure.ts', 'withHttpDetail('],
    ['src/main/cloud/rollback.ts', 'cloudKeyAuthFailure('],
    ['src/main/cloud/registryProvision.ts', 'cloudAuthFailure('],
    ['src/main/cloud/client.ts', 'cloudAuthFailure('],
    ['src/main/cloud/connectionCheck.ts', 'cloudAuthFailure('],
    ['src/main/cloud/objectStorage.ts', 'withHttpDetail('],
    ['src/main/github/client.ts', 'withHttpDetail('],
    ['src/main/hanamii/client.ts', 'withHttpDetail('],
    ['src/main/ipc/hanamii.ts', 'withHttpDetail('],
    ['src/main/webSearchFailure.ts', 'withHttpDetail('],
    ['src/main/webConnectionTest.ts', 'tavilyKeyInvalidText('],
    ['src/main/ipc/web.ts', 'braveFailureText('],
    ['src/main/ipc/web.ts', 'tavilyFailureText('],
    ['src/main/vercel/client.ts', 'withHttpDetail('],
    ['src/main/claude/client.ts', 'withHttpDetail('],
  ]
  for (const [file, call] of MUST_USE) {
    it(`${file}: ${call} を通す`, () => {
      expect(read(file)).toContain(call)
    })
  }

  // 直す前の形（固定の文を、番号と本文なしで返す）。戻したら落ちる
  const STATUS_BEFORE: ReadonlyArray<[string, string]> = [
    ['src/main/ipc/cloud.ts', "message: '認証に失敗しました。APIキーを確認してください。'"],
    ['src/main/cloud/rollback.ts', "message: '認証に失敗しました。APIキーを確認してください。'"],
    ['src/main/cloud/registryProvision.ts', "message: '認証に失敗しました。APIキーを確認してください。'"],
    ['src/main/cloud/client.ts', "message: '認証に失敗しました。APIキーを確認してください。'"],
    ['src/main/cloud/connectionCheck.ts', "? '権限不足または認証失敗'"],
    ['src/main/github/client.ts', "return '認証に失敗しました。トークンと権限を確認してください。'"],
    ['src/main/hanamii/client.ts', "message: '認証に失敗しました（HANAMII のトークンを確認してください）'"],
    ['src/main/claude/client.ts', "return 'アクセスが拒否されました（403）。APIキーの権限・組織の設定を確認してください。'"],
    ['src/main/vercel/client.ts', "return `${head}——このトークンでは、公開先の設定を変更できないようです（HTTP ${status}）。`\n"],
    ['src/main/ipc/web.ts', "throw new Error('Brave検索のAPIキーが無効です"],
    ['src/main/ipc/web.ts', "throw new Error('TavilyのAPIキーが無効です"],
    ['src/main/webSearchFailure.ts', "throw new Error('Brave検索"],
  ]
  for (const [file, before] of STATUS_BEFORE) {
    it(`${file}: 直す前の形（${before}）に戻さない`, () => {
      expect(read(file)).not.toContain(before)
    })
  }

  it('見張りの確かめ: 詳細なしの固定の文は検出し、詳細つきは通す', () => {
    const bad = "if (r.status === 401) return { message: '認証に失敗しました（x）' }"
    const good = "if (r.status === 401) return { message: withHttpDetail('認証に失敗しました（x）', r) }"
    const headOf = (src: string): string => {
      const m = new RegExp(FIXED_SENTENCE_WORDS.source).exec(src)!
      const before = src.slice(0, m.index)
      return before.slice(0, Math.max(before.lastIndexOf("'"), before.lastIndexOf('"'), before.lastIndexOf('`')) + 1)
    }
    expect(DETAIL_CALL_BEFORE.test(headOf(bad))).toBe(false)
    expect(DETAIL_CALL_BEFORE.test(headOf(good))).toBe(true)
  })
})
