// tests/w-publishA-wording.test.ts
//
// 画面の言葉の言い換え（docs/wording-decisions.md の「作者の決定」）のうち、
// 担当キー publishA（共用型 AppRun とクラウドの中身）で「振る舞い」を変えたものを固定する。
//
// 掟10 の考え方に沿い、文字列の grep ではなく**実際に純関数を呼んで**出力を確かめる
// （呼べない画面のJSX条件だけは、ソースの当て先を一意に絞ったうえで確認する）。
//
// 対象:
//   W-3・W-15: computePlan（バケット→保存場所、削除文言）
//   W-61     : storageCostNote（専用の保存場所の説明）
//   W-13     : adoptedRegistryNote（コンテナレジストリ併記。プロジェクト削除の注記は 3A-5b で消えた）
//   W-98     : buildSwitchConfirmMessage（「配分」を使わない）
//   W-64・W-78・W-13: importPlanNotes・importDoneNotes（インポートの案内文）
//   W-77     : ImportFromPublishedPanel.tsx の「認証情報を開く」表示条件（状態で判定）

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { computePlan } from '../src/main/cloud/planner'
import { emptyState, type EnvState, type ResourceRef } from '../src/main/cloud/state'
import { defaultSpec, type EnvSpec } from '../src/main/cloud/spec'
import { storageCostNote } from '../src/shared/objectStorage'
import { adoptedRegistryNote } from '../src/shared/cloudCost'
import { buildSwitchConfirmMessage } from '../src/renderer/rollbackSwitch'
import { importPlanNotes, importDoneNotes } from '../src/renderer/importProject'

const ROOT = join(__dirname, '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8')

function withBucket(spec: EnvSpec): EnvSpec {
  spec.persistence.objectStorage = [
    { bucket: `${spec.name}-data`, prefix: `projects/${spec.name}/`, shared: true, consentedAt: '2026-08-14T00:00:00.000Z' },
  ]
  return spec
}

describe('W-3/W-15: computePlan の保存場所の文言（バケットではなく保存場所と呼ぶ）', () => {
  it('保存場所の create の説明（使用）に「保存場所」が出て「バケット」は出ない', () => {
    const spec = withBucket(defaultSpec({ name: 'myapp', hasDockerfile: false }))
    const state: EnvState = emptyState(spec.name, spec.backend)
    const plan = computePlan(spec, state)
    const create = plan.actions.find(a => a.kind === 'bucket' && a.type === 'create')
    expect(create).toBeDefined()
    expect(create!.description).toContain('保存場所')
    // G-6: 公開は保存場所を作らない。「用意」ではなく「使用（新規作成なし）」と言う
    expect(create!.description).toContain('使用')
    expect(create!.description).not.toContain('用意')
    expect(create!.description).not.toContain('バケット')
  })

  it('保存場所（データ）を削除するときの説明が「…のデータを削除（元に戻せません）」で、共有先を巻き込む言い方をしない', () => {
    // spec からバケットを外し（＝もう要求しない）、state 側にだけ残す → delete が生成される。
    const spec = defaultSpec({ name: 'myapp', hasDockerfile: false })
    const resources: ResourceRef[] = [
      { kind: 'apprun-app', id: 'app-1', stateful: false, key: `apprun-app:${spec.name}` },
      { kind: 'bucket', id: 'bucket-1', stateful: true, key: `bucket:${spec.name}-data` },
    ]
    const state: EnvState = { name: spec.name, backend: spec.backend, resources }
    const plan = computePlan(spec, state)
    const del = plan.actions.find(a => a.kind === 'bucket' && a.type === 'delete')
    expect(del).toBeDefined()
    expect(del!.description).toContain('保存場所')
    expect(del!.description).toContain('のデータを削除（元に戻せません）')
    // W-3 の注意: 「バケット『…』を削除」は共有のときに言い過ぎになるため使わない。
    expect(del!.description).not.toContain('バケット')
    expect(plan.hasStatefulDelete).toBe(true)
  })
})

