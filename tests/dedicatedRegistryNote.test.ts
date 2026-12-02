import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { dedicatedRegistryNote, dedicatedRegistryResultLine, registryFactsOf, NO_REGISTRY_FACTS, type DedicatedRegistryFacts } from '../src/shared/dedicatedRegistryNote'
import { REGISTRY_MONTHLY_YEN, SHARED_TEARDOWN_BUTTON_LABEL, keptSharedRegistryNote } from '../src/shared/cloudCost'
import { toTeardownView } from '../src/shared/teardownResult'
import { teardownHeadlineOf } from '../src/renderer/teardown/headline'
import { teardownCardHeadline } from '../src/renderer/teardown/recordHeadline'
import { resumedTeardownView } from '../src/shared/teardownResult'
import { DEDICATED_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/dedicated'
import { summarizeResult } from '../src/main/projectOps'

// 専有型の削除はコンテナレジストリに触れない。残って月額が続くことを、確認と結果が同じ1つの作り手（shared/dedicatedRegistryNote.ts）の文で言う。
// 共用型の双子と同じ決まり: 月額と「不要なら削除」は、このプロジェクトだけのレジストリ（owned で、ほかが使っていない）にだけ言う。

const facts = (o: Partial<DedicatedRegistryFacts> = {}): DedicatedRegistryFacts => ({ name: 'reg1', origin: 'owned', users: [], sharedApps: false, ...o })

describe('dedicatedRegistryNote（確認の1段落）の全分岐', () => {
  const NAMED = `コンテナレジストリ『reg1』は残り、月額${REGISTRY_MONTHLY_YEN}円（税込）が続きます。`

  it('金額は定数（220）から作る', () => {
    expect(REGISTRY_MONTHLY_YEN).toBe(220)
    expect(NAMED).toContain('月額220円（税込）')
  })
  it('計算資源の ID が1つも無い → null（名前があっても言わない）', () => {
    expect(dedicatedRegistryNote({ registry: facts() })).toBeNull()
    expect(dedicatedRegistryNote({ applicationID: '', clusterID: '', registry: facts() })).toBeNull()
    expect(dedicatedRegistryNote({ storageLeftoverBucket: 'b', registry: facts() } as any)).toBeNull()
    expect(dedicatedRegistryNote(null)).toBeNull()
    expect(dedicatedRegistryNote(undefined)).toBeNull()
  })
  it('registry が undefined（読んでいない）→ null', () => {
    expect(dedicatedRegistryNote({ applicationID: 'a1', clusterID: 'c1' })).toBeNull()
  })
  it('このプロジェクトだけのレジストリ → 名前つき（アプリだけでもクラスタだけでも、LB・ASG だけでも）', () => {
    expect(dedicatedRegistryNote({ applicationID: 'a1', registry: facts() })).toBe(NAMED)
    expect(dedicatedRegistryNote({ clusterID: 'c1', registry: facts() })).toBe(NAMED)
    expect(dedicatedRegistryNote({ loadBalancerID: 'l1', registry: facts() })).toBe(NAMED)
    expect(dedicatedRegistryNote({ asgID: 'g1', registry: facts() })).toBe(NAMED)
  })
  it('★ 名前が無い回は、アプリがあっても断定しない（残っているとは確かめていない）', () => {
    expect(dedicatedRegistryNote({ applicationID: 'a1', registry: facts({ name: null }) })).toBeNull()
    expect(dedicatedRegistryNote({ applicationID: 'a1', registry: { ...NO_REGISTRY_FACTS } })).toBeNull()
    expect(dedicatedRegistryNote({ applicationID: 'a1', registry: facts({ name: '' }) })).toBeNull()
  })
  it('★ 借りた・作ったか分からない・ほかが使っているレジストリには「不要なら」「後で消す」と言わない（共用型と同じ keptSharedRegistryNote の文）', () => {
    const rec = { applicationID: 'a1' }
    const adopted = dedicatedRegistryNote({ ...rec, registry: facts({ origin: 'adopted' }) })!
    expect(adopted).toBe('コンテナレジストリ『reg1』は残ります。このプロジェクト用に作ったものではありません。')
    const used = dedicatedRegistryNote({ ...rec, registry: facts({ users: ['shop', 'blog'] }) })!
    expect(used).toBe('コンテナレジストリ『reg1』は残ります。ほかのプロジェクト（shop・blog）も使っています。')
    const unknown = dedicatedRegistryNote({ ...rec, registry: facts({ origin: 'unknown' }) })!
    expect(unknown).toContain('作ったか分かりません')
    const unchecked = dedicatedRegistryNote({ ...rec, registry: facts({ users: null }) })!
    expect(unchecked).toContain('確認できませんでした')
    for (const t of [adopted, used, unknown, unchecked]) {
      expect(t).not.toContain('不要なら')
      expect(t).not.toContain('⚠️')
      // 結果（残しました）の文と、時制だけが違う同じ文
      expect(t.startsWith('コンテナレジストリ『reg1』は残ります')).toBe(true)
    }
  })
})

describe('dedicatedRegistryResultLine（結果の警告の1行）の全分岐', () => {
  const TAIL = `不要なら、【公開】の「共用型」タブの手順6の「${SHARED_TEARDOWN_BUTTON_LABEL}」で削除してください。`
  const run = (registry: DedicatedRegistryFacts | null | undefined, computeRemoved = true) => dedicatedRegistryResultLine({ computeRemoved, registry })

  it('ボタン名は実物（AppRunPanel.tsx のボタンの文字）と同じ全名', () => {
    expect(fs.readFileSync('src/renderer/components/AppRunPanel.tsx', 'utf-8')).toContain(`>${SHARED_TEARDOWN_BUTTON_LABEL}</button>`)
    expect(TAIL).toContain('「🗑 破棄する（削除）」')
  })
  it('このプロジェクトだけのレジストリで、計算資源を消した回 → 名前つきの警告（先頭の ⚠️ は警告へ回す印）', () => {
    expect(run(facts())).toBe(`⚠️ コンテナレジストリ『reg1』が残っています（月額220円・税込）。${TAIL}`)
  })
  it('★ 共用型のアプリが記録にある回は、手順6へ誘導しない（アプリごと破棄の対象になる）', () => {
    const t = run(facts({ sharedApps: true }))!
    expect(t).toBe('⚠️ コンテナレジストリ『reg1』が残っています（月額220円・税込）。')
    expect(t).not.toContain('手順6')
  })
  it('★ 借りた・ほかが使っている・作ったか分からないレジストリは、keptSharedRegistryNote と同じ文（「不要なら」を言わない）', () => {
    for (const f of [facts({ origin: 'adopted' }), facts({ users: ['shop'] }), facts({ origin: 'unknown' }), facts({ users: null })]) {
      const t = run(f)!
      expect(t).toBe(keptSharedRegistryNote({ registryName: 'reg1', origin: f.origin, users: f.users }))
      expect(t).not.toContain('不要なら')
      expect(t).not.toContain('手順6')
    }
  })
  it('★ 名前が無い回は、アプリを消した回でも言わない', () => {
    expect(run(facts({ name: null }))).toBeNull()
    expect(run(null)).toBeNull()
    expect(run(undefined)).toBeNull()
    expect(run({ ...NO_REGISTRY_FACTS })).toBeNull()
  })
  it('計算資源を消していない回（保存場所だけの押し直し・記録の消去）は、名前があっても言わない', () => {
    expect(run(facts(), false)).toBeNull()
    expect(run(facts({ origin: 'adopted' }), false)).toBeNull()
  })
})

describe('registryFactsOf: 画面が受け取った値の形を直す', () => {
  it('形が違えば名前なし・不明な印は unknown・users が配列でなければ null', () => {
    expect(registryFactsOf(undefined)).toEqual(NO_REGISTRY_FACTS)
    expect(registryFactsOf({ name: 5 })).toEqual(NO_REGISTRY_FACTS)
    expect(registryFactsOf({ name: 'r', origin: 'x', users: 'a', sharedApps: 1 })).toEqual({ name: 'r', origin: 'unknown', users: null, sharedApps: false })
    expect(registryFactsOf({ name: 'r', origin: 'adopted', users: ['a'], sharedApps: true })).toEqual({ name: 'r', origin: 'adopted', users: ['a'], sharedApps: true })
  })
})

describe('見出し: レジストリが残った回は「すべて削除しました」と言わない', () => {
  const RAW = { ok: true, appDeleted: true, executed: ['クラスタ『c1』を削除しました', '⚠️ コンテナレジストリ『reg1』が残っています（月額220円・税込）。x'], message: '', remaining: {}, keptRegistry: true }
  it('toTeardownView が keptRegistry を写し、警告へ移す', () => {
    const v = toTeardownView('sakura-apprun-dedicated', RAW)
    expect(v.keptRegistry).toBe(true)
    expect(v.warnings.join('')).toContain('コンテナレジストリ『reg1』が残っています')
    expect(toTeardownView('sakura-apprun-dedicated', { ...RAW, keptRegistry: undefined }).keptRegistry).toBeUndefined()
  })
  it('見出しは doneKeptStorageHeadline「削除しました」', () => {
    const v = toTeardownView('sakura-apprun-dedicated', RAW)
    expect(teardownHeadlineOf(v, DEDICATED_TEARDOWN_WORDS).text).toBe('削除しました')
    const clean = toTeardownView('sakura-apprun-dedicated', { ...RAW, keptRegistry: undefined })
    expect(teardownHeadlineOf(clean, DEDICATED_TEARDOWN_WORDS).text).toBe('すべて削除しました')
  })
  it('失敗の回は keptRegistry を読まない（成否が先）', () => {
    const v = toTeardownView('sakura-apprun-dedicated', { ...RAW, ok: false })
    expect(v.keptRegistry).toBeUndefined()
    expect(teardownHeadlineOf(v, DEDICATED_TEARDOWN_WORDS).text).toBe('削除できませんでした')
  })
  it('共用型・HANAMII の応答に keptRegistry が付いていても写さない（専有型の印）', () => {
    expect(toTeardownView('sakura-apprun', { ok: true, executed: [], message: '', keptRegistry: true }).keptRegistry).toBeUndefined()
  })
  it('★ 開き直した記録（summarizeResult → resumedTeardownView）からも、同じ見出しになる（その場の返り値でだけ立つ変異で落ちる）', () => {
    const rec = summarizeResult(RAW)
    expect(rec.extra.keptRegistry).toBe(true)
    const v = resumedTeardownView('sakura-apprun-dedicated', rec as any)
    expect(v.keptRegistry).toBe(true)
    expect(teardownHeadlineOf(v, DEDICATED_TEARDOWN_WORDS).text).toBe('削除しました')
    const card = teardownCardHeadline({ target: 'sakura-apprun-dedicated', op: '削除', result: rec } as any)!
    expect(card.text.endsWith('：削除しました')).toBe(true)
    expect(card.text).not.toContain('すべて削除しました')
  })
})
