import React, { useState, useEffect, useRef, useSyncExternalStore } from 'react'
import { createPin } from '../settingsPin'
import StorageSettings from './StorageSettings'
import OsvConsentSettings from './OsvConsentSettings'
import ModelLearningSettings from './ModelLearningSettings'
import SakuraLogo from './SakuraLogo'
import {
  getSettings, setSettings, getUsage, getUsageByModel, resetThisMonth, PRICING,
  modelLabel, getDefaultModel, setDefaultModel,
  getUsageForKey, effectiveLimit, getKeyLimit, isKeyOverLimit,
  modelPickerText, orderModelsForPicker, DEFAULT_MODEL, DEFAULT_CHAT_MODEL,
  type BudgetSettings, type MonthUsage, type ModelUsageRow,
} from '../usage'
import { useModels } from '../hooks/useModels'
import { useClaudeModels } from '../hooks/useClaudeModels'
import { subscribeAiChoice, getAiChoiceVersion } from '../aiChoiceSignal'
import { getAnthropicToken } from './CredentialsModal'
import { SHOW_THINKING_KEY, isThinkingAlwaysOpen } from './ThinkingBlock'
import { GREET_ON_OPEN_LABEL, isGreetOnOpenEnabled, setGreetOnOpen } from '../greetSetting'
import { updateStatusText, shouldHighlight, shouldCheckFromMenu, type UpdateState } from '../../shared/updatePolicy'
// 料金の表示は shared の1か所から（料金表に無いモデルに、実在しない料金を出さない・2026-09-25）
import { priceLabel, usageCostNote, unknownPriceRuleText } from '../../shared/usageBudget'
import {
  isClaudeModeEnabled, setClaudeMode, getClaudeModel, setClaudeModel, claudeMonthKey,
  getClaudeCostThisMonth, approxJpyFromUsd, getClaudeWarnUsd, setClaudeWarnUsd, isOverClaudeWarnThreshold,
  USD_JPY_APPROX,
} from '../claudeMode'
import { useConfirm } from '../useConfirm'
import Modal from '../ui/Modal'
import FailureLines from './FailureLines'
import StandardInstructionSettings from './StandardInstructionSettings'

/** 利用額の見立ての断り（P-145・2026-11-24 作者決定の案A）。 */
export const USAGE_ESTIMATE_NOTE = '概算で、月ごとの利用枠は引いていません。請求はさくらのコントロールパネルで確認してください。'

interface KeyRow { label: string; apiKey: string }

// ── W-51（2026-09-27決定）: 「今月の記録を0に戻す」は、上限による停止まで解除する取り消せない
// 操作なので、押す前に必ず確認する（掟10: お金の歯止めは振る舞いで固定・confirmedActions.ts と同型）。
// confirm が false（キャンセル）なら reset には一切触れない（＝今月の記録は0に戻らない）。
export const RESET_USAGE_CONFIRM_MESSAGE =
  '上限で止まっていた場合は、それも解除されます。実際の請求は減りません。'

export interface RunResetUsageWithConfirmDeps {
  confirm: (message: string) => Promise<boolean>
  reset: () => void
}

export async function runResetUsageWithConfirm(
  message: string,
  deps: RunResetUsageWithConfirmDeps,
): Promise<{ cancelled: boolean }> {
  const ok = await deps.confirm(message)
  if (!ok) return { cancelled: true }
  deps.reset()
  return { cancelled: false }
}

interface Props {
  apiKey: string
  onClose: () => void
  /** 「認証情報を開く」ボタン用（未登録時の導線・2026-09-11 利用者目線レビュー）。 */
  onOpenCredentials?: () => void
  /** 「更新を確認…」メニューの依頼の回数（nonce）。増えるたびに1回ずつ効く。0・未指定は依頼なし。 */
  updateRequest?: number
  /** 「指示を編集…」の依頼の回数（nonce）。増えるたびに「標準指示」の節へ送る。0・未指定は依頼なし。 */
  standardInstructionRequest?: number
}

