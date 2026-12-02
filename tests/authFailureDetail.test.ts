import { describe, it, expect, vi, afterEach } from 'vitest'
import { splitFailureDetail } from '../src/shared/failureDetail'
import { withHttpDetail } from '../src/shared/failureText'
import { GithubClient, describeCreateRepoError, describeUserError } from '../src/main/github/client'
import { HanamiiClient } from '../src/main/hanamii/client'
import { SakuraCloudClient } from '../src/main/cloud/client'
import { ObjectStorageClient } from '../src/main/cloud/objectStorage'
import { checkStorage } from '../src/main/cloud/connectionCheck'
import { performRollback } from '../src/main/cloud/rollback'
import { lookupExistingRegistry } from '../src/main/cloud/registryProvision'
import { describeClaudeError } from '../src/main/claude/client'
import { vercelErrorMessage, vercelEnvErrorMessage, vercelReasonOf } from '../src/main/vercel/client'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }))

// ── P-160: 状態の番号（401・403）で固定の文を返す口は、番号と相手の本文を「詳細: HTTP <番号> <理由>」に残す ──
// 文の言い回しは変えない。詳細は failureDetailOf を通る（秘密の形・ホームのパスを伏せる）。
// HANAMII の口（testConnection・hanamii:listWorkspaces）は tests/hanamiiFailureTwins.test.ts、
// cloud.ts の読み取り・設定の7口は tests/authFailureCloudIpc.test.ts、網（ソースの見張り）は tests/rawFailureReturns.test.ts。

