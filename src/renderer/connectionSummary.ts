// 接続テストの結果の要約の文。AccessKeySection（AppRun の手順1）と認証情報の窓の CloudTestButton が同じものを通る（掟10）。
import type { ConnectionCheckItem } from './components/ConnectionChecklist'

/** すべて通ったときの要約。内訳が無いときは「接続できました」。 */
export function okSummary(checks?: ConnectionCheckItem[]): string {
  return checks && checks.length > 0 ? 'すべて確認できました' : '接続できました'
}

/**
 * 接続テストNG時の要約文言。全項目が失敗していれば「すべての項目で」、
 * 一部だけなら「一部の権限が」、内訳が無ければ「通じませんでした」（roadmap #35 で揃えた区別）。
 * 確認していないことを確認できたと言わない（言い過ぎない）ための純粋な文言判定。
 */
export function ngSummary(checks?: ConnectionCheckItem[]): string {
  if (!checks || checks.length === 0) return '接続できませんでした'
  const allFailed = checks.every(c => !c.ok)
  return allFailed ? 'すべての項目で確認できませんでした' : '一部の権限が確認できませんでした'
}