export default function SettingsModal({ apiKey, onClose, onOpenCredentials, updateRequest = 0, standardInstructionRequest = 0 }: Props) {
  const models = useModels(apiKey)
  const [settings, setLocal] = useState<BudgetSettings>(getSettings())
  const [usage, setUsage] = useState<MonthUsage>(getUsage())
  const [byModel, setByModel] = useState<ModelUsageRow[]>(getUsageByModel())
  const [ideModel, setIdeModel] = useState<string>(getDefaultModel('ide'))
  const [chatModel, setChatModel] = useState<string>(getDefaultModel('chat'))
  // 【UX-A2・2026-09-15】選択中モデルの目的の説明。ネイティブ <select> はマウスオーバーの文字を
  // 大きくできないので、select の直下に text-sm で1行出す（未知の id は空＝出さない）。
  const ideDesc = modelPickerText(ideModel).description
  const chatDesc = modelPickerText(chatModel).description
  // 上限金額は空欄=無制限として扱う
  const [limitText, setLimitText] = useState<string>(
    settings.monthlyLimitYen == null ? '' : String(settings.monthlyLimitYen)
  )

  const [keys, setKeys] = useState<KeyRow[]>([])
  // 未保存の変更を破棄・鍵を消去する確認と同じ様式（掟5・判断9・2026-09-11）: window.confirm は使わない。
  const { confirm, element: confirmElement } = useConfirm()

  const refresh = () => { setUsage(getUsage()); setByModel(getUsageByModel()); setIdeModel(getDefaultModel('ide')); setChatModel(getDefaultModel('chat')); setLocal(getSettings()) }
  useEffect(() => {
    window.addEventListener('sakura-usage-changed', refresh)
    return () => window.removeEventListener('sakura-usage-changed', refresh)
  }, [])

  // 所見6: 「使う AI」セクション用。Claudeキーの有無は StatusBar.tsx の claudeActive 判定パターンを
  // 踏襲し、getAnthropicToken() を 'sakura:credentials-changed' 購読で再判定する。
  // アプリの更新。状態は main から流れてくる（購読は下の useEffect）。
  const [update, setUpdate] = useState<UpdateState>({ kind: 'idle' })
  const [applyError, setApplyError] = useState<string | null>(null)
  const [appVersion, setAppVersion] = useState('')
  // 状態の最初の読み込みが済んだか。済む前に依頼が来ても、古い状態（idle）で判断しないために待つ。
  const [updateLoaded, setUpdateLoaded] = useState(false)
  const runUpdateCheck = async () => { setUpdate(await window.electronAPI.update.check()) }

  // メニュー「更新を確認…」の依頼（2026-11-13）。(a) 「Koto の更新」の枠へ送る (b) 状態が許すときだけ確認を始める。
  // 処理済みの回数を覚え、同じ依頼を二度やらない（状態が流れてきて effect が回り直しても、確認は1回）。
  const updateCardRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const handledRequest = useRef(0)
  // 送ったあと、上の「データの保存」の枠が読み込みで伸びて下の枠がずれる（P-83）ので、
  // 短いあいだ（3秒）だけ、伸びるたびに送り直す。利用者が窓の中を動かしたら（wheel・touch・キー・つかみ）すぐやめる。タイマーは使わない（期限の時刻と比べるだけ）。
  // 送った先（更新の枠か標準指示の節）と期限の判断は settingsPin.ts の1か所。
  const pin = useRef(createPin<HTMLElement>()).current
  const instructionCardRef = useRef<HTMLDivElement | null>(null)
  const handledInstructionRequest = useRef(0)
  const stopPin = () => pin.stop()
  useEffect(() => {
    if (updateRequest <= handledRequest.current || !updateLoaded) return
    handledRequest.current = updateRequest
    updateCardRef.current?.scrollIntoView({ block: 'nearest' })
    pin.pinTo(updateCardRef.current, Date.now())
    if (shouldCheckFromMenu(update)) void runUpdateCheck().catch(() => { /* 失敗は main が error の状態で流す */ })
  }, [updateRequest, updateLoaded, update])
  // 「指示を編集…」の依頼（チャット欄の上のメニュー）。「標準指示」の節へ送る。更新の依頼と同じ形で、同じ依頼を二度やらない。
  useEffect(() => {
    if (standardInstructionRequest <= handledInstructionRequest.current) return
    handledInstructionRequest.current = standardInstructionRequest
    instructionCardRef.current?.scrollIntoView({ block: 'nearest' })
    pin.pinTo(instructionCardRef.current, Date.now())
  }, [standardInstructionRequest])
  useEffect(() => {
    const el = contentRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      pin.onResize(Date.now())?.scrollIntoView({ block: 'nearest' })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    window.electronAPI.app.getVersion().then(setAppVersion).catch(() => { /* 版数が取れなくても支障はない */ })
    window.electronAPI.update.state().then(s => { setUpdate(s); setUpdateLoaded(true) }).catch(() => { setUpdateLoaded(true) /* 未対応版でも画面は動く */ })
    return window.electronAPI.update.onState(s => { setUpdate(s); setApplyError(null) })
  }, [])

  const [claudeKey, setClaudeKey] = useState<string | null>(null)
  const [claudeModeOn, setClaudeModeOn] = useState<boolean>(isClaudeModeEnabled())
  // AIの思考を常に開いたままにするか（ThinkingBlock が同じキーを読む）
  const [thinkingAlwaysOpen, setThinkingAlwaysOpen] = useState<boolean>(isThinkingAlwaysOpen())
  // 最初のあいさつの設定（保存と読み出しは greetSetting.ts）
  const [greetOnOpen, setGreetOnOpenState] = useState<boolean>(isGreetOnOpenEnabled())
  useEffect(() => {
    let alive = true
    const refreshClaude = async () => {
      const key = await getAnthropicToken()
      if (alive) { setClaudeKey(key); setClaudeModeOn(isClaudeModeEnabled()) }
    }
    refreshClaude()
    window.addEventListener('sakura:credentials-changed', refreshClaude)
    return () => { alive = false; window.removeEventListener('sakura:credentials-changed', refreshClaude) }
  }, [])
  const hasClaudeKey = !!claudeKey
  // 設定の既定の Claude のモデル（書いたら描き直す。値は描画のたびに読む）。
  useSyncExternalStore(subscribeAiChoice, getAiChoiceVersion, getAiChoiceVersion)
  const claudeModels = useClaudeModels(claudeKey ?? '')
  const hasAiEngineKey = !!apiKey?.trim()

  // 所見8: 今月のClaude利用額（実額・USD）。モーダルは開閉のたびに再マウントされるため、初期値の取得のみで十分。
  const [claudeCostUsd] = useState<number>(getClaudeCostThisMonth())
  // 所見8（任意）: 警告のみのしきい値（USD）。送信のブロックはしない、表示のみの目安。
  const [warnUsdText, setWarnUsdText] = useState<string>(() => {
    const w = getClaudeWarnUsd()
    return w == null ? '' : String(w)
  })
  const onWarnUsdChange = (v: string) => {
    setWarnUsdText(v)
    if (v.trim() === '') { setClaudeWarnUsd(null); return }
    const n = Number(v)
    if (!Number.isNaN(n)) setClaudeWarnUsd(n)
  }

  // AIキー一覧を認証情報ストアから読み込む（キー別の利用状況表示用）
  useEffect(() => {
    ;(async () => {
      try {
        const enc = localStorage.getItem('sakura_credentials_enc')
        if (!enc) return
        const json = await window.electronAPI.secure.decrypt(enc)
        if (!json) return
        const store = JSON.parse(json)
        const entries = store?.aiEngine?.entries ?? []
        setKeys(entries
          .filter((e: any) => (e.values?.apiKey ?? '').trim())
          .map((e: any) => ({ label: e.label || '（無名）', apiKey: e.values.apiKey })))
      } catch { /* ignore */ }
    })()
  }, [])

  const persist = (next: BudgetSettings) => {
    setLocal(next)
    setSettings(next)
  }

  const onLimitChange = (v: string) => {
    setLimitText(v)
    const n = v.trim() === '' ? null : Math.max(0, Number(v))
    if (v.trim() === '' || !Number.isNaN(Number(v))) {
      persist({ ...settings, monthlyLimitYen: n })
    }
  }

  return (
    <>
      {/* 枠は ui/Modal（0.6.26）。Esc・背景クリックも ✕ と同じ onClose を通る。
          確認の窓は枠の外の兄弟にする（開いた順で前面に重なり、Esc は確認が先に受ける）。 */}
      <Modal
        onRequestClose={onClose}
        labelledBy="settings-modal-title"
        backdropClassName="bg-black/50 backdrop-blur-sm"
        panelClassName="w-[460px] bg-elevated rounded-2xl border border-line shadow-2xl fade-in"
      >
        {/* Header */}
        <div className="flex items-center gap-2.5 px-6 pt-6 pb-4">
          <SakuraLogo size={24} />
          <div>
            <h2 id="settings-modal-title" className="text-lg font-bold text-ink">設定</h2>
          </div>
          <button onClick={onClose} aria-label="閉じる" className="ml-auto text-ink-muted hover:text-ink w-7 h-7 rounded-lg hover:bg-overlay">✕</button>
        </div>

        <div ref={contentRef} onWheel={stopPin} onTouchStart={stopPin} onPointerDown={stopPin} onKeyDown={stopPin} className="px-6 pb-6 space-y-5">
          {/* Usage this month */}
          <div className="bg-surface border border-line rounded-xl p-4">
            <div className="flex items-baseline justify-between mb-2">
              <span className="text-xs font-semibold text-ink-secondary">今月のさくらのAI Engine 利用額（推定）</span>
              <span className="text-[11px] text-ink-muted">{usage.month}</span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold text-ink">¥{usage.costYen.toFixed(1)}</span>
            </div>
            {/* P-145（2026-11-24 作者決定）: 計算は控えめのまま（月ごとの利用枠を引かない）。そのことを1回だけ断る */}
            <p className="mt-1 text-[11px] text-ink-muted">{USAGE_ESTIMATE_NOTE}</p>
            {/* W-20（2026-09-27決定・案2）: 全キー合計 vs 既定上限の帯・棒グラフはやめた（実際に
                止まる基準＝キーごとの実効上限と食い違うため）。「上限に達しています」は、下の
                キー別の行で、そのキー自身の基準（checkBeforeRequestOf と同じ・isKeyOverLimit）
                に対してだけ出す。 */}
            <div className="mt-2 flex items-center justify-between text-[11px] text-ink-muted">
              <span>{usage.totalTokens.toLocaleString()} トークン（入力 {usage.promptTokens.toLocaleString()} / 出力 {usage.completionTokens.toLocaleString()}）</span>
              <button
                onClick={async () => {
                  await runResetUsageWithConfirm(RESET_USAGE_CONFIRM_MESSAGE, {
                    confirm: (body) => confirm({ title: '今月の記録を0に戻しますか', body, confirmLabel: '0に戻す', danger: true }),
                    reset: () => { resetThisMonth(); refresh() },
                  })
                }}
                className="text-sakura hover:underline"
              >
                今月の記録を0に戻す
              </button>
            </div>

            {/* Per-key breakdown */}
            {keys.length > 0 && (
              <div className="mt-3 pt-3 border-t border-line">
                <div className="text-[11px] font-semibold text-ink-secondary mb-1.5">さくらのAI Engine のキー別の利用額／上限</div>
                <div className="space-y-1">
                  {keys.map((k, i) => {
                    const cost = getUsageForKey(k.apiKey).costYen
                    const lim = effectiveLimit(k.apiKey)
                    const explicit = getKeyLimit(k.apiKey)
                    // W-20（2026-09-27決定・案2）: 「上限に達しています」は、実際に止まる基準
                    // （checkBeforeRequestOf と同じ・isKeyOverLimit）でこの行にだけ出す。
                    const over = isKeyOverLimit(k.apiKey)
                    return (
                      <div key={i} className="text-[11px]">
                        <div className="flex items-center justify-between">
                          <span className="text-ink truncate mr-2">🔑 {k.label}</span>
                          <span className={`flex-none ${over ? 'text-brand-red font-medium' : 'text-ink-muted'}`}>
                            ¥{cost.toFixed(1)} / {lim == null ? '無制限' : `¥${lim}`}
                            <span className="text-ink-muted">{explicit === undefined ? '（既定の上限）' : ''}</span>
                          </span>
                        </div>
                        {over && (
                          <p className="mt-0.5 text-[10px] text-brand-red">上限に達しています</p>
                        )}
                      </div>
                    )
                  })}
                </div>
                <p className="text-[10px] text-ink-muted mt-1.5">上限は認証情報で設定できます。</p>
              </div>
            )}

            {/* Per-model breakdown */}
            {byModel.length > 0 && (
              <div className="mt-3 pt-3 border-t border-line">
                <div className="text-[11px] font-semibold text-ink-secondary mb-1.5">モデル別の利用額</div>
                <div className="space-y-1">
                  {byModel.map(row => {
                    // 料金表に無いモデルの額は、そのモデルの料金で数えた額ではない（確かな額のように見せない）
                    const note = usageCostNote(row.model)
                    return (
                      <div key={row.model}>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-ink truncate mr-2">{modelLabel(row.model)}</span>
                          <span className="text-ink-muted flex-none">
                            {row.totalTokens.toLocaleString()} トークン ・ <span className="text-ink font-medium">¥{row.costYen.toFixed(1)}</span>
                          </span>
                        </div>
                        {note && <p className="text-[10px] text-ink-muted">{note}</p>}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 所見8: 今月のClaude利用額（Koto で使った分・目安）。Claudeキー登録済みのときだけ表示する。 */}
          {hasClaudeKey && (
            <div className="bg-surface border border-line rounded-xl p-4">
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-xs font-semibold text-ink-secondary">今月のClaude利用額（Koto で使った分・目安）</span>
                <span className="text-[11px] text-ink-muted">{claudeMonthKey()}</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-ink">${claudeCostUsd.toFixed(4)}</span>
                <span className="text-sm text-ink-muted">（約¥{Math.round(approxJpyFromUsd(claudeCostUsd)).toLocaleString()}）</span>
              </div>
              <p className="mt-2 text-[11px] text-ink-muted">
                Anthropic から直接請求され、さくらのAI Engine の月間上限には入りません。
                円は 1ドル＝{USD_JPY_APPROX}円 の概算です。請求は Claude Console で確認してください。
              </p>

              {/* 所見8（任意）: 警告のみのしきい値。送信はブロックしない目安表示。
                  W-53（2026-09-27決定・案2）: 超えたときはチャット欄にも知らせる（送信は止めない）。
                  判定・文面は shared/usageBudget.ts の isClaudeCostOverWarnUsd／claudeChatWarningText
                  に置いた（チャット欄へは useAiChat.ts が、Claude のターンの終わりに出す）。 */}
              <div className="mt-3 pt-3 border-t border-line">
                <label className="text-[11px] font-semibold text-ink-secondary">警告の目安額（ドル・任意）</label>
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="text-ink-muted text-xs">$</span>
                  <input
                    value={warnUsdText}
                    onChange={e => onWarnUsdChange(e.target.value)}
                    inputMode="decimal"
                    placeholder="未設定"
                    className="flex-1 bg-elevated border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink placeholder-ink-muted outline-none focus:border-sakura transition-colors"
                  />
                </div>
                {isOverClaudeWarnThreshold(claudeCostUsd, getClaudeWarnUsd()) && (
                  <p className="mt-2 text-[11px] text-ink bg-brand-yellow/25 rounded-md px-2 py-1">設定した目安額を超えています</p>
                )}
              </div>
            </div>
          )}

          <StorageSettings />

          {/* アプリの更新（2026-08-10）。**勝手に再起動しない**のが設計の要。
              見つけたら裏でダウンロードだけ済ませ、切り替えは次回起動時。
              「いますぐ再起動」は利用者が押したときだけで、作業中なら断る（updatePolicy.ts）。 */}
          <div ref={updateCardRef} className="bg-surface border border-line rounded-xl p-4">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-semibold text-ink-secondary">Koto の更新</div>
              <button
                onClick={runUpdateCheck}
                disabled={update.kind === 'checking' || update.kind === 'downloading'}
                className="text-[11px] border border-line rounded-md px-2 py-0.5 text-ink-secondary hover:border-sakura hover:text-sakura disabled:opacity-50"
              >更新を確認</button>
            </div>
            <p className={`text-xs leading-relaxed select-text ${shouldHighlight(update) ? 'text-sakura font-medium' : 'text-ink-secondary'}`}>
              <FailureLines text={updateStatusText(update) || `現在のバージョン: ${appVersion}`} />
            </p>
            {shouldHighlight(update) && (
              <div className="mt-2 space-y-1">
                <button
                  onClick={async () => {
                    const r = await window.electronAPI.update.apply()
                    if (!r.ok) setApplyError(r.message)
                  }}
                  className="bg-sakura text-white rounded-lg px-3 py-1.5 text-xs font-semibold hover:opacity-90"
                >いますぐ再起動して更新する</button>
              </div>
            )}
            {/* 更新の記録（2026-08-11）。更新は失敗しても画面が静かなままなので、
                「更新されない」と言われたときに原因を追える唯一の入口になる。
                非エンジニアに「~/Library/Logs を開いて」は通じないため、押すだけで場所が出る。 */}
            <button
              onClick={async () => {
                const r = await window.electronAPI.update.openLog()
                if (!r.ok) setApplyError(r.message ?? '記録を開けませんでした。')
              }}
              className="mt-2 text-[11px] text-ink-muted hover:text-sakura underline underline-offset-2"
            >更新の記録を表示…</button>
            {/* 再起動の失敗も記録を開けなかった失敗も、更新が済んでいない通常の状態でも見えるように、強調の枠の外に置く */}
            {applyError && <p className="mt-1 text-[11px] text-brand-red leading-relaxed select-text"><FailureLines text={applyError} /></p>}
          </div>

          {/* AIの思考表示（2026-08-03 ユーザー要望）。推論モデルは本文が出るまで沈黙するため、
              待っている間の進行が見えるようにする。既定は「生成中だけ開き、終わったら畳む」。 */}
          <div className="bg-surface border border-line rounded-xl p-4">
            <div className="text-xs font-semibold text-ink-secondary mb-2">AIの思考の表示</div>
            <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={thinkingAlwaysOpen}
                onChange={e => {
                  const on = e.target.checked
                  setThinkingAlwaysOpen(on)
                  if (on) localStorage.setItem(SHOW_THINKING_KEY, '1')
                  else localStorage.removeItem(SHOW_THINKING_KEY)
                }}
              />
              思考を常に開いたままにする
            </label>
            <p className="mt-1.5 text-[11px] text-ink-muted leading-relaxed">
              推論型のモデル（Kimi K2.7 など）の思考を、書き終わっても開いたままにします。
              <strong className="font-medium text-ink-secondary">思考は英語のことがあります</strong>。
            </p>
          </div>

          {/* 最初のあいさつ。保存できなかったときは、画面を実際の設定の値に戻す（オフにしたつもりで AI を呼ばない）。 */}
          <div className="bg-surface border border-line rounded-xl p-4">
            <div className="text-xs font-semibold text-ink-secondary mb-2">最初のあいさつ</div>
            <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={greetOnOpen}
                onChange={e => {
                  setGreetOnOpen(e.target.checked)
                  setGreetOnOpenState(isGreetOnOpenEnabled())
                }}
              />
              {GREET_ON_OPEN_LABEL}
            </label>
            <p className="mt-1.5 text-[11px] text-ink-muted leading-relaxed">
              会話が空のプロジェクトを開くと、さくらのAI Engine が要約と質問を返し、AI の利用料金がかかります。Claude だけのときは決まった一言です。
            </p>
          </div>

          <div ref={instructionCardRef}>
            <StandardInstructionSettings />
          </div>

          <OsvConsentSettings />

          {/* 所見6: 使う AI（Claude / さくらのAI Engine）。両方のキーが登録済みのときだけ切替を出す。
              W-19（2026-09-27決定・別案＋案5）: 見出しは、切替を出す（＝両方のキーがある）ときだけ
              「IDEモードで使う AI」にする（2026-10-01: 「頭脳」を「使う AI」へ）。片方だけのときは、そのキーで動いていると文で言い切っている
              ので「使う AI」のままでも混同は起きない（書き換えは両方のキーがあるときに限る）。 */}
          {(hasClaudeKey || hasAiEngineKey) && (
            <div className="bg-surface border border-line rounded-xl p-4">
              <div className="text-xs font-semibold text-ink-secondary mb-2">
                {hasClaudeKey && hasAiEngineKey ? 'IDEモードで使う AI' : '使う AI'}
              </div>
              {hasClaudeKey && hasAiEngineKey ? (
                <>
                  <div className="flex bg-elevated border border-line rounded-xl p-1 gap-1">
                    <button
                      onClick={() => setClaudeMode(true)}
                      className={`flex-1 text-sm rounded-lg py-1.5 transition-colors ${claudeModeOn ? 'sakura-gradient text-white font-medium' : 'text-ink-secondary hover:text-ink'}`}
                    >
                      Claude
                    </button>
                    <button
                      onClick={() => setClaudeMode(false)}
                      className={`flex-1 text-sm rounded-lg py-1.5 transition-colors ${!claudeModeOn ? 'sakura-gradient text-white font-medium' : 'text-ink-secondary hover:text-ink'}`}
                    >
                      さくらのAI Engine
                    </button>
                  </div>
                  <p className="mt-1.5 text-[11px] text-ink-muted">使う AI をまだ選んでいないプロジェクトで使います。</p>
                </>
              ) : hasClaudeKey ? (
                <p className="text-sm text-ink">Claude のキーだけが登録されています。</p>
              ) : (
                <p className="text-sm text-ink">
                  さくらのAI Engine を使っています。Claude のキーを登録すると切り替えられます。
                  {onOpenCredentials && (
                    <button
                      onClick={onOpenCredentials}
                      className="ml-1.5 text-[11px] text-sakura hover:underline"
                    >認証情報を開く</button>
                  )}
                </p>
              )}
            </div>
          )}

          {/* Default model (IDE) */}
          <div>
            <label className="text-xs font-semibold text-ink-secondary">IDEで使うモデル（さくらのAI Engine）</label>
            <select
              value={ideModel}
              onChange={e => { setDefaultModel(e.target.value, 'ide'); setIdeModel(e.target.value) }}
              title={ideDesc || undefined}
              className="mt-1.5 w-full bg-surface border border-line rounded-xl px-3 py-2.5 text-sm text-ink outline-none focus:border-sakura cursor-pointer transition-colors"
            >
              {orderModelsForPicker(models.map(m => m.id), DEFAULT_MODEL).map(id => (
                <option key={id} value={id}>
                  {modelPickerText(id).name}{priceLabel(id)}
                </option>
              ))}
            </select>
            {ideDesc && <p className="mt-1 text-sm text-ink-secondary">{ideDesc}</p>}
            <p className="mt-1 text-[11px] text-ink-muted">
              モデルをまだ選んでいないプロジェクト、🛡 簡易セキュリティチェック、📚 資料の検索で使います。
            </p>
          </div>

          {/* Default model (IDE・Claude)。Claude のキーがあるときだけ。設定の既定の書き込み口（プロジェクトの記憶は projectAi.ts）。 */}
          {hasClaudeKey && (
            <div>
              <label className="text-xs font-semibold text-ink-secondary">IDEで使うモデル（Claude）</label>
              <select
                value={getClaudeModel(claudeModels)}
                onChange={e => setClaudeModel(e.target.value)}
                className="mt-1.5 w-full bg-surface border border-line rounded-xl px-3 py-2.5 text-sm text-ink outline-none focus:border-sakura cursor-pointer transition-colors"
              >
                {claudeModels.map(m => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          )}

          {/* Default model (Chat) */}
          <div>
            <label className="text-xs font-semibold text-ink-secondary">チャットで使うモデル（さくらのAI Engine）</label>
            <select
              value={chatModel}
              onChange={e => { setDefaultModel(e.target.value, 'chat'); setChatModel(e.target.value) }}
              title={chatDesc || undefined}
              className="mt-1.5 w-full bg-surface border border-line rounded-xl px-3 py-2.5 text-sm text-ink outline-none focus:border-sakura cursor-pointer transition-colors"
            >
              {orderModelsForPicker(models.map(m => m.id), DEFAULT_CHAT_MODEL).map(id => (
                <option key={id} value={id}>
                  {modelPickerText(id).name}{priceLabel(id)}
                </option>
              ))}
            </select>
            {chatDesc && <p className="mt-1 text-sm text-ink-secondary">{chatDesc}</p>}
            <p className="mt-1 text-[11px] text-ink-muted">
              チャットモードの会話で使います。会話ごとに変えられます。
            </p>
          </div>

          <ModelLearningSettings />

          {/* Default limit setting */}
          <div>
            <label className="text-xs font-semibold text-ink-secondary">既定の月間上限（円）</label>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="text-ink-muted">¥</span>
              <input
                value={limitText}
                onChange={e => onLimitChange(e.target.value)}
                inputMode="numeric"
                placeholder="無制限"
                className="flex-1 bg-surface border border-line rounded-xl px-3 py-2.5 text-sm text-ink placeholder-ink-muted outline-none focus:border-sakura transition-colors"
              />
            </div>
            <p className="mt-1 text-[11px] text-ink-muted">
              キーごとの上限がないキーに使います。空欄は無制限です。
            </p>
          </div>

          {/* Enforce toggle
              W-21（2026-09-27決定・別案）: オフでも「止めない」だけで、作業中の知らせは出す
              （判定・文面は shared/usageBudget.ts の checkBeforeRequestOf の warning）。
              知らせを出す所: 通常の AI Engine のターン（main/chat/turnRunner.ts → main/usageStore.ts の
              checkBeforeRequest → shared/chatTurn.ts の runEngineTurn。同じ会話では1度だけ）、
              Claude で進めるターン（useAiChat.ts。AI Engine のキーがあるとき）、
              プロジェクトを開いたときのあいさつ（greeting.ts）。 */}
          <label className="flex items-center justify-between cursor-pointer">
            <div>
              <div className="text-xs font-semibold text-ink">上限に達したら さくらのAI Engine を止める</div>
              <div className="text-[11px] text-ink-muted">オフのときは止めず、超えたら作業中に知らせます</div>
            </div>
            <button
              onClick={() => persist({ ...settings, enforce: !settings.enforce })}
              className={`w-11 h-6 rounded-full transition-colors flex items-center px-0.5 ${settings.enforce ? 'sakura-gradient' : 'bg-overlay'}`}
            >
              <span className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${settings.enforce ? 'translate-x-5' : ''}`} />
            </button>
          </label>

          {/* Pricing note */}
          <details className="text-[11px] text-ink-muted">
            <summary className="cursor-pointer hover:text-ink-secondary">単価について</summary>
            <div className="mt-2 space-y-1">
              <p>概算単価（¥/100万トークン）</p>
              <ul className="space-y-0.5">
                {/* 所見29: 内部モデルID（preview/Kimi-K2.7-Code…）の生表示を避け、表示名に揃える。 */}
                {Object.entries(PRICING).map(([m, p]) => (
                  <li key={m}>・{modelLabel(m)}: 入力 ¥{p.in} / 出力 ¥{p.out}</li>
                ))}
              </ul>
              <p className="pt-1">{unknownPriceRuleText()}</p>
              <p className="pt-1">月ごとの利用枠は、リクエストの回数で数えます。</p>
              <p className="pt-1">
                実際の請求と月ごとの利用枠は{' '}
                <a href="https://www.sakura.ad.jp/aipf/ai-engine/" className="text-sakura hover:underline">さくらのAI Engine 公式</a>
                {' '}で確認してください。
              </p>
            </div>
          </details>
        </div>
      </Modal>
      {confirmElement}
    </>
  )
}
