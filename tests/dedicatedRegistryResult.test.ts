import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// 結果: 本物の main（ハンドラ・骨・teardownFlow・保存場所の片づけ）に、偽サーバと偽の保存場所を当てて、レジストリが残る警告が付く・付かないを見る。
vi.mock('electron', async () => (await import('./dedicatedTeardownShellMocks')).electronMock())
vi.mock('../src/main/cloud/storageAdapter', async (orig) => (await import('./dedicatedTeardownShellMocks')).storageAdapterMock(await orig()))
vi.mock('../src/main/cloud/apprunDedicatedApply', async (orig) => (await import('./dedicatedTeardownShellMocks')).applyMock(await orig()))
vi.mock('../src/main/publishMetaFs', async (orig) => (await import('./dedicatedTeardownShellMocks')).publishMetaMock(await orig()))

import { registerApprunDedicatedHandlers } from '../src/main/ipc/apprunDedicated'
import { shownTeardown } from './shownFromEnv'
import { h } from './dedicatedTeardownShellMocks'
import { AUTH, EVENT, setupEach, teardownEach, startServer, project, CLUSTER_GONE, LB_ASG_CLUSTER_GONE, type Route } from './dedicatedTeardownShellHarness'
import { toTeardownView } from '../src/shared/teardownResult'
import { teardownHeadlineOf } from '../src/renderer/teardown/headline'
import { DEDICATED_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/dedicated'
import { dedicatedRegistryNote } from '../src/shared/dedicatedRegistryNote'

registerApprunDedicatedHandlers({} as any)
const teardown = shownTeardown(h.handlers.get('apprunDedicated:teardown')!)

let dir = ''
beforeEach(() => { dir = setupEach() })
afterEach(() => { teardownEach() })

const APP_GONE: Record<string, Route> = {
  'GET /applications/app1': { status: 200, body: { application: { applicationID: 'app1', name: 'myapp', clusterID: 'c1', activeVersion: null } } },
  'GET /applications/app1/containers': { status: 200, body: { nodes: [] } },
  'DELETE /applications/app1': { status: 204, body: {} },
  'GET /applications?clusterID=c1&maxItems=20': { status: 200, body: { applications: [] } },
  ...CLUSTER_GONE,
}
const TAIL = '不要なら、【公開】の「共用型」タブの手順6の「🗑 破棄する（削除）」で削除してください。'
const NAMED_LINE = `⚠️ コンテナレジストリ『reg1』が残っています（月額220円・税込）。${TAIL}`

/** state.json を置く（env.json は置かない）。meta.registryAdopted・共用型のアプリ（resources）も選べる。 */
function writeState(registryName: unknown, o: { adopted?: boolean; apps?: boolean; at?: string } = {}) {
  const d = o.at ?? dir
  fs.mkdirSync(path.join(d, '.sakura-cloud'), { recursive: true })
  const meta: Record<string, unknown> = { registryName }
  if (o.adopted !== undefined) meta.registryAdopted = o.adopted
  fs.writeFileSync(path.join(d, '.sakura-cloud', 'state.json'), JSON.stringify({ name: 'myapp', resources: o.apps ? [{ kind: 'apprun-app', name: 'myapp' }] : [], meta }), 'utf-8')
}
const facts = (d = dir) => h.handlers.get('apprunDedicated:registryFacts')!({}, d)

describe('専有型の削除の結果: コンテナレジストリが残る警告', () => {
  it('★ クラスタを消した回で、記録に名前がある → executed の最後に名前つきの警告・keptRegistry・見出しは「削除しました」', async () => {
    project({ record: { clusterID: 'c1' } }); writeState('reg1', { adopted: false })
    await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(true)
    expect(r.executed.at(-1)).toBe(NAMED_LINE)
    expect(r.keptRegistry).toBe(true)
    const v = toTeardownView('sakura-apprun-dedicated', r)
    expect(v.warnings).toContain(NAMED_LINE)
    expect(teardownHeadlineOf(v, DEDICATED_TEARDOWN_WORDS).text).toBe('削除しました')
  })

  it('★ アプリを消した回でも、名前を読めない（state.json が無い）→ 残っているとは確かめていないので言わない', async () => {
    project({ record: { applicationID: 'app1', clusterID: 'c1' } })
    await startServer(APP_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(true)
    expect(r.executed.join('\n')).not.toContain('コンテナレジストリ')
    expect('keptRegistry' in r).toBe(false)
  })

  it('アプリが無かった回で、名前も無い → 言わない（keptRegistry も付かない）', async () => {
    project({ record: { clusterID: 'c1' } })
    await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(true)
    expect(r.executed.join('\n')).not.toContain('コンテナレジストリ')
    expect('keptRegistry' in r).toBe(false)
    expect(teardownHeadlineOf(toTeardownView('sakura-apprun-dedicated', r), DEDICATED_TEARDOWN_WORDS).text).toBe('すべて削除しました')
  })

  it('★ 保存場所の段が失敗した回も言う（計算資源は消えている）', async () => {
    project({ record: { clusterID: 'c1' }, storage: true }); writeState('reg1', { adopted: false })
    h.listThrows = true // 保存場所の一覧を取れない＝保存場所の段が失敗する
    await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(false)
    expect(r.appDeleted).toBe(true)
    expect(r.executed.at(-1)).toBe(NAMED_LINE)
    // 失敗の回の見出しは失敗のまま（keptRegistry は成功の回だけ読む）
    expect(toTeardownView('sakura-apprun-dedicated', r).keptRegistry).toBeUndefined()
  })

  it('★ 計算資源を消していない回（保存場所の印だけの押し直し）は、名前があっても言わない', async () => {
    project({ record: { storageLeftoverBucket: 'koto-data-x', storageLeftoverBuckets: ['koto-data-x'] }, storage: true }); writeState('reg1')
    await startServer({})
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.executed.join('\n')).not.toContain('コンテナレジストリ')
    expect('keptRegistry' in r).toBe(false)
  })

  it('計算資源の削除が止まった回（ok:false）は言わない', async () => {
    project({ record: { clusterID: 'c1' } }); writeState('reg1')
    await startServer({ 'DELETE /clusters/c1': { status: 500, body: { error: 'x' } } })
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(false)
    expect(r.executed.join('\n')).not.toContain('コンテナレジストリ')
    expect('keptRegistry' in r).toBe(false)
  })

  it('state.json が壊れていても投げない（名前を読めないので、何も言わない）', async () => {
    project({ record: { applicationID: 'app1', clusterID: 'c1' } })
    fs.mkdirSync(path.join(dir, '.sakura-cloud'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.sakura-cloud', 'state.json'), '{ 壊れた', 'utf-8')
    await startServer(APP_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(true)
    expect(r.executed.join('\n')).not.toContain('コンテナレジストリ')
  })

  it('レジストリには触れない（さくらへの要求にレジストリの削除が無い）', async () => {
    project({ record: { clusterID: 'c1' } }); writeState('reg1')
    const calls = await startServer(CLUSTER_GONE)
    await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(calls.filter(c => /registr/i.test(c))).toEqual([])
  })
})

describe('★ 共用型の双子と同じ決まり（借りた・ほかが使う・共用型のアプリがある回）', () => {
  it('★ 借りたレジストリ（registryAdopted:true）＋共用型のアプリが記録にある回は、「不要なら」も手順6も言わない', async () => {
    project({ record: { clusterID: 'c1' } }); writeState('reg1', { adopted: true, apps: true })
    await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.executed.at(-1)).toBe('⚠️ コンテナレジストリ『reg1』は残しました。このプロジェクト用に作ったものではありません。')
    expect(r.executed.join('\n')).not.toContain('不要なら')
    expect(r.executed.join('\n')).not.toContain('手順6')
    expect(r.keptRegistry).toBe(true)
  })
  it('作ったか分からない（印なし）は、月額は言うが「不要なら」は言わない', async () => {
    project({ record: { clusterID: 'c1' } }); writeState('reg1')
    await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    // 印の無い記録 = unknown。writeState の既定（印なし）は「分からない」側に倒れる
    expect(r.executed.at(-1)).toContain('作ったか分かりません')
    expect(r.executed.at(-1)).not.toContain('不要なら')
  })
  it('★ 作った（registryAdopted:false）で、ほかのプロジェクトが使っていない → 名前つきの警告と手順6の案内（共用型のアプリが無いとき）', async () => {
    project({ record: { clusterID: 'c1' } }); writeState('reg1', { adopted: false })
    await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.executed.at(-1)).toBe(NAMED_LINE)
  })
  it('作ったが、共用型のアプリが記録にある回は、月額は言うが手順6へ誘導しない', async () => {
    project({ record: { clusterID: 'c1' } }); writeState('reg1', { adopted: false, apps: true })
    await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.executed.at(-1)).toBe('⚠️ コンテナレジストリ『reg1』が残っています（月額220円・税込）。')
  })
  it('★ ほかのプロジェクトが同じレジストリのアプリを使っている回は、その名前を言い、「不要なら」は言わない', async () => {
    project({ record: { clusterID: 'c1' } }); writeState('reg1', { adopted: false })
    writeState('reg1', { adopted: false, apps: true, at: path.join(path.dirname(dir), 'shop') })
    await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.executed.at(-1)).toBe('⚠️ コンテナレジストリ『reg1』は残しました。ほかのプロジェクト（shop）も使っています。')
  })
})

describe('★ 確認と結果は、同じ1つの読み口（state.json の meta.registryName だけ。env.json は要らない）', () => {
  it('env.json が無く state.json に名前がある回: 確認の事実も結果も、同じレジストリに触れる', async () => {
    project({ record: { clusterID: 'c1' } }); writeState('reg1', { adopted: false })
    expect(fs.existsSync(path.join(dir, 'env.json'))).toBe(false)
    const f = await facts()
    expect(f).toEqual({ name: 'reg1', origin: 'owned', users: [], sharedApps: false })
    const note = dedicatedRegistryNote({ clusterID: 'c1', registry: f })
    await startServer(CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(note).toContain('reg1')
    expect(r.executed.at(-1)).toContain('reg1')
  })
  it('state.json が無い・壊れている回: どちらも名前なし（確認も結果も言わない）', async () => {
    project({ record: { applicationID: 'app1', clusterID: 'c1' } })
    expect((await facts()).name).toBeNull()
    expect(dedicatedRegistryNote({ applicationID: 'app1', registry: await facts() })).toBeNull()
  })
  it('読み口は投げない（プロジェクトのフォルダが不正でも名前なし）', async () => {
    expect((await h.handlers.get('apprunDedicated:registryFacts')!({}, undefined)).name).toBeNull()
  })
  it('共用型で消したあと（resources:[]・meta なし）の専有型の削除: 確認も結果も言わない', async () => {
    project({ record: { applicationID: 'app1', clusterID: 'c1' } })
    fs.mkdirSync(path.join(dir, '.sakura-cloud'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.sakura-cloud', 'state.json'), JSON.stringify({ name: 'myapp', resources: [] }), 'utf-8')
    expect(dedicatedRegistryNote({ applicationID: 'app1', registry: await facts() })).toBeNull()
    await startServer(APP_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.executed.join('\n')).not.toContain('コンテナレジストリ')
  })
})

describe('★ LB・ASG だけが記録に残る回（クラスタ・アプリなし）を消した回の言い方', () => {
  it('LB・ASG・クラスタを消したら名前つきの警告が付く', async () => {
    project({ record: { loadBalancerID: 'l1', asgID: 'a1', clusterID: 'c1' } }); writeState('reg1', { adopted: false })
    await startServer(LB_ASG_CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(true)
    expect(r.executed.at(-1)).toBe(NAMED_LINE)
  })
  it('clusterID の無い記録（LB・ASG だけ）は、teardownFlow が断る（何も消えていない）ので言わない', async () => {
    project({ record: { loadBalancerID: 'l1', asgID: 'a1' } }); writeState('reg1', { adopted: false })
    await startServer(LB_ASG_CLUSTER_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(false)
    expect(r.executed.join('\n')).not.toContain('コンテナレジストリ')
  })
  it('アプリの ID だけが記録に残る回（クラスタの記録なし）も、teardownFlow が断る（何も消えていない）ので言わない', async () => {
    project({ record: { applicationID: 'app1' } }); writeState('reg1', { adopted: false })
    await startServer(APP_GONE)
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(false)
    expect(r.executed.join('\n')).not.toContain('コンテナレジストリ')
  })
})
