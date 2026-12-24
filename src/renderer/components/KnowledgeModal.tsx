import { failureText } from '../../shared/failureText'
import FailureLines from './FailureLines'
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import SakuraLogo from './SakuraLogo'
import { getDefaultModel } from '../usage'
import { modelLabel } from '../../shared/modelInfo'
import { subscribeAiChoice, getAiChoiceVersion } from '../aiChoiceSignal'
import { knowledgeTopButtonLabel, knowledgePollTimedOutText } from '../knowledgeButtons'
import { buildWebPageMarkdown, WEB_FETCH_MAX_CHARS } from '../ragContext'
import KnowledgeCollectorTab from './KnowledgeCollectorTab'
import KnowledgePacksTab from './KnowledgePacksTab'
import KnowledgeAnswer, { type KnowledgeAnswerData } from './KnowledgeAnswer'
import { judgeFreshness, parseSourceMeta, sourcesDueForCheck, fingerprint, judgeUpdate } from '../../shared/freshness'
import { setBaseline, getBaseline, pruneBaselines } from '../knowledgeBaseline'
import { isSubmitEnter } from '../keyInput'
import { knowledgeFailureNotice, sourcePageFailureText } from './knowledgeNotice'
import Modal from '../ui/Modal'
import { KNOWLEDGE_COST_NOTE } from '../../shared/dataDestinationNotes'
import StatusIcon, { type StatusKind } from './ui/StatusIcon'

// 「📚 資料」モーダル：さくらのAI Engine RAG API を使った資料（ドキュメント）管理（R1）
// ＋ このプロジェクトのチャットで資料を使うかの設定（R2・セクション4）
// ＋ Webから資料を作る（ナレッジコレクター・R3）
// ＋ さくらの資料パック（既定URLセットの一括取り込み・roadmap.md N-2）。
// CredentialsModal / ServerFilesModal と同じモーダル様式。UI文言に「ベクトル」「埋め込み」は出さない。「RAG」は入口（📚 のツールチップと見出し）に1回だけ括弧で添える（作者 2026-12-07）。
// タブ3つ: 「📚 登録済みの資料」（R1/R2の既存セクション）／「🌐 Webから資料を作る」（R3・KnowledgeCollectorTab）／
// 「📦 さくらの資料パック」（KnowledgePacksTab）。

interface Props {
  apiKey: string
  onClose: () => void
  onOpenCredentials: () => void
  // このプロジェクトのチャットで使う資料設定（.sakuraide.json の rag キー）を編集する対象。
  // 未選択（null/undefined）の場合はセクション4自体を表示しない。
  projectDir?: string | null
}

// 許可拡張子（rag-plan.md §1 upload 仕様より）
const ALLOWED_EXTENSIONS = ['txt', 'pdf', 'html', 'docx', 'xlsx', 'md']
// 秘密ファイルのガード（設計書の正規表現をそのまま採用）
const SECRET_NAME_RE = /^\.env|secret|credential/i

const POLL_INTERVAL_MS = 3000
const POLL_TIMEOUT_MS = 120000

function isPending(status: string): boolean {
  return status === 'pending' || status === 'processing'
}

function statusBadge(doc: RagDocument): { kind: StatusKind; label: string; cls: string } {
  if (isPending(doc.status)) return { kind: 'wait', label: '取り込み中', cls: 'text-ink-secondary' }
  if (doc.status === 'available') return { kind: 'ok', label: '利用可能', cls: 'text-brand-green' }
  if (doc.status === 'error') return { kind: 'ng', label: 'エラー', cls: 'text-brand-red' }
  if (doc.status === 'deleted') return { kind: 'none', label: '削除済み', cls: 'text-ink-muted' }
  return { kind: 'none', label: String(doc.status), cls: 'text-ink-muted' }
}

function formatDate(s: string | null): string {
  if (!s) return '—'
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return s
  return d.toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

type TabId = 'library' | 'collector' | 'packs'

/** 前回いつ「元のページ」を見に行ったか（資料ID → ISO）。開くたびに全部叩かないため。 */
const CHECKED_KEY = 'koto.knowledge.lastCheckedAt'
function loadLastChecked(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(CHECKED_KEY) ?? '{}') } catch { return {} }
}
function saveLastChecked(v: Record<string, string>): void {
  try { localStorage.setItem(CHECKED_KEY, JSON.stringify(v)) } catch { /* 使えなくても機能は成立する */ }
}