describe('W-61: storageCostNote の「専用」側は、設定画面の文脈に合う文になっている', () => {
  it('専用モード: 月額と「作る前に確認」を含み、旧文の断定（いま作って課金）は含まない', () => {
    const note = storageCostNote('dedicated', 495)
    expect(note).toContain('495')
    expect(note).toContain('専用の保存場所')
    expect(note).toContain('作る前に確認')
    // 旧文「このプロジェクト専用の保存場所を作ります」は、設定画面には無い「このプロジェクト」を含み誤解させていた。
    expect(note).not.toContain('このプロジェクト専用')
  })

  it('共有モードの文は変えていない', () => {
    const note = storageCostNote('shared', 495)
    expect(note).toContain('共有')
    // 2026-12-01: 「保存場所全体で月額…円」は外した（費用が増えないことだけを言う）
    expect(note).toContain('追加の費用はかかりません')
  })

  it('Markdown 記法を含まない（掟5）', () => {
    expect(storageCostNote('dedicated', 495)).not.toMatch(/\*\*|__|`/)
    expect(storageCostNote('shared', 495)).not.toMatch(/\*\*|__|`/)
  })
})

describe('W-13: cloudCost.ts のコンテナレジストリの呼び名', () => {
  it('adoptedRegistryNote は「コンテナレジストリ」と言い、「イメージの置き場」というたとえは使わない', () => {
    const note = adoptedRegistryNote('reg1')
    expect(note).toContain('コンテナレジストリ『reg1』は、このプロジェクト用に作ったものではありません')
    // 0.6.21（作者の決定 2026-10-01）: 「イメージの置き場（コンテナレジストリ）」は「コンテナレジストリ」だけにした
    expect(note).not.toContain('イメージの置き場')
  })
})

describe('W-98: buildSwitchConfirmMessage は「配分」という専門用語を使わない', () => {
  it('split のとき、確認文に「配分」を含まず、状態が失われることを伝える', () => {
    const msg = buildSwitchConfirmMessage({ versionName: 'v2', label: 'v2', isSplit: true })
    expect(msg).not.toContain('配分')
    expect(msg).toContain('失われます')
  })

  it('split でないとき、状態の断りは付かない', () => {
    const msg = buildSwitchConfirmMessage({ versionName: 'v2', label: 'v2', isSplit: false })
    expect(msg).not.toContain('配分')
    expect(msg).not.toContain('分けて見せている')
  })
})

describe('W-64/W-78/W-13: importProject.ts の案内文', () => {
  it('AppRun の引き継ぎ未定（intent 未指定）のとき、「控えます」ではなく読み取って残すと案内する', () => {
    const notes = importPlanNotes({ target: 'sakura-apprun', publishDirLabel: 'public' })
    const joined = notes.join('\n')
    expect(joined).toContain('ポートなどの設定は、メモとして残します')
    // 「控えます」は「やめておく」とも読めるため使わない（W-78）。
    expect(joined).not.toContain('設定は控えます')
  })

  it('AppRun を引き継ぐとき、「コンテナレジストリ」と言い、「イメージの置き場」というたとえは使わない（W-13 → 0.6.21）', () => {
    const notes = importPlanNotes({
      target: 'sakura-apprun',
      publishDirLabel: 'public',
      intent: 'update',
      adopt: { blocker: null, reusesRegistry: false, specName: 'myapp', appName: 'myapp', warnings: [] } as any,
    })
    const joined = notes.join('\n')
    expect(joined).toContain('コンテナレジストリが1つ増え、月額')
    expect(joined).not.toContain('イメージの置き場')
  })

  it('履歴の起点ができたとき、「何をしても、ここへ戻せます」と言い切らず、50件で消えることを添える（W-64）', () => {
    const notes = importDoneNotes({ fileCount: 3, historySnapshotId: 'snap-1' })
    const joined = notes.join('\n')
    expect(joined).toContain('50件')
    expect(joined).not.toContain('何をしても、ここへ戻せます')
  })
})

describe('W-77: ImportFromPublishedPanel.tsx の「認証情報を開く」は文言ではなく未登録の状態で出す', () => {
  const src = read('src/renderer/components/ImportFromPublishedPanel.tsx')

  it('もう文字列一致 error.includes(...) では判定しない（さくらのクラウド側でもボタンが出るように直した変更が戻っていないか）', () => {
    expect(src).not.toContain("error.includes('トークンが登録されていません')")
  })

  it('「認証情報を開く」ボタンは keys.length === 0（未登録という状態）で出す', () => {
    const idx = src.indexOf('認証情報を開く')
    expect(idx).toBeGreaterThan(-1)
    const before = src.slice(Math.max(0, idx - 200), idx)
    expect(before).toContain('keys.length === 0')
  })

  it('Vercel 未登録の案内は「トークンが未登録です。「認証情報」で登録してください。」で統一されている', () => {
    const count = (src.match(/トークンが未登録です。「認証情報」で登録してください。/g) ?? []).length
    expect(count).toBeGreaterThanOrEqual(2)
    expect(src).not.toContain('Vercel のキー（トークン）が登録されていません')
  })
})
