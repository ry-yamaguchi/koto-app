// teardown/projectDeleteDedupe.ts — プロジェクトの削除の結果で、前の段がもう言った文を、あとの段で言い直さない（掟5: 同じ事実は1つの画面で1回）。
//
// HANAMII の段と、残りの保存場所を片づける共用型の段が、同じ保存場所の同じ prefix を片づけると、「保存場所『…』のデータを削除しました — 保存場所は残します。」と
// 月額の注意が、段ごとに1回ずつ（計2回）出ていた。段の見出し（label）はそのまま残すので、どの段が片づけたかは前の段に出る。
// **除くのは、同じ保存場所の同じ prefix と分かる回だけ。** 文は prefix を含まないので、文の一致だけでは、同じ保存場所の別の prefix を片づけた段の行まで除いてしまう。
// 段が確認で見せた保存場所（`shown`）で照らし、どちらかの段の組が分からない回・組が違う回は除かない（事実を失わない側に倒す）。
// 描くときだけ使う（フォルダを移してよいかの判断 `projectDeleteVerdict` は、段の結果そのものを読む）。
import type { TeardownView } from '../../shared/teardownResult'
import type { ProjectDeleteStep } from './projectDeletePlan'

type Shown = ReadonlyArray<{ bucket: string; prefix: string }>

const prefixesByBucket = (shown: Shown | undefined, into: Map<string, Set<string>> = new Map()): Map<string, Set<string>> => {
  for (const p of shown ?? []) {
    const set = into.get(p.bucket) ?? new Set<string>()
    set.add(p.prefix)
    into.set(p.bucket, set)
  }
  return into
}

const quotedNames = (line: string): string[] => Array.from(line.matchAll(/『([^』]+)』/g), m => m[1])

/**
 * 段の結果（起きたこと `executed`・警告 `warnings`）から、前の段がすでに言った文（完全に同じ文）を外す。外すものが無い段は同じ段をそのまま返す。
 * 文が保存場所の名前を言うときは、その保存場所について、この段の prefix がすべて前の段の prefix の中にあるときだけ外す。
 * 同じ段の中の重なりは、ここでは扱わない（段の中は結果の部品が受け持つ）。
 */
export function stepsWithoutRepeatedLines(steps: readonly ProjectDeleteStep[]): ProjectDeleteStep[] {
  const said = new Set<string>()
  const prevShown = new Map<string, Set<string>>()
  return steps.map(step => {
    if (!('view' in step) || step.view === null || step.view === undefined) return step
    const view: TeardownView = step.view
    const mine = prefixesByBucket(step.kind === 'done' ? step.shown : undefined)
    const isRepeat = (l: string): boolean => {
      if (!said.has(l)) return false
      // 保存場所の名前（この段か前の段が見せたもの）を言う文は、同じ prefix と分かる回だけ重なりとみなす。
      return quotedNames(l).filter(n => mine.has(n) || prevShown.has(n)).every(n => {
        const here = mine.get(n)
        const before = prevShown.get(n)
        return here !== undefined && before !== undefined && [...here].every(p => before.has(p))
      })
    }
    const executed = view.executed.filter(l => !isRepeat(l))
    const warnings = view.warnings.filter(w => !isRepeat(w))
    for (const l of view.executed) said.add(l)
    for (const w of view.warnings) said.add(w)
    prefixesByBucket(step.kind === 'done' ? step.shown : undefined, prevShown)
    if (executed.length === view.executed.length && warnings.length === view.warnings.length) return step
    return { ...step, view: { ...view, executed, warnings } } as ProjectDeleteStep
  })
}
