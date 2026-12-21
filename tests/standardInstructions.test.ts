// 標準指示の保存・決め方・知らせ（renderer/standardInstructions.ts）。偽の localStorage で動かす。
import { describe, it, expect, beforeEach, vi } from 'vitest'

function stub(opts: { throwGet?: boolean; throwSet?: boolean } = {}) {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => { if (opts.throwGet) throw new Error('blocked'); return store.has(k) ? store.get(k)! : null },
    setItem: (k: string, v: string) => { if (opts.throwSet) throw new Error('quota'); store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
  })
  vi.stubGlobal('window', { dispatchEvent: () => true })
  return store
}

const EMPTY = { slots: [{ name: '', body: '' }, { name: '', body: '' }, { name: '', body: '' }], defaultChoice: 'none' }

describe('standardInstructions', () => {
  let si: typeof import('../src/renderer/standardInstructions')
  let sig: typeof import('../src/renderer/standardInstructionSignal')
  let pa: typeof import('../src/renderer/projectAi')
  let store: Map<string, string>

  beforeEach(async () => {
    vi.resetModules()
    store = stub()
    si = await import('../src/renderer/standardInstructions')
    sig = await import('../src/renderer/standardInstructionSignal')
    pa = await import('../src/renderer/projectAi')
  })

  describe('読む', () => {
    it('何も無ければ空の3枠・使わない', () => {
      expect(si.readStandardInstructions()).toEqual(EMPTY)
    })
    it('壊れた JSON・版違い・3枠でない → 空の3枠', () => {
      store.set(si.STANDARD_INSTRUCTIONS_KEY, '{oops')
      expect(si.readStandardInstructions()).toEqual(EMPTY)
      store.set(si.STANDARD_INSTRUCTIONS_KEY, JSON.stringify({ v: 2, slots: EMPTY.slots, defaultChoice: 's1' }))
      expect(si.readStandardInstructions()).toEqual(EMPTY)
      store.set(si.STANDARD_INSTRUCTIONS_KEY, JSON.stringify({ v: 1, slots: [{ name: 'a', body: 'b' }], defaultChoice: 's1' }))
      expect(si.readStandardInstructions()).toEqual(EMPTY)
      store.set(si.STANDARD_INSTRUCTIONS_KEY, JSON.stringify({ v: 1, slots: 'x', defaultChoice: 's1' }))
      expect(si.readStandardInstructions()).toEqual(EMPTY)
    })
    it('枠ごとに name・body が文字列でなければ空・defaultChoice が不正なら none', () => {
      store.set(si.STANDARD_INSTRUCTIONS_KEY, JSON.stringify({
        v: 1, slots: [{ name: 5, body: 'ok' }, { name: 'n', body: null }, 7], defaultChoice: 'zzz',
      }))
      const s = si.readStandardInstructions()
      expect(s.slots[0]).toEqual({ name: '', body: 'ok' })
      expect(s.slots[1]).toEqual({ name: 'n', body: '' })
      expect(s.slots[2]).toEqual({ name: '', body: '' })
      expect(s.defaultChoice).toBe('none')
    })
    it('読むときも上限で切る', () => {
      store.set(si.STANDARD_INSTRUCTIONS_KEY, JSON.stringify({
        v: 1, slots: [{ name: 'あ'.repeat(30), body: '😀'.repeat(2100) }, { name: '', body: '' }, { name: '', body: '' }], defaultChoice: 's1',
      }))
      const s = si.readStandardInstructions()
      expect(Array.from(s.slots[0].name)).toHaveLength(20)
      expect(Array.from(s.slots[0].body)).toHaveLength(2000)
      expect(s.defaultChoice).toBe('s1')
    })
  })

  describe('書く', () => {
    it('枠を書いて読み戻せる・ほかの枠と既定は変わらない', () => {
      expect(si.writeStandardInstructionSlot('s2', { name: '英語', body: '英語で答える' })).toBe(true)
      expect(si.writeDefaultStandardInstruction('s2')).toBe(true)
      expect(si.writeStandardInstructionSlot('s1', { body: 'x' })).toBe(true)
      const s = si.readStandardInstructions()
      expect(s.slots[1]).toEqual({ name: '英語', body: '英語で答える' })
      expect(s.slots[0]).toEqual({ name: '', body: 'x' })
      expect(s.defaultChoice).toBe('s2')
    })
    it('名前は20字・本文は2,000字で切る。本文は整えない（前後の空白・改行を保つ）', () => {
      si.writeStandardInstructionSlot('s1', { name: 'あ'.repeat(25), body: '  ' + '😀'.repeat(2100) })
      const s = si.readStandardInstructions()
      expect(Array.from(s.slots[0].name)).toHaveLength(20)
      expect(Array.from(s.slots[0].body)).toHaveLength(2000)
      expect(s.slots[0].body.startsWith('  ')).toBe(true)
      si.writeStandardInstructionSlot('s1', { body: ' a\r\n ' })
      expect(si.readStandardInstructions().slots[0].body).toBe(' a\r\n ')
    })
    it('★ 書く口が切っている（生の保存値で見る。読む側の切りでは通らない）', () => {
      si.writeStandardInstructionSlot('s1', { name: 'あ'.repeat(21), body: 'い'.repeat(2001) })
      const raw = JSON.parse(store.get('koto_standard_instructions')!)
      expect(Array.from(raw.slots[0].body)).toHaveLength(2000)
      expect(Array.from(raw.slots[0].name)).toHaveLength(20)
    })
    it('既定の枠の本文を空にしても記録の既定は変えない・本文の間は使わない扱い・書き直すと既定に戻る', () => {
      si.writeStandardInstructionSlot('s1', { body: 'A' })
      si.writeStandardInstructionSlot('s2', { body: 'B' })
      si.writeDefaultStandardInstruction('s2')
      pa.rememberProjectInstruction('/p/a', 's2')
      si.rememberChatStandardInstruction('s2')
      si.writeStandardInstructionSlot('s1', { body: '' })
      expect(JSON.parse(store.get('koto_standard_instructions')!).defaultChoice).toBe('s2')
      si.writeStandardInstructionSlot('s2', { name: '新名' })
      expect(JSON.parse(store.get('koto_standard_instructions')!).defaultChoice).toBe('s2')
      si.writeStandardInstructionSlot('s2', { body: '' })
      expect(JSON.parse(store.get('koto_standard_instructions')!).defaultChoice).toBe('s2')
      expect(si.standardInstructionNow({ kind: 'chat' }).body).toBeNull()
      expect(si.defaultShownOf(si.readStandardInstructions())).toBe('none')
      si.writeStandardInstructionSlot('s2', { body: '  ' })
      expect(si.standardInstructionNow({ kind: 'chat' }).body).toBeNull()
      expect(pa.readProjectAi('/p/a').instruction).toBe('s2')
      expect(si.readChatStandardInstruction()).toBe('s2')
      // 書き直すと、その枠が既定に戻る
      si.writeStandardInstructionSlot('s2', { body: '書き直し' })
      expect(si.defaultShownOf(si.readStandardInstructions())).toBe('s2')
      expect(si.standardInstructionNow({ kind: 'project', dir: '/p/other' }).body).toBe('書き直し')
    })
    it('不正な既定は書かない', () => {
      expect(si.writeDefaultStandardInstruction('bad' as any)).toBe(false)
      expect(store.has(si.STANDARD_INSTRUCTIONS_KEY)).toBe(false)
    })
    it('書けたら知らせる・書けなかったら知らせない', () => {
      const fn = vi.fn()
      const un = sig.subscribeStandardInstruction(fn)
      const v0 = sig.getStandardInstructionVersion()
      si.writeStandardInstructionSlot('s1', { body: 'a' })
      si.writeDefaultStandardInstruction('s1')
      si.rememberChatStandardInstruction('s1')
      expect(fn).toHaveBeenCalledTimes(3)
      expect(sig.getStandardInstructionVersion()).toBe(v0 + 3)
      stub({ throwSet: true })
      expect(si.writeStandardInstructionSlot('s1', { body: 'b' })).toBe(false)
      expect(si.writeDefaultStandardInstruction('s2')).toBe(false)
      expect(si.rememberChatStandardInstruction('s2')).toBe(false)
      expect(fn).toHaveBeenCalledTimes(3)
      un()
      si.writeStandardInstructionSlot('s1', { body: 'c' })
    })
  })

  describe('localStorage が投げる', () => {
    it('読みは既定・書きは false', () => {
      stub({ throwGet: true, throwSet: true })
      expect(si.readStandardInstructions()).toEqual(EMPTY)
      expect(si.readChatStandardInstruction()).toBeUndefined()
      expect(si.writeStandardInstructionSlot('s1', { body: 'a' })).toBe(false)
      expect(si.writeDefaultStandardInstruction('s1')).toBe(false)
      expect(si.rememberChatStandardInstruction('s1')).toBe(false)
      expect(si.standardInstructionNow({ kind: 'chat' })).toEqual({ choice: 'none', body: null, name: null })
    })
  })

  describe('名前と使える枠', () => {
    it('slotNameOf: trim して空なら 指示N', () => {
      si.writeStandardInstructionSlot('s2', { name: '  英語  ' })
      const s = si.readStandardInstructions()
      expect(si.slotNameOf(s, 's1')).toBe('指示1')
      expect(si.slotNameOf(s, 's2')).toBe('英語')
      expect(si.slotNameOf(s, 's3')).toBe('指示3')
    })
    it('usableStandardInstructionIds: body.trim() が空でない枠だけ', () => {
      si.writeStandardInstructionSlot('s1', { body: '  ' })
      si.writeStandardInstructionSlot('s2', { body: 'a' })
      si.writeStandardInstructionSlot('s3', { body: '\n b' })
      expect(si.usableStandardInstructionIds(si.readStandardInstructions())).toEqual(['s2', 's3'])
    })
  })

  describe('resolveStandardInstruction（記憶 → 既定 → 使わない）', () => {
    const slots = [{ name: '甲', body: 'A' }, { name: '', body: 'B' }, { name: '丙', body: '  ' }] as any
    it('記憶が先', () => {
      expect(si.resolveStandardInstruction({ memory: 's2', defaultChoice: 's1', slots })).toEqual({ choice: 's2', body: 'B', name: '指示2' })
    })
    it('記憶が none なら既定を見ずに使わない', () => {
      expect(si.resolveStandardInstruction({ memory: 'none', defaultChoice: 's1', slots })).toEqual({ choice: 'none', body: null, name: null })
    })
    it('記憶が無ければ既定', () => {
      expect(si.resolveStandardInstruction({ defaultChoice: 's1', slots })).toEqual({ choice: 's1', body: 'A', name: '甲' })
    })
    it('どちらも無ければ使わない', () => {
      expect(si.resolveStandardInstruction({ defaultChoice: 'none', slots }).choice).toBe('none')
    })
    it('選んだ枠の本文が空なら使わない', () => {
      expect(si.resolveStandardInstruction({ memory: 's3', defaultChoice: 's1', slots })).toEqual({ choice: 'none', body: null, name: null })
    })
  })

  describe('チャットの記憶', () => {
    it('書いて読める・不正な値は undefined', () => {
      expect(si.readChatStandardInstruction()).toBeUndefined()
      expect(si.rememberChatStandardInstruction('s3')).toBe(true)
      expect(si.readChatStandardInstruction()).toBe('s3')
      store.set(si.STANDARD_INSTRUCTION_CHAT_KEY, 'junk')
      expect(si.readChatStandardInstruction()).toBeUndefined()
      expect(si.rememberChatStandardInstruction('junk' as any)).toBe(false)
    })
  })

  describe('standardInstructionNow', () => {
    beforeEach(() => {
      si.writeStandardInstructionSlot('s1', { name: '甲', body: 'A' })
      si.writeStandardInstructionSlot('s2', { body: 'B' })
      si.writeDefaultStandardInstruction('s1')
    })
    it('project: そのプロジェクトの記憶 → 既定。ほかのプロジェクトの記憶は読まない', () => {
      pa.rememberProjectInstruction('/p/a', 's2')
      expect(si.standardInstructionNow({ kind: 'project', dir: '/p/a' }).body).toBe('B')
      expect(si.standardInstructionNow({ kind: 'project', dir: '/p/b' }).body).toBe('A')
    })
    it('project: dir が null（IDE でプロジェクトを開いていない）なら、既定が本文のある枠でも使わない', () => {
      expect(si.standardInstructionNow({ kind: 'project', dir: null })).toEqual({ choice: 'none', body: null, name: null })
    })
    it('standardInstructionMemoryOf: chat は画面の記憶・project は dir の記憶・dir が null なら無し', () => {
      pa.rememberProjectInstruction('/p/a', 's2')
      si.rememberChatStandardInstruction('s1')
      expect(si.standardInstructionMemoryOf({ kind: 'chat' })).toBe('s1')
      expect(si.standardInstructionMemoryOf({ kind: 'project', dir: '/p/a' })).toBe('s2')
      expect(si.standardInstructionMemoryOf({ kind: 'project', dir: '/p/b' })).toBeUndefined()
      expect(si.standardInstructionMemoryOf({ kind: 'project', dir: null })).toBeUndefined()
    })
    it('chat: チャットの記憶を読む（プロジェクトの記憶は読まない）', () => {
      pa.rememberProjectInstruction('/p/a', 's2')
      expect(si.standardInstructionNow({ kind: 'chat' }).body).toBe('A')
      si.rememberChatStandardInstruction('s2')
      expect(si.standardInstructionNow({ kind: 'chat' }).body).toBe('B')
      si.rememberChatStandardInstruction('none')
      expect(si.standardInstructionNow({ kind: 'chat' }).body).toBeNull()
    })
  })
})

