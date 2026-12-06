import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import StandardInstructionSettings, {
  remainingCharsText, hasSecretShape, STANDARD_INSTRUCTION_LEAD, STANDARD_INSTRUCTION_SECRET_WARNING,
} from '../src/renderer/components/StandardInstructionSettings'
import StandardInstructionSelect, {
  standardInstructionView, rememberStandardInstructionChoice,
} from '../src/renderer/components/StandardInstructionSelect'
import {
  writeStandardInstructionSlot, writeDefaultStandardInstruction, readStandardInstructions,
  readChatStandardInstruction, STANDARD_INSTRUCTIONS_KEY,
} from '../src/renderer/standardInstructions'
import ClampedField, { fieldStep, type FieldEvent, type FieldState } from '../src/renderer/components/ClampedField'
import { readProjectAi } from '../src/renderer/projectAi'
import { requestOpenSettings, subscribeSettingsRequest } from '../src/renderer/settingsRequest'

const root = path.join(__dirname, '..')
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf-8')

function fakeStorage() {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)) },
    removeItem: (k: string) => { m.delete(k) },
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size },
  }
}

beforeEach(() => { vi.stubGlobal('localStorage', fakeStorage()) })
afterEach(() => { vi.unstubAllGlobals() })

const html = (el: React.ReactElement) => renderToStaticMarkup(el)

describe('設定の節（StandardInstructionSettings）', () => {
  it('見出し・説明・3つの枠・「残り 2000字」・既定の選びが出る', () => {
    const h = html(React.createElement(StandardInstructionSettings))
    expect(h).toContain('標準指示')
    expect(h).toContain(STANDARD_INSTRUCTION_LEAD)
    expect(h.match(/<textarea/g)?.length).toBe(3)
    expect(h.match(/残り 2000字/g)?.length).toBe(3)
    expect(h).toContain('placeholder="指示1"')
    expect(h).toContain('placeholder="指示3"')
    expect(h).toContain('既定の標準指示')
  })

  it('既定の選びには「使わない」と本文のある枠だけが並ぶ', () => {
    writeStandardInstructionSlot('s2', { name: '丁寧', body: '丁寧に答える' })
    const h = html(React.createElement(StandardInstructionSettings))
    const sel = h.slice(h.indexOf('<select'))
    expect(sel).toContain('>使わない</option>')
    expect(sel).toContain('>丁寧</option>')
    expect(sel).not.toContain('指示1</option>')
    expect(sel).not.toContain('指示3</option>')
  })

  it('名前が空の枠は「指示N」で並び、本文を消した枠を指す既定は「使わない」に見える', () => {
    writeStandardInstructionSlot('s1', { body: 'a' })
    writeDefaultStandardInstruction('s1')
    expect(html(React.createElement(StandardInstructionSettings))).toContain('<option value="s1" selected="">指示1</option>')
    writeStandardInstructionSlot('s1', { body: '' })
    expect(html(React.createElement(StandardInstructionSettings))).toContain('<option value="none" selected="">使わない</option>')
  })

  it('残りの字数は文字の数で数える（絵文字も1字）。上限を超えたら 0', () => {
    expect(remainingCharsText('')).toBe('残り 2000字')
    expect(remainingCharsText('あ😀い')).toBe('残り 1997字')
    expect(remainingCharsText('あ'.repeat(2500))).toBe('残り 0字')
    writeStandardInstructionSlot('s1', { body: 'あ'.repeat(5) })
    expect(html(React.createElement(StandardInstructionSettings))).toContain('残り 1995字')
  })

  it('秘密の形があれば注意を出し、無ければ出さない。保存は止めない', () => {
    const key = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
    expect(hasSecretShape('')).toBe(false)
    expect(hasSecretShape('丁寧に答える')).toBe(false)
    expect(hasSecretShape(`token ${key}`)).toBe(true)
    expect(html(React.createElement(StandardInstructionSettings))).not.toContain(STANDARD_INSTRUCTION_SECRET_WARNING)
    expect(writeStandardInstructionSlot('s1', { body: `token ${key}` })).toBe(true)
    expect(readStandardInstructions().slots[0].body).toContain(key)
    expect(html(React.createElement(StandardInstructionSettings))).toContain(STANDARD_INSTRUCTION_SECRET_WARNING)
    expect(STANDARD_INSTRUCTION_SECRET_WARNING).toBe('キーやパスワードのような文字列が入っています。選ぶと、会話のたびに AI へ送られます。')
  })

  it('貼り付けで上限を超えた分は、書く口で切れる', () => {
    writeStandardInstructionSlot('s1', { name: 'あ'.repeat(30), body: 'い'.repeat(2100) })
    const s = readStandardInstructions().slots[0]
    expect(Array.from(s.name).length).toBe(20)
    expect(Array.from(s.body).length).toBe(2000)
    expect(localStorage.getItem(STANDARD_INSTRUCTIONS_KEY)).toBeTruthy()
  })
})

