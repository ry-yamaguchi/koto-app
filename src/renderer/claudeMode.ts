// claudeMode.ts — Claude頭脳モード（C2a）の renderer 側の小さな純粋ヘルパー群。
// useAiChat.ts から呼ばれる（掟7: チャット変更は useAiChat.ts のみを修正するが、
// historyCompact.ts / aiTools.ts と同様に独立した純粋ロジックは別モジュールへ切り出す）。

import { isClaudeCostOverWarnUsd } from '../shared/usageBudget'
import { splitFailureDetail } from '../shared/failureDetail'
import { retiredDefaultReplacement } from '../shared/modelInfo'
import { DEFAULT_CLAUDE_MODEL } from '../shared/claudeModelDefault'
import { notifyAiChoiceChanged } from './aiChoiceSignal'
import { notifyModelListChanged } from './modelListSignal'

/** モードのオン/オフ（既定=オン）。'off' が明示されているときだけ Claude 経路を使わない。 */
export const CLAUDE_MODE_KEY = 'sakura_claude_mode'
/** 旧い同意の旗（コード・指示が Anthropic へ送信される旨への同意。'1' なら同意済みだった）。
 *  Claude が Koto のツールを使えるようになり送られるものが増えたため、これだけでは同意済みと見なさない。 */
export const CLAUDE_CONSENT_KEY = 'sakura_claude_consent'
/** 同意の版を持つ新しいキー。値が CLAUDE_CONSENT_VERSION と同じときだけ同意済み。 */
export const CLAUDE_CONSENT_VERSION_KEY = 'sakura_claude_consent_version'
/** いまの同意の文の版。送られるものが増えたときに上げると、同意済みの人にも1回だけ確認し直す。 */
export const CLAUDE_CONSENT_VERSION = '2'
/** 月別のコスト累計（USD）。`{ "2026-07": 0.1234 }` 形式で localStorage に保存する。 */
export const CLAUDE_USAGE_KEY = 'sakura_claude_usage_usd'
/** 選択中の Claude モデルID。localStorage に保存する。 */
export const CLAUDE_MODEL_KEY = 'sakura_claude_model'
/** 所見8（任意）: 警告のみのしきい値（USD）。未設定なら警告なし。送信のブロックはしない。 */
export const CLAUDE_WARN_USD_KEY = 'sakura_claude_warn_usd'

/** C2c: Claudeモデル選択の選択肢（IDは正確・変更しないこと）。
 *  現行ラインナップは 2026-12-07 に platform.claude.com/docs/en/about-claude/models/overview で確認。
 *  価格目安（$/100万トークン 入力/出力）: Opus 5.5=$4/$20・Sonnet 5.5=$2/$10・Haiku 5.5=From $0.10/$0.50・
 *  Fable 5.2 と Mythos 5.2=$8/$40。Fable・Mythos は高価なので予備に入れない
 *  （取得した一覧では CLAUDE_MODEL_NOTES の注記を付ける。新しい高価なモデルが出たら、原本の単価を見て注記の表にも足す）。
 *  モデル改廃の追従は定期メンテ項目（dev-plan.md）。表の価格は利用額に効かない（利用額はSDKの実額 total_cost_usd）が、
 *  実行体が知らないIDは利用額が狂う。
 *  **表に足すのは同梱の実行体が知るIDだけ**（2026-12-07、SDK 0.3.308 の実行体は claude-fable-5-2・claude-mythos-5-2 を知らず、
 *  偽の API で測ると Fable 5.2 の利用額を公式の半分で計算した）。
 *
 *  【役割の変更】起動時に claude:models（main側 listAnthropicModels）で実際の提供ラインナップを
 *  ライブ取得するようになったため、この固定表は一次情報ではなくなった。以後の役割は2つ:
 *   (1) ライブ取得できない場合（キー未登録・オフライン・API障害）のフォールバック
 *   (2) ライブ取得したモデルIDのうち既知のものに「（コーディング推奨）」等のおすすめ注記ラベルを
 *       与える注釈元（mergeClaudeModels() 参照）
 *  そのため、予備の表に足す緊急性は無い（ラベルが無ければ displayName で出る）。ただし高価なモデルは CLAUDE_MODEL_NOTES に足す。 */
