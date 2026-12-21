import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

// チャットモード（ChatApp）の打ちかけの文と添付が、会話ごとの置き場（composerDrafts.ts）につながっていることを固定する。
// 当て先は前後ごと一意に指し、直す前の形を not.toContain で禁じる（掟10）。
// 置き場の振る舞いは tests/composerDrafts.test.ts・tests/composerDraftImport.test.ts が持つ。

const readCode = (rel: string): string =>
  fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter(line => {
      const t = line.trim()
      return !t.startsWith('//') && !t.startsWith('*')
    })
    .join('\n')

const countOf = (src: string, s: string): number => src.split(s).length - 1

const sliceBetween = (src: string, head: string, tail: string): string => {
  const a = src.indexOf(head)
  expect(a, head).toBeGreaterThanOrEqual(0)
  const b = src.indexOf(tail, a)
  expect(b, tail).toBeGreaterThan(a)
  return src.slice(a, b)
}

const EARLY_RETURN = 'if (!chatUsable) {'

describe('ChatApp.tsx: 打ちかけの文と添付を会話ごとに覚える配線', () => {
  const src = readCode('src/renderer/components/ChatApp.tsx')

  it('W1 鍵は会話の id から作り、下書きを描画の中で読む（早い return より前）', () => {
    expect(countOf(src, 'const draftKey = chatDraftKey(activeId)')).toBe(1)
    expect(countOf(src, 'const draft = useComposerDraft(draftKey)')).toBe(1)
    expect(countOf(src, 'const input = draft.text')).toBe(1)
    expect(countOf(src, 'const pendingImages = draft.images')).toBe(1)
    expect(countOf(src, EARLY_RETURN)).toBe(1)
    expect(src.indexOf('useComposerDraft(draftKey)')).toBeLessThan(src.indexOf(EARLY_RETURN))
  })

  it('W2 画面に1つの useState の形が無い', () => {
    expect(src).not.toContain("const [input, setInput] = useState('')")
    expect(src).not.toContain('const [pendingImages, setPendingImages] = useState<string[]>([])')
    expect(src).not.toContain('setInput(')
    expect(src).not.toContain('setPendingImages(')
  })

  it('W3 addImages は貼った会話の下書きへ入れる（案内は同期でその前）', () => {
    const block = sliceBetween(src, 'const addImages = useCallback(async (files: FileList | File[]) => {', '}, [applyOp, draftKey])')
    expect(countOf(block, 'await importDraftImages(draftKey, list, fileToDataUrl)')).toBe(1)
    expect(block.indexOf('countNonImageFiles(list) > 0')).toBeGreaterThanOrEqual(0)
    expect(block.indexOf('countNonImageFiles(list) > 0')).toBeLessThan(block.indexOf('await importDraftImages('))
    expect(block).not.toContain('for (const f of list)')
  })

  it('W4 send は URL を取り出し、ゲートのあとで下書きを空にしてから送る', () => {
    const block = sliceBetween(src, 'const send = useCallback(() => {', '}, [activeSession, draftKey, input, pendingImages, isLoading, chatWorkspace, chat])')
    expect(block).toContain('const images = pendingImages.map(p => p.url)')
    const gate = block.indexOf('|| isLoading || !chatWorkspace) return')
    const clear = block.indexOf('clearDraft(draftKey)')
    const send = block.indexOf('void chat.send(text, images)')
    expect(gate).toBeGreaterThanOrEqual(0)
    expect(clear).toBeGreaterThan(gate)
    expect(send).toBeGreaterThan(clear)
    expect(countOf(block, "clearDraft(draftKey)\n    if (textareaRef.current) textareaRef.current.style.height = 'auto'\n    void chat.send(text, images)")).toBe(1)
  })

  it('W5 新しい会話は前の会話の打ちかけに触れない（D7）', () => {
    const block = sliceBetween(src, 'const createSession = () => {', '\n  }\n')
    expect(block).not.toContain('clearDraft(')
    expect(block).not.toContain('setDraftText(')
    expect(block).not.toContain('forgetDraft(')
    expect(block).not.toContain('Draft')
  })

  it('W6 会話を消すときは、その会話の下書きを最初に捨てる', () => {
    const block = sliceBetween(src, 'const remove = () => {', 'await runDeleteSession(')
    expect(countOf(block, 'forgetDraft(chatDraftKey(id))')).toBe(1)
    expect(block.indexOf('forgetDraft(chatDraftKey(id))')).toBeLessThan(block.indexOf('convClientsRef.current.delete(id)'))
    expect(block.startsWith('const remove = () => {\n      forgetDraft(chatDraftKey(id))')).toBe(true)
    expect(block).toContain('setActiveId(cur => (cur === id ? next[0].id : cur))')
    expect(block).not.toContain('if (id === activeId) setActiveId(next[0].id)')
  })

  it('W7 起動時、仮の会話の下書きは表示する会話へ移す（捨てるのではない）', () => {
    const provisional = 'const provisional = sessions[0]'
    const move = 'if (provisional && !list.some(m => m.id === provisional.id)) moveDraftIfEmpty(chatDraftKey(provisional.id), chatDraftKey(list[0].id))'
    expect(countOf(src, provisional)).toBe(1)
    expect(countOf(src, move)).toBe(1)
    expect(src.indexOf(provisional)).toBeGreaterThan(src.indexOf('setActiveId(list[0].id)'))
    expect(src.indexOf(move)).toBeGreaterThan(src.indexOf(provisional))
    expect(src).not.toContain('forgetDraft(chatDraftKey(provisional.id))')
  })

  it('W8 入力欄は鍵で作り直し、戻した文に合わせて高さを測り直す', () => {
    expect(countOf(src, '<textarea\n                key={draftKey}\n                ref={textareaRef}')).toBe(1)
    const resize = sliceBetween(src, 'const autoResize = (e: React.ChangeEvent<HTMLTextAreaElement>) => {', '\n  }\n')
    expect(resize).toContain('setDraftText(draftKey, e.target.value)')
    expect(resize).toContain('fitComposerHeight(e.target)')
    const usable = 'const chatUsable = isChatUsable(!!apiKey, claudeReady)'
    expect(countOf(src, usable)).toBe(1)
    expect(countOf(src, 'isChatUsable(')).toBe(1)
    expect(countOf(src, 'chatUsable')).toBe(3)
    const layout = 'useLayoutEffect(() => { if (textareaRef.current) fitComposerHeight(textareaRef.current) }, [draftKey, visible, chatUsable])'
    expect(countOf(src, layout)).toBe(1)
    expect(src.indexOf(usable)).toBeLessThan(src.indexOf(layout))
    expect(src.indexOf(layout)).toBeLessThan(src.indexOf(EARLY_RETURN))
    expect(src).not.toContain('fitComposerHeight(textareaRef.current) }, [draftKey])')
    expect(src).not.toContain('fitComposerHeight(textareaRef.current) }, [draftKey, visible])')
    expect(src).not.toContain('if (!isChatUsable(!!apiKey, claudeReady)) {')
  })

  it('W9 吹き出しの一覧の箱は会話ごとに作り直す（部品の状態を持ち越さない・D9）', () => {
    expect(countOf(src, '<div key={activeId} className="max-w-3xl mx-auto py-6 px-4 space-y-6">')).toBe(1)
    expect(src).not.toContain('<div className="max-w-3xl mx-auto py-6 px-4 space-y-6">')
  })

  it('W10 例のボタン・×・プレビューも置き場を通る', () => {
    expect(countOf(src, 'onClick={() => { setDraftText(draftKey, s); textareaRef.current?.focus() }}')).toBe(1)
    expect(countOf(src, 'onClick={() => removeDraftImageAt(draftKey, i)}')).toBe(1)
    expect(countOf(src, '<img src={img.url}')).toBe(1)
  })

  it('W11 下書きの書き手の一覧を書き下す（別の会話へ移す書き手を増やさない）', () => {
    expect(countOf(src, 'setDraftText(')).toBe(2)
    expect(countOf(src, 'clearDraft(')).toBe(1)
    expect(countOf(src, 'forgetDraft(')).toBe(1)
    expect(countOf(src, 'moveDraftIfEmpty(')).toBe(1)
    expect(countOf(src, 'removeDraftImageAt(')).toBe(1)
    expect(countOf(src, 'importDraftImages(')).toBe(1)
    expect(countOf(src, 'addDraftImage(')).toBe(0)
    expect(countOf(src, 'setDraftAssetChoice(')).toBe(0)
    expect(countOf(src, 'forgetIdeDraftsUnder(')).toBe(0)
    expect(countOf(src, 'onClick={() => setActiveId(s.id)}')).toBe(1)
  })

  it('W12 ChatApp は visible を必須で受け、App.tsx が mode から渡す', () => {
    expect(countOf(src, 'export default function ChatApp({ apiKey, onSetApiKey, onOpenCredentials, onApplyFile, visible }: Props) {')).toBe(1)
    const props = sliceBetween(src, 'interface Props {', '\n}')
    expect(countOf(props, 'visible: boolean')).toBe(1)
    expect(props).not.toContain('visible?:')
    expect(countOf(src, 'visible')).toBe(3)
    const app = readCode('src/renderer/App.tsx')
    const tag = "<ChatApp apiKey={sakuraApiKey} onSetApiKey={setApiKey} onOpenCredentials={() => setShowCredentials(true)} onApplyFile={applyAiFile} visible={mode === 'chat'} />"
    expect(countOf(app, tag)).toBe(1)
    expect(app).not.toContain('onApplyFile={applyAiFile} />')
  })
})