describe('チャット欄の上の選び（StandardInstructionSelect）', () => {
  const dir = '/Users/x/proj'

  it('本文のある枠が1つも無ければ何も描かない', () => {
    expect(html(React.createElement(StandardInstructionSelect, { scope: { kind: 'chat' } }))).toBe('')
    expect(html(React.createElement(StandardInstructionSelect, { scope: { kind: 'project', dir } }))).toBe('')
  })

  it('project で dir が null なら描かない。chat なら描く', () => {
    writeStandardInstructionSlot('s1', { name: '丁寧', body: '丁寧に' })
    expect(html(React.createElement(StandardInstructionSelect, { scope: { kind: 'project', dir: null } }))).toBe('')
    expect(html(React.createElement(StandardInstructionSelect, { scope: { kind: 'chat' } }))).toContain('標準指示なし')
  })

  it('ボタンには選ばれている名前／「標準指示なし」が出る', () => {
    writeStandardInstructionSlot('s1', { name: '丁寧', body: '丁寧に' })
    const scope = { kind: 'project', dir } as const
    expect(html(React.createElement(StandardInstructionSelect, { scope }))).toContain('標準指示なし')
    rememberStandardInstructionChoice(scope, 's1')
    expect(html(React.createElement(StandardInstructionSelect, { scope }))).toContain('丁寧')
    expect(html(React.createElement(StandardInstructionSelect, { scope }))).not.toContain('標準指示なし')
  })

  it('決め方は記憶 → 既定 → 使わない。項目は「使わない」と本文のある枠', () => {
    writeStandardInstructionSlot('s1', { name: 'A', body: 'a' })
    writeStandardInstructionSlot('s3', { name: '', body: 'c' })
    writeDefaultStandardInstruction('s3')
    const settings = readStandardInstructions()
    const scope = { kind: 'chat' } as const
    const v = standardInstructionView(scope, settings, undefined)
    expect(v.visible).toBe(true)
    expect(v.choice).toBe('s3')
    expect(v.buttonText).toBe('指示3')
    expect(v.items.map(i => i.name)).toEqual(['使わない', 'A', '指示3'])
    const m = standardInstructionView(scope, settings, 'none')
    expect(m.choice).toBe('none')
    expect(m.buttonText).toBe('標準指示なし')
    expect(standardInstructionView(scope, settings, 's1').buttonText).toBe('A')
  })

  it('選ぶと、その場の記憶だけが書かれ、設定の既定は変わらない', () => {
    writeStandardInstructionSlot('s1', { name: 'A', body: 'a' })
    writeStandardInstructionSlot('s2', { name: 'B', body: 'b' })
    writeDefaultStandardInstruction('s2')
    expect(rememberStandardInstructionChoice({ kind: 'project', dir }, 's1')).toBe(true)
    expect(readProjectAi(dir).instruction).toBe('s1')
    expect(readChatStandardInstruction()).toBeUndefined()
    expect(readStandardInstructions().defaultChoice).toBe('s2')
    expect(rememberStandardInstructionChoice({ kind: 'chat' }, 'none')).toBe(true)
    expect(readChatStandardInstruction()).toBe('none')
    expect(readProjectAi(dir).instruction).toBe('s1')
    expect(readStandardInstructions().defaultChoice).toBe('s2')
  })

  it('project で dir が null なら記憶は書けない', () => {
    expect(rememberStandardInstructionChoice({ kind: 'project', dir: null }, 's1')).toBe(false)
  })
})