export const CLAUDE_MODELS: { id: string; label: string }[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5（コーディング推奨）' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5（バランス）' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5（低コスト・高速）' },
]

/** 取得した一覧で、予備の表に無いモデルに付ける注記（お金の注意だけ）。原本で単価を確かめたIDだけ（2026-12-07 の models/overview）。
 *  新しい高価なモデルが出たら、原本の単価を見てここに足す（前方一致では付けない）。 */
const CLAUDE_MODEL_NOTES: Record<string, string> = {
  'claude-fable-5-2': '（最高性能・高価）',  // $8/$40
  'claude-mythos-5-2': '（最高性能・高価）', // $8/$40（Fable 5.2 と同じ能力・単価。限定提供）
  'claude-fable-5-1': '（高価）',           // $10/$50
  'claude-mythos-5-1': '（高価）',          // $10/$50
  'claude-fable-5': '（高価）',             // $10/$50
  'claude-mythos-5': '（高価）',            // $10/$50
}

/** Claudeモデルの既定（未選択・不明IDのフォールバック先）。
 *  既定は src/shared/claudeModelDefault.ts。0.6.45 で Opus 5 → Opus 5.5（作者 2026-12-07）。 */
export { DEFAULT_CLAUDE_MODEL }

/** ライブ取得したClaudeモデル一覧（mergeClaudeModels()済み）のキャッシュキー。
 *  usage.ts の MODELS_CACHE_KEY（さくらのAI Engine版）と同じ作法: 起動直後はこのキャッシュ／
 *  CLAUDE_MODELS を初期値にし、ライブ取得に成功したときだけ差し替える。 */
export const CLAUDE_MODELS_CACHE_KEY = 'sakura_claude_models_cache'

/**
 * 起動時にライブ取得した Anthropic モデル一覧と、埋め込みの CLAUDE_MODELS（フォールバック＋推奨注記の
 * 注釈元）をマージする。fetched の順序（Anthropic APIが返す「新しいモデルが先頭」の順）をそのまま保つ。
 * 既知ID（CLAUDE_MODELS に同じIDがある）は推奨注記付きのラベルを維持し、未知IDは displayName
 * （高価なモデルは CLAUDE_MODEL_NOTES の注記つき）を使う。
 * fetched が空（未取得・取得失敗）なら CLAUDE_MODELS をそのまま返す。
 */
export function mergeClaudeModels(fetched: { id: string; displayName: string }[]): { id: string; label: string }[] {
  if (!fetched.length) return CLAUDE_MODELS
  return fetched.map(m => {
    const known = CLAUDE_MODELS.find(k => k.id === m.id)
    return { id: m.id, label: known ? known.label : m.displayName + (CLAUDE_MODEL_NOTES[m.id] ?? '') }
  })
}

/** ライブ取得＋マージ済みのClaudeモデル一覧を localStorage へ保存する。空配列は保存しない（既存キャッシュを残す）。 */
export function cacheClaudeModels(list: { id: string; label: string }[]): void {
  if (!list.length) return
  localStorage.setItem(CLAUDE_MODELS_CACHE_KEY, JSON.stringify(list))
}

