import { describe, it, expect, beforeEach } from 'vitest'
import { withMetaPatch } from '../src/shared/publishMeta'
import { nameFieldOf, sendNameOf, createdNewProject, publishRecordPatch, readRecordedHanamii } from '../src/renderer/components/hanamii/publishName'

// P-154: 公開し直しで、記録の HANAMII のプロジェクト名がフォルダ名に書き換わった。
// 助け手（publishName.ts）の決め方を見る。画面を通した確かめは tests/hanamiiPublishNamePanel.test.ts。

let disk: Record<string, unknown>
beforeEach(() => {
  ;(globalThis as any).window = { electronAPI: { fs: { readFile: async () => JSON.stringify(disk) } } }
})

const REST = { workspaceId: 'ws', envs: [], tokenId: 't', healthCheck: { enabled: false, path: '/' } }

/** 画面と同じ手順（読む→名前を決める→記録へ当てる）。当てたあとの記録を返す。 */
async function publishAndRecord(o: { typed: string; statePid: string | null; resultPid: string | null; ok: boolean; folder: string }) {
  const before = await readRecordedHanamii('/p')
  const sent = sendNameOf({ projectId: o.statePid ?? before.projectId, recordedName: before.name, typed: o.typed, projName: o.folder })
  if (!o.ok || !o.resultPid) return { sent, after: disk }
  const created = createdNewProject({ resultProjectId: o.resultPid, diskProjectId: before.projectId, stateProjectId: o.statePid })
  const patch = publishRecordPatch({ projectId: o.resultPid, ...REST }, { created, name: sent })
  return { sent, after: withMetaPatch(disk, { publish: { hanamii: patch } }) as any }
}

describe('公開名の欄', () => {
  it('projectId と name があるとき、name を出して編集できない', () => {
    expect(nameFieldOf({ projectId: 'p1', recordedName: 'r7-data-1127', typed: '' })).toEqual({ value: 'r7-data-1127', editable: false })
  })
  it('projectId があって name が無いとき、空のまま（名前を作らない）', () => {
    expect(nameFieldOf({ projectId: 'p1', recordedName: null, typed: '' })).toEqual({ value: '', editable: false })
  })
  it('projectId が無いとき、入力どおりで編集できる', () => {
    expect(nameFieldOf({ projectId: null, recordedName: 'old', typed: 'abc' })).toEqual({ value: 'abc', editable: true })
  })
})

describe('公開のあとの記録の name', () => {
  it('公開し直し（成功）で name が変わらない・HANAMII へも記録の名前を渡す', async () => {
    disk = { publish: { hanamii: { projectId: 'p1', name: 'r7-data-1127' } } }
    const r = await publishAndRecord({ typed: '', statePid: null, resultPid: 'p1', ok: true, folder: '5c-r7-data' })
    expect(r.sent).toBe('r7-data-1127')
    expect(r.after.publish.hanamii.name).toBe('r7-data-1127')
    expect(r.after.publish.hanamii.projectId).toBe('p1')
  })
  it('公開し直しで記録に name が無いとき、name を書かない', async () => {
    disk = { publish: { hanamii: { projectId: 'p1' } } }
    const r = await publishAndRecord({ typed: '', statePid: 'p1', resultPid: 'p1', ok: true, folder: 'my-app' })
    expect('name' in r.after.publish.hanamii).toBe(false)
  })
  it('最初の公開で空ならフォルダ名を送り、作れた回に name を書く', async () => {
    disk = {}
    const ok = await publishAndRecord({ typed: '', statePid: null, resultPid: 'p9', ok: true, folder: 'My_App' })
    expect(ok.sent).toBe('my-app')
    expect(ok.after.publish.hanamii.name).toBe('my-app')
  })
  it('破棄のあとの作り直し（projectId 無し・name は古い記録）では、新しい projectId の回に入力の名前を書く', async () => {
    disk = { publish: { hanamii: { name: 'old-name' } } }
    const r = await publishAndRecord({ typed: 'brand-new', statePid: null, resultPid: 'p2', ok: true, folder: 'x' })
    expect(r.after.publish.hanamii.name).toBe('brand-new')
  })
  it('画面の写しの projectId が古くても、ディスクの記録を正にする', async () => {
    disk = { publish: { hanamii: { projectId: 'p1', name: 'kept' } } }
    // 画面は projectId 無し（古い写し）だが、ディスクにはある。main は p1 へ公開し直す。
    const r = await publishAndRecord({ typed: '', statePid: null, resultPid: 'p1', ok: true, folder: 'folder' })
    expect(r.after.publish.hanamii.name).toBe('kept')
  })
})