describe('設定を開く依頼の口（settingsRequest）', () => {
  it('購読者へ節の名前が届き、解除すると届かない', () => {
    const got: string[] = []
    const off = subscribeSettingsRequest(s => got.push(s))
    requestOpenSettings('standard-instruction')
    off()
    requestOpenSettings('standard-instruction')
    expect(got).toEqual(['standard-instruction'])
  })
})

describe('結線', () => {
  it('settingsRequest.ts は import を持たない', () => {
    expect(read('src/renderer/settingsRequest.ts')).not.toMatch(/^\s*import\s/m)
  })

  it('ChatPanel は BrainToggle の行を閉じた後に、project の scope で置く（1か所・P-184: 常に下の段）', () => {
    const src = read('src/renderer/components/ChatPanel.tsx')
    expect(src.match(/<StandardInstructionSelect/g)?.length).toBe(1)
    expect(src).toMatch(/<BrainToggle apiKey=\{apiKey\} projectDir=\{projectDir \?\? null\} compact \/>\s*<\/div>\s*\{\/\*[^*]*\*\/\}\s*<StandardInstructionSelect\s+scope=\{\{ kind: 'project', dir: projectDir \?\? null \}\}/)
  })

  it('ChatApp は ModelSelect の行を閉じた後に、chat の scope で置く（1か所・P-184: 常に下の段）', () => {
    const src = read('src/renderer/components/ChatApp.tsx')
    expect(src.match(/<StandardInstructionSelect/g)?.length).toBe(1)
    // 注記は * を含まない1つだけ（[^*]）。ファイルの前の方の </div> から跨いで当たらない
    expect(src).toMatch(/<\/div>\s*\{\/\*[^*]*\*\/\}\s*<StandardInstructionSelect\s+scope=\{\{ kind: 'chat' \}\}\s+buttonClassName="flex items-center gap-1 max-w-full text-\[13px\]/)
    expect(src).not.toContain('max-w-[12rem] text-[13px]')
  })

  it('App が依頼を購読して設定の窓を開き、SettingsModal へ渡す', () => {
    const app = read('src/renderer/App.tsx')
    expect(app).toMatch(/subscribeSettingsRequest\(section => \{[^]*?setShowSettings\(true\)[^]*?setStandardInstructionRequest\(n => n \+ 1\)/)
    expect(app).toContain('standardInstructionRequest={standardInstructionRequest}')
  })

  it('SettingsModal は「最初のあいさつ」の節の下に標準指示の節を置き、依頼で送る', () => {
    const src = read('src/renderer/components/SettingsModal.tsx')
    expect(src.match(/<StandardInstructionSettings \/>/g)?.length).toBe(1)
    expect(src.indexOf('{GREET_ON_OPEN_LABEL}')).toBeLessThan(src.indexOf('<StandardInstructionSettings />'))
    expect(src.indexOf('<StandardInstructionSettings />')).toBeLessThan(src.indexOf('<OsvConsentSettings />'))
    expect(src).toContain('instructionCardRef.current?.scrollIntoView')
  })

  it('選びの部品は、外を押したら閉じる・Esc で閉じるを ModelSelect と同じ形で持つ', () => {
    const src = read('src/renderer/components/StandardInstructionSelect.tsx')
    expect(src).toContain("document.addEventListener('mousedown', onDocClick)")
    expect(src).toContain("document.addEventListener('keydown', onKey, true)")
    expect(src).toContain('ref.current.contains(e.target)')
    expect(src).toContain('handleModelSelectEscape')
    expect(src).not.toMatch(/addEventListener\(\s*['"](click|contextmenu)['"]/)
  })

  it('新しい部品は400行以下', () => {
    expect(read('src/renderer/components/StandardInstructionSettings.tsx').split('\n').length).toBeLessThanOrEqual(400)
    expect(read('src/renderer/components/StandardInstructionSelect.tsx').split('\n').length).toBeLessThanOrEqual(400)
  })

  /** 開き括弧から対応する閉じ括弧までを切り出す（文字列・コメントは考えない単純な数え）。 */
  const rangeOf = (src: string, start: string): string => {
    const i = src.indexOf(start)
    expect(i, start).toBeGreaterThanOrEqual(0)
    expect(src.indexOf(start, i + 1), `${start} は1回だけ`).toBe(-1)
    let depth = 0
    for (let k = i + start.length - 1; k < src.length; k++) {
      if (src[k] === '{') depth++
      else if (src[k] === '}' && --depth === 0) return src.slice(i, k + 1)
    }
    throw new Error('閉じ括弧が無い')
  }

  it('useAiChat へ渡す scope: ChatPanel は project・ChatApp は chat（呼び出しの範囲の中に1回だけ・逆の値は無い）', () => {
    const panel = rangeOf(read('src/renderer/components/ChatPanel.tsx'), 'useAiChat({')
    const app = rangeOf(read('src/renderer/components/ChatApp.tsx'), 'useAiChat({')
    expect(panel.split("standardInstructionScope: 'project'").length - 1).toBe(1)
    expect(panel).not.toContain("standardInstructionScope: 'chat'")
    expect(panel.split('standardInstructionScope').length - 1).toBe(1)
    expect(app.split("standardInstructionScope: 'chat'").length - 1).toBe(1)
    expect(app).not.toContain("standardInstructionScope: 'project'")
    expect(app.split('standardInstructionScope').length - 1).toBe(1)
  })

  it('選びの部品は記憶の読みを standardInstructionMemoryOf に任せ、自前で写さない', () => {
    const src = read('src/renderer/components/StandardInstructionSelect.tsx')
    expect(src).toContain('standardInstructionView(scope, readStandardInstructions(), standardInstructionMemoryOf(scope))')
    expect(src).not.toContain('readChatStandardInstruction')
    expect(src).not.toContain('readProjectAi')
  })

  it('チャット欄の見出し: 2段（1段目に AI Chat と右の群・2段目に選びの部品）・選びのボタンは包みに合わせて縮む', () => {
    const src = read('src/renderer/components/ChatPanel.tsx')
    const head = src.indexOf('{/* Header */}')
    const end = src.indexOf('{/* Messages */}', head)
    expect(head).toBeGreaterThanOrEqual(0)
    const seg = src.slice(head, end)
    const outer = '<div className="flex flex-col gap-1.5 px-3 py-2 border-b border-line flex-none">'
    // 1段目は狭いと折り返す（窓とチャット欄を最も狭くして 🗂 まとめるが出ても、右の群が窓の外へ出ない。親が Chromium で実測）
    const row1 = '<div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">'
    const row2 = '<div className="flex flex-col items-start gap-1 min-w-0">'
    const modelRow = '<div className="flex items-center gap-2 min-w-0 max-w-full">'
    expect(seg.split(outer).length - 1).toBe(1)
    expect(seg.split(row1).length - 1).toBe(1)
    expect(seg.split(row2).length - 1).toBe(1)
    const i1 = seg.indexOf(row1), i2 = seg.indexOf(row2)
    expect(seg.indexOf(outer)).toBeLessThan(i1)
    expect(i1).toBeLessThan(i2)
    const first = seg.slice(i1, i2)
    const second = seg.slice(i2)
    expect(first).toContain('AI Chat</span>')
    expect(first).toContain('<div className="flex flex-wrap items-center justify-end gap-2 min-w-0">')
    expect(first).not.toContain('ModelSelect')
    expect(first).not.toContain('BrainToggle')
    expect(first).not.toContain('StandardInstructionSelect')
    // 1段目と2段目は兄弟（1段目の div は2段目が始まる前に閉じている。入れ子にすると開きが1つ余る）
    expect(first.split('<div').length).toBe(first.split('</div>').length)
    expect(second.indexOf('<ModelSelect')).toBeGreaterThanOrEqual(0)
    expect(second.indexOf('<ModelSelect')).toBeLessThan(second.indexOf('<BrainToggle apiKey={apiKey} projectDir={projectDir ?? null} compact />'))
    expect(second.indexOf('<BrainToggle')).toBeLessThan(second.indexOf('<StandardInstructionSelect'))
    // P-184: 標準指示は、モデルの選び・BrainToggle と同じ包み（1段目）の中に無い。1段目の包みの外（2段目）にある
    expect(second.split(modelRow).length - 1).toBe(1)
    const mi = second.indexOf(modelRow), si = second.indexOf('<StandardInstructionSelect')
    const modelRowSrc = second.slice(mi, si)
    expect(modelRowSrc).toContain('<ModelSelect')
    expect(modelRowSrc).toContain('<BrainToggle')
    expect(modelRowSrc.split('<div').length, '1段目の包みは標準指示の前に閉じている').toBe(modelRowSrc.split('</div>').length)
    expect(second.slice(second.indexOf('<StandardInstructionSelect'))).not.toContain('<ModelSelect')
    expect(second).toContain('max-w-full text-xs')
    expect(second).not.toContain('max-w-[min(9rem,100%)]')
    expect(second).not.toContain('AI Chat')
    expect(second).toContain('max-w-[min(12rem,100%)]')
    expect(second).not.toContain('max-w-[12rem]')
    expect(second).not.toContain('max-w-[9rem]')
    // 縦に積んだ段では、包みに max-w-full が無いと名前の長さまで伸びて、狭いチャット欄からはみ出す（開発版で 167px の欄に 227px で測った）
    expect(read('src/renderer/components/StandardInstructionSelect.tsx')).toContain('<div className="relative min-w-0 max-w-full shrink" ref={ref}>')
    expect(read('src/renderer/components/ModelSelect.tsx')).toContain('<div className="relative min-w-0 shrink" ref={ref}>')
  })

  it('チャットモードの見出し: 標準指示はモデルの行の外・見出しの次の子（P-184）', () => {
    const src = read('src/renderer/components/ChatApp.tsx')
    const head = src.indexOf('{/* Model header */}')
    const end = src.indexOf('{/* 読めなかった一覧', head)
    expect(head).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(head)
    const seg = src.slice(head, end)
    const row = '<div className="flex items-center gap-2">'
    expect(seg.split(row).length - 1).toBe(1)
    const ri = seg.indexOf(row), si = seg.indexOf('<StandardInstructionSelect')
    expect(ri).toBeLessThan(si)
    const rowSrc = seg.slice(ri, si)
    expect(rowSrc).toContain('<ModelSelect')
    expect(rowSrc.split('<div').length, 'モデルの行は標準指示の前に閉じている').toBe(rowSrc.split('</div>').length)
    expect(rowSrc).not.toContain('<StandardInstructionSelect')
  })

  it('設定の窓: 更新の依頼の effect は updateCardRef を pinTo・標準指示の依頼の effect は instructionCardRef を pinTo', () => {
    const src = read('src/renderer/components/SettingsModal.tsx')
    const effectOf = (head: string) => {
      const i = src.indexOf(head)
      expect(i, head).toBeGreaterThanOrEqual(0)
      return src.slice(i, src.indexOf('\n  }, [', i))
    }
    const upd = effectOf('if (updateRequest <= handledRequest.current')
    expect(upd).toContain('pin.pinTo(updateCardRef.current, Date.now())')
    expect(upd).not.toContain('instructionCardRef')
    const ins = effectOf('if (standardInstructionRequest <= handledInstructionRequest.current')
    expect(ins).toContain('pin.pinTo(instructionCardRef.current, Date.now())')
    expect(ins).not.toContain('updateCardRef')
    expect(src).toContain('pin.onResize(Date.now())?.scrollIntoView')
    expect(src.split('  const pin = useRef(createPin<HTMLElement>()).current\n').length - 1).toBe(1)
    expect(src.split('  const stopPin = () => pin.stop()\n').length - 1).toBe(1)
    expect(src).not.toContain('pinUntil')
    expect(src).not.toContain('pinTarget')
  })
})

describe('日本語入力と上限（ClampedField・fieldStep）', () => {
  // 出来事の列を順に流す。保存したら、次の出来事の保存値を更新する（部品と同じ）
  function run(events: FieldEvent[], saved0: string, max: number) {
    let state: FieldState = { composing: false, draft: null }
    let saved = saved0
    const out: { save: string | null; caret: number | null; draft: string | null }[] = []
    for (const ev of events) {
      const r = fieldStep(state, ev, saved, max)
      state = r.state
      if (r.save !== null) saved = r.save
      out.push({ save: r.save, caret: r.caret, draft: r.state.draft })
    }
    return { out, saved }
  }

  it('Chromium の順: 変換中の change は保存せず、compositionend で切って保存', () => {
    const r = run([
      { kind: 'compositionstart' },
      { kind: 'change', raw: 'abcあい', isComposing: true },
      { kind: 'compositionend', raw: 'abcあい' },
    ], 'abc', 4)
    expect(r.out[0].save).toBeNull()
    expect(r.out[1].save).toBeNull()
    expect(r.out[2].save).toBe('abcあ')
  })
  it('Safari の順: compositionend が先でも、あとの change でも同じ値', () => {
    const r = run([
      { kind: 'compositionstart' },
      { kind: 'compositionend', raw: 'abcあい' },
      { kind: 'change', raw: 'abcあい', isComposing: false },
    ], 'abc', 4)
    expect(r.out[1].save).toBe('abcあ')
    expect(r.out[2].save).toBe('abcあ')
    expect(r.saved).toBe('abcあ')
  })
  it('変換中は draft が raw・確定のあとは null', () => {
    const r = run([
      { kind: 'compositionstart' },
      { kind: 'change', raw: 'abcあい', isComposing: true },
      { kind: 'compositionend', raw: 'abcあい' },
    ], 'abc', 4)
    expect(r.out[1].draft).toBe('abcあい')
    expect(r.out[2].draft).toBeNull()
  })
  it('compositionstart で composing の印が立ち、印だけが真の change（isComposing が偽）も保存しない', () => {
    const s = fieldStep({ composing: false, draft: null }, { kind: 'compositionstart' }, 'abc', 4)
    expect(s.state.composing).toBe(true)
    expect(s.save).toBeNull()
    const r = run([
      { kind: 'compositionstart' },
      { kind: 'change', raw: 'abcあい', isComposing: false },
    ], 'abc', 4)
    expect(r.out[1].save).toBeNull()
    expect(r.out[1].draft).toBe('abcあい')
    expect(r.saved).toBe('abc')
  })
  it('isComposing だけが真の change（composing の印が無い）も保存しない', () => {
    const r = fieldStep({ composing: false, draft: null }, { kind: 'change', raw: 'x', isComposing: true }, '', 5)
    expect(r.save).toBeNull()
    expect(r.state.draft).toBe('x')
  })
  it('IME を使わない打鍵は1回ごとに保存・上限での差し込みは caret が差し込みの末尾', () => {
    const r = run([
      { kind: 'change', raw: 'a', isComposing: false },
      { kind: 'change', raw: 'ab', isComposing: false },
    ], '', 10)
    expect(r.out.map(o => o.save)).toEqual(['a', 'ab'])
    const c = fieldStep({ composing: false, draft: null }, { kind: 'change', raw: '01234ABCDEF789', isComposing: false }, '01234789', 10)
    expect(c.save).toBe('01234AB789')
    expect(c.caret).toBe(7)
  })
  it('確定のあとの次の打鍵は skip されず、caret が 3 になる', () => {
    const r = run([
      { kind: 'compositionstart' },
      { kind: 'compositionend', raw: 'abXde' },
      { kind: 'change', raw: 'abXYde', isComposing: false },
    ], 'abXde', 5)
    expect(r.out[2].save).toBe('abXde')
    expect(r.out[2].caret).toBe(3)
  })
  it('上限以内ならそのまま保存・caret なし', () => {
    expect(fieldStep({ composing: false, draft: null }, { kind: 'change', raw: 'ab', isComposing: false }, 'a', 10)).toEqual({ state: { composing: false, draft: null }, save: 'ab', caret: null })
  })

  it('配線: 3つのハンドラがそれぞれ fieldStep を kind つきで呼び、早い return・pendingRaw・skip は無い', () => {
    const src = read('src/renderer/components/ClampedField.tsx')
    const handler = (head: string, tail: string) => {
      const i = src.indexOf(head)
      expect(i, head).toBeGreaterThanOrEqual(0)
      const j = src.indexOf(tail, i + head.length)
      expect(j, tail).toBeGreaterThan(i)
      return src.slice(i, j)
    }
    const start = handler('onCompositionStart:', 'onCompositionEnd:')
    const end = handler('onCompositionEnd:', 'onChange:')
    const change = handler('onChange:', '...rest')
    expect(start).toContain("step({ kind: 'compositionstart' })")
    expect(end).toContain("step({ kind: 'compositionend', raw: e.currentTarget.value })")
    expect(change).toContain("step({ kind: 'change', raw: e.target.value, isComposing: (e.nativeEvent as InputEvent).isComposing === true })")
    for (const h of [start, end, change]) expect(h).not.toMatch(/\breturn\b/)
    expect(src).toContain('fieldStep(stateRef.current, ev, savedRef.current, max)')
    expect(src).toContain('if (r.save !== null && r.save !== savedRef.current)')
    expect(src).toContain('caretRef.current = r.caret')
    expect(src).toContain('setSelectionRange(c, c)')
    expect(src).not.toContain('pendingRaw')
    expect(src).not.toContain('skip')
    expect(src).not.toContain('fieldCommit')
  })

  it('6つの欄はすべて ClampedField を通り、name の maxLength・直の clampChars は無い', () => {
    const src = read('src/renderer/components/StandardInstructionSettings.tsx')
    expect(src.split('<ClampedField').length - 1).toBe(2) // 枠ごとに名前と本文の2つ（3枠ぶんを map で描く）
    expect(src).toContain('as="input"')
    expect(src).toContain('as="textarea"')
    expect(src).toContain('max={STANDARD_INSTRUCTION_NAME_MAX}')
    expect(src).toContain('max={STANDARD_INSTRUCTION_BODY_MAX}')
    expect(src).not.toContain('maxLength')
    expect(src).not.toContain('clampChars')
    expect(src).not.toMatch(/<(input|textarea)\b/)
  })

  it('描画: 保存値が欄に出る（input・textarea）', () => {
    const a = html(React.createElement(ClampedField, { as: 'input', saved: '名前', max: 20, onSave: () => {} }))
    const b = html(React.createElement(ClampedField, { as: 'textarea', saved: '本文', max: 20, onSave: () => {} }))
    expect(a).toContain('value="名前"')
    expect(b).toContain('本文')
  })
})
