import { describe, it, expect } from 'vitest'
import { defaultCreationBrain, creationModelShown, creationProjectAi } from '../src/renderer/newProjectAgent'

describe('defaultCreationBrain — 新規プロジェクト作成の「担当AI」既定選択', () => {
  it('両方のキーあり・Claude頭脳モードon・保存無し → claude', () => {
    expect(defaultCreationBrain({ hasSakuraKey: true, hasClaudeKey: true, claudeModeOn: true, saved: null })).toBe('claude')
  })

  it('両方のキーあり・Claude頭脳モードoff・保存無し → sakura', () => {
    expect(defaultCreationBrain({ hasSakuraKey: true, hasClaudeKey: true, claudeModeOn: false, saved: null })).toBe('sakura')
  })

  it('さくらのキーのみ → sakura（claudeModeOn/保存値に関わらず）', () => {
    expect(defaultCreationBrain({ hasSakuraKey: true, hasClaudeKey: false, claudeModeOn: true, saved: null })).toBe('sakura')
    expect(defaultCreationBrain({ hasSakuraKey: true, hasClaudeKey: false, claudeModeOn: false, saved: 'claude' })).toBe('sakura')
  })

  it('Claudeのキーのみ → claude（claudeModeOff でも）', () => {
    expect(defaultCreationBrain({ hasSakuraKey: false, hasClaudeKey: true, claudeModeOn: false, saved: null })).toBe('claude')
  })

  it('どちらのキーも無い → null（選択欄を出さない）', () => {
    expect(defaultCreationBrain({ hasSakuraKey: false, hasClaudeKey: false, claudeModeOn: true, saved: 'claude' })).toBeNull()
  })

  it('保存値が使えるときはそれを優先する（claudeModeOn と逆でも）', () => {
    expect(defaultCreationBrain({ hasSakuraKey: true, hasClaudeKey: true, claudeModeOn: true, saved: 'sakura' })).toBe('sakura')
    expect(defaultCreationBrain({ hasSakuraKey: true, hasClaudeKey: true, claudeModeOn: false, saved: 'claude' })).toBe('claude')
  })

  it('保存値が使えない（対応するキーが無い）場合は既定へフォールバックする', () => {
    // saved='claude' だが Claude キーが無い → claudeの優先は無効化され、さくらのみ判定にフォールバック
    expect(defaultCreationBrain({ hasSakuraKey: true, hasClaudeKey: false, claudeModeOn: false, saved: 'claude' })).toBe('sakura')
    // saved='sakura' だがさくらのキーが無い → claudeのみ判定にフォールバック
    expect(defaultCreationBrain({ hasSakuraKey: false, hasClaudeKey: true, claudeModeOn: false, saved: 'sakura' })).toBe('claude')
  })

  it('保存値が不正な文字列（破損データ）でも無視して通常判定になる', () => {
    expect(defaultCreationBrain({ hasSakuraKey: true, hasClaudeKey: true, claudeModeOn: true, saved: 'unknown' })).toBe('claude')
  })
})

describe('creationModelShown — 新規作成のモデルの欄に出す値', () => {
  it('選んだものが一覧にあればそれ', () => {
    expect(creationModelShown('b', ['a', 'b'], 'a')).toBe('b')
  })
  it('選んでいなければ既定', () => {
    expect(creationModelShown(null, ['a', 'b'], 'a')).toBe('a')
  })
  it('選んだものが一覧に無ければ既定', () => {
    expect(creationModelShown('gone', ['a', 'b'], 'a')).toBe('a')
  })
  it('一覧が空（未取得）なら選んだもの、無ければ既定', () => {
    expect(creationModelShown('b', [], 'a')).toBe('b')
    expect(creationModelShown(null, [], 'a')).toBe('a')
  })
})

describe('creationProjectAi — 新規作成の記憶の形（モデルは既定と違うときだけ）', () => {
  const o = { claudeModelId: 'c-def', claudeDefault: 'c-def', sakuraModelId: 's1', sakuraDefault: 's-def' }
  it('Claude: 欄が既定と同じならモデルを入れない・違えば入れる（さくらのモデルは入れない）', () => {
    expect(creationProjectAi({ ...o, brain: 'claude' })).toEqual({ brain: 'claude' })
    expect(creationProjectAi({ ...o, brain: 'claude', claudeModelId: 'c-other' })).toEqual({ brain: 'claude', claudeModel: 'c-other' })
  })
  it('さくら: 同じ規則（Claude のモデルは入れない）', () => {
    expect(creationProjectAi({ ...o, brain: 'sakura', sakuraModelId: 's-def' })).toEqual({ brain: 'sakura' })
    expect(creationProjectAi({ ...o, brain: 'sakura' })).toEqual({ brain: 'sakura', sakuraModel: 's1' })
  })
  it('モデルが空なら AI だけ・AI を選べない（null）ときは記憶を作らない', () => {
    expect(creationProjectAi({ ...o, brain: 'claude', claudeModelId: '' })).toEqual({ brain: 'claude' })
    expect(creationProjectAi({ ...o, brain: null })).toBeNull()
  })
})
