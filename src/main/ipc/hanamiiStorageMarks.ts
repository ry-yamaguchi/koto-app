// hanamiiStorageMarks.ts — HANAMII の破棄で、前回残した保存場所の印（publish.hanamii.storageLeftoverBuckets）を、保存場所の段の結果へ重ねる（P-156）。
//
// 設定（env.json）に名前の無い印の保存場所は、Koto からは削除できない（専有型の withUnlisted と同じ方針）。削除せず、残りの印へ足し、ok:false にして、
// 記録と projectId を残す。出口は 📡 の「一覧から削除」（`withoutPublishTarget` が HANAMII の projectId と印を一緒に消す）。
// 印を読めない回（記録を読めない・形が違う）は、Koto からは保存場所を削除していないと言い、記録の印は書き換えない。
// electron に依存しない。
import { markAbsentFact, storageMarksUnreadableText } from '../../shared/teardownSupport'
import { wrapFailureText } from '../../shared/failureDetail'
import type { HanamiiTeardownResult } from './hanamiiTeardown'

/** 設定に名前の無い印の案内。確かめてもらう（ほかのプロジェクトも使うことがあるので、削除を無条件には勧めない。専有型の双子と同じ）。`lead` は、この回の HANAMII のプロジェクトの事実（`projectFactLead`）。 */
export function hanamiiMarkLeftText(names: readonly string[], lead = ''): string {
  return lead + markAbsentFact(names, '前回の破棄で残った')
    + 'コントロールパネルで確認してください。'
}

/** 印を読めない回の案内。Koto からは保存場所を削除していない。 */
export function hanamiiMarksUnreadableText(lead = ''): string {
  return lead + storageMarksUnreadableText(undefined, '破棄')
}

/** 今回の DELETE の結果（事実）。deleted＝削除できた、not-found＝404（存在しない、または参照できない）。受け付けのあとの続きなど、今回の DELETE が無い回は渡さない。 */
export type HanamiiProjectFact = 'deleted' | 'not-found'
export function projectFactLead(f: HanamiiProjectFact | undefined): string {
  return f === 'deleted' ? 'HANAMII のプロジェクトは削除しました。'
    : f === 'not-found' ? 'HANAMII のプロジェクトは見つかりませんでした。削除済みか、参照できない状態です。' : ''
}

/**
 * `marks` は記録の印（null＝読めない・形が違う）、`named` は保存場所の段の前に読んだ設定の保存場所の名前（null＝設定を読めなかった）。
 * 返す `leaveMark` は、記録の印を書き換えない回。
 */
export function overlayMarks(
  res: HanamiiTeardownResult, marks: string[] | null, named: ReadonlySet<string> | null, lead: string,
): { res: HanamiiTeardownResult; leaveMark?: true } {
  const addText = (text: string) => wrapFailureText(res.message ?? '', t => (t === '' ? text : `${t}\n${text}`))
  if (marks === null) return { res: { ...res, ok: false, message: addText(hanamiiMarksUnreadableText(lead)) }, leaveMark: true }
  // 設定を読めなかった回（保存場所の段が理由を言っている）は、印の名前を残りに載せて、書き直しで失わない。
  const unlisted = named === null ? marks : marks.filter(n => !named.has(n))
  if (unlisted.length === 0) return { res }
  const remaining = Array.from(new Set([...(res.remainingBuckets ?? (res.remainingBucket ? [res.remainingBucket] : [])), ...unlisted]))
  return {
    res: {
      ...res, ok: false, remainingBucket: remaining[0], remainingBuckets: remaining,
      message: named === null ? res.message : addText(hanamiiMarkLeftText(unlisted, lead)),
    },
  }
}
