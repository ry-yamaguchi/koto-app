import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useSyncExternalStore } from 'react'
import SakuraLogo from './SakuraLogo'
import AiMessage from './AiMessage'
import CompactNote from './CompactNote'
import { canCompactNow } from '../historyCompact'
import ThinkingBlock from './ThinkingBlock'
import { MODELS, getDefaultModel, setDefaultModel, getDefaultVisionModel, modelLabel, pickBestModel, retiredModelNoticeText, syncStoredDefaultWithOffered, DEFAULT_CHAT_MODEL } from '../usage'
// W-45: 「画像対応モデルで処理します」を出す条件は、ChatPanel.tsx（IDE側）と同じ
// shouldTryImagesDirectly にそろえる（未確認のモデルはまず直接渡して試す。isVisionModel の
// 名前の一覧だけで決め打ちしない）。文面はそのまま・条件だけを揃える（決定: やること）。
import { shouldTryImagesDirectly } from '../visionSupport'
import { useModelList } from '../hooks/useModels'
import { useAiChat, type ChatMessage } from '../hooks/useAiChat'
import { CHAT_CONTEXT } from '../aiContext'
import { fileToDataUrl, countNonImageFiles } from '../imageInput'
import { chatDraftKey, setDraftText, clearDraft, forgetDraft, moveDraftIfEmpty, removeDraftImageAt, importDraftImages, fitComposerHeight } from '../composerDrafts'
import { useComposerDraft } from '../hooks/useComposerDraft'
import ModelSelect from './ModelSelect'
import StandardInstructionSelect from './StandardInstructionSelect'
import { loadConversationChecked, makeConvClient, type Op, type ConversationLoad } from '../chatConvClient'
import { applyToMessages, viewSyncDecision } from '../../shared/chatEvents'
import { sessionDir, sessionIdFromDir } from '../../shared/appChatDirs'
import { getWorkspaceDir } from '../workspace'
import { getAnthropicToken } from './CredentialsModal'
import { isClaudeModeEnabled, CHAT_NO_KEY_MESSAGE, CHAT_NO_KEY_HINT, isChatUsable } from '../claudeMode'
import BrainToggle from './BrainToggle'
import { useFileDrag } from '../hooks/useFileDrag'
import { CHAT_TEXT_WRAP } from '../textWrap'
import { timelineMarks, bubbleTime, nowContext } from '../../shared/chatTime'
import { subscribe, getSnapshot, loadingKeys, turnKey, getTurn } from '../chatTurnRegistry'
import { useConfirm } from '../useConfirm'
import { runDeleteSession, NOTHING_ON_DISK } from '../chatDeleteGuard'
import { unreadableFrom, type UnreadableChat } from '../../shared/chatUnreadable'
import { ChatAppLoadNotices } from './ChatLoadNotice'
import { chatStatusLine } from '../../shared/chatStatusLine'
import RetryButton from './RetryButton'
import { forgetProjectAi } from '../projectAi'
import { shouldNoticeRetired } from '../retiredNotice'
import { showsRetry } from '../../shared/retryOffer'
import StatusIcon from './ui/StatusIcon'

/** 幾何学的なスクエアの装飾モチーフ（背景の飾り） */
function GeoSquares({ className = '' }: { className?: string }) {
  const palette = ['var(--sakura)', 'var(--orange)', 'var(--yellow)', 'var(--cyan)']
  return (
    <div className={`geo-squares ${className}`}>
      {Array.from({ length: 16 }).map((_, i) => {
        const row = Math.floor(i / 4)
        const c = palette[(row + (i % 4)) % palette.length]
        const opacity = 0.12 + ((row * 4 + (i % 4)) % 5) * 0.06
        return <i key={i} style={{ background: c, opacity }} />
      })}
    </div>
  )
}

type Message = ChatMessage

interface Session {
  id: string
  title: string
  messages: Message[]
  createdAt: number
  model: string
}

interface Props {
  apiKey: string
  onSetApiKey: (key: string) => void
  onOpenCredentials: () => void
  onApplyFile?: (relPath: string, content: string, root?: string | null, opts?: { openProjectDir?: string }) => Promise<void>
  /** チャットモードの画面が見えているか（隠れている間は入力欄の高さを測れない。見えたときに測り直す） */
  visible: boolean
}


function newSession(model: string = getDefaultModel('chat')): Session {
  return { id: Date.now().toString(), title: '新しい会話', messages: [], createdAt: Date.now(), model }
}

function titleFromMessage(content: string): string {
  return content.slice(0, 40) + (content.length > 40 ? '…' : '')
}

function SakuraAvatar() {
  return (
    <div className="flex-none w-8 h-8 rounded-xl bg-white border border-line flex items-center justify-center shadow-sm">
      <SakuraLogo size={18} />
    </div>
  )
}

// メッセージのコピーボタン。押すと1.5秒だけ ✓ を出して、コピーできたことを伝える
function MessageCopyButton({ text, side }: { text: string; side: 'left' | 'right' }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
      title={copied ? 'コピーしました' : 'このメッセージをコピー'}
      className={`absolute -top-2 ${side === 'left' ? '-left-2' : '-right-2'} opacity-0 group-hover:opacity-100 transition-opacity bg-elevated border border-line rounded-full w-6 h-6 flex items-center justify-center text-[11px] shadow-sm ${copied ? 'text-brand-green' : 'text-ink-muted hover:text-sakura'}`}
    >{copied ? '✓' : '📋'}</button>
  )
}

// 提供終了の案内を出した印（会話の id＋元のモデル）。チャット画面を作り直しても覚えておく。
const retiredNoticed = new Set<string>()

