// aiCheckEstimate.ts — AI の確認の「送る前の見積り」の文と、送ってよいかの判断（純関数。画面の部品は読まない）。
//
// 見積りは、計画（読むだけ・通信なし）と利用量の確かめの戻りから作る。
// 画面に出す文と、【AIに確認してもらう】を出すかの判断は、ここの judge の1か所を通る
// （文は estimateViewOf、送れるかは canSendOf。送れるかの判断は、使うモデルの名前によらない）。
import { modelLabel } from '../shared/modelInfo'

/** 【AIに確認してもらう】のボタンの文字（🛡 の節の見積りの枠が使う）。 */
// 変えたら docs/security-checks.md の一覧も同じ作業で直す（網は tests/securityChecksDoc.test.ts）
export const AI_CHECK_BUTTON_LABEL = 'AIに確認してもらう'

/** 送る口が返す文と同じもの（定数を1つにして、見積りの枠と送る口の両方が読む）。 */
export const NOTHING_TO_CHECK_REPORT = 'チェックするコードファイルがありません。'
export const OVER_LIMIT_REPORT = 'AI利用上限に達したため、確認を省略しました。'

export const ESTIMATE_PREPARE_FAILED = 'AI の確認の準備ができませんでした。'
export const ESTIMATE_NOTHING_TO_SEND = '送れるファイルがありません。'

/** 見積りに使う計画の一部。 */
export interface EstimatePlan {
  files: number
  promptChars: number
  requests: number
  skipped: readonly string[]
  partial: readonly string[]
  nothing: boolean
}

/** 利用量の確かめの戻り。 */
export interface EstimateBudget {
  allowed: boolean
  message?: string
  warning?: string
}

/** 見積りの材料。計画を作れなかったときは failure（失敗の文）を持つ。 */
export type AiEstimate =
  | { state: 'failed'; failure: string }
  | { state: 'made'; plan: EstimatePlan; budget: EstimateBudget }

export interface EstimateLine {
  kind: 'text' | 'note' | 'warning' | 'failure'
  text: string
}

export interface EstimateView {
  lines: EstimateLine[]
  /** 【AIに確認してもらう】を出してよいか（送ってよいか）。 */
  canSend: boolean
}

/** 3桁ごとの「,」で区切る（ロケールに頼らない）。 */
export function groupDigits(n: number): string {
  const v = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

type Judged =
  | { canSend: false; lines: EstimateLine[] }
  | { canSend: true; plan: EstimatePlan; budget: EstimateBudget }

/** 判断の順: 例外 → 上限で止める → 送るものが無い（対象が無い・送る回が無い）→ 送れる（名前だけ・中身つき）。 */
function judge(est: AiEstimate): Judged {
  if (est.state === 'failed') {
    return {
      canSend: false,
      lines: [{ kind: 'text', text: ESTIMATE_PREPARE_FAILED }, { kind: 'failure', text: est.failure }],
    }
  }
  const { plan, budget } = est
  if (!budget.allowed) {
    return { canSend: false, lines: [{ kind: 'text', text: budget.message || OVER_LIMIT_REPORT }] }
  }
  if (plan.nothing) {
    return { canSend: false, lines: [{ kind: 'text', text: NOTHING_TO_CHECK_REPORT }] }
  }
  // 読めるファイルが1つも無かった回は、送る回が無い（結果の枠ではなく、ここで言う）
  if (plan.requests <= 0) {
    return { canSend: false, lines: [{ kind: 'text', text: ESTIMATE_NOTHING_TO_SEND }] }
  }
  return { canSend: true, plan, budget }
}

/** 見積りの文。model は送るモデルの id（名前は modelLabel の表示名で、「」で囲んで言う）。 */
export function estimateViewOf(est: AiEstimate, model: string): EstimateView {
  const j = judge(est)
  if (!j.canSend) return { lines: j.lines, canSend: false }
  const { plan, budget } = j
  // 中身を送るファイルが無く、ファイルの名前だけを伝える回
  const size = plan.files <= 0
    ? `ファイルの名前だけの約${groupDigits(plan.promptChars)}文字を、`
    : `${plan.files}個のファイル・約${groupDigits(plan.promptChars)}文字を、`
  const to = `「${modelLabel(model)}」へ送ります。`
  const head = plan.requests >= 2
    ? `${size}${plan.requests}回に分けて${to}`
    : `${size}${to}`
  const lines: EstimateLine[] = [{ kind: 'text', text: head }]
  if (plan.skipped.length >= 1) lines.push({ kind: 'note', text: `量が多いため、${plan.skipped.length}個のファイルは送りません。` })
  if (plan.partial.length >= 1) lines.push({ kind: 'note', text: `量が多いため、${plan.partial.length}個のファイルは途中までしか送りません。` })
  if (budget.warning) lines.push({ kind: 'warning', text: budget.warning })
  return { lines, canSend: true }
}

/** 送ってよい見積りか。見積りが無い（null）ときは送らない。 */
export function canSendOf(est: AiEstimate | null | undefined): boolean {
  return !!est && judge(est).canSend
}
