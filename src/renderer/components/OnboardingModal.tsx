import React, { useEffect, useState } from 'react'
import SakuraLogo from './SakuraLogo'
import Modal, { pickInitialFocus } from '../ui/Modal'
import type { ModalFrameLike } from '../ui/modalManager'
// ipcRenderer.invoke が失敗に付ける英語の頭を取り除く関数（W-59・掟10: 認証情報の接続テストと共通の1つ）
import { cleanRemoteError } from '../remoteError'
// 送り先の一文（文は shared の定数。設定の Web 検索のカードも同じ定数を使う）
import { AI_ENGINE_SEND_NOTE } from '../../shared/dataDestinationNotes'
import ErrorBand from './ErrorBand'

interface Props {
  onSetApiKey: (key: string) => void
  onClose: () => void          // 「キャンセル」も含め閉じる（呼び出し側でonboardedフラグを立てる）
  onCreateProject: () => void  // 完了時「最初のプロジェクトを作る」
  /** 「他のAPIキーも登録する」→ 認証情報（APIキー）ダイアログを開く（ユーザー要望 2026-07-13:
   *  Claude・GitHub 等のキーも初期にまとめて登録しておくと、その後の作業効率が良いため）。 */
  onOpenCredentials: () => void
}

/** 見出しの id（3枚とも同じ id。同時に描かれるのは1枚だけ） */
const ONBOARDING_TITLE_ID = 'onboarding-title'

/** Esc・背景クリックでは閉じない（初回案内は一度閉じると二度と出ないので、うっかり閉じないよう「キャンセル」「保存して閉じる」だけで閉じる） */
export function ignoreCloseRequest(): void {}

/** 画面（1〜3枚目）が替わったときの最初のフォーカス。Modal の初期フォーカスは開いたときの1回だけなので、切り替えでは自分で移す
 *  （押したボタンは消えるので、そのままだとフォーカスが body へ落ちる）。見出しから窓の枠をたどり、枠の中の `data-autofocus`（無ければ枠）へ。 */
export function focusStepStart(title: { closest(selector: string): unknown } | null): void {
  const frame = title?.closest('[role="dialog"]') as ModalFrameLike | null | undefined
  if (frame) pickInitialFocus(frame).focus()
}

