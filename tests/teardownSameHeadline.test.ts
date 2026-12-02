import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// ── 同じ破棄の結果には、置き場所によらず同じ見出しを出す（0.6.42）────────────────────────────────────────────
// 置き場所は3つ: 📡 の結果の欄・共用型の画面（どちらも TeardownResultView を、その場の返り値 toTeardownView から）、【公開】の上のカード（OpFinishedCard を、
// main の記録から）、プロジェクトの削除の結果（TeardownResultView を、段の結果から）。同じ返り値を3つへ渡して、見出しの文を突き合わせる。
vi.mock('../src/renderer/components/StorageNotice', () => ({ default: () => null }))
vi.mock('../src/renderer/components/SecurityCheckSection', () => ({ default: () => null }))
vi.mock('../src/renderer/components/UnusedFilesSection', () => ({ default: () => null }))
vi.mock('../src/renderer/components/AppRunPanel', () => ({ default: () => null }))
vi.mock('../src/renderer/components/HanamiiPanel', () => ({ default: () => null }))
vi.mock('../src/renderer/components/VercelPanel', () => ({ default: () => null }))
vi.mock('../src/renderer/components/VpsPanel', () => ({ default: () => null }))
vi.mock('../src/renderer/components/AppRunDedicatedPanel', () => ({ default: () => null }))
vi.mock('../src/renderer/publishRootRenderer', () => ({ resolvePublishRoot: async () => '' }))

