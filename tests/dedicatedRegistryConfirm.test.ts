import { describe, it, expect, afterEach } from 'vitest'
import { dedicatedTeardownSpec, readDedicatedRegistry } from '../src/renderer/teardown/targets/dedicated'

// 確認: readRecord が apprunDedicated.registryFacts（state.json を読むだけ。結果と同じ読み口）から事実を読み、notes が DNS の段落の前に1段落を足す。確認そのものは止めない。

const RECORD = { applicationID: 'app1', loadBalancerID: 'l1', clusterID: 'c1', hosts: ['a.example.com'] }
const OWNED = { name: 'reg1', origin: 'owned', users: [], sharedApps: false }
const g = globalThis as any
function install(registryFacts: (d: string) => Promise<unknown>) {
  g.window = { electronAPI: { apprunDedicated: { state: async () => RECORD, registryFacts } } }
}
afterEach(() => { delete g.window })

describe('readRecord が記録にレジストリを載せる', () => {
  it('事実を読めたら registry に載せる', async () => {
    install(async () => OWNED)
    expect(await dedicatedTeardownSpec.readRecord('/p')).toEqual({ ...RECORD, registry: OWNED })
  })
  it('★ 読み口が投げても、確認は出る（readRecord は投げず、名前なし＝レジストリの段落は出ない）', async () => {
    install(async () => { throw new Error('読めない') })
    const rec = await dedicatedTeardownSpec.readRecord('/p')
    expect(rec).toEqual({ ...RECORD, registry: { name: null, origin: 'unknown', users: null, sharedApps: false } })
    const notes = dedicatedTeardownSpec.notes!(rec, [])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('A レコード')
  })
  it('形違い・名前なしは名前なし', async () => {
    for (const reply of [null, undefined, {}, { name: 5 }, { name: '' }, 'x']) {
      install(async () => reply)
      expect((await readDedicatedRegistry('/p')).name).toBeNull()
    }
  })
  it('state が投げたら投げる（流れが確認も実行も出さずに止める）', async () => {
    g.window = { electronAPI: { apprunDedicated: { state: async () => { throw new Error('記録なし') }, registryFacts: async () => OWNED } } }
    await expect(dedicatedTeardownSpec.readRecord('/p')).rejects.toThrow('記録なし')
  })
  it('cloud.teardownRecord（env.json を要る口）は読まない', async () => {
    g.window = { electronAPI: { apprunDedicated: { state: async () => RECORD, registryFacts: async () => OWNED }, cloud: { teardownRecord: async () => { throw new Error('呼んではいけない') } } } }
    expect((await dedicatedTeardownSpec.readRecord('/p')).registry).toEqual(OWNED)
  })
})

describe('notes: レジストリの段落は DNS の段落の前', () => {
  it('名前つきの段落 → DNS の段落', () => {
    const notes = dedicatedTeardownSpec.notes!({ ...RECORD, registry: OWNED as any }, [])
    expect(notes).toHaveLength(2)
    expect(notes[0]).toBe('コンテナレジストリ『reg1』は残り、月額220円（税込）が続きます。')
    expect(notes[1]).toContain('A レコード')
  })
  it('★ 借りたレジストリには「月額が続く」「不要なら」と言わない', () => {
    const notes = dedicatedTeardownSpec.notes!({ ...RECORD, registry: { ...OWNED, origin: 'adopted' } as any }, [])
    expect(notes[0]).toBe('コンテナレジストリ『reg1』は残ります。このプロジェクト用に作ったものではありません。')
  })
  it('registry が無い回は、今までと同じ（DNS の段落だけ）', () => {
    const notes = dedicatedTeardownSpec.notes!(RECORD, [])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('A レコード')
  })
  it('計算資源の ID が無い回（保存場所だけの押し直し）は言わない', () => {
    expect(dedicatedTeardownSpec.notes!({ storageLeftoverBucket: 'b', registry: OWNED } as any, [])).toEqual([])
  })
  it('★ LB・ASG の ID だけが記録に残る回（クラスタ・アプリなし）も、段落が出る（変異: hasCompute から LB・ASG を外すと落ちる）', () => {
    expect(dedicatedTeardownSpec.notes!({ loadBalancerID: 'l1', asgID: 'a1', registry: OWNED } as any, [])[0]).toBe('コンテナレジストリ『reg1』は残り、月額220円（税込）が続きます。')
    expect(dedicatedTeardownSpec.notes!({ asgID: 'a1', registry: OWNED } as any, [])[0]).toContain('reg1')
  })
})
