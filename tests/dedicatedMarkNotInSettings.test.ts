import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// ── P-156（検分の指摘 1・2）: 専有型の印（storageLeftoverBucket(s)）のうち、設定（.sakura-cloud/env.json）に名前が見つからないもの ──────────────────
// Koto は消せず、印も下ろさない（印が、残った保存場所に辿る唯一の手がかり）。だから、押すと断られる道へ利用者を案内しない。
//   1. 判断は shared の dedicatedMarksNotInSettings の1つ（名前の突き合わせ）
//   2. 手順6の 🗄️ の行・プロジェクトの削除の止めの文が、「もう一度押すと削除します」「手順6で削除してから」と言わない
//   3. main: 設定に別の保存場所があるときは、その分だけを削除し、設定に無い印は下ろさずに残す（黙って下ろさない）
// 期待の文は書き下す（作り手を通すと、お金・確かめる場所の断りを抜いても落ちない）。

vi.mock('electron', async () => (await import('./dedicatedTeardownShellMocks')).electronMock())
vi.mock('../src/main/cloud/storageAdapter', async (orig) => (await import('./dedicatedTeardownShellMocks')).storageAdapterMock(await orig()))
vi.mock('../src/main/cloud/apprunDedicatedApply', async (orig) => (await import('./dedicatedTeardownShellMocks')).applyMock(await orig()))
vi.mock('../src/main/publishMetaFs', async (orig) => (await import('./dedicatedTeardownShellMocks')).publishMetaMock(await orig()))
vi.mock('../src/main/cloud/storageForTarget', async (orig) => (await import('./dedicatedTeardownShellMocks')).storageForTargetMock(await orig()))

import { registerApprunDedicatedHandlers } from '../src/main/ipc/apprunDedicated'
import { readApprunDedicatedFs } from '../src/main/publishMetaFs'
import { dedicatedMarksNotInSettings, storageLeftoverBlockText, storageMarkNotInSettingsText, storageMarkRemovedLine, storageMarkRemovableNote, storageMarkRemovalQuestion } from '../src/shared/teardownSupport'
import { storageLeftoverNoteFor } from '../src/renderer/apprunDedicatedActions'
import { shownTeardown } from './shownFromEnv'
import { h } from './dedicatedTeardownShellMocks'
import { AUTH, EVENT, setupEach, teardownEach, project, targetsOf } from './dedicatedTeardownShellHarness'

registerApprunDedicatedHandlers({} as any)
const teardown = shownTeardown(h.handlers.get('apprunDedicated:teardown')!)

const X = 'koto-data-x'
const Y = 'koto-data-y'
const NOT_FOUND = 'は設定（.sakura-cloud/env.json）に無いため、Koto から削除できません。'
  + '残っていると月額が続きます。'
  + 'コントロールパネルで確認してください。'

describe('dedicatedMarksNotInSettings: 印の名前のうち、設定に名前が見つからないもの', () => {
  it('★★★ 名前で突き合わせる。0件・別の名前だけ・一部だけ・形の読めない要素・複数形と単数の両方', () => {
    expect(dedicatedMarksNotInSettings({ storageLeftoverBucket: X }, [])).toEqual([X])
    expect(dedicatedMarksNotInSettings({ storageLeftoverBucket: X }, [{ bucket: Y }])).toEqual([X])
    expect(dedicatedMarksNotInSettings({ storageLeftoverBuckets: [X, Y] }, [{ bucket: Y }, { bucket: Y }])).toEqual([X])
    expect(dedicatedMarksNotInSettings({ storageLeftoverBuckets: [X, Y] }, [{ bucket: Y }, { bucket: X }])).toEqual([])
    expect(dedicatedMarksNotInSettings({ storageLeftoverBucket: X }, [null, { bucket: 5 }, { bucket: '' }, undefined] as any)).toEqual([X])
    expect(dedicatedMarksNotInSettings({}, [{ bucket: Y }])).toEqual([])
    expect(dedicatedMarksNotInSettings(null, null)).toEqual([])
  })
})

describe('手順6の 🗄️ の行（storageLeftoverNoteFor）', () => {
  const REC = { storageLeftoverBuckets: [X, Y] }
  it('★★★ 設定を読めた回: 設定に無い印は「Koto からは削除できません」、ある印だけが「もう一度押すと削除します」。keep の名前は入れない', () => {
    // 設定に名前のある保存場所が1件も無く、資源の ID も無い回（C）は、押すと「記録を外す」確認が出る（保存場所は削除しない）
    expect(storageLeftoverNoteFor({ storageLeftoverBucket: X }, [], true))
      .toBe(`保存場所『${X}』は設定（.sakura-cloud/env.json）に無いため、Koto から削除できません。`
        + '残っていると月額が続きます。コントロールパネルで確認してから「すべて削除する」を押すと、記録を消去できます。')
    // 設定に別の保存場所があるだけの回は、記録を外す道が無い（今までの文）
    expect(storageLeftoverNoteFor({ storageLeftoverBucket: X }, [{ bucket: Y }], true))
      .toBe(`保存場所『${X}』${NOT_FOUND}消しても、この表示は残ります。`)
    // 資源の ID がある回は、記録を外す確認は出ない（今までの文）
    expect(storageLeftoverNoteFor({ clusterID: 'c1', storageLeftoverBucket: X }, [], true))
      .toBe(`保存場所『${X}』${NOT_FOUND}消しても、この表示は残ります。`)
    const t = storageLeftoverNoteFor(REC, [{ bucket: Y }], true)
    expect(t).toBe(`保存場所『${Y}』が残っています。月額が続くため、再度「すべて削除する」を押してください。保存場所『${X}』${NOT_FOUND}消しても、この表示は残ります。`)
    expect(storageLeftoverNoteFor(REC, [{ bucket: Y, keep: { risk: 'twin', folders: ['c'] } }, { bucket: X }], true))
      .toBe(`保存場所『${X}』が残っています。月額が続くため、再度「すべて削除する」を押してください。`)
  })
  it('★★ 設定を読めていない回: 設定に無いとは言えないので、今までの文のまま', () => {
    expect(storageLeftoverNoteFor({ storageLeftoverBucket: X }, [], false)).toBe(`保存場所『${X}』が残っています。月額が続くため、再度「すべて削除する」を押してください。`)
  })
})