import * as ops from '../src/main/projectOps'
import { OpFinishedCard } from '../src/renderer/components/PublishModal'
import TeardownResultView from '../src/renderer/components/teardown/TeardownResultView'
import ProjectDeleteResults from '../src/renderer/components/teardown/ProjectDeleteResults'
import { toTeardownView } from '../src/shared/teardownResult'
import { teardownHeadlineOf } from '../src/renderer/teardown/headline'
import { teardownCardHeadline } from '../src/renderer/teardown/recordHeadline'
import { PUBLISH_TARGET_LABEL } from '../src/renderer/publishStatus'
import { SHARED_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/shared'
import { DEDICATED_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/dedicated'
import { HANAMII_TEARDOWN_WORDS } from '../src/renderer/teardown/targets/hanamii'
import type { TeardownWords } from '../src/renderer/teardown/types'
import type { ProjectDeleteStep } from '../src/renderer/teardown/projectDeletePlan'
import type { ProjectDeletePhase } from '../src/renderer/teardown/projectDelete'

const DIR = '/tmp/koto-same-headline'
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el)
const text = (s: string) => s.replace(/<[^>]*>/g, '')
beforeEach(() => { ops.resetProjectOpsForTests() })

type T = 'sakura-apprun' | 'sakura-apprun-dedicated' | 'hanamii'
const TARGETS: ReadonlyArray<{ target: T; handler: string; words: TeardownWords }> = [
  { target: 'sakura-apprun', handler: 'cloud:teardown', words: SHARED_TEARDOWN_WORDS },
  { target: 'sakura-apprun-dedicated', handler: 'apprunDedicated:teardown', words: DEDICATED_TEARDOWN_WORDS },
  { target: 'hanamii', handler: 'hanamii:teardown', words: HANAMII_TEARDOWN_WORDS },
]
const KEPT = { ok: true, keptBucketName: 'koto-data-bucket', keptBucketNames: ['koto-data-bucket'], keptBucketsUsedByOthers: ['koto-data-bucket'], executed: ['保存場所『koto-data-bucket』のデータは残しました'] }
const CASES: ReadonlyArray<{ name: string; value: Record<string, unknown> }> = [
  { name: '済んだ', value: { ok: true, appDeleted: true, executed: ['削除しました'] } },
  { name: '済んだが、月額が続く警告つき（保存場所を残した）', value: { ...KEPT, appDeleted: true } },
  { name: '何も消さなかった（keptOnly）', value: { ...KEPT, keptOnly: true } },
  { name: '失敗', value: { ok: false, message: '断られました' } },
  { name: '途中（待ち切れて止まった）', value: { ok: false, inProgress: { applicationID: 'app-1' }, message: '待ち切れませんでした' } },
  { name: '失敗（keptOnly が付いていても、成否が先）', value: { ok: false, message: '断られました', keptOnly: true } },
]

function record(target: T, handler: string, value: Record<string, unknown>) {
  ops.resetProjectOpsForTests()
  ops.beginOp(DIR, '削除', { target, handler })
  ops.finishOp(DIR, { value })
  return JSON.parse(JSON.stringify(ops.getOps(DIR).last!)) as ProjectOpRecordShape
}
/** 結果の部品（TeardownResultView）が出した見出し（data-teardown-result の最初の段落）。 */
const resultHeadline = (raw: string): string => text(raw.match(/data-teardown-result[^>]*><p class="[^"]*">(.*?)<\/p>/)?.[1] ?? '')
const cardHeadline = (raw: string): string => text(raw.match(/<p class="text-sm font-semibold[^>]*>(.*?)<\/p>/)?.[1] ?? '')
const renderResult = (words: TeardownWords, target: T, value: Record<string, unknown>) => html(createElement(TeardownResultView, {
  view: toTeardownView(target, value), notes: [], words, retryHint: 'この一覧の 🗑', serviceConsoleUrl: 'https://x.test/', storageConsoleUrl: 'https://y.test/',
}))

describe('同じ結果には、置き場所によらず同じ見出し', () => {
  for (const { target, handler, words } of TARGETS) {
    for (const c of CASES) {
      it(`★★★ ${target} / ${c.name}: 📡・共用型の画面の欄の見出し ＝ 上のカードの見出し（公開先の名前を頭に付けただけ）＝ teardownHeadlineOf の答え`, () => {
        const expected = teardownHeadlineOf(toTeardownView(target, c.value), words).text
        const inResult = resultHeadline(renderResult(words, target, c.value))
        const onCard = cardHeadline(html(createElement(OpFinishedCard, { rec: record(target, handler, c.value) })))
        expect(inResult).toBe(expected)
        expect(onCard).toBe(`${PUBLISH_TARGET_LABEL[target]}：${expected}`)
        // 上のカードの入口の関数も同じ判断を通る
        expect(teardownCardHeadline(record(target, handler, c.value))?.text).toBe(onCard)
        // 直す前の、成否を別の言い方で言う見出しは出さない
        expect(onCard).not.toContain('に失敗しました')
        expect(onCard).not.toContain('は終わりましたが、確認が必要なことがあります')
        expect(onCard).not.toContain('が終わりました')
        expect(onCard).not.toContain('は途中です')
      })
    }
  }

  it('★★★ プロジェクトの削除の結果の欄も、同じ結果には同じ見出し（HANAMII と共用型の段）', () => {
    const value = { ...KEPT, appDeleted: true }
    const steps: ProjectDeleteStep[] = [
      { target: 'hanamii', kind: 'done', view: toTeardownView('hanamii', value), words: HANAMII_TEARDOWN_WORDS },
      { target: 'sakura-apprun', kind: 'done', view: toTeardownView('sakura-apprun', value), words: SHARED_TEARDOWN_WORDS },
    ]
    const run = { phase: 'review', steps } as unknown as ProjectDeletePhase
    const h = html(createElement(ProjectDeleteResults, { run, showBlockNote: false }))
    const expected = teardownHeadlineOf(toTeardownView('sakura-apprun', value), SHARED_TEARDOWN_WORDS).text
    // 見出しの要素の数（印が無くなったので、ほかの文の中の同じ言葉は数えない）
    expect(h.split(`>${expected}</p>`).length - 1).toBe(2)
  })

  it('★★ 公開・作成の記録と、Koto の終了で止まった知らせは、今までの言い方のまま（破棄の見出しにしない）', () => {
    ops.resetProjectOpsForTests()
    ops.beginOp(DIR, '公開', { target: 'sakura-apprun', handler: 'cloud:apply' })
    ops.finishOp(DIR, { value: { ok: true } })
    const pub = JSON.parse(JSON.stringify(ops.getOps(DIR).last!)) as ProjectOpRecordShape
    expect(teardownCardHeadline(pub)).toBeNull()
    expect(cardHeadline(html(createElement(OpFinishedCard, { rec: pub })))).toBe(`${PUBLISH_TARGET_LABEL['sakura-apprun']}の公開が完了しました`)
  })
})

describe('プロジェクトの削除の結果: 同じ文が2回出ない（描画で）', () => {
  const LINE = '保存場所『koto-data』のデータを削除しました — 保存場所は残します。'
  const value = { ok: true, appDeleted: true, executed: [LINE], keptBucketName: 'koto-data', keptBucketNames: ['koto-data'], keptBucketsUsedByOthers: ['koto-data'] }
  it('★★★ HANAMII の段と保存場所の段が同じ保存場所を片づけた回: 片づけた文も月額の注意も1回。2つの段の見出しは残る', () => {
    const steps = [
      { target: 'hanamii', kind: 'done', view: toTeardownView('hanamii', value), words: HANAMII_TEARDOWN_WORDS },
      { target: 'sakura-apprun', kind: 'done', view: toTeardownView('sakura-apprun', value), words: SHARED_TEARDOWN_WORDS, leftover: true, label: '保存場所' },
    ] as unknown as ProjectDeleteStep[]
    const view = toTeardownView('hanamii', value)
    expect(view.warnings.length, '前提: 月額の注意がある').toBeGreaterThan(0)
    const t = text(html(createElement(ProjectDeleteResults, { run: { phase: 'review', steps } as unknown as ProjectDeletePhase, showBlockNote: false })))
    expect(t.split(LINE).length - 1, '片づけた文が2回出ている').toBe(1)
    for (const w of view.warnings) expect(t.split(w.replace(/^⚠️ /, '')).length - 1, `月額の注意が2回出ている: ${w}`).toBe(1)
    expect(t).toContain('HANAMII')
    expect(t).toContain('保存場所')
  })
})