afterEach(() => { vi.unstubAllGlobals() })
const stubFetch = (status: number, body: unknown): void => {
  vi.stubGlobal('fetch', async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
}

describe('withHttpDetail（共通の1関数）', () => {
  it('文の下に「詳細: HTTP <番号> <理由>」を付ける', () => {
    expect(withHttpDetail('認証に失敗しました', { status: 401, body: { error: { message: 'Bad token' } } }))
      .toBe('認証に失敗しました\n詳細: HTTP 401 Bad token')
  })
  it.each([
    ['error.message', { error: { code: 'x', message: 'A' } }, 'A'],
    ['error が文字列', { error: 'B' }, 'B'],
    ['error_msg（さくらのクラウド）', { error_msg: 'C' }, 'C'],
    ['message', { message: 'D' }, 'D'],
    ['errors[0].message', { errors: [{ message: 'E' }] }, 'E'],
    ['入れ子の error.errors[0].message', { error: { errors: [{ message: 'F' }] } }, 'F'],
    ['文字列の本文', 'plain G', 'plain G'],
    ['理由の場所が分からない JSON は全体', { foo: 1 }, '{"foo":1}'],
  ])('本文の形: %s', (_n, body, reason) => {
    expect(splitFailureDetail(withHttpDetail('文', { status: 403, body })).detail).toBe(`HTTP 403 ${reason}`)
  })
  it('本文が無くても番号は残す', () => {
    expect(splitFailureDetail(withHttpDetail('文', { status: 401 })).detail).toBe('HTTP 401')
    expect(splitFailureDetail(withHttpDetail('文', { status: 401, body: null })).detail).toBe('HTTP 401')
  })
  it('秘密の形とホームのパスは伏せ、長ければ切る', () => {
    const d = splitFailureDetail(withHttpDetail('文', {
      status: 401, body: { message: 'bad sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 at /Users/ryosuke-test/proj' },
    })).detail
    expect(d).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789')
    expect(d).not.toContain('ryosuke-test')
    expect(splitFailureDetail(withHttpDetail('文', { status: 500, body: 'x'.repeat(1000) })).detail.length).toBeLessThan(300)
  })
  it('番号も本文も無ければ文のまま', () => {
    expect(withHttpDetail('文', {})).toBe('文')
  })
})

describe('GitHub: 401・403', () => {
  it('testConnection（GET /user）: 文は変えず、番号と本文を残す', async () => {
    stubFetch(401, { message: 'Bad credentials' })
    const r = await new GithubClient({ token: 'test-only-token' }).testConnection()
    expect(r).toMatchObject({ ok: false, status: 401 })
    expect(splitFailureDetail(r.message!)).toEqual({ text: '認証に失敗しました。トークンを確認してください。', detail: 'HTTP 401 Bad credentials' })
  })
  it('describeCreateRepoError・describeUserError', () => {
    expect(splitFailureDetail(describeCreateRepoError(403, { message: 'Forbidden X' })).detail).toBe('HTTP 403 Forbidden X')
    expect(splitFailureDetail(describeUserError(401, { message: 'Bad' })).detail).toBe('HTTP 401 Bad')
  })
  it('ほかの状態（500）は、番号を詳細に分ける', () => {
    const out = splitFailureDetail(describeCreateRepoError(500, {}))
    expect(out.text).toBe('リポジトリを作成できませんでした。')
    expect(out.detail).toMatch(/^HTTP 500/)
    expect(splitFailureDetail(describeUserError(500))).toEqual({ text: '接続に失敗しました。', detail: 'HTTP 500' })
  })
})

describe('HANAMII: testConnection', () => {
  it('401: 文は変えず、番号と本文を残す', async () => {
    stubFetch(401, { error: { code: 'unauthorized', message: 'token expired' } })
    const r = await new HanamiiClient({ token: 'test-only-token' }).testConnection()
    expect(r.status).toBe(401)
    expect(splitFailureDetail(r.message!)).toEqual({ text: '認証に失敗しました。トークンを確認してください。', detail: 'HTTP 401 token expired' })
  })
})

describe('さくらのクラウド: client.testConnection・rollback・registryProvision・objectStorage', () => {
  it('testConnection（GET）: 401', async () => {
    stubFetch(401, { error_msg: 'invalid token' })
    const r = await new SakuraCloudClient({ credentials: { token: 't', secret: 's' } as any, dryRun: false }).testConnection()
    expect(r.status).toBe(401)
    expect(splitFailureDetail(r.message!)).toEqual({ text: '認証に失敗しました。APIキーを確認してください。', detail: 'HTTP 401 invalid token' })
  })
  it('performRollback: 403', async () => {
    const client = { putTraffics: async () => ({ dryRun: false, ok: false, status: 403, data: { error_msg: 'no permission' } }) } as any
    const r = await performRollback({ appId: 'app-1', versionName: 'v2', confirmed: true, client })
    expect(splitFailureDetail(r.message!)).toEqual({ text: '認証に失敗しました。APIキーを確認してください。', detail: 'HTTP 403 no permission' })
  })
  it('lookupExistingRegistry: 401', async () => {
    const client = { listContainerRegistries: async () => ({ dryRun: false, ok: false, status: 401, data: { error_msg: 'bad key' } }) } as any
    const r = await lookupExistingRegistry(client, 'is1a', ['x'])
    expect(r.kind).toBe('stop')
    expect(splitFailureDetail((r as any).message)).toEqual({ text: '認証に失敗しました。APIキーを確認してください。', detail: 'HTTP 401 bad key' })
  })
  it('objectStorage.listBuckets: 403 の固定の Error にも番号と本文が付く', async () => {
    stubFetch(403, { error_msg: 'not allowed for buckets' })
    const c = new ObjectStorageClient({ credentials: { token: 't', secret: 's' } as any, dryRun: false })
    const e: Error = await c.listBuckets('site1').then(() => null as any, (x: Error) => x)
    expect(splitFailureDetail(e.message).text).toBe('保存場所の一覧を見る権限がありません。さくらのクラウドのAPIキーに「オブジェクトストレージ」の権限があるか確認してください。')
    expect(splitFailureDetail(e.message).detail).toBe('HTTP 403 not allowed for buckets')
  })
})

describe('Claude（Anthropic）: 接続テストの 401・403', () => {
  it('文は変えず、番号と本文の理由を残す', () => {
    const body = { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }
    const a = splitFailureDetail(describeClaudeError(401, body))
    expect(a.text).toContain('APIキーが認証されませんでした（401）')
    expect(a.detail).toBe('HTTP 401 invalid x-api-key')
    expect(splitFailureDetail(describeClaudeError(403, body))).toEqual({ text: 'アクセスが拒否されました（403）。APIキーの権限・組織の設定を確認してください。', detail: 'HTTP 403 invalid x-api-key' })
  })
})

describe('Vercel', () => {
  it('vercelErrorMessage: 401・403（チームの案内も）に、番号と本文を残す', () => {
    const a = splitFailureDetail(vercelErrorMessage({ error: { code: 'forbidden', message: 'Not authorized' } }, 403))
    expect(a.text).toBe('認証に失敗しました。トークンを確認してください。')
    expect(a.detail).toBe('HTTP 403 Not authorized')
    const t = splitFailureDetail(vercelErrorMessage({ error: { code: 'team_required', message: 'teamId missing' } }, 401))
    expect(t.text).toContain('チームIDが必要か、誤っている可能性があります')
    expect(t.detail).toBe('HTTP 401 teamId missing')
  })
  it('vercelErrorMessage: 理由の形が無い本文は、環境変数の値を詳細へ出さず番号だけにする（掟4）', () => {
    const d = vercelErrorMessage({ error: { code: 'forbidden' }, env: [{ key: 'DB_PASSWORD', value: 'plain-value-123' }] }, 403)
    expect(d).not.toContain('plain-value-123')
    expect(d).not.toContain('DB_PASSWORD')
    expect(splitFailureDetail(d).detail).toBe('HTTP 403')
  })

  it('vercelErrorMessage: ほかの状態は本文の message のまま（詳細を足さない）', () => {
    expect(vercelErrorMessage({ error: { message: 'boom' } }, 500)).toBe('boom')
  })
  it('vercelEnvErrorMessage: 403 は理由だけを添える（応答の本文の全体は載せない・掟4）', () => {
    const body = { error: { code: 'forbidden', message: 'Not authorized to edit env' }, envs: [{ key: 'SECRET_KEY', value: 'topsecret-value-123' }] }
    const m = vercelEnvErrorMessage(403, { body: vercelReasonOf(body) })
    const { text, detail } = splitFailureDetail(m)
    expect(text).toContain('このトークンでは公開先の設定を変更できないようです')
    expect(detail).toBe('HTTP 403 Not authorized to edit env')
    expect(m).not.toContain('topsecret-value-123')
    // 本文を渡さなければ番号だけ
    expect(splitFailureDetail(vercelEnvErrorMessage(401)).detail).toBe('HTTP 401')
  })
})

describe('web 検索（Brave・Tavily）', () => {
  it.each([
    ['brave', 'Brave検索のAPIキーが無効です。認証情報で確認してください。'],
    ['tavily', 'TavilyのAPIキーが無効です。認証情報で確認してください。'],
  ] as const)('%s: 401・403 の固定の文に番号と本文を残す', async (provider, sentence) => {
    const { webSearch } = await import('../src/main/ipc/web')
    stubFetch(401, { error: { message: 'subscription token invalid' } })
    const e: Error = await webSearch(provider, 'test-only-key', 'q').then(() => null as any, (x: Error) => x)
    expect(splitFailureDetail(e.message)).toEqual({ text: sentence, detail: 'HTTP 401 subscription token invalid' })
  })
})

describe('checkStorage: 本文が無い 403 の詳細は番号だけ（Koto 自身の文を相手の理由にしない）', () => {
  it('listSites が本文なしの 403 を返す', async () => {
    stubFetch(403, '')
    const c = new ObjectStorageClient({ credentials: { token: 't', secret: 's' } as any, dryRun: false })
    const r = await checkStorage(c)
    expect(r.ok).toBe(false)
    expect(splitFailureDetail(r.message!).detail).toBe('HTTP 403')
  })
  it('本文を持たない失敗（data が無い）でも、Koto 自身の文を理由として詳細に入れない', async () => {
    const fake = { listSites: async () => { throw Object.assign(new Error('サイト一覧を取得できませんでした（HTTP 403）'), { status: 403 }) } }
    const r = await checkStorage(fake)
    expect(splitFailureDetail(r.message!).detail).toBe('HTTP 403')
  })
  it('本文があればその理由が付く', async () => {
    stubFetch(403, { error_msg: 'denied for sites' })
    const c = new ObjectStorageClient({ credentials: { token: 't', secret: 's' } as any, dryRun: false })
    const r = await checkStorage(c)
    expect(splitFailureDetail(r.message!).detail).toBe('HTTP 403 denied for sites')
  })
})