export default function ChatApp({ apiKey, onSetApiKey, onOpenCredentials, onApplyFile, visible }: Props) {
  const [sessions, setSessions] = useState<Session[]>(() => [newSession()])
  const [activeId, setActiveId] = useState<string>(() => sessions[0]?.id ?? '')
  // 保存先ワークスペース（各セッションの擬似 dir は `<workspace>/.sakuraide-app-chat/sessions/<id>`。
  // src/shared/appChatDirs.ts）。読み込み完了までは null＝convStore 経由の読み書きをまだ行わない
  // （getConvClient・切替時の読み込み effect の両方がこれをガードにする）。
  const [chatWorkspace, setChatWorkspace] = useState<string | null>(null)
  // 会話ごとに、最後に記録を読んだ結果（読めたか・読めなかった記録の知らせ・残っている写し）。知らせの表示と、
  // 表示中の会話を削除するときの判断（読めなかった記録を空と読まない・写しが消えることを言う）に使う。
  const [loadMarks, setLoadMarks] = useState<Record<string, Omit<ConversationLoad, 'messages'>>>({})
  // 会話の一覧（索引）を読めなかった知らせ。読めた起動では null。
  const [indexUnreadable, setIndexUnreadable] = useState<UnreadableChat | null>(null)
  const { models, live: modelsLive } = useModelList(apiKey)
  // 打ちかけの文と添付は会話ごとに覚える（composerDrafts.ts。作者の決定 2026-12-08）
  const draftKey = chatDraftKey(activeId)
  const draft = useComposerDraft(draftKey)
  const input = draft.text
  const pendingImages = draft.images
  const drag = useFileDrag()
  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const activeSession = sessions.find(s => s.id === activeId) ?? sessions[0]
  // 読めなかった記録の知らせ（表示中の会話の分）。写しは、その会話の保存フォルダにある。
  const activeUnreadable = loadMarks[activeId]?.unreadable ?? null

  // 改善2（2026-08-29）: 実行状態の置き場（chatTurnRegistry.ts）を購読し、稼働中のセッションに
  // ⏳ を出す（Sidebar.tsx の作法と同じ）。値そのものは使わず、変わるたびに再描画させるためだけに呼ぶ。
  useSyncExternalStore(subscribe, getSnapshot)
  const loadingSessionKeys = new Set(loadingKeys())

  // モードB（Claudeキーのみ）でもこの画面を表示できるようにするためのゲート判定（ChatPanel.tsx と同じ方式）。
  // ※ 単独チャットはプロジェクト文脈が無くClaudeのツール（ファイル操作等）を使えないため、実際の送信は
  //   従来どおりAI Engine経路のまま（useAiChat.ts が toolsProjectDir=null の場合に案内する）。
  const [claudeReady, setClaudeReady] = useState(false)
  useEffect(() => {
    let alive = true
    const refresh = async () => {
      const key = await getAnthropicToken()
      if (alive) setClaudeReady(!!key && isClaudeModeEnabled())
    }
    refresh()
    window.addEventListener('sakura:credentials-changed', refresh)
    return () => { alive = false; window.removeEventListener('sakura:credentials-changed', refresh) }
  }, [])

  // ── B'-3e-a: 会話の持ち主は main（convStore.ts。プロジェクト別チャットと複製ゼロで共有）───
  // ここは「読み込む」（loadConversationView）と「書き換えを ops として main へ送る」
  // （makeConvClient）薄い client を持つだけ（ChatPanel.tsx と同じ役割分担）。ただしチャットモードは
  // 複数セッションが並行して動きうる（改善2・並列送信）ため、client は projectDir 単位ではなく
  // **セッション単位**で持ち、そのセッションが削除されるまで使い回す（直列化のため。
  // chatConvClient.ts の「なぜ送信を直列化するか」参照）。
  const convClientsRef = useRef<Map<string, ReturnType<typeof makeConvClient>>>(new Map())
  const getConvClient = useCallback((id: string) => {
    if (!chatWorkspace) return null
    let c = convClientsRef.current.get(id)
    if (!c) {
      c = makeConvClient(sessionDir(chatWorkspace, id))
      convClientsRef.current.set(id, c)
    }
    return c
  }, [chatWorkspace])

  /**
   * 画面へ反映するだけの純粋な形（B'-3e-b: 単独チャットも main が書き主になったため、
   * deriveOp で ops を組み立てて送る責務はもう持たない——それは onMessageEvent
   * （下の useAiChat 呼び出し。applyOp・さらに下で定義）が担う）。
   * convDir がまだ定まっていない間（起動直後・chatWorkspace 読み込み中）の受け皿として、
   * viewOnlyEmit・applyOp の両方から直接当てられることがある。
   *
   * ── なぜ activeId を閉じ込めるか ─────────────────────────────────
   * useAiChat.ts の emit/viewOnlyEmit は「この関数が作られた render の toolsProjectDir・sessionId」
   * を使い続ける（ターン開始後にユーザーが別セッションへ切り替えても、始めたセッションの中で終わる
   * ため）。updateShown（＝この関数）もそれに合わせ、呼ばれた時点の「いま見ているセッション」ではなく
   * **この関数が作られた時点の activeId** へ当てる（useCallback の依存に activeId を持つことで、
   * activeId が変わるたびに新しいクロージャが作られ、古いクロージャは古い activeId を指したまま
   * 動き続ける＝並列ターンの取り違えが起きない）。
   */
  const updateShown = useCallback((updater: (prev: Message[]) => Message[]) => {
    setSessions(prev => prev.map(s => s.id === activeId ? { ...s, messages: updater(s.messages) } : s))
  }, [activeId])

  /**
   * renderer 発の書き換えを main へ ops として送る。ただし convClient がまだ無い間
   * （chatWorkspace 読み込み中・getConvClient(activeId) が null）は、送り先が無いので
   * updateShown で画面だけ直接更新する（ChatPanel.tsx の applyOp/applyOpLocally と
   * 同じフォールバック。読み込み中に出したい案内バブルを黙って消さないため）。
   */
  const applyOp = useCallback((op: Op) => {
    const client = getConvClient(activeId)
    if (client) client.apply(op)
    else updateShown(prev => (op.kind === 'replaceAll' ? op.messages : applyToMessages(prev, op as any)))
  }, [activeId, getConvClient, updateShown])

  // 会話削除・Claudeモード同意の確認（判断9・2026-09-11）: window.confirm → ConfirmModal（Koto 様式）。
  // useAiChat（Claudeモード同意）とこのコンポーネント自身（会話の削除）で同じインスタンスを共有する。
  const { confirm, element: confirmElement } = useConfirm()

  // 送信パイプライン（予算・切替・検索・ツールループ）は共通フックへ集約。
  // 表示はアクティブセッション内のメッセージ列へ反映する。
  const chat = useAiChat({
    apiKey,
    standardInstructionScope: 'chat',
    model: activeSession?.model ?? '',
    models,
    // 12: チャットモードは相談役でファイル操作を持たないぶん IDE より少なめだが、
    // 3 では資料検索やWeb取得を数回するだけで尽きていた（ユーザー報告 2026-07-23）。
    maxRounds: 12,
    // 現在日時（この端末のローカル時刻）を毎回の送信で先頭に添える（AIに今日を推測させない・chatTime.ts）
    buildSystemPrompt: () => nowContext() + '\n\n' + CHAT_CONTEXT,
    toolsProjectDir: null,
    // 会話の置き場（main の convStore.ts の dir キー・B'-3e-b）。chatWorkspace が読み込み済み
    // になるまでは null（main はストアに触らず、getHistory は空履歴で始まる）。この間は
    // 送信そのものをゲートする（下の送信ガード参照。convDir 無しで送っても保存されないため）。
    convDir: chatWorkspace ? sessionDir(chatWorkspace, activeId) : null,
    // 改善2（2026-08-29）: セッション別に実行状態を持たせる（turnKey(null, sessionId)）。
    // これで待っていない会話（他のセッション）からも送信できる（並列。IDEと同じ意味論）。
    sessionId: activeId,
    buildExecuteOpts: () => ({}),
    getHistory: () => activeSession?.messages ?? [],
    // main が既に書き主のターンの画面反映は viewOnlyEmit（下の chat.onApplied 購読）に
    // 一本化した。ここは「画面へ反映するだけ」の純粋な形（上の updateShown 参照）。
    updateShown,
    // renderer 発の message系（ユーザー吹き出し・案内 toolNote 等）は ops として main へ
    // 送るだけにする（画面反映は chat:applied の押し出しに任せる。ChatPanel の client.apply
    // と同じ B-1a パターン）。
    onMessageEvent: (ev) => applyOp(ev),
    // タイトルの自動命名も updateSession を経由させ、索引（appSessions:rename）へも
    // 反映する（updateSession は下で定義。JSのクロージャは呼ばれるまで参照を解決しないため、
    // 定義順はこのコールバックの実行タイミングに影響しない）。
    onUserMessage: (text, isFirst) => {
      if (isFirst) updateSession(activeId, { title: titleFromMessage(text || '画像') })
    },
    errorPrefix: '',
    confirm,
  })
  const { isLoading, statusNote, stalled, elapsedSec, setRoutedModel } = chat

  // 選択中のモデルが提供終了していたら、提供中の最適なモデルへ自動で切り替える
  // 依存は models の配列そのものでなく中身（id の並び）にする（配列は毎回新しいため）
  const modelIdsKey = models.map(m => m.id).join('\n')
  useEffect(() => {
    if (!models.length || !activeSession) return
    // 保存済みの既定も提供終了なら（一覧が実際に取得できたときだけ）保存し直す。次の新しい会話で案内を繰り返さない
    syncStoredDefaultWithOffered('chat', models.map(m => m.id), modelsLive)
    // 案内は同じ会話・同じ元のモデルにつき1度だけ（models は毎回新しい配列で、描き直しで effect が
    // updateSession の反映より先にもう一度走るため、印で止める。P-135）
    if (!models.some(m => m.id === activeSession.model) && shouldNoticeRetired(retiredNoticed, activeId, activeSession.model)) {
      const next = pickBestModel(models.map(m => m.id))
      updateSession(activeId, { model: next })
      applyOp({ kind: 'append', msg: { role: 'assistant', content: retiredModelNoticeText(activeSession.model, modelLabel(next)), toolNote: true } })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelIdsKey, modelsLive, activeId])

  // 画像を取り込む（縮小してdata URL化し、添付候補に追加）
  const addImages = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files)
    // 所見19: 画像以外のファイルが混じっていたら、黙って捨てずにアクティブな会話へ toolNote バブルで案内する
    //（fileToDataUrl は非画像を null で捨てるため、この案内が無いとドロップしても無反応に見えた）。
    // B'-3e-b: 永続化が要る書き換えは op を組んで main へ送るだけにする（画面反映は chat:applied。
    // convClient がまだ無い間は applyOp が画面直接更新へフォールバックする）。
    if (countNonImageFiles(list) > 0) {
      applyOp({
        kind: 'append',
        msg: {
          role: 'assistant',
          content: '添付できるのは画像（PNG/JPEGなど）だけです。ほかは取り込んでいません。',
          toolNote: true,
        },
      })
    }
    await importDraftImages(draftKey, list, fileToDataUrl)
  }, [applyOp, draftKey])

  // ── B'-3e-a: 起動時はまず「索引」だけを読む（メッセージ本文は含まない）─────────────
  // 索引が1件以上あれば、それで sessions を置き換える（本文はまだ空のまま。切替時 effect が読む）。
  // 索引が空（初回起動・移行対象も無い）なら、画面に最初から出している既定セッション
  // （useState の初期値・newSession()）をそのまま使う。ただしこの既定セッションも main 側の
  // 索引へ登録しておく必要がある——擬似 dir を先に用意しないと、最初の送信が convStore へ
  // 保存されない（appSessionsStore.createSession が擬似 dir を掘る）。
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const workspaceDir = await getWorkspaceDir()
      const { sessions: list, unreadable } = await window.electronAPI.appSessions.list(workspaceDir)
      if (cancelled) return
      setIndexUnreadable(unreadableFrom(unreadable))
      if (list.length > 0) {
        setSessions(list.map(m => ({ id: m.id, title: m.title, model: m.model, createdAt: m.createdAt, messages: [] })))
        setActiveId(list[0].id)
        // 索引を読む前に仮の会話へ打った文と添付は、表示する会話へ移す（そちらに下書きが無いときだけ。仮の会話の分は捨てる）
        const provisional = sessions[0]
        if (provisional && !list.some(m => m.id === provisional.id)) moveDraftIfEmpty(chatDraftKey(provisional.id), chatDraftKey(list[0].id))
      } else {
        const first = sessions[0]
        if (first) {
          void window.electronAPI.appSessions.create(workspaceDir, {
            id: first.id, title: first.title, model: first.model, createdAt: first.createdAt,
          })
        }
      }
      setChatWorkspace(workspaceDir) // ここから convStore 経由の保存・読み込みが有効になる
    })()
    return () => { cancelled = true }
    // 起動時に1回だけ（sessions は useState の初期値だけを使う・以後の変化は見ない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // セッションを切り替えたら（起動直後の初回切替も含む）、そのセッションの本文を convStore から読む
  // （ChatPanel.tsx がプロジェクト切替のたびに loadConversationView を呼ぶのと同じ形）。
  useEffect(() => {
    if (!chatWorkspace || !activeId) return
    let cancelled = false
    loadConversationChecked(sessionDir(chatWorkspace, activeId)).then(({ messages: msgs, ...mark }) => {
      if (cancelled) return
      setSessions(prev => prev.map(s => s.id === activeId ? { ...s, messages: msgs } : s))
      setLoadMarks(prev => ({ ...prev, [activeId]: mark }))
    })
    return () => { cancelled = true }
  }, [chatWorkspace, activeId])

  // ── B'-3e-b: main が書き主になった会話の押し出しを購読する（ChatPanel の B-1a パターンの踏襲）──
  // main（convStore.ts）はセッションの保存先（convDir＝セッション擬似 dir）へ書き込むたびに
  // chat:applied を送る。ChatPanel は「dir === projectDir」の単純比較で済むが、ChatApp は
  // 複数セッションを同時に持つため、dir から「どのセッションか」を逆算する
  // （sessionIdFromDir・appChatDirs.ts に一元化・sessionDir の逆関数）。
  // **アクティブでないセッションも含めて**当てる（改善2の並列送信と辻褄を合わせる・掟11の
  // 例外＝「見てほしい」印は他所にも出してよいのと同じ理由で、中身の反映自体は持ち場ごとに正しく
  // 行う。表示は引き続き「いま見ているセッションだけ」がユーザーに見える）。
  useEffect(() => {
    if (!chatWorkspace) return
    let cancelled = false
    const reloadingIds = new Set<string>() // 読み直しの連打防止（セッションごとに独立）
    const off = window.electronAPI.chat.onApplied(({ projectDir: dir, op, length }) => {
      const sid = sessionIdFromDir(chatWorkspace, dir)
      if (!sid) return // 自分のワークスペースの、どのセッションでもない
      let needsReload = false
      setSessions(prev => prev.map(s => {
        if (s.id !== sid) return s
        const decision = viewSyncDecision(op as Op, s.messages.length, length)
        if (decision === 'reload') { needsReload = true; return s }
        // ⚠️ stamp を二重に掛けない: convStore.ts（appliedOpFor）が、当てた直後の
        // stamp 済みメッセージに差し替えてから通知しているので、この op の msg には
        // 既に at が入っている（ChatPanel.tsx の同じ購読と同じ理由）。
        const next = op.kind === 'replaceAll' ? op.messages : applyToMessages(s.messages, op as any)
        return { ...s, messages: next }
      }))
      if (needsReload && !reloadingIds.has(sid)) {
        // 一致しない＝取りこぼした可能性がある。ストアから読み直して自己修復する。
        reloadingIds.add(sid)
        loadConversationChecked(dir).then(({ messages: msgs, ...mark }) => {
          reloadingIds.delete(sid)
          if (cancelled) return
          setSessions(prev => prev.map(s => s.id === sid ? { ...s, messages: msgs } : s))
          setLoadMarks(prev => ({ ...prev, [sid]: mark }))
        })
      }
    })
    return () => { cancelled = true; off() }
  }, [chatWorkspace])

  // B: セッション（会話）を切り替えたら割り振りをリセット
  useEffect(() => { setRoutedModel(null) }, [activeId])
  // scrollIntoView は祖先（文書全体）まで横スクロールさせることがあるため、一覧コンテナの内側だけを
  // スクロールする（アプリ全体の横ずれ防止・2026-07-14 ユーザー報告。ChatPanel.tsx と同じ対処）。
  useEffect(() => {
    const sc = bottomRef.current?.parentElement
    if (sc) sc.scrollTo({ top: sc.scrollHeight, behavior: 'smooth' })
  }, [activeSession?.messages, isLoading])

  // セッション作成/改名/モデル変更/削除は appSessions IPC 経由（索引の持ち主は main）＋
  // ローカル state 即時反映（楽観・IPC の完了は待たない）。
  const updateSession = useCallback((id: string, patch: Partial<Session>) => {
    setSessions(prev => prev.map(s => s.id === id ? { ...s, ...patch } : s))
    if (!chatWorkspace) return
    if (patch.model !== undefined) void window.electronAPI.appSessions.setModel(chatWorkspace, id, patch.model)
    if (patch.title !== undefined) void window.electronAPI.appSessions.rename(chatWorkspace, id, patch.title)
  }, [chatWorkspace])

  // AIメッセージ内のファイルの「保存」（掟11・2026-09-04 Ryosuke 決定）: チャットは独立した環境なので、
  // IDE で最後に開いていた無関係なプロジェクトへは書かない。会話専用の新規プロジェクトを用意して
  // そこへ保存する（appSessionsStore.ensureSessionProject。同じ会話での2回目以降の保存は同じ
  // プロジェクトへ集まる）。実際の書き込み・エディタ表示は App.tsx の applyAiFile（onApplyFile）に委ねる。
  const handleApplyFile = useCallback(async (relPath: string, content: string) => {
    if (!onApplyFile) return
    if (!chatWorkspace || !activeId) throw new Error('会話の保存先を準備中です。少し待って、再度お試しください。')
    const ws = await getWorkspaceDir()
    const r = await window.electronAPI.appSessions.ensureProject(chatWorkspace, activeId, ws, activeSession?.title ?? '新しい会話')
    if (!r.ok || !r.projectDir) throw new Error(r.message ?? '保存用のプロジェクトを用意できませんでした')
    // 新しく作った会話用のフォルダに、同じパスに前にあったプロジェクトの使う AI の記憶を当てない（既存のプロジェクトを使うときは消さない）。
    if (r.created) forgetProjectAi(r.projectDir)
    await onApplyFile(relPath, content, r.projectDir + '/public', { openProjectDir: r.projectDir })
  }, [onApplyFile, chatWorkspace, activeId, activeSession])

  const createSession = () => {
    const s = newSession(activeSession?.model ?? MODELS[0].id)
    setSessions(prev => [s, ...prev])
    setActiveId(s.id)
    if (chatWorkspace) {
      void window.electronAPI.appSessions.create(chatWorkspace, {
        id: s.id, title: s.title, model: s.model, createdAt: s.createdAt,
      })
    }
  }

  const deleteSession = async (id: string) => {
    const target = sessions.find(s => s.id === id)
    if (!target) return
    // 実際の削除（記録・状態からの除去）そのものは runDeleteSession の deps.remove に閉じ込める
    // （掟10: 確認の要否の判断と、confirm が false なら一度も呼ばれないことは tests/chatDeleteGuard.test.ts で固定する）。
    const remove = () => {
      // 消した会話の打ちかけは捨てる（作者の決定 2026-12-08）
      forgetDraft(chatDraftKey(id))
      convClientsRef.current.delete(id) // このセッション宛ての直列化クライアントも使い終わり
      setLoadMarks(prev => {
        const { [id]: _gone, ...rest } = prev
        return rest
      })
      if (chatWorkspace) void window.electronAPI.appSessions.delete(chatWorkspace, id)
      setSessions(prev => {
        const next = prev.filter(s => s.id !== id)
        if (next.length === 0) {
          const fresh = newSession()
          setActiveId(fresh.id)
          if (chatWorkspace) {
            void window.electronAPI.appSessions.create(chatWorkspace, {
              id: fresh.id, title: fresh.title, model: fresh.model, createdAt: fresh.createdAt,
            })
          }
          return [fresh]
        }
        setActiveId(cur => (cur === id ? next[0].id : cur))
        return next
      })
    }
    // 確認なしで消してよいのは「読めて、空」と分かった会話だけ。読めなかった・読み込みが失敗した・形が違う会話は
    // 確認を出す。表示中の会話は、読み込んだときに覚えた結果（loadMarks）と画面の数で決める。
    // 表示していない会話は、削除の前に読みに行く（索引にはメッセージ件数を持たせない設計のため）。
    await runDeleteSession(
      {
        id,
        title: target.title,
        shownLength: id === activeId ? target.messages.length : null,
        known: id === activeId ? (loadMarks[id] ?? null) : null,
        read: () => chatWorkspace ? loadConversationChecked(sessionDir(chatWorkspace, id)) : Promise.resolve(NOTHING_ON_DISK),
      },
      {
        confirm: (body) => confirm({ title: '会話を削除します', body, target: { label: '会話', name: target.title }, confirmLabel: '削除する', danger: true }),
        remove: () => remove(),
      },
    )
  }

  const send = useCallback(() => {
    if (!activeSession) return
    const text = input
    const images = pendingImages.map(p => p.url)
    // 送信ゲート: chatWorkspace が null の間（起動直後の読み込み中）は送らせない
    // （convDir が null のまま送ると main に保存されないため。B'-3e-b）。
    if ((!text.trim() && images.length === 0) || isLoading || !chatWorkspace) return
    clearDraft(draftKey)
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
    void chat.send(text, images)
  }, [activeSession, draftKey, input, pendingImages, isLoading, chatWorkspace, chat])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send() }
  }

  const autoResize = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setDraftText(draftKey, e.target.value)
    fitComposerHeight(e.target)
  }

  // キーを読む間は下の早い return で入力欄が無い。読み終えて入力欄が載ったときにも高さを測り直すので、ここで1回だけ求める
  const chatUsable = isChatUsable(!!apiKey, claudeReady)

  // 戻した文に合わせて高さを測り直す。鍵が替わったとき・見えたとき（IDEモードで起動すると隠れたまま測る）・入力欄が載ったとき（キーを読む間は入力欄が無い）
  useLayoutEffect(() => { if (textareaRef.current) fitComposerHeight(textareaRef.current) }, [draftKey, visible, chatUsable])

  // apiKey（さくらのAI Engine）と claudeReady（Claude）のどちらも無い場合のみ案内画面を出す
  // （モードB＝Claudeキーのみの利用者がここで行き止まりにならないよう、ユーザー指摘 2026-07-12 で変更）。
  if (!chatUsable) {
    return (
      <div className="flex items-center justify-center h-full bg-base relative overflow-hidden">
        <GeoSquares className="top-10 right-10 opacity-80" />
        <GeoSquares className="bottom-10 left-10 rotate-180 opacity-60" />
        <div className="w-[400px] bg-elevated rounded-2xl p-8 border border-line shadow-xl fade-in relative z-10 text-center">
          <div className="flex justify-center mb-3"><SakuraLogo size={48} /></div>
          <h2 className="text-2xl font-bold text-ink">Koto <span className="text-sakura">AI</span></h2>
          <p className="text-sm text-ink-secondary mt-1.5 mb-6">{CHAT_NO_KEY_MESSAGE}<br />{CHAT_NO_KEY_HINT}</p>
          <button
            onClick={onOpenCredentials}
            className="w-full sakura-gradient text-white rounded-xl py-3 text-sm font-semibold hover:opacity-90 transition-opacity shadow-sm"
          >
            🔑 APIキーを登録する
          </button>
          <p className="text-xs text-ink-muted text-center mt-4">
            <a href="https://ai.sakura.ad.jp/sakura-ai/ai-engine/" className="text-sakura-soft hover:underline">さくらのAI Engine</a> で取得
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full bg-base relative">
      {/* 右下のチップ。チャットモードの会話は必ず さくらのAI Engine が答えるので、押せない表示にする
          （chatMode。2026-10-15 作者決定: 切り替えると IDEモード側だけが変わり、効かないように見えたため）。 */}
      <div className="absolute bottom-2 right-3 z-20 bg-elevated/95 border border-line rounded-full px-2.5 py-1 shadow-sm text-[11px]">
        <BrainToggle apiKey={apiKey} chatMode />
      </div>
      {/* Session sidebar */}
      <div className="w-[260px] flex-none bg-surface border-r border-line flex flex-col">
        <div className="p-3">
          <button
            onClick={createSession}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl sakura-gradient text-white text-sm font-semibold hover:opacity-90 transition-opacity shadow-sm"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
              <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
            </svg>
            新しい会話
          </button>
        </div>

        <div className="px-3 pb-1 text-[11px] font-semibold text-ink-muted uppercase tracking-widest">履歴</div>
        <div className="flex-1 overflow-y-auto px-2 space-y-0.5">
          {sessions.map(s => (
            <div
              key={s.id}
              onClick={() => setActiveId(s.id)}
              className={`group flex items-center gap-2 px-3 py-2 rounded-xl cursor-pointer transition-colors ${
                s.id === activeId ? 'bg-elevated text-ink' : 'text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
            >
              <span className={`flex-none w-1.5 h-1.5 rounded-full ${s.id === activeId ? 'sakura-gradient' : 'bg-line'}`} />
              <span className="flex-1 text-[13px] truncate">{s.title}</span>
              {/* ⚠️（見てほしい）は ⏳（作業中）より優先。見ているセッション（activeId）には出さない
                  ＝エラーの吹き出し自体が見えているから（Sidebar.tsx と同じ作法・B-2）。 */}
              {s.id !== activeId && getTurn(turnKey(null, s.id)).attention ? (
                <span className="flex-none text-[11px]" title={getTurn(turnKey(null, s.id)).attention === 'approval' ? 'AIが許可を待っています' : 'エラーで止まりました。開いて確認してください'}><StatusIcon kind="warn" /></span>
              ) : loadingSessionKeys.has(turnKey(null, s.id)) && <span className="flex-none text-[11px]" title="AIが作業中です"><StatusIcon kind="wait" /></span>}
              <button
                onClick={e => { e.stopPropagation(); void deleteSession(s.id) }}
                className="flex-none opacity-0 group-hover:opacity-100 text-ink-muted hover:text-brand-red text-xs px-1 transition-all"
              >✕</button>
            </div>
          ))}
        </div>

        <div className="p-3 border-t border-line">
          <button
            onClick={onOpenCredentials}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-ink-secondary hover:bg-elevated hover:text-ink text-[13px] transition-colors"
          >
            <span>🔑</span>
            認証情報（APIキー）
          </button>
          <p className="text-[10px] text-ink-muted text-center mt-2">© 2026 meryo</p>
        </div>
      </div>

      {/* Main chat area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Model header */}
        <div className="flex flex-col items-center py-2.5 border-b border-line bg-surface flex-none gap-1">
          <div className="flex items-center gap-2">
            <ModelSelect
              models={models}
              value={activeSession?.model ?? ''}
              onChange={id => { if (!activeSession) return; updateSession(activeId, { model: id }); setDefaultModel(id, 'chat'); setRoutedModel(null) }}
              buttonClassName="flex items-center gap-1 text-[13px] bg-elevated border border-line rounded-lg px-3 py-1.5 text-ink hover:border-sakura cursor-pointer transition-colors"
              defaultId={DEFAULT_CHAT_MODEL}
            />
            {/* 🗂 手動で区切る（2026-08-20 Ryosuke 要望）。押しても意味が無いうちは出さない（掟5）。 */}
            {canCompactNow(activeSession?.messages ?? []) && (
              <button
                onClick={() => void chat.compactNow()}
                disabled={isLoading}
                className="text-[12px] text-ink-secondary hover:text-ink border border-line rounded-lg px-2 py-1.5 whitespace-nowrap disabled:opacity-50"
                title="やり取りをまとめて、AIに渡す量を減らします。直近3往復と会話は残ります。"
              >🗂 まとめる</button>
            )}
          </div>
          {/* 標準指示の選び（モデルの選びの下の段・中央）。選ぶのは、この画面の記憶だけ（設定の既定は変えない）。 */}
          <StandardInstructionSelect
            scope={{ kind: 'chat' }}
            buttonClassName="flex items-center gap-1 max-w-full text-[13px] bg-elevated border border-line rounded-lg px-3 py-1.5 text-ink hover:border-sakura cursor-pointer transition-colors"
          />
        </div>

        {/* 読めなかった一覧・記録の知らせ（読めた起動では何も出ない） */}
        <ChatAppLoadNotices workspaceDir={chatWorkspace} sessionId={activeId} indexUnreadable={indexUnreadable} activeUnreadable={activeUnreadable} />

        {/* Messages */}
        <div
          className={`flex-1 overflow-y-auto relative ${drag.over ? 'ring-2 ring-sakura ring-inset' : ''}`}
          onDragOver={drag.onDragOver}
          onDragLeave={drag.onDragLeave}
          onDrop={e => {
            e.preventDefault(); drag.end()
            if (e.dataTransfer.files?.length) addImages(e.dataTransfer.files)
          }}
        >
          {drag.over && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-base/70 pointer-events-none">
              <span className="text-base font-semibold text-sakura">画像をドロップしてAIに渡す</span>
            </div>
          )}
          {!activeSession || activeSession.messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full gap-4 px-4 relative overflow-hidden">
              <GeoSquares className="top-12 right-16 opacity-70" />
              <GeoSquares className="bottom-16 left-16 rotate-180 opacity-50" />
              {/* 飾り（GeoSquares・absolute）より文字とボタンを前に出す（relative z-10。
                  キー未登録画面のカードと同じ作法・2026-09-02 Ryosuke 指摘）。 */}
              <div className="relative z-10 flex flex-col items-center gap-4 max-w-xl w-full">
                <SakuraLogo size={72} />
                <h2 className="text-3xl font-bold text-ink">Koto <span className="text-sakura">AI</span></h2>
                {/* 単独チャットは常にAI Engine経路（Claudeはプロジェクトのツールが前提のためIDEモード限定）。
                    apiKeyが無い＝モードBでここへ来た場合は、その旨とIDEモードへの案内を先に伝える。 */}
                <p className="text-sm text-ink-secondary">
                  {apiKey ? 'さくらのAI Engineに何でも聞いてください' : 'Claude は IDEモードで使えます'}
                </p>
                <div className="grid grid-cols-2 gap-2.5 mt-4 w-full">
                  {/* W-46: 最初の画面の例がエンジニア向けの言葉だけだと「自分向けではない」と
                      離れてしまう。生活・仕事で使う例に差し替える（決定: 案1）。 */}
                  {['お店の紹介文を考えて', 'このエラーの意味をやさしく教えて', '旅行の計画を一緒に立てて', 'ホームページに載せる文章を直して'].map(s => (
                    <button
                      key={s}
                      onClick={() => { setDraftText(draftKey, s); textareaRef.current?.focus() }}
                      className="text-left px-4 py-3 rounded-xl bg-surface hover:bg-elevated text-[13px] text-ink-secondary hover:text-ink transition-colors border border-line hover:border-sakura"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div key={activeId} className="max-w-3xl mx-auto py-6 px-4 space-y-6">
              {(() => {
                const shown = activeSession.messages
                // 会話がいつのものか分かるように、日付が変わったところ／記録が無い古い会話の先頭に区切りを出す（利用者要望）。
                const marks = timelineMarks(shown, new Date())
                return shown.map((msg, i) => {
                  const mark = marks[i]
                  const line = (text: string, key: string) => (
                    <div className="flex items-center gap-2 py-1" aria-hidden key={key}>
                      <div className="flex-1 h-px bg-line" />
                      <span className="text-[11px] text-ink-muted">{text}</span>
                      <div className="flex-1 h-px bg-line" />
                    </div>
                  )
                  // 境目では**2本**出す。1本にまとめて日付を潰すと、記録がある最初の会話が
                  // 「いつのものか分からない」ままになる（2026-08-26 画面で気づいた）。
                  const separator = mark.kind === 'none' ? null : mark.kind === 'unknown'
                    ? <React.Fragment key={`mark-${i}`}>{line('日時の記録がありません', `u-${i}`)}{line(mark.label, `d-${i}`)}</React.Fragment>
                    : line(mark.label, `mark-${i}`)
                  // 🗂 会話のまとめ。吹き出しではなく、区切りとして中央に出す（本文は折りたたみ）。
                  if (msg.summary) return <React.Fragment key={i}>{separator}<CompactNote text={msg.content} /></React.Fragment>
                  // 応答待ち/思考中の空のアシスタント吹き出しは描画しない（「…」インジケータで代替し、空箱が出ないようにする）。
                  if (msg.role === 'assistant' && !msg.content.trim() && !msg.images?.length) return <React.Fragment key={i}>{separator}</React.Fragment>
                  return (
                    <React.Fragment key={i}>
                      {separator}
                      <div className={`group flex gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}>
                        {msg.role === 'user' ? (
                          <div className="flex-none w-8 h-8 rounded-xl bg-elevated border border-line flex items-center justify-center text-sm">👤</div>
                        ) : <SakuraAvatar />}
                        <div className={`flex-1 max-w-[85%] ${msg.role === 'user' ? 'text-right' : 'text-left'}`}>
                          <div className={`relative inline-block px-4 py-3 rounded-2xl text-sm select-text text-left ${
                            msg.role === 'user'
                              ? 'sakura-gradient text-white rounded-tr-md'
                              : 'bg-surface border border-line text-ink rounded-tl-md'
                          }`}>
                            <MessageCopyButton text={msg.content} side={msg.role === 'user' ? 'left' : 'right'} />
                            {msg.images && msg.images.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mb-1.5 justify-end">
                                {msg.images.map((src, k) => (
                                  <img key={k} src={src} alt="" className="max-h-40 rounded-lg border border-white/30 object-cover" />
                                ))}
                              </div>
                            )}
                            {/* 推論モデルの思考（表示専用・ChatPanel と同じ扱い） */}
                            {msg.role === 'assistant' && msg.thinking && (
                              <ThinkingBlock text={msg.thinking} live={isLoading && i === activeSession.messages.length - 1} />
                            )}
                            {msg.role === 'assistant' ? <AiMessage content={msg.content} onApplyFile={handleApplyFile} applyHint="会話専用のプロジェクトに保存します。編集・実行・公開は IDEモードで行います。" plain={msg.toolNote} /> : (msg.content && <p className={CHAT_TEXT_WRAP}>{msg.content}</p>)}
                            {/* #31: Claudeが使えないときの「さくらのAI Engineに切り替えて続ける」提案ボタン。 */}
                            {msg.offerAiEngineFallback && (
                              <button
                                onClick={() => chat.switchToAiEngineAndResend(msg.offerAiEngineFallback!.text, msg.offerAiEngineFallback!.images ?? [])}
                                className="mt-2 sakura-gradient text-white rounded-lg px-3 py-1.5 text-xs font-semibold hover:opacity-90"
                              >さくらのAI Engine に切り替えて続ける</button>
                            )}
                            {/* ツール実行の回数上限で区切ったときの「続ける」ボタン（従来は「続けて」と手入力が必要だった）。 */}
                            {msg.offerContinue && (
                              <button
                                onClick={() => chat.send('続けて', [])}
                                disabled={chat.isLoading}
                                className="mt-2 sakura-gradient text-white rounded-lg px-3 py-1.5 text-xs font-semibold hover:opacity-90 disabled:opacity-50"
                              >▶ 続ける</button>
                            )}
                            {/* 失敗の吹き出しの「もう一度送る」。最後の失敗にだけ出る（判断は retryOffer.ts）。 */}
                            <RetryButton show={showsRetry(shown, i)} isLoading={chat.isLoading} onPress={() => void chat.retryLast()} />
                          </div>
                          {/* 触れたら吹き出しの下に時刻。OS のツールチップ（title）は
                              出るまでに間があり、少し動かすと消えるのでやめた（2026-08-26 実機）。 */}
                          {bubbleTime(msg.at) && (
                            <div className="mt-0.5 px-1 text-[11px] text-ink-muted opacity-0 group-hover:opacity-100 transition-opacity">
                              {bubbleTime(msg.at)}
                            </div>
                          )}
                        </div>
                      </div>
                    </React.Fragment>
                  )
                })
              })()}
              {isLoading && (
                <div className="flex gap-3">
                  <SakuraAvatar />
                  <div className="bg-surface border border-line rounded-2xl rounded-tl-md px-4 py-3">
                    <div className="flex gap-2 items-center h-5">
                      <span className="text-xs text-ink-secondary">
                        {/* 判断は shared/chatStatusLine.ts の純関数1か所（掟10）。ChatPanel.tsx と同じものを呼ぶ。 */}
                        {chatStatusLine(statusNote, stalled)}
                        {elapsedSec >= 3 && <span className="ml-1 tabular-nums text-ink-muted">{elapsedSec}秒</span>}
                      </span>
                      <div className="flex gap-1.5 items-center">
                        {[0, 1, 2].map(i => (
                          <span key={i} className="w-2 h-2 rounded-full sakura-gradient" style={{ animation: `bounce-dot 1.2s ${i * 0.16}s infinite ease-in-out` }} />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Input */}
        <div className="border-t border-line bg-surface px-4 py-3 flex-none">
          <div className="max-w-3xl mx-auto">
            {/* 添付画像のプレビュー */}
            {pendingImages.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 mb-2 px-1">
                {pendingImages.map((img, i) => (
                  <div key={i} className="relative">
                    <img src={img.url} alt="" className="h-16 w-16 object-cover rounded-lg border border-line" />
                    <button
                      onClick={() => removeDraftImageAt(draftKey, i)}
                      className="absolute -top-1.5 -right-1.5 bg-base border border-line text-ink-muted hover:text-sakura rounded-full w-5 h-5 flex items-center justify-center text-[11px]"
                      title="削除"
                    >×</button>
                  </div>
                ))}
                {/* AI Engineキーが無い（モードB）場合、単独チャットの送信はIDEモードへの案内になるため
                    視覚モデルへの委譲は発生しない（案内を出さない）。 */}
                {apiKey && activeSession && !shouldTryImagesDirectly(activeSession.model) && (
                  <span className="text-[11px] text-ink-muted">
                    送信時に画像対応モデル（{modelLabel(getDefaultVisionModel())}）で処理します
                  </span>
                )}
              </div>
            )}
            <div className="flex items-end gap-3 bg-elevated rounded-2xl px-4 py-3 border border-line focus-within:border-sakura transition-colors">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={e => { if (e.target.files?.length) addImages(e.target.files); e.target.value = '' }}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex-none text-ink-muted hover:text-sakura text-lg pb-0.5 transition-colors"
                title="画像を添付"
              >📎</button>
              <textarea
                key={draftKey}
                ref={textareaRef}
                value={input}
                onChange={autoResize}
                onKeyDown={handleKeyDown}
                onPaste={e => {
                  // 所見19: 非画像も addImages へ渡し、案内を出せるようにする（filesが空＝テキスト貼付けはそのまま）。
                  const files = Array.from(e.clipboardData.files)
                  if (files.length) { e.preventDefault(); addImages(files) }
                }}
                placeholder="Koto AIにメッセージを送る…"
                rows={1}
                className="flex-1 bg-transparent text-sm text-ink placeholder-ink-muted outline-none resize-none leading-relaxed"
                style={{ minHeight: '24px', maxHeight: '200px' }}
              />
              {isLoading ? (
                <button
                  onClick={() => chat.abort()}
                  className="flex-none w-8 h-8 bg-elevated border border-brand-red text-brand-red rounded-xl flex items-center justify-center hover:bg-brand-red-fill hover:text-white transition-colors shadow-sm"
                  title="応答を停止"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                </button>
              ) : (
                <button
                  onClick={send}
                  disabled={(!input.trim() && pendingImages.length === 0) || !chatWorkspace}
                  className="flex-none w-8 h-8 sakura-gradient text-white rounded-xl flex items-center justify-center hover:opacity-90 disabled:opacity-30 transition-opacity shadow-sm"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
                  </svg>
                </button>
              )}
            </div>
            <p className="text-[11px] text-ink-muted text-center mt-2">⌘+Enter で送信{apiKey ? ' · さくらのAI Engine' : ''}</p>
          </div>
        </div>
      </div>
      {confirmElement}
    </div>
  )
}