/** キャッシュ済みのClaudeモデル一覧を読む（破損データ耐性）。未保存・破損データなら CLAUDE_MODELS。 */
export function getCachedClaudeModels(): { id: string; label: string }[] {
  try {
    const raw = localStorage.getItem(CLAUDE_MODELS_CACHE_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    if (Array.isArray(parsed) && parsed.length && parsed.every(m => m && typeof m.id === 'string' && typeof m.label === 'string')) {
      return parsed
    }
  } catch {
    // 破損データは CLAUDE_MODELS へフォールバック
  }
  return CLAUDE_MODELS
}

/** Claude のモデルの一覧の置き場（モジュールに1つ）。取り直すたびに {models, live, at} を更新して知らせる。
 *  live は、この起動中に Anthropic から実際に取得できたことを表す（キャッシュ・埋め込みの表は live ではない）。 */
export type ClaudeModelListState = { models: { id: string; label: string }[]; live: boolean; at: number }
let claudeModelList: ClaudeModelListState | null = null

/** いまの Claude のモデルの一覧。取得前はキャッシュ／CLAUDE_MODELS（live=false）。 */
export function getClaudeModelListState(): ClaudeModelListState {
  return claudeModelList ?? { models: getCachedClaudeModels(), live: false, at: 0 }
}

/** ライブ取得した一覧（マージ済み）を、キャッシュと置き場へ入れて購読者へ知らせる。空は無視する。 */
export function recordClaudeModelList(models: { id: string; label: string }[]): void {
  if (!models.length) return
  try { cacheClaudeModels(models) } catch { /* 保存できなくても置き場は更新する */ }
  claudeModelList = { models, live: true, at: Date.now() }
  notifyModelListChanged()
}

/**
 * 選択中の Claude モデルIDを読む。判定対象は available（省略時は getCachedClaudeModels()＝
 * ライブ取得済みならその一覧、未取得なら CLAUDE_MODELS）。保存済みIDがその中に無ければ
 * （提供終了・破損データ）pickClaudeFallback（既定 → 予備の表の順 → 一覧の先頭）へ落とす
 * （一覧が空のときのみ DEFAULT_CLAUDE_MODEL を返す）。
 */
export function getClaudeModel(available?: { id: string }[]): string {
  const list = available ?? getCachedClaudeModels()
  const saved = localStorage.getItem(CLAUDE_MODEL_KEY)
  if (saved && list.some(m => m.id === saved)) return saved
  return pickClaudeFallback(list.map(m => m.id))
}

/** 望んだ Claude のモデルが一覧に無いときの落とし先。既定 → 予備の表の順 → 一覧の先頭。一覧が空なら既定。 */
export function pickClaudeFallback(ids: readonly string[]): string {
  if (ids.includes(DEFAULT_CLAUDE_MODEL)) return DEFAULT_CLAUDE_MODEL
  for (const m of CLAUDE_MODELS) if (ids.includes(m.id)) return m.id
  return ids[0] ?? DEFAULT_CLAUDE_MODEL
}

/** 保存してある Claude の既定のモデルID（設定の既定）。無い・読めないときは null。 */
export function getSavedClaudeModel(): string | null {
  try { return localStorage.getItem(CLAUDE_MODEL_KEY) } catch { return null }
}

/** Claude の既定のモデルIDを保存する（設定の既定の書き込み口。プロジェクトの記憶は projectAi.ts）。 */
export function setClaudeModel(id: string): void {
  localStorage.setItem(CLAUDE_MODEL_KEY, id)
  notifyAiChoiceChanged()
}

/**
 * 保存してある Claude の既定が、実際に取得できた提供中の一覧に無ければ、pickClaudeFallback（既定 → 予備の表の順 → 先頭）へ書き直す。
 * live でないとき・保存が無いときは何も書かない。書き直したら新しいIDを返す。
 */
export function syncStoredClaudeDefaultWithOffered(offeredIds: string[], live: boolean): string | null {
  const saved = getSavedClaudeModel()
  if (!saved) return null
  const next = retiredDefaultReplacement(saved, offeredIds, live, pickClaudeFallback)
  if (next) setClaudeModel(next)
  return next
}

const CLAUDE_ID_NAME = /^claude-(opus|sonnet|haiku|fable|mythos)-(\d{1,2})(?:-(\d{1,2}))?$/

/** モデルIDから短いラベル（例: 'Opus 5'）を作る。list（省略時は getCachedClaudeModels()）にあればその名前、
 *  無いIDは ID の形から名前を作り（claude-opus-5 → 'Opus 5'、claude-haiku-4-5 → 'Haiku 4.5'）、作れなければ ID のまま返す。 */
export function claudeModelShortLabel(id: string, list?: { id: string; label: string }[]): string {
  const found = (list ?? getCachedClaudeModels()).find(m => m.id === id)
  if (!found) {
    const m = CLAUDE_ID_NAME.exec(id)
    if (!m) return id
    return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[3] ? `${m[2]}.${m[3]}` : m[2]}`
  }
  return found.label.replace(/^Claude\s+/, '').replace(/（[^）]*）$/, '')
}

/** Claude頭脳モードが有効か（設定で明示的に無効化されていないか）。 */
export function isClaudeModeEnabled(): boolean {
  return localStorage.getItem(CLAUDE_MODE_KEY) !== 'off'
}

/**
 * 設定の既定「IDEモードで使う AI」の書き込み口（書くのは設定の画面だけ。プロジェクトごとの記憶は projectAi.ts）。
 * false のとき 'off' を保存（isClaudeModeEnabled が false を返すようになる）。
 * true のときは 'on' を明示保存する（キー削除でも既定=オンは再現できるが、値を残して意図を明確にする）。
 * 保存後は 'sakura:credentials-changed' を dispatch する（ChatApp・設定の画面が聞く）。
 * IDE の表示（右下・チャット欄の上）と送る回の判断は、notifyAiChoiceChanged（aiChoiceSignal）で描き直す。
 * この2つのうち、どちらも外さないこと。
 */
export function setClaudeMode(enabled: boolean): void {
  localStorage.setItem(CLAUDE_MODE_KEY, enabled ? 'on' : 'off')
  window.dispatchEvent(new Event('sakura:credentials-changed'))
  notifyAiChoiceChanged()
}

/**
 * isClaudeUsageBlockedError — Claudeが「キーは有効だが利用できない」状態（クレジット不足・請求設定の問題・
 * 利用枠超過など）のエラーメッセージか判定する。ネットワーク断や一時的なレート制限（429）とは区別する
 * （それらは待てば直るが、これは請求側の対処が要る＝別の頭脳への切替を提案すべき状態）。
 *
 * 検出対象は2経路の文言:
 *  (1) SDKストリームの error は main 側 events.ts の describeAssistantError() で**日本語化してから**
 *      renderer に届く。billing_error → 「請求設定に問題があります（Claude Console（platform.claude.com）を
 *      確認してください）。」→ 「請求設定に問題」で拾う（W-11）。
 *      **events.ts の billing_error の文言を変えたらここも追随すること（相互参照）。**
 *  (2) chatStart の .catch で来る例外は英語の原文のことがある（credit balance/billing 等）→ 英語語でも拾う。
 * ※ aiTools.ts の formatChatError の 402/billing 分岐とも語を揃える（案内文と検出条件を一致させる）。
 */
export function isClaudeUsageBlockedError(message: string): boolean {
  if (typeof message !== 'string' || !message) return false
  // 最後の「詳細:」の行（events.ts が付ける区分名・原文）は判定にかけない。文そのものと、従来どおりの英語の原文だけを見る。
  message = splitFailureDetail(message).text
  return /\b402\b|billing|credit balance|insufficient|payment|quota|請求設定に問題|クレジット|残高/i.test(message)
}

/** チャット利用不可時（isChatUsable=false）に案内画面へ出す文言。ChatPanel/ChatApp 共通。 */
export const CHAT_NO_KEY_MESSAGE = 'APIキーが登録されていません。'
/** 上の案内に続けて示すボタン誘導文。「さくらのAI Engine」「Claude」どちらのキーでも利用開始できる旨を伝える。
 *  W-1: この画面には「右上の 🔑」は無い（無い場所を指さない）。直下に「🔑 APIキーを登録する」ボタンが
 *  実在するので、文ではボタン名を言い直さない。 */
export const CHAT_NO_KEY_HINT = 'さくらのAI Engine か Claude のキーを使えます。'

/**
 * isChatUsable — チャット画面を表示してよいか（さくらのAI EngineキーまたはClaudeキーのいずれかがあれば利用可）。
 * false の場合は CHAT_NO_KEY_MESSAGE の案内画面を表示する（ChatPanel/ChatApp 共通のゲート判定・ユーザー指摘
 * 2026-07-12: モードB＝Claudeキーのみの利用者が、AI Engineキー必須の旧ゲートでチャットへ到達できなかった）。
 */
export function isChatUsable(hasApiKey: boolean, claudeReady: boolean): boolean {
  return hasApiKey || claudeReady
}

/**
 * claudeNoProjectGuidance — プロジェクト未選択（toolsProjectDir 無し＝単独チャット、またはIDEモードで
 * プロジェクト未オープン）で送信しようとしたときの案内文。Claudeはプロジェクトのツール（ファイル操作等）を
 * 前提とするためここでは使えない。AI Engineキーがあれば従来どおりそちらで送信できるため案内不要（null）。
 * AI Engineキーが無く（モードB）Claudeだけが使える状態のときだけ、行き止まりにせず案内する。
 */
export function claudeNoProjectGuidance(hasProjectDir: boolean, hasApiKey: boolean, claudeReady: boolean): string | null {
  if (hasProjectDir || hasApiKey || !claudeReady) return null
  return 'Claude は IDEモードで使えます。'
}

/**
 * claudeConsentDeclinedGuidance — Claude利用の初回同意ダイアログをキャンセルしたときの案内文。
 * AI Engineキーがある（モードA）場合は従来どおり黙ってAI Engine経路へフォールバックするため null（案内不要）。
 * AI Engineキーが無い（モードB）場合はフォールバック先が無く空キーのまま送信してしまうため、中断を明示する。
 */
export function claudeConsentDeclinedGuidance(hasApiKey: boolean): string | null {
  if (hasApiKey) return null
  return '送信を中止しました。'
}

/** いまの版に同意済みか。読めないとき（保存領域が使えない）は未同意に倒す。 */
export function hasClaudeConsent(): boolean {
  try {
    return localStorage.getItem(CLAUDE_CONSENT_VERSION_KEY) === CLAUDE_CONSENT_VERSION
  } catch {
    return false
  }
}

/** 旧い版（版を持たない旗）にだけ同意していて、いまの版には未同意か（確認し直しの文を出す判定）。 */
export function isClaudeConsentReconfirm(): boolean {
  try {
    return !hasClaudeConsent() && localStorage.getItem(CLAUDE_CONSENT_KEY) === '1'
  } catch {
    return false
  }
}

/** 同意したことを記録する（同じ版では次回以降ダイアログを出さない）。書けなくても例外にしない。 */
export function recordClaudeConsent(): void {
  try {
    localStorage.setItem(CLAUDE_CONSENT_VERSION_KEY, CLAUDE_CONSENT_VERSION)
  } catch {
    // 保存できなくても続行する（次回また確認が出るだけ）
  }
}

/** Claude を使うときの同意の確認の本文。確認し直しのとき（旧い旗だけの人）は、変わった点を1文添える。 */
export function claudeConsentBody(reconfirm: boolean, hasApiKey: boolean): string {
  const lead = reconfirm ? 'Claude が Koto のツールを使えるようになり、送られるものが増えました。' : ''
  // 切り替え方（チャット欄の上の「🧠 Claude ⇄」）は、同意の窓に要らないので言わない（2026-12-01）。hasApiKey は呼び手の形を変えないために残す。
  void hasApiKey
  const scope = 'この確認はすべてのプロジェクトに有効です。'
  return lead + 'プロジェクトのコードと指示のほか、Claude が読んだページの内容と、探した資料の抜粋（「📚 資料を使う」にしたプロジェクトだけ）が Anthropic（米国）に送られます。料金は別途 Anthropic から直接請求され、さくらのAI Engine の月間上限には入りません。' + scope
}

/** 指定日時（既定=現在）の月キー（'YYYY-MM'）。src/renderer/usage.ts の thisMonth() と同じ規則。 */
export function claudeMonthKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/**
 * 月別コスト累計ストアへ加算した「新しいストア」を返す純粋関数（引数は変更しない）。
 * 4桁（0.0001 USD単位）に丸める。costUsd が負値やNaNのときは加算しない。
 */
export function addClaudeMonthlyCost(store: Record<string, number>, monthKey: string, costUsd: number): Record<string, number> {
  const add = Number.isFinite(costUsd) && costUsd > 0 ? costUsd : 0
  const prev = typeof store[monthKey] === 'number' ? store[monthKey] : 0
  const next = Math.round((prev + add) * 10000) / 10000
  return { ...store, [monthKey]: next }
}

/**
 * 所見8: localStorage の月別コスト累計ストアを安全に読み込む（破損データ耐性）。
 * 未保存・JSON破損・オブジェクトでない場合は空のストアを返す（recordClaudeCost と共通のパースロジック）。
 */
export function getClaudeMonthlyCostStore(): Record<string, number> {
  try {
    const raw = localStorage.getItem(CLAUDE_USAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    if (parsed && typeof parsed === 'object') return parsed
  } catch {
    // 破損データは空ストアとして扱う
  }
  return {}
}

/** 所見8: 今月（claudeMonthKey()）のClaude利用額累計（USD）。記録が無ければ0。 */
export function getClaudeCostThisMonth(): number {
  const store = getClaudeMonthlyCostStore()
  const v = store[claudeMonthKey()]
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

/** 所見8: USD→円の概算換算レート。実際の請求はAnthropicの為替レート・請求通貨によるため、
 *  あくまで目安表示用の固定値。 */
export const USD_JPY_APPROX = 150

/** 所見8: USD概算額を円に換算する（概算・実際の請求はAnthropicのレート/通貨による）。 */
export function approxJpyFromUsd(usd: number, rate: number = USD_JPY_APPROX): number {
  const safe = Number.isFinite(usd) && usd > 0 ? usd : 0
  return safe * rate
}

/** 所見8（任意）: 警告のみのしきい値（USD）を読む。未設定・不正値は null（警告なし）。 */
export function getClaudeWarnUsd(): number | null {
  const raw = localStorage.getItem(CLAUDE_WARN_USD_KEY)
  if (raw == null || raw.trim() === '') return null
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : null
}

/** 所見8（任意）: 警告のみのしきい値（USD）を保存する。null/0以下/非数を渡すと未設定（キー削除）に戻す。 */
export function setClaudeWarnUsd(usd: number | null): void {
  if (usd == null || !Number.isFinite(usd) || usd <= 0) {
    localStorage.removeItem(CLAUDE_WARN_USD_KEY)
    return
  }
  localStorage.setItem(CLAUDE_WARN_USD_KEY, String(usd))
}

/**
 * 所見8（任意）: 今月のClaude利用額（USD）が警告しきい値を超えているか（警告のみ・送信はブロックしない）。
 * しきい値未設定（null）のときは常に false。
 *
 * W-0.3（2026-09-27・掟10の一元化）: 判定の実体は shared/usageBudget.ts の
 * isClaudeCostOverWarnUsd に一本化した（W-53 でチャット欄向けに同じ境界の判定が要り、
 * 二重定義になっていた）。**この関数の名前・引数・境界（`>`・ちょうどは超過ではない）は
 * tests/claudeAgent.test.ts が固定しているため変えていない**（re-export のみ）。 */
export function isOverClaudeWarnThreshold(costUsdThisMonth: number, warnUsd: number | null): boolean {
  return isClaudeCostOverWarnUsd(costUsdThisMonth, warnUsd)
}

/** localStorage の月別コスト累計を読み込み、加算して書き戻す（副作用あり）。 */
export function recordClaudeCost(costUsd: number): void {
  const store = getClaudeMonthlyCostStore()
  const next = addClaudeMonthlyCost(store, claudeMonthKey(), costUsd)
  localStorage.setItem(CLAUDE_USAGE_KEY, JSON.stringify(next))
}

/**
 * ターン末尾の小さなフッタ文言。ブランディング制約: 「Claude Code」表記は使用禁止（「Claude」のみ可）。
 * C2c: 使用したモデルの短いラベルを付記する（例: `Powered by Claude (Opus 5)・今回の利用額 約19円（$0.1234）`）。
 * 渡す costUsd は「その回の分」（SDK の会話の合計ではない。claudeTurnCost.ts で差を取る）。
 * 後方互換は不要（C2b までの「モデル名なし」形式は置き換える）。
 *
 * W-102（2026-09-27 作者決定）:
 * - 成功して costUsd > 0 のとき: 円（概算・`approxJpyFromUsd`）を添える。1円未満は「1円未満」。
 * - 成功して costUsd が0以下・非有限（NaN等）のとき: 従来どおり「利用額を取得できませんでした」。
 *   理由: SDK同梱CLIが知らない新モデルID（CLAUDE_MODELS.md冒頭コメント参照）で送信すると、
 *   SDKの実額集計（total_cost_usd）が0のまま返ってくることがあり、「$0.0000」だと無料だったと誤解させるため。
 * - エラーで終わり（isError）、かつ costUsd が0以下のとき: 空文字を返す（呼び出し側は吹き出しを出さない）。
 *   クレジット不足（billing_error）等では Anthropic がリクエストを断っており料金はかかっていない。
 *   エラーの説明はすでに別の吹き出しで出ているので、「利用額を取得できませんでした」は
 *   「かかっていないものを取れなかった」と言ってしまう分だけ有害。
 * - エラーで終わったが costUsd > 0（途中まで使った）ときは、成功時と同じにその金額を出す。
 */
export function claudeCostFooter(costUsd: number, modelId: string, isError: boolean = false): string {
  const label = claudeModelShortLabel(modelId)
  const hasCost = Number.isFinite(costUsd) && costUsd > 0
  if (!hasCost) {
    if (isError) return ''
    return `Powered by Claude (${label})・利用額を取得できませんでした`
  }
  const jpy = approxJpyFromUsd(costUsd)
  const jpyText = jpy < 1 ? '1円未満' : `約${Math.round(jpy).toLocaleString()}円`
  return `Powered by Claude (${label})・今回の利用額 ${jpyText}（$${costUsd.toFixed(4)}）`
}

/**
 * MCP修飾名（mcp__<server名>__<tool名>）から素のツール名を取り出す。非MCP名はそのまま返す。
 * C2b: IDE固有ツールは SDK により mcp__koto__fetch_url 等へ修飾されるため（会話の記録に残る古い出来事は
 * 昔のサーバー名で修飾されている。サーバー名は問わず末尾の道具名を取るので、どちらも同じラベルになる）、
 * 修飾名でも素の名前でも同じラベルになるよう claudeToolLabel の前段で正規化する。
 */
export function claudeBareToolName(name: string): string {
  const m = /^mcp__.+?__(.+)$/.exec(name)
  return m ? m[1] : name
}

/**
 * ツール実行中表示の1行。aiTools.ts の toolStatusLabel と同じ絵文字・文言を踏襲する:
 * Read=📄, Edit/Write=✏️, Bash=⚡, Glob/Grep=🔍, fetch_url/open_preview=🌐, search_docs=📚。
 */
export function claudeToolLabel(name: string, detail: string): string {
  const bare = claudeBareToolName(name)
  const suffix = detail ? `… ${detail}` : '…'
  if (bare === 'Read') return `ファイルを読んでいます${suffix}`
  if (bare === 'Edit') return `ファイルを編集しています${suffix}`
  if (bare === 'Write') return `ファイルを保存しています${suffix}`
  if (bare === 'Bash') return `コマンドを実行しています${suffix}`
  if (bare === 'Glob') return `ファイルを検索しています${suffix}`
  if (bare === 'Grep') return `内容を検索しています${suffix}`
  // C2b: IDE固有MCPツール（絵文字・文言は aiTools.ts の toolStatusLabel と同じ）
  if (bare === 'fetch_url') return `ページを取得しています${suffix}`
  if (bare === 'search_docs') return `資料を検索しています${detail ? `… 「${detail}」` : '…'}`
  if (bare === 'open_preview') return `プレビューを開いています${suffix}`
  // 所見20: 頻出SDKツール（マッピング外だと英語名が生表示されていた）を日本語化する。
  if (bare === 'Task') return `作業を分担しています${suffix}`
  if (bare === 'WebSearch') return `Web検索をしています${suffix}`
  if (bare === 'WebFetch') return `ページを取得しています${suffix}`
  if (bare === 'TodoWrite' || bare === 'TodoRead') return `作業メモを整理しています${suffix}`
  // C3: AI Engine への実装委譲ツール（所見18: 「委譲」は硬いので「任せる」に）。
  if (bare === 'delegate_implementation') return `さくらのAI Engineに作業を任せています${suffix}`
  // 所見20: 未知ツールは英語名を出さず、非エンジニアにも分かる汎用文言に丸める。
  return '作業しています…'
}