describe('projectAi の instruction', () => {
  let pa: typeof import('../src/renderer/projectAi')
  let store: Map<string, string>
  beforeEach(async () => {
    vi.resetModules()
    store = stub()
    pa = await import('../src/renderer/projectAi')
  })
  const key = (d: string) => pa.projectAiKey(d)

  it('読む: 正しい値だけ残す', () => {
    store.set(key('/p'), JSON.stringify({ v: 1, instruction: 's2' }))
    expect(pa.readProjectAi('/p').instruction).toBe('s2')
    store.set(key('/p'), JSON.stringify({ v: 1, instruction: 'zzz', brain: 'claude' }))
    expect(pa.readProjectAi('/p')).toEqual({ brain: 'claude' })
    store.set(key('/p'), JSON.stringify({ v: 1, instruction: 3 }))
    expect(pa.readProjectAi('/p')).toEqual({})
  })
  it('書く: brain・モデルを残す／逆も', () => {
    pa.rememberProjectAi('/p', { brain: 'claude', claudeModel: 'c1', sakuraModel: 's1' })
    pa.rememberProjectInstruction('/p', 's3')
    expect(pa.readProjectAi('/p')).toEqual({ brain: 'claude', claudeModel: 'c1', sakuraModel: 's1', instruction: 's3' })
    pa.rememberProjectBrain('/p', 'sakura')
    pa.rememberProjectModel('/p', 'sakura', 'm9')
    expect(pa.readProjectAi('/p').instruction).toBe('s3')
    pa.forgetProjectModel('/p', 'claude')
    expect(pa.readProjectAi('/p').instruction).toBe('s3')
  })
  it('instruction だけでも鍵が残る・none も残る', () => {
    pa.rememberProjectInstruction('/p', 'none')
    expect(store.has(key('/p'))).toBe(true)
    expect(pa.readProjectAi('/p').instruction).toBe('none')
  })
  it('不正な値は書かない', () => {
    pa.rememberProjectInstruction('/p', 'bad' as any)
    expect(pa.readProjectAi('/p')).toEqual({})
  })
  it('書けたら AI の選びの知らせが出る', async () => {
    const sig = await import('../src/renderer/aiChoiceSignal')
    const v0 = sig.getAiChoiceVersion()
    expect(pa.rememberProjectInstruction('/p', 's1')).toBe(true)
    expect(sig.getAiChoiceVersion()).toBe(v0 + 1)
  })
  it('forgetProjectAi で消える', () => {
    pa.rememberProjectInstruction('/p', 's1')
    pa.forgetProjectAi('/p')
    expect(pa.readProjectAi('/p').instruction).toBeUndefined()
  })
  it('applyCreationAi（merged でない）で消える・merged なら残る', () => {
    pa.rememberProjectInstruction('/p', 's1')
    pa.applyCreationAi({ root: '/p', merged: true, useChat: false, brain: null, claudeModelId: '', sakuraModelId: '', claudeDefault: '', sakuraDefault: '' })
    expect(pa.readProjectAi('/p').instruction).toBe('s1')
    pa.applyCreationAi({ root: '/p', merged: false, useChat: false, brain: null, claudeModelId: '', sakuraModelId: '', claudeDefault: '', sakuraDefault: '' })
    expect(pa.readProjectAi('/p').instruction).toBeUndefined()
  })
})