describe('プロジェクトの削除の止めの文（storageLeftoverBlockText）', () => {
  const GO6 = `保存場所『${Y}』が残っています。月額が続くため、専有型タブの手順6で削除し、再度プロジェクトを削除してください。`
  it('★★★ 全部が設定に無い回は手順6へ案内せず、コントロールパネルで確かめる文。設定にある分があれば、その分だけ手順6へ案内する', () => {
    const only = storageLeftoverBlockText([X], [X])
    expect(only).toBe(`保存場所『${X}』${NOT_FOUND}消しても、プロジェクトは削除できません。`)
    expect(only).not.toContain('手順6')
    expect(storageLeftoverBlockText([X, Y], [X]))
      .toBe(`保存場所『${X}』${NOT_FOUND}消しても、プロジェクトは削除できません。`
        + GO6)
    expect(storageLeftoverBlockText([Y]), '材料を渡さない回は、残った分の文だけ').toBe(GO6)
  })
})

describe('画面の文: 確かめる場所と、次の操作を落とさない（P-156）', () => {
  it('★★★ storageMarkNotInSettingsText: 設定に名前のある保存場所がもう無い回だけ「記録を外せます」。そうでない回は「このまま残ります」', () => {
    const removable = storageMarkNotInSettingsText([X], true)
    expect(removable).toBe(`前回の削除で残った保存場所『${X}』${NOT_FOUND}再度削除すると、記録を消去できます。`)
    expect(removable).not.toContain('このまま残ります')
    for (const flag of [false, undefined]) {
      const t = flag === undefined ? storageMarkNotInSettingsText([X]) : storageMarkNotInSettingsText([X], flag)
      expect(t).toBe(`前回の削除で残った保存場所『${X}』${NOT_FOUND}消しても、手順6の表示は残り、プロジェクトは削除できません。`)
    }
  })

  it('★★★ 記録を外したあとの1行・手順6の 🗄️ の行・止めの文は、確かめる場所（コントロールパネル）と、残っていれば月額が続くことを言う。名前が複数なら「これらの保存場所」', () => {
    expect(storageMarkRemovedLine([X])).toBe(`保存場所『${X}』の記録を消去しました。残っていると月額が続くため、コントロールパネルで確認してください。`)
    expect(storageMarkRemovableNote([X])).toContain('コントロールパネルで確認してから「すべて削除する」を押すと、記録を消去できます。')
    expect(storageLeftoverBlockText([X], [X], true)).toContain('確認してから、')
    expect(storageMarkRemovalQuestion([X])).toBe('記録を消去すると、Koto に保存場所の名前が出なくなります。')
    expect(storageMarkRemovalQuestion([X, Y])).toBe('記録を消去すると、Koto に保存場所の名前が出なくなります。')
    // 見出し（削除していません）と重ねて言い直さない
    expect(storageMarkRemovedLine([X])).not.toContain('削除していません')
    expect(storageMarkRemovableNote([X])).not.toContain('保存場所は削除しません')
  })
})

describe('main: 設定に無い印を、黙って下ろさない', () => {
  let dir = ''
  beforeEach(() => { dir = setupEach() })
  afterEach(() => { teardownEach() })
  const marks = () => { const r = readApprunDedicatedFs(dir); return [r.storageLeftoverBucket ?? null, r.storageLeftoverBuckets ?? null] }

  it('★★★ 印 X・設定 [Y]（計算資源なし）: Y だけを削除し、X の印は下ろさず、削除できないと言う（ok:false・行は残る）', async () => {
    project({ storage: [Y], record: { storageLeftoverBucket: X, storageLeftoverBuckets: [X] } })
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(h.deletedBuckets).toEqual([Y])
    expect(r.ok).toBe(false)
    // Y は消えて env.json から外れ、設定に名前のある保存場所が0件になった＝次に手順6を押すと「記録を外す」確認が出る（「このまま残ります」と言わない）
    expect(r.message).toBe(`前回の削除で残った保存場所『${X}』${NOT_FOUND}再度削除すると、記録を消去できます。`)
    expect(r.message).not.toContain('このまま残ります')
    expect(r.executed.some((l: string) => l.includes(Y))).toBe(true)
    expect(marks()).toEqual([X, [X]])
    expect(targetsOf()).toContain('sakura-apprun-dedicated')
  })

  it('★★ 印 X と Y・設定 [Y]: Y を片づけた分だけ下ろし、X が残る（X の名前は印に残る）', async () => {
    project({ storage: [Y], record: { storageLeftoverBucket: X, storageLeftoverBuckets: [X, Y] } })
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(h.deletedBuckets).toEqual([Y])
    expect(r.ok).toBe(false)
    expect(marks()).toEqual([X, [X]])
  })

  it('★★ 対照: 印がすべて設定にある回は、今までどおり ok:true で印を全部下ろす', async () => {
    project({ storage: [Y], record: { storageLeftoverBucket: Y, storageLeftoverBuckets: [Y] } })
    const r = await teardown(EVENT, dir, AUTH, { confirmed: true })
    expect(r.ok).toBe(true)
    expect(marks()).toEqual([null, null])
  })
})