export default function OnboardingModal({ onSetApiKey, onClose, onCreateProject, onOpenCredentials }: Props) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [key, setKey] = useState('')
  const [show, setShow] = useState(false)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null)

  useEffect(() => { focusStepStart(document.getElementById(ONBOARDING_TITLE_ID)) }, [step])

  const runTest = async () => {
    setTesting(true)
    setResult(null)
    try {
      const models = await window.electronAPI.sakura.models(key.trim())
      setResult({ ok: true, msg: `接続できました（利用可能なモデル: ${models.length}個）` })
    } catch (e: any) {
      // Electron の ipcRenderer.invoke は失敗を必ず「Error invoking remote method '<channel>':
      // Error: <本文>」の形にくるむ（W-59・2026-09-27）。本文（describeSakuraError が日本語にした
      // もの）だけを取り出して見せる（cleanRemoteError）。「（キーをご確認ください）」も describeSakuraError が
      // 401/403 のときすでに言っているので重ねない。
      const msg = cleanRemoteError(e)
      setResult({ ok: false, msg })
    } finally {
      setTesting(false)
    }
  }

  const dot = (n: number) => (step === n ? '●' : '○')

  return (
    <Modal
      labelledBy={ONBOARDING_TITLE_ID}
      backdropClassName="bg-black/50 backdrop-blur-sm"
      panelClassName="w-[520px] bg-elevated rounded-2xl border border-line shadow-xl p-8 fade-in"
      onRequestClose={ignoreCloseRequest}
    >
      <div className="flex justify-center mb-6 text-sm tracking-widest text-ink-muted select-none">
        {dot(1)}{dot(2)}{dot(3)}
      </div>

      {step === 1 && (
        <div className="text-center">
          <div className="flex justify-center mb-4">
            <SakuraLogo size={48} />
          </div>
          <h2 id={ONBOARDING_TITLE_ID} className="text-xl font-bold text-ink mb-3">Koto へようこそ</h2>
          <p className="text-sm text-ink-secondary leading-relaxed mb-5">
            AIと一緒にWebサイトやアプリを作り、さくらインターネットのサービスでそのまま公開できるアプリです。
          </p>
          <ul className="text-sm text-ink-secondary space-y-2 text-left bg-surface border border-line rounded-xl p-4 mb-6">
            <li>作る（AIに日本語で依頼）</li>
            <li>試す（ワンクリックで動作確認）</li>
            <li>公開（さくらのサーバへ）</li>
          </ul>
          <p className="text-[11px] text-ink-muted mb-4">
            Koto は個人開発の非公式ツールです（さくらインターネットの製品ではありません）。
          </p>
          <div className="flex items-center justify-between">
            <button onClick={onClose} className="text-sm text-ink-muted hover:text-ink transition-colors">
              キャンセル
            </button>
            <button
              onClick={() => setStep(2)}
              data-autofocus
              className="px-5 py-2.5 rounded-xl text-sm font-semibold sakura-gradient text-white hover:opacity-90 transition-opacity"
            >
              はじめる →
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div>
          <h2 id={ONBOARDING_TITLE_ID} className="text-lg font-bold text-ink mb-3">APIキーの取得</h2>
          <p className="text-sm text-ink-secondary mb-4">
            AIを使うには、さくらのAI EngineのAPIキーを登録します。申し込みにはクレジットカードの登録と電話番号の認証が要り、使った量に応じて料金がかかることがあります。
          </p>
          <p className="text-[11px] text-ink-muted mb-4">{AI_ENGINE_SEND_NOTE}</p>
          <ol className="text-sm text-ink-secondary space-y-3 list-decimal list-inside bg-surface border border-line rounded-xl p-4 mb-6">
            <li>
              <a href="https://ai.sakura.ad.jp/sakura-ai/ai-engine/" className="text-sakura hover:text-sakura-soft underline">さくらのAI Engine</a>
              {' '}にアクセスしてログイン（さくらのアカウント）
            </li>
            <li>コントロールパネルでプランを選び、APIキー（アカウントトークン）を発行</li>
            <li>コピーして次の画面で貼り付け</li>
          </ol>
          <div className="flex items-center justify-between">
            <button onClick={() => setStep(1)} className="text-sm text-ink-muted hover:text-ink transition-colors">
              ← 戻る
            </button>
            <button
              onClick={() => setStep(3)}
              data-autofocus
              className="px-5 py-2.5 rounded-xl text-sm font-semibold sakura-gradient text-white hover:opacity-90 transition-opacity"
            >
              キーを持っています →
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div>
          <h2 id={ONBOARDING_TITLE_ID} className="text-lg font-bold text-ink mb-3">キーの登録と接続テスト</h2>
          <label className="text-[11px] font-medium text-ink-secondary">APIキー</label>
          <div className="mt-1 mb-3 flex items-center gap-1.5">
            <input
              type={show ? 'text' : 'password'}
              value={key}
              onChange={e => { setKey(e.target.value); setResult(null) }}
              placeholder="発行したAPIキーを貼り付け"
              data-autofocus
              className="flex-1 bg-surface border border-line rounded-lg px-3 py-2 text-sm text-ink placeholder-ink-muted outline-none focus:border-sakura transition-colors"
            />
            <button
              onClick={() => setShow(s => !s)}
              className="text-xs text-ink-muted hover:text-ink w-8 h-8 rounded-lg hover:bg-overlay flex-none"
              title={show ? '隠す' : '表示'}
            >
              {show ? '🙈' : '👁'}
            </button>
          </div>

          <button
            onClick={runTest}
            disabled={testing || !key.trim()}
            className="text-sm text-sakura border border-sakura/50 rounded-lg px-3 py-1.5 hover:bg-overlay disabled:opacity-50 transition-colors"
          >
            {testing ? '接続中…' : '接続テスト'}
          </button>

          {result && (
            result.ok
              ? <p className="text-xs mt-3 text-brand-green select-text">{result.msg}</p>
              : <ErrorBand tone="text" className="text-xs mt-3 text-brand-red" text={result.msg} />
          )}

          {result?.ok && (
            <>
              <button
                onClick={() => { onSetApiKey(key.trim()); onCreateProject() }}
                className="w-full mt-5 py-2.5 rounded-xl text-sm font-semibold sakura-gradient text-white hover:opacity-90 transition-opacity"
              >
                保存して最初のプロジェクトを作る
              </button>
              {/* Claude・GitHub 等のキーも初期にまとめて登録しておきたい人向けの導線。
                  キーを保存してから認証情報ダイアログへ（オンボーディング自体は閉じる）。 */}
              <button
                onClick={() => { onSetApiKey(key.trim()); onOpenCredentials() }}
                className="w-full mt-2 py-2.5 rounded-xl text-sm font-medium text-ink-secondary bg-surface border border-line hover:text-ink transition-colors"
              >
                🔑 他のAPIキーも登録する（Claude・GitHub など）
              </button>
            </>
          )}

          <div className="flex items-center justify-between mt-4">
            <button onClick={onClose} className="text-sm text-ink-muted hover:text-ink transition-colors">
              キャンセル
            </button>
            <div className="flex items-center gap-3">
              <button onClick={() => setStep(2)} className="text-sm text-ink-muted hover:text-ink transition-colors">
                ← 戻る
              </button>
              <button
                onClick={() => { onSetApiKey(key.trim()); onClose() }}
                disabled={!result?.ok}
                className="px-4 py-2 rounded-xl text-sm font-medium text-ink-secondary bg-surface border border-line hover:text-ink disabled:opacity-50 transition-colors"
              >
                保存して閉じる
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