export default function KnowledgeModal({ apiKey, onClose, onOpenCredentials, projectDir }: Props) {
  // 設定の既定が変わったら描き直す。回答に使うモデル（送る口と名前の行が同じ変数を読む）。第3引数は renderToStaticMarkup のために必須。
  useSyncExternalStore(subscribeAiChoice, getAiChoiceVersion, getAiChoiceVersion)
  const ragModel = getDefaultModel('ide')
  const [tab, setTab] = useState<TabId>('library')
  const [documents, setDocuments] = useState<RagDocument[]>([])
  const [loading, setLoading] = useState(false)
  const [listError, setListError] = useState('')
  const [ideOnly, setIdeOnly] = useState(true)
  const [expandedError, setExpandedError] = useState<string | null>(null)
  // ── 鮮度（2026-08-15 Ryosuke 提案）────────────────────────────────
  // 資料は**取り込んだ時点のコピー**。3か月前のページも今日のページも同じ顔では、
  // AI は古い情報を「いまの情報」として読む。**いつのものかを必ず見せる。**
  /** 資料ID → 元のページを見た結果。 */
  const [sourceState, setSourceState] = useState<Record<string, 'same' | 'changed' | 'checking' | 'no-baseline' | 'no-url' | 'fetch-failed'>>({})
  // 出典の確認が失敗したときの文（詳細つき）。資料ごと
  const [sourceFailure, setSourceFailure] = useState<Record<string, string>>({})
  /** 出典URLが見つからなかったときの、実際の本文の先頭（**推測で直さないため**の材料）。 */
  const [sourceHead, setSourceHead] = useState<Record<string, string>>({})
  const [refreshingId, setRefreshingId] = useState<string | null>(null)
  /** 次の一覧読み込みのあと、間隔を待たずに全部確かめるか（「更新を確認」ボタン用）。 */
  const forceCheckRef = useRef(false)
  /** 更新のあった資料（全体を更新の対象）。 */
  const changedIds = Object.entries(sourceState).filter(([, v]) => v === 'changed').map(([k]) => k)

  // 追加
  const [uploading, setUploading] = useState(false)
  const [uploadTagsInput, setUploadTagsInput] = useState('')
  const [uploadNotice, setUploadNotice] = useState('')

  // 編集
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editTags, setEditTags] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  // 削除確認
  const [pendingDelete, setPendingDelete] = useState<RagDocument | null>(null)
  const [deleting, setDeleting] = useState(false)

  // 試し質問
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  // 検索の結果（回答の文＋どの資料のどこが当たったか）。描くのは KnowledgeAnswer
  const [answer, setAnswer] = useState<KnowledgeAnswerData | null>(null)
  const [askError, setAskError] = useState('')

  // ポーリング管理（モーダルを閉じたら必ず停止）
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const pollDeadline = useRef<number | null>(null)
  const [pollTimedOut, setPollTimedOut] = useState(false)

  const stopPolling = useCallback(() => {
    if (pollTimer.current) { clearInterval(pollTimer.current); pollTimer.current = null }
    pollDeadline.current = null
  }, [])

  const load = useCallback(async () => {
    if (!apiKey) return
    setLoading(true); setListError('')
    const r = await window.electronAPI.rag.list(apiKey, ideOnly ? { tag: 'sakura-ide' } : undefined)
    setLoading(false)
    if (r.ok) {
      setDocuments(r.documents ?? [])
    } else {
      setListError(r.error ?? '一覧の取得に失敗しました。')
    }
  }, [apiKey, ideOnly])

  // ポーリングの interval は生成時の load を掴み続けるため、常に最新の load を参照させる
  // （フィルタ切替後に旧フィルタで一覧を上書きしないように）。
  const loadRef = useRef(load)
  useEffect(() => { loadRef.current = load }, [load])

  // モーダルを開いたら読み込み。IDEフィルタ切替でも読み直す。
  useEffect(() => {
    setPollTimedOut(false)
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ideOnly, apiKey])

  // 取り込み中の資料がある間は3秒間隔でポーリング。最大2分で停止。モーダルアンマウント時も必ず停止。
  useEffect(() => {
    const hasPending = documents.some(d => isPending(d.status))
    if (!hasPending) { stopPolling(); return }
    if (pollTimer.current) return // 既にポーリング中
    pollDeadline.current = Date.now() + POLL_TIMEOUT_MS
    pollTimer.current = setInterval(() => {
      if (pollDeadline.current !== null && Date.now() > pollDeadline.current) {
        stopPolling()
        setPollTimedOut(true)
        return
      }
      loadRef.current()
    }, POLL_INTERVAL_MS)
    return () => { /* documents 変化時に再評価するのでここでは止めない */ }
  }, [documents, stopPolling])

  // アンマウント時のクリーンアップ（モーダルを閉じたら必ず停止）
  useEffect(() => () => stopPolling(), [stopPolling])

  const pickAndUpload = async () => {
    setUploadNotice('')
    const filePath = await window.electronAPI.fs.openDialog({
      filters: [{ name: '資料ファイル', extensions: ALLOWED_EXTENSIONS }],
    })
    if (!filePath) return
    const filename = filePath.split('/').pop() ?? filePath
    if (SECRET_NAME_RE.test(filename)) {
      setUploadNotice('秘密情報を含む可能性のあるファイル名のため、アップロードしませんでした。')
      return
    }
    const tags = uploadTagsInput.split(',').map(t => t.trim()).filter(Boolean)
    setUploading(true)
    const r = await window.electronAPI.rag.upload(apiKey, { filePath, filename, tags })
    setUploading(false)
    if (r.ok) {
      setUploadNotice(`「${filename}」を追加しました。完了までしばらくかかります。`)
      setUploadTagsInput('')
      setPollTimedOut(false)
      load()
    } else {
      setUploadNotice(knowledgeFailureNotice('追加', r.error))
    }
  }

  const startEdit = (doc: RagDocument) => {
    setEditingId(doc.id)
    setEditName(doc.name)
    setEditTags(doc.tags.join(', '))
  }

  /**
   * 元のページを見に行って、中身が変わっていないかを確かめる。
   *
   * **何も書き換えない。** 変わっていたら「取り直せます」と伝えるだけ。
   * 出どころは資料の本文（`- 出典URL:`）から読む。**別の記録を持たない**
   * （持つと、資料を消したときに残ってずれる。今日の「記録だけ残る」と同じ轍）。
   */
  const checkSource = useCallback(async (doc: RagDocument): Promise<void> => {
    setSourceState(prev => ({ ...prev, [doc.id]: 'checking' }))
    try {
      // 出どころ（URL）は資料の本文から読む
      const got = await window.electronAPI.rag.get(apiKey, doc.id)
      if (!got.ok) {
        // 資料の本文を読めなかっただけ。「出典URLが無い」とは言わず、読めなかった理由を出す
        setSourceFailure(prev => ({ ...prev, [doc.id]: got.error ?? '' }))
        setSourceState(prev => ({ ...prev, [doc.id]: 'fetch-failed' }))
        return
      }
      const stored = got.document?.content ?? null
      const meta = parseSourceMeta(stored)
      if (!meta.url) {
        setSourceHead(prev => ({ ...prev, [doc.id]: String(stored ?? '').replace(/\s+/g, ' ').slice(0, 80) }))
        setSourceState(prev => ({ ...prev, [doc.id]: 'no-url' }))
        return
      }
      const page = await window.electronAPI.web.fetchPage(meta.url, { maxChars: WEB_FETCH_MAX_CHARS })
      // ── 比べるのは Koto が取ってきたページどうし（2026-08-18）──────────
      // 保存された本文と比べていたが、**保存して読み戻すと形が変わる**ため
      // 当てにならなかった（同じ資料が「最新です」にも「更新されています」にも
      // なった）。取り込んだときの指紋と、いまの指紋を比べる。
      const verdict = judgeUpdate({ baseline: getBaseline(doc.id), nowText: page.content })
      if (verdict === 'no-baseline') {
        // **昔に取り込んだ資料は控えが無い。** 「更新されています」と言うのは
        // 根拠のない断定なので言わない。いまの内容を基準にして、次から分かるようにする
        setBaseline(doc.id, fingerprint(page.content))
      }
      setSourceState(prev => ({ ...prev, [doc.id]: verdict }))
    } catch (e: unknown) {
      // 取りに行けないだけで「変わった」とは言わない（相手が落ちている・認証が要る等）
      setSourceFailure(prev => ({ ...prev, [doc.id]: sourcePageFailureText(e) }))
      setSourceState(prev => ({ ...prev, [doc.id]: 'fetch-failed' }))
    } finally {
      const next = { ...loadLastChecked(), [doc.id]: new Date().toISOString() }
      saveLastChecked(next)
    }
  }, [apiKey])

  /**
   * 取り直す（元のページを取得し直して、資料を差し替える）。
   *
   * さくらの AI Engine は**本文の差し替えができない**（書けるのは name と tags のみ）ので、
   * **新しいものを入れてから、古いものを消す**。逆にすると、失敗したときに
   * 資料が消えたまま残る（2026-08-14「古い鍵を先に消してアプリを壊した」と同じ形）。
   */
  const refreshDoc = useCallback(async (doc: RagDocument): Promise<void> => {
    setRefreshingId(doc.id)
    try {
      const got = await window.electronAPI.rag.get(apiKey, doc.id)
      if (!got.ok) { setListError(got.error ?? '更新に失敗しました。'); return }
      const meta = parseSourceMeta(got.document?.content ?? null)
      if (!meta.url) { setListError('出典URLがないため、更新できません。'); return }
      const page = await window.electronAPI.web.fetchPage(meta.url, { maxChars: WEB_FETCH_MAX_CHARS })
      const markdown = buildWebPageMarkdown(
        { title: doc.name.replace(/\.md$/, ''), url: page.url || meta.url, content: page.content },
        new Date(),
      )
      const up = await window.electronAPI.rag.upload(apiKey, {
        content: markdown,
        filename: doc.name.endsWith('.md') ? doc.name : `${doc.name}.md`,
        tags: doc.tags,
      })
      if (!up.ok) { setListError(up.error ?? '更新に失敗しました。'); return }
      // **新しいものが入ってから、古いものを消す**
      await window.electronAPI.rag.delete(apiKey, doc.id)
      // **押した結果を見せる。** 取り直したのに何も変わらないと、効いたのか分からない
      // （2026-08-15 Ryosuke 指摘）。新しい資料には「最新の内容です」を付ける
      const newId = up.document?.id ?? null
      // **取り込んだページそのものの指紋を控える。** これが次回の比較の基準になる
      if (newId) setBaseline(newId, fingerprint(page.content))
      setSourceState(prev => {
        const n = { ...prev }
        delete n[doc.id]
        if (newId) n[newId] = 'same'
        return n
      })
      if (newId) {
        // 取り直した直後に、また確認しに行かないようにする
        saveLastChecked({ ...loadLastChecked(), [newId]: new Date().toISOString() })
      }
      await load()
    } catch (e: any) {
      setListError(failureText(e))
    } finally {
      setRefreshingId(null)
    }
  }, [apiKey, load])

  /**
   * 更新のあった資料を、まとめて最新にする（2026-08-18 Ryosuke 提案）。
   *
   * **1件ずつ順に**行う（まとめて投げると、どこで失敗したか分からなくなる）。
   * 途中で失敗しても、そこまでに終わったものは有効なので続ける。
   */
  const refreshAll = useCallback(async () => {
    const targets = documents.filter(d => sourceState[d.id] === 'changed')
    for (const d of targets) {
      await refreshDoc(d)
    }
  }, [documents, sourceState, refreshDoc])

  // **押さなくても確かめる**（2026-08-15 Ryosuke 提案「起動時に日付などをみて更新ができるとよい」）。
  // ただし**開くたびに全部は叩かない**（相手のサイトに負担をかける）。前回から時間が経った
  // ものを数件だけ。取り直しは**必ず利用者が押してから**（勝手に差し替えない）。
  useEffect(() => {
    // 消えた資料の控えは捨てる（残すと際限なく溜まる）
    if (documents.length > 0) pruneBaselines(documents.map(d => d.id))
    const web = documents.filter(d => d.status === 'available' && d.tags.includes('web'))
    if (web.length === 0) return
    // 明示的に押されたときは、間隔を待たず**全部**確かめる（押したのに何も
    // 起きないのはおかしい・2026-08-15 Ryosuke 指摘）
    const forced = forceCheckRef.current
    forceCheckRef.current = false
    const due = forced
      ? web
      : sourcesDueForCheck({ docs: web, lastCheckedAt: loadLastChecked(), now: new Date() })
    let cancelled = false
    ;(async () => {
      for (const d of due) {
        if (cancelled) return
        await checkSource(d)
      }
    })()
    return () => { cancelled = true }
    // documents が入れ替わったときだけ走らせる（checkSource は apiKey にのみ依存）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents])

  const saveEdit = async () => {
    if (!editingId) return
    setSavingEdit(true)
    const tags = editTags.split(',').map(t => t.trim()).filter(Boolean)
    const r = await window.electronAPI.rag.update(apiKey, editingId, { name: editName.trim(), tags })
    setSavingEdit(false)
    if (r.ok) {
      setEditingId(null)
      load()
    } else {
      setUploadNotice(knowledgeFailureNotice('更新', r.error))
    }
  }

  const doDelete = async () => {
    if (!pendingDelete) return
    setDeleting(true)
    const r = await window.electronAPI.rag.delete(apiKey, pendingDelete.id)
    setDeleting(false)
    setPendingDelete(null)
    if (r.ok) {
      load()
    } else {
      setUploadNotice(knowledgeFailureNotice('削除', r.error))
    }
  }

  const availableCount = documents.filter(d => d.status === 'available').length

  const ask = async () => {
    if (!question.trim() || availableCount === 0) return
    setAsking(true); setAskError(''); setAnswer(null)
    const r = await window.electronAPI.rag.chat(apiKey, {
      query: question.trim().slice(0, 1000),
      chatModel: ragModel,
      ...(ideOnly ? { tags: ['sakura-ide'] } : {}),
    })
    setAsking(false)
    if (r.ok) {
      // **捨てずに全部使う**: 資料名・何番目の区切りか・当たった本文。
      const hits = (r.sources ?? []).map(h => ({
        name: h.document?.name ?? '（名前のない資料）',
        where: typeof h.chunkIndex === 'number' ? `${h.chunkIndex + 1} 番目の区切り` : '',
        excerpt: (h.content ?? '').trim().slice(0, 300),
      }))
      setAnswer({ text: r.answer ?? '', hits })
    } else {
      setAskError(r.error ?? '質問に失敗しました。')
    }
  }

  return (
    // 枠は ui/Modal（0.6.26）。Esc・背景クリックも ✕・「閉じる」と同じ onClose を通る（窓の中の確認は枠の中のまま）。
    <Modal
      onRequestClose={onClose} labelledBy="knowledge-modal-title" backdropClassName="bg-black/50 backdrop-blur-sm"
      panelClassName={`w-[620px] ${apiKey ? 'h-[88vh]' : ''} bg-elevated rounded-2xl border border-line shadow-2xl fade-in`}
    >
      {/* タブ表示時は高さを固定（h-）にする。max-h だと中身の薄いタブ（Webから資料を作る）だけモーダルが縮み、
          中央寄せのため上端＝タブボタンの位置がタブ切替のたびに上下にずれる（2026-07-17 ユーザー報告）。
          キー未登録時（タブなし・案内のみ）は従来どおり中身に合わせて小さく表示する */}
        <div className="flex items-center gap-2.5 px-6 pt-6 pb-4 sticky top-0 bg-elevated z-10">
          <SakuraLogo size={24} />
          <div>
            <h2 id="knowledge-modal-title" className="text-lg font-bold text-ink">📚 資料（RAG）</h2>
          </div>
          <button onClick={onClose} aria-label="閉じる" className="ml-auto text-ink-muted hover:text-ink w-7 h-7 rounded-lg hover:bg-overlay">✕</button>
        </div>

        {apiKey && (
          <div className="px-6 flex items-center gap-1 border-b border-line sticky top-[68px] bg-elevated z-10">
            <button
              onClick={() => setTab('library')}
              className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === 'library' ? 'border-sakura text-ink' : 'border-transparent text-ink-secondary hover:text-ink'}`}
            >📚 登録済みの資料</button>
            <button
              onClick={() => setTab('collector')}
              className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === 'collector' ? 'border-sakura text-ink' : 'border-transparent text-ink-secondary hover:text-ink'}`}
            >🌐 Webから資料を作る</button>
            <button
              onClick={() => setTab('packs')}
              className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === 'packs' ? 'border-sakura text-ink' : 'border-transparent text-ink-secondary hover:text-ink'}`}
            >📦 さくらの資料パック</button>
          </div>
        )}

        {apiKey && (
          <p className="px-6 pt-3 text-[11px] text-ink-muted leading-relaxed">{KNOWLEDGE_COST_NOTE}</p>
        )}

        <div className="px-6 pb-6 space-y-4 pt-4">
          {!apiKey ? (
            <div className="rounded-xl border border-brand-yellow/70 bg-surface p-4 space-y-3">
              <p className="text-sm text-ink leading-relaxed">
                さくらのAI Engine のAPIキーを登録してください。
              </p>
              <button
                onClick={onOpenCredentials}
                className="sakura-gradient text-white rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90"
              >認証情報を開く</button>
            </div>
          ) : tab === 'collector' ? (
            <KnowledgeCollectorTab
              apiKey={apiKey}
              onOpenCredentials={onOpenCredentials}
              onUploaded={() => { setTab('library'); setPollTimedOut(false); load() }}
            />
          ) : tab === 'packs' ? (
            <KnowledgePacksTab
              apiKey={apiKey}
              onUploaded={() => { setTab('library'); setPollTimedOut(false); load() }}
            />
          ) : (
            <>
              {/* 手順1 追加。**初めて開くと一覧は空**なので、追加を先に置く（2026-08-25 Ryosuke と設計）。 */}
              <div className="rounded-xl border border-line bg-surface p-4 space-y-3">
                <h3 className="text-sm font-semibold text-ink">手順1 資料を追加</h3>
                <div>
                  <label className="text-[11px] font-medium text-ink-secondary">タグ（任意・カンマ区切り）</label>
                  <input
                    value={uploadTagsInput}
                    onChange={e => setUploadTagsInput(e.target.value)}
                    placeholder="例: 仕様書, 契約"
                    className="mt-1 w-full bg-surface border border-line rounded-lg px-2.5 py-1.5 text-sm text-ink outline-none focus:border-sakura"
                  />
                </div>
                <button
                  onClick={pickAndUpload}
                  disabled={uploading}
                  className="sakura-gradient text-white rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-40"
                >{uploading ? 'アップロード中…' : 'ファイルを追加'}</button>
                <p className="text-[11px] text-ink-muted leading-relaxed">
                  対応形式: txt / pdf / html / docx / xlsx / md。資料は<b className="text-ink-secondary">さくらのAI Engine（さくらインターネットのサーバー）に保存</b>されます。
                </p>
                {uploadNotice && (
                  <p className="text-xs text-ink bg-elevated border border-line rounded-lg px-3 py-2 leading-relaxed select-text break-all"><FailureLines text={uploadNotice} /></p>
                )}
              </div>

              {/* 手順2 一覧 */}
              <div className="rounded-xl border border-line bg-surface p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-ink">手順2 登録済みの資料</h3>
                  {/* ── 全体と個別で役割を分ける（2026-08-18 Ryosuke 指摘）──────────
                      同じ「更新を確認」が2箇所にあると、どちらが何をするのか分からない。
                      **全体＝確認と一括更新／個別＝その資料の更新**にする。 */}
                  {changedIds.length > 0 ? (
                    <button
                      onClick={refreshAll}
                      disabled={loading || refreshingId !== null}
                      className="flex-none text-xs font-semibold text-white sakura-gradient rounded-md px-2.5 py-1 hover:opacity-90 disabled:opacity-40"
                    >{knowledgeTopButtonLabel({ changedCount: changedIds.length, refreshing: refreshingId !== null })}</button>
                  ) : (
                    <button
                      onClick={() => { forceCheckRef.current = true; setSourceState({}); void load() }}
                      disabled={loading || refreshingId !== null}
                      title="Web から作った資料の元のページを確認します"
                      className="flex-none text-xs text-ink-secondary border border-line rounded-md px-2 py-1 hover:border-sakura disabled:opacity-40"
                    >{knowledgeTopButtonLabel({ changedCount: 0, refreshing: false })}</button>
                  )}
                </div>
                <label className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                  <input type="checkbox" checked={ideOnly} onChange={e => setIdeOnly(e.target.checked)} />
                  Kotoで追加した資料のみ表示
                </label>

                {pollTimedOut && (
                  <p className="text-[11px] text-white bg-brand-yellow-fill rounded-lg px-3 py-2 leading-relaxed">
                    {knowledgePollTimedOutText({ changedCount: changedIds.length, refreshing: refreshingId !== null })}
                  </p>
                )}

                {listError && (
                  <p className="text-xs text-white bg-brand-red-fill rounded-lg px-3 py-2 leading-relaxed select-text"><FailureLines text={listError} /></p>
                )}

                {loading && documents.length === 0 ? (
                  <p className="text-sm text-ink-secondary py-3">読み込み中…</p>
                ) : documents.length === 0 ? (
                  <p className="text-sm text-ink-muted py-3">登録済みの資料はありません。</p>
                ) : (
                  <ul className="divide-y divide-line max-h-72 overflow-y-auto">
                    {documents.map(doc => {
                      const badge = statusBadge(doc)
                      const isEditing = editingId === doc.id
                      return (
                        <li key={doc.id} className="py-2.5 space-y-1.5">
                          {isEditing ? (
                            <div className="space-y-2 bg-elevated border border-line rounded-lg p-3">
                              <div>
                                <label className="text-[11px] font-medium text-ink-secondary">名前</label>
                                <input
                                  value={editName}
                                  onChange={e => setEditName(e.target.value)}
                                  className="mt-1 w-full bg-surface border border-line rounded-lg px-2 py-1.5 text-sm text-ink outline-none focus:border-sakura"
                                />
                              </div>
                              <div>
                                <label className="text-[11px] font-medium text-ink-secondary">タグ（カンマ区切り）</label>
                                <input
                                  value={editTags}
                                  onChange={e => setEditTags(e.target.value)}
                                  placeholder="例: 仕様書, 契約"
                                  className="mt-1 w-full bg-surface border border-line rounded-lg px-2 py-1.5 text-sm text-ink outline-none focus:border-sakura"
                                />
                              </div>
                              <div className="flex items-center gap-2 justify-end">
                                <button onClick={() => setEditingId(null)} disabled={savingEdit} className="text-xs text-ink-secondary px-2 py-1 rounded-md hover:bg-overlay disabled:opacity-40">キャンセル</button>
                                <button onClick={saveEdit} disabled={savingEdit || !editName.trim()} className="text-xs font-semibold text-white sakura-gradient rounded-md px-3 py-1 hover:opacity-90 disabled:opacity-40">
                                  {savingEdit ? '保存中…' : '保存'}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-2">
                                <span className="flex-1 text-sm text-ink truncate" title={doc.name}>{doc.name}</span>
                                <span className={`flex-none text-[11px] font-medium ${badge.cls}`}><StatusIcon kind={badge.kind} /> {badge.label}</span>
                              </div>
                              <div className="flex items-center gap-2 flex-wrap">
                                {doc.tags.map(t => (
                                  <span key={t} className="text-[10px] bg-overlay text-ink-secondary rounded-full px-2 py-0.5">{t}</span>
                                ))}
                                <span className="text-[11px] text-ink-muted ml-auto">
                                  {doc.chunkCount !== null ? `分割 ${doc.chunkCount} ・ ` : ''}
                                  {doc.model ? `${doc.model} ・ ` : ''}
                                  {formatDate(doc.createdAt)}
                                </span>
                              </div>
                              {doc.status === 'error' && doc.errorMessage && (
                                <button
                                  onClick={() => setExpandedError(expandedError === doc.id ? null : doc.id)}
                                  className="text-[11px] text-brand-red hover:underline"
                                >{expandedError === doc.id ? '詳細を隠す' : 'エラーの詳細を見る'}</button>
                              )}
                              {expandedError === doc.id && doc.errorMessage && (
                                <p className="text-[11px] text-ink bg-surface border border-line rounded-lg px-2 py-1.5 select-text break-all">{doc.errorMessage}</p>
                              )}
                              {/* ── 鮮度（2026-08-15）────────────────────────────────
                                  資料は**取り込んだ時点のコピー**。いつのものかを必ず見せる。
                                  「元が変わったか」は取りに行かないと分からないので、
                                  分かったときだけ言う（分からないものを分かったように見せない）。 */}
                              {(() => {
                                const fresh = judgeFreshness({ fetchedAt: doc.createdAt, now: new Date() })
                                const st = sourceState[doc.id]
                                const isWeb = doc.tags.includes('web')
                                // **普段は静かに、気にすべきときだけ目立たせる。**
                                // 何でも色を付けると、本当に見てほしいものが埋もれる
                                const note =
                                  st === 'checking' ? { text: '元のページを確認中…', warn: false }
                                  : st === 'changed' ? { text: '元のページが更新されています', warn: true }
                                  : st === 'same' ? { text: '元のページと同じ内容です', warn: false, ok: true }
                                  : st === 'no-baseline' ? { text: '更新の有無は分かりません。いまの内容を基準にしました。', warn: false }
                                  : st === 'no-url' ? { text: `出典URLがないため、確認できません（本文の先頭: ${sourceHead[doc.id] ?? '—'}）`, warn: false }
                                  : st === 'fetch-failed' ? { text: sourceFailure[doc.id] || '元のページを取得できませんでした', warn: false }
                                  : null
                                return (
                                  <div className="flex items-baseline gap-2 flex-wrap text-[11px]">
                                    <span className={fresh.level === 'stale' ? 'text-brand-yellow' : 'text-ink-muted'}>
                                      {fresh.label}
                                      {fresh.level === 'stale' && '（内容が古いかもしれません）'}
                                    </span>
                                    {note && (
                                      <span className={note.warn ? 'text-brand-yellow font-medium' : note.ok ? 'text-brand-green' : 'text-ink-muted'}><FailureLines text={note.text} /></span>
                                    )}
                                    {isWeb && st === 'changed' && (
                                      <button
                                        onClick={() => refreshDoc(doc)}
                                        disabled={refreshingId !== null}
                                        className="text-sakura font-medium hover:underline disabled:opacity-40"
                                        title="元のページの最新の内容で、この資料を更新します"
                                      >{refreshingId === doc.id ? '更新しています…' : '更新'}</button>
                                    )}
                                  </div>
                                )
                              })()}
                              <div className="flex items-center gap-3 pt-0.5">
                                <button onClick={() => startEdit(doc)} className="text-[11px] font-medium text-sakura hover:underline">名前を変更 / タグを編集</button>
                                <button onClick={() => setPendingDelete(doc)} className="text-[11px] font-medium text-brand-red hover:underline">削除</button>
                              </div>
                            </>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>

              {/* 削除確認 */}
              {pendingDelete && <DeleteDocConfirm name={pendingDelete.name} deleting={deleting} onCancel={() => setPendingDelete(null)} onDelete={doDelete} />}

              {/* 「このプロジェクトで使う」の行き先（2026-08-25 Ryosuke と設計）。
                  **機能が消えたと思わせない。** 設定はプロジェクトごとなので、
                  使う場所（チャット）で切り替える形にした。 */}
              {projectDir && (
                <p className="text-[11px] text-ink-muted leading-relaxed px-1">
                  資料を使うかどうかは、<b className="text-ink-secondary">チャット入力欄の上の「📚 資料を使う／使わない」</b>で切り替えます。
                </p>
              )}

              {/* 手順3 検索。**目的は「登録した資料がちゃんと引けるか」の確認**（2026-08-25 Ryosuke と設計）。
                  回答だけでなく、**どの資料のどこが当たったか**まで見せる。
                  応答（rag.chat）は前から出典・区切り番号・当たった本文を返しており、
                  **画面が資料名しか使わずに捨てていた**。追加の呼び出しは要らない。 */}
              <div className="rounded-xl border border-line bg-surface p-4 space-y-3">
                <h3 className="text-sm font-semibold text-ink">手順3 資料を検索</h3>
                <p className="text-xs text-ink-muted">モデル: {modelLabel(ragModel)}</p>
                <div className="flex items-center gap-2">
                  <input
                    value={question}
                    onChange={e => setQuestion(e.target.value)}
                    onKeyDown={e => { if (isSubmitEnter(e) && !asking) ask() }}
                    placeholder={availableCount === 0 ? '利用可能な資料がありません' : '例: 料金について'}
                    disabled={availableCount === 0}
                    className="flex-1 bg-elevated border border-line rounded-lg px-3 py-2 text-sm text-ink placeholder-ink-muted outline-none focus:border-sakura disabled:opacity-40"
                  />
                  <button
                    onClick={ask}
                    disabled={availableCount === 0 || asking || !question.trim()}
                    className="flex-none sakura-gradient text-white rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-40"
                  >{asking ? '検索中…' : '検索'}</button>
                </div>
                {askError && (
                  <p className="text-xs text-white bg-brand-red-fill rounded-lg px-3 py-2 leading-relaxed select-text"><FailureLines text={askError} /></p>
                )}
                {answer && <KnowledgeAnswer answer={answer} />}
              </div>

            </>
          )}

          <div className="flex justify-end pt-1">
            <button onClick={onClose} className="bg-overlay text-ink border border-line rounded-xl px-4 py-2 text-sm font-medium hover:border-sakura">閉じる</button>
          </div>
        </div>
    </Modal>
  )
}

/** 資料の削除の確認。「元に戻せません」は、確認の文として落とさない（tests/rc41Guards.test.ts）。 */
export function DeleteDocConfirm({ name, deleting, onCancel, onDelete }: { name: string; deleting: boolean; onCancel: () => void; onDelete: () => void }) {
  return (
    <div className="rounded-xl border border-brand-yellow/70 bg-surface p-4 space-y-3">
      <p className="text-sm font-semibold text-ink">資料を削除します</p>
      <p className="text-sm text-ink-secondary leading-relaxed">
        「<span className="text-ink font-medium">{name}</span>」は元に戻せません。
      </p>
      <div className="flex justify-between items-center">
        <button onClick={onCancel} disabled={deleting} className="bg-overlay text-ink border border-line rounded-lg px-4 py-2 text-sm font-medium hover:border-sakura disabled:opacity-40">キャンセル</button>
        <button onClick={onDelete} disabled={deleting} className="bg-brand-red-fill text-white rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-40">
          {deleting ? '削除中…' : '削除する'}
        </button>
      </div>
    </div>
  )
}
