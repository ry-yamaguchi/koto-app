import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

// IDEモード（ChatPanel）の打ちかけの文と添付が、プロジェクトごとの置き場（composerDrafts.ts）につながっていることを固定する。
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
  return src.slice(a, b + tail.length)
}

// 目印の直前で最も近い head から tail までを取る
const sliceBefore = (src: string, head: string, tail: string): string => {
  const t = src.indexOf(tail)
  expect(t, tail).toBeGreaterThanOrEqual(0)
  const a = src.lastIndexOf(head, t)
  expect(a, head).toBeGreaterThanOrEqual(0)
  return src.slice(a, t + tail.length)
}

const EARLY_RETURN = '  if (!isChatUsable(!!apiKey, claudeActive)) {\n    return <ChatKeyMissing'

describe('ChatPanel.tsx: 打ちかけの文と添付をプロジェクトごとに覚える配線', () => {
  const src = readCode('src/renderer/components/ChatPanel.tsx')

  it('早い return の目印は1回だけ', () => {
    expect(countOf(src, EARLY_RETURN)).toBe(1)
  })

  it('P1 鍵はプロジェクトから作り、下書きを描画の中で読む（早い return より前）', () => {
    expect(countOf(src, 'const draftKey = ideDraftKey(projectDir)')).toBe(1)
    expect(countOf(src, 'const draft = useComposerDraft(draftKey)')).toBe(1)
    expect(countOf(src, 'const input = draft.text')).toBe(1)
    expect(countOf(src, 'const pendingImages = draft.images')).toBe(1)
    expect(countOf(src, 'const assetChoice = draft.assetChoice')).toBe(1)
    expect(countOf(src, 'useComposerDraft(draftKey)')).toBe(1)
    expect(src.indexOf('useComposerDraft(draftKey)')).toBeLessThan(src.indexOf(EARLY_RETURN))
  })

  it('P2 直す前の形が無い', () => {
    for (const old of [
      "const [input, setInput] = useState('')",
      'const [pendingImages, setPendingImages] = useState<Array<{ url: string; name: string }>>([])',
      'const [assetChoice, setAssetChoice] = useState<AssetPurpose | null>(null)',
      'if (pendingImages.length === 0) setAssetChoice(null)',
      'setInput(',
      'setPendingImages(',
      'setAssetChoice(',
    ]) expect(src, old).not.toContain(old)
  })

  it('P3 addImages は置き場へ取り込む（案内のあと・deps に draftKey）', () => {
    const block = sliceBetween(src, 'const addImages = useCallback(async (files: FileList | File[]) => {', '}, [applyOp, draftKey])')
    expect(countOf(block, 'await importDraftImages(draftKey, list, fileToDataUrl)')).toBe(1)
    expect(block.indexOf('countNonImageFiles(list) > 0')).toBeGreaterThan(-1)
    expect(block.indexOf('countNonImageFiles(list) > 0')).toBeLessThan(block.indexOf('importDraftImages('))
    expect(block).not.toContain('for (const f of list)')
    expect(src).not.toContain('}, [applyOp])\n\n  useEffect(() => {\n    const onAttach')
  })

  it('P4 ask-ai は文を作ったプロジェクトの下書きへ入れ、別のプロジェクトなら入力欄を動かさない', () => {
    const block = sliceBefore(src, 'const h = (e: Event) => {', "window.addEventListener('sakura:ask-ai', h)")
    const a = block.indexOf('const key = ideDraftKey(detail?.dir ?? viewingDirRef.current)')
    const b = block.indexOf('setDraftText(key, text)')
    const c = block.indexOf('if (key !== ideDraftKey(viewingDirRef.current)) return')
    const t = block.indexOf('setTimeout(')
    expect(countOf(block, 'const key = ideDraftKey(detail?.dir ?? viewingDirRef.current)')).toBe(1)
    expect(countOf(block, 'setDraftText(key, text)')).toBe(1)
    expect(countOf(block, 'if (key !== ideDraftKey(viewingDirRef.current)) return')).toBe(1)
    expect(a).toBeGreaterThan(-1)
    expect(a).toBeLessThan(b)
    expect(b).toBeLessThan(c)
    expect(c).toBeLessThan(t)
    expect(countOf(block, 'const key = ideDraftKey(detail?.dir ?? viewingDirRef.current)\n      setDraftText(key, text)\n      if (key !== ideDraftKey(viewingDirRef.current)) return\n      setTimeout(() => {')).toBe(1)
    expect(block).not.toContain('draftKey')
    expect(block).not.toContain('setInput(')
  })

  it('P5 fix-with-ai は、応答中は見ているプロジェクトの下書きへ置く', () => {
    const block = sliceBefore(src, 'const h = (e: Event) => {', "window.addEventListener('sakura:fix-with-ai', h)")
    expect(countOf(block, 'if (chat.isLoading) { setDraftText(ideDraftKey(viewingDirRef.current), text); return }')).toBe(1)
    expect(block).not.toContain('draftKey')
    expect(block).not.toContain('setInput(')
  })

  it('P6 send は Claude の守りのあとで下書きを空にする', () => {
    const block = sliceBetween(src, 'const send = useCallback(async () => {', '}, [draftKey, input, pendingImages, isLoading, chat, assetChoice, projectDir, putIntoProject, applyOp, applyOpOfTurn, claudeActive])')
    const guard = block.indexOf('claudeActive && claudeSendBlocked(projectDir)')
    expect(guard).toBeGreaterThan(-1)
    expect(countOf(block, 'clearDraft(draftKey)')).toBe(1)
    expect(block.indexOf('clearDraft(draftKey)')).toBeGreaterThan(guard)
    expect(block.indexOf('clearDraft(draftKey)')).toBeLessThan(block.indexOf('await putIntoProject('))
    expect(countOf(block, '\n    clearDraft(draftKey)\n')).toBe(1)
  })

  it('P7 描画: 入力欄は鍵で作り直し、書き換えは置き場へ', () => {
    expect(countOf(src, '<textarea\n            key={draftKey}\n            ref={textareaRef}\n            value={input}\n            onChange={e => setDraftText(draftKey, e.target.value)}')).toBe(1)
    expect(countOf(src, 'onClick={() => removeDraftImageAt(draftKey, i)}')).toBe(1)
    expect(countOf(src, "onChange={next => setDraftAssetChoice(draftKey, next ? 'app' : null)}")).toBe(1)
  })

  it('P8 StorageNotice は、文を作ったプロジェクトを添えて依頼を投げる', () => {
    const sn = readCode('src/renderer/components/StorageNotice.tsx')
    expect(countOf(sn, '{ detail: { text: plan.text, dir: projectDir } }')).toBe(2)
    expect(countOf(sn, '{ detail: { text: plan.text } }')).toBe(0)
  })

  it('P9 プロジェクトを消したら下書きも捨てる（使う AI の記憶を消したあと）', () => {
    const sb = readCode('src/renderer/components/Sidebar.tsx')
    const block = sliceBetween(sb, 'const afterProjectDeleted = async (path: string) => {', '} catch {')
    expect(countOf(block, 'forgetIdeDraftsUnder(path)')).toBe(1)
    expect(block.indexOf('forgetIdeDraftsUnder(path)')).toBeGreaterThan(block.indexOf('forgetProjectAi(path)'))
    expect(countOf(block, '\n      forgetIdeDraftsUnder(path)\n')).toBe(1)
  })

  it('P10 send: 送ったプロジェクトの会話へ、AI への一言と案内を出す', () => {
    const block = sliceBetween(src, 'const send = useCallback(async () => {', '}, [draftKey, input, pendingImages, isLoading, chat, assetChoice, projectDir, putIntoProject, applyOp, applyOpOfTurn, claudeActive])')
    expect(countOf(block, 'const dirAtStart = projectDir ?? null')).toBe(1)
    expect(block.indexOf('const dirAtStart = projectDir ?? null')).toBeLessThan(block.indexOf('await putIntoProject('))
    expect(countOf(block, "applyOpOfTurn({ kind: 'append', msg: { role: 'user', content: forAi, hidden: true } }, dirAtStart)")).toBe(1)
    expect(countOf(block, 'void turn.then(() => applyOpOfTurn({')).toBe(1)
    expect(countOf(block, '}, dirAtStart)')).toBe(3)
    expect(countOf(block, 'void turn.then(() => applyOp({')).toBe(0)
    expect(countOf(block, 'applyOp(')).toBe(1)
  })

  it('P11 importFromMessage: 押したプロジェクトの会話へ出す', () => {
    const block = sliceBetween(src, 'const importFromMessage = useCallback(async (image: { url: string; name: string }) => {', '}, [projectDir, putIntoProject, applyOpOfTurn, chat])')
    expect(countOf(block, 'const dirAtStart = projectDir ?? null')).toBe(1)
    expect(countOf(block, 'applyOpOfTurn(')).toBe(2)
    expect(countOf(block, ', dirAtStart)')).toBe(2)
    expect(countOf(block, 'applyOp(')).toBe(0)
  })

  it('P12 🗑: 確認したプロジェクトの会話だけを消す', () => {
    const block = sliceBetween(src, 'await runClearConversation(', 'title="会話をクリア"')
    expect(countOf(block, 'clearMessages: clearConversationOf(projectDir ?? null, () => viewingDirRef.current, applyOpOfTurn),')).toBe(1)
    expect(countOf(block, "clearMessages: () => applyOp({ kind: 'replaceAll', messages: [] }),")).toBe(0)
  })

  it('P13 送った画像の印はプロジェクトごと。putIntoProject は aiRoot も見る', () => {
    expect(countOf(src, 'if (saved.length) setSavedImages(prev => addSavedImages(prev, projectDir, saved))')).toBe(1)
    expect(countOf(src, '}, [projectDir, aiRoot, onExternalFilesChanged])')).toBe(1)
    expect(countOf(src, '{projectDir && !isSavedImage(savedImages, projectDir, src) && (')).toBe(1)
    expect(countOf(src, '!savedImages.has(src)')).toBe(0)
    expect(countOf(src, 'new Set([...prev, ...saved])')).toBe(0)
  })

  it('P14 切り替えた時点で吹き出しを空にする', () => {
    expect(countOf(src, 'setLoadUnreadable(null)\n    setMessages([])\n    if (!projectDir) return')).toBe(1)
    expect(countOf(src, 'if (!projectDir) { setMessages([]); return }')).toBe(0)
  })

  it('P15 資料の設定はプロジェクトの鍵つき。読み終えた時点で見ている分だけ入れ、案内は押したプロジェクトへ', () => {
    expect(countOf(src, 'const ragSettings = projectMetaFor(ragSettingsOf, projectDir ?? null)')).toBe(1)
    expect(countOf(src, 'setRagSettingsOf(prev => acceptProjectMeta(prev, { dir, meta: settings }, viewingDirRef.current))')).toBe(1)
    expect(countOf(src, 'setRagSettings(')).toBe(0)
    expect(countOf(src, 'useState<RagSettings | null>(null)')).toBe(0)
    const block = sliceBetween(src, 'await window.electronAPI.rag.list(', 'await saveRagSettings(')
    expect(countOf(block, 'applyOpOfTurn(')).toBe(1)
    expect(countOf(block, '}, projectDir)')).toBe(1)
    expect(countOf(block, 'applyOp(')).toBe(0)
  })

  it('P9b 下書きの書き手の一覧を書き下す', () => {
    const writers: Array<[string, number]> = [
      ['setDraftText(', 3], ['clearDraft(', 1], ['removeDraftImageAt(', 1], ['importDraftImages(', 1], ['setDraftAssetChoice(', 1],
      ['forgetDraft(', 0], ['moveDraftIfEmpty(', 0], ['addDraftImage(', 0], ['forgetIdeDraftsUnder(', 0],
    ]
    for (const [name, n] of writers) expect(countOf(src, name), name).toBe(n)
  })
})
