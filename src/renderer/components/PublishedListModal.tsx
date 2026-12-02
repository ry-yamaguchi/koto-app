import { failureTextOr } from '../../shared/failureText'
import FailureLines, { FAILURE_DETAIL_CLASS_LARGE } from './FailureLines'
import React, { useCallback, useEffect, useState } from 'react'
import Modal from '../ui/Modal'
import { getWorkspaceDir } from '../workspace'
import { PUBLISH_TARGET_CONSOLE, PUBLISH_TARGET_LABEL, type PublishTargetKind } from '../publishStatus'
import { clearPublishRecord } from '../publishRecord'
import { useConfirm } from '../useConfirm'
import { runForgetPublishRecord } from '../confirmedActions'
import { buildPublishedIndex, groupPublishedByTarget, isRowListed, type PublishedEntry, type PublishedGroup } from '../publishedIndex'
import { teardownSupport } from '../../shared/teardownSupport'
import { resumeHanamiiDeletionsIn } from '../teardown/hanamiiResume'
// HANAMII・共用型（さくらのAppRun）・専有型の 🗑 は、どれも共通の「破棄の流れ」（teardown/・段階1の1b・段階2の2b-2・段階3B）。
// 確認の文・実行・窓を閉じる警告・進み具合・結果は共通の部品が受け持つ。公開先ごとの違いは仕様書（teardown/targets/ の hanamii.ts・shared.ts・dedicated.ts）に1つずつ。
// この一覧は押せる場所と、行・結果の置き場だけを持つ。
import TeardownRow from './teardown/TeardownRow'
import TeardownResultView, { BAND_HEADLINE_CLASS } from './teardown/TeardownResultView'
import ManualTeardownNote from './teardown/ManualTeardownNote'
import KeptNothingHint from './teardown/KeptNothingHint'
import OutcomeBand from './teardown/OutcomeBand'
import SectionHeading from '../ui/SectionHeading'
import PublishedListRow from './PublishedListRow'
import { OPEN_BUTTON_CLASS } from '../ui/openButton'
import { teardownBandToneOf } from '../teardown/headline'
import { CONTROL_PANEL_URL } from './ServicePrincipalSection'
import { hanamiiTeardownSpec, HANAMII_KEY_MISSING_MESSAGE } from '../teardown/targets/hanamii'
import { sharedTeardownSpec, SHARED_KEY_MISSING_MESSAGE, SHARED_NOTHING_TO_DO_HEADLINE } from '../teardown/targets/shared'
import { dedicatedTeardownSpec, DEDICATED_LIST_KEY_MISSING_MESSAGE } from '../teardown/targets/dedicated'
import type { TeardownFlowOutcome } from '../teardown/useTeardownFlow'
// 「📡 公開したもの一覧」モーダル（表示メニューから開く・2026-07-31 ユーザー要望）。
//
// 目的: サービス側で障害が起きたときなどに「自分は HANAMII に何を公開していたか」をすぐ確認する。
// **ここに出るのは Koto がローカルに持つ公開の記録**で、各サービスの現在の状態ではない。
// その代わりAPIキーもネットワークも使わないため、サービスが落ちていても開ける（この機能の主目的）。
// 「いま公開中か」の正解はサービス側にしか無いので、公開先ごとの管理画面へのリンクを置く。
// 2026-12-01 作者決定で説明の区画を外した。公開先ごとの管理画面へのリンクは残す。「💰 費用と上限」の入口は窓の下のボタン。

/**
 * 専有型の削除で、アプリ・ロードバランサ・オートスケーリンググループ・クラスタは消えたが、保存場所だけが片づかなかったとき。
 * 公開の記録（＝この一覧の行）は保存場所まで片づくまで残る（D1=1・0.6.22）ので、この行の 🗑 で押し直せる。文の中のボタン名は行のボタンの名前（`words.rowButton`）と同じ。
 */
const LIST_STORAGE_RETRY_HINT = `保存場所が残っています。再度「${dedicatedTeardownSpec.words.rowButton}」を押してください。`

/**
 * 共用型（さくらのAppRun）の削除で、アプリは消えたが保存場所だけが片づかなかったとき。公開の記録（＝この一覧の行）は、`publish.targets` に行があれば
 * 失敗の回は残るので、行から押し直せる（文は作者の手本のとおり。ボタンの名前は行のボタン `words.rowButton` と同じ）。ただし state.json にだけ記録がある旧い行
 * （publish.targets に共用型が無い）は、アプリを消した時点で一覧が作られなくなる。そのとき押し直せる場所（共用型の節の 🗑）へは、すぐ下の「プロジェクトを開く」が連れていく。
 */
const LIST_SHARED_STORAGE_RETRY_HINT = `保存場所が消えませんでした。再度「${sharedTeardownSpec.words.rowButton}」を押してください。`

/** 「一覧から削除」のツールチップ。 */
const FORGET_TITLE = '記録を消去'

/**
 * 公開先ごとの管理画面の表示名（「実際の状態はこちらで確認してください」の誘導先）。
 * URL は複製せず、唯一の定義 PUBLISH_TARGET_CONSOLE（publishStatus.ts）を使う（掟10）。
 * Record<PublishTargetKind, string> なので、種類を足したときの足し忘れは tsc が検知する。
 */
const CONSOLE_LABEL: Record<PublishTargetKind, string> = {
  hanamii: '管理画面',
  'sakura-apprun': 'コントロールパネル',
  // 専有型は共用型と同じ入口（D-3・2026-09-11 Ryosuke 決定。専用 URL は未確認なので推測しない）
  'sakura-apprun-dedicated': 'コントロールパネル',
  'sakura-rental': 'コントロールパネル',
  vercel: 'ダッシュボード',
}

export default function PublishedListModal({ onClose, onOpenProject, onOpenCost }: {
  onClose: () => void
  /** 窓の下の「💰 費用と上限」を押したとき。新しい窓を開く（App.tsx が、この一覧を閉じて開く）。 */
  onOpenCost: () => void
  /** 一覧から「開く」を押したときにそのプロジェクトを開く（App.tsx が currentDir を切り替える）。 */
  onOpenProject: (dir: string) => void
}) {
  const [groups, setGroups] = useState<PublishedGroup[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [workspace, setWorkspace] = useState('')
  /** 破棄の実行中の行キー。二重押しを防ぐ。 */
  const [busyKey, setBusyKey] = useState<string | null>(null)
  /** 専有型の 🗑 の結果。**行の外**（おしらせ）に出す——全部片づくと main が公開の記録を消し、行が消えるため。開き直したときに記録から読み戻した結果も入る。 */
  const [dedicatedOutcome, setDedicatedOutcome] = useState<{ entry: PublishedEntry; outcome: TeardownFlowOutcome } | null>(null)
  /** HANAMII の 🗑 の結果（専有型と同じく行の外）。別の行の破棄が始まったら、その行の onBusyChange が片づける。 */
  const [hanamiiOutcome, setHanamiiOutcome] = useState<{ entry: PublishedEntry; outcome: TeardownFlowOutcome } | null>(null)
  /** 共用型（さくらのAppRun）の 🗑 の結果（HANAMII と同じく行の外）。 */
  const [sharedOutcome, setSharedOutcome] = useState<{ entry: PublishedEntry; outcome: TeardownFlowOutcome } | null>(null)

  /**
   * 一覧からそのプロジェクトを開く。**行の「プロジェクトを開く」も、結果欄の「プロジェクトを開く」も、この1つの処理**
   * （App.tsx が currentDir を切り替え、この一覧は閉じる）。
   */
  const openProject = (dir: string) => { onOpenProject(dir); onClose() }

  const { confirm, element: confirmElement } = useConfirm()

  const reload = useCallback(async (ws?: string) => {
    const dir = ws ?? workspace ?? await getWorkspaceDir()
    const r = await window.electronAPI.fs.publishedRecords(dir)
    if (!r.ok) { setError(r.message ?? '公開の記録を読み込めませんでした。'); setGroups([]); return }
    setError(null)
    setGroups(groupPublishedByTarget(buildPublishedIndex(r.projects)))
  }, [workspace])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const ws = await getWorkspaceDir()
        if (cancelled) return
        setWorkspace(ws); void resumeHanamiiDeletionsIn(ws) // 受け付けの印があるプロジェクトの続きを自動で確かめる（結果は処理の記録に乗る）
        await reload(ws)
      } catch (e: any) {
        if (!cancelled) { setError(failureTextOr(e, '公開の記録を読み込めませんでした。', { readOnly: true })); setGroups([]) }
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── 一覧から破棄する（2026-08-09 Ryosuke の要望）──────────────────────
  // これまでは「プロジェクトを開く → 【公開】 → 該当パネル → 破棄」と辿る必要があり、
  // プロジェクトを消したあとは辿りようが無かった。ここから直接止められるようにする。
  // **この一覧は破棄そのものを持たない。** 🗑 のある行は、どれも TeardownRow が、共通の流れ（teardown/flow.ts）で確認 → 実行 → 進み具合 → 結果までを行う。
  // 専有型（2026-10-08）の行は、専有型タブの手順6と同じ「すべて削除」の流れ（アプリだけを消す口は廃止した。段階3B で共通の部品に載せ替えた）。
  // 公開の記録（📡 の行）を消すのも、画面ではなく main の1か所。ここは押せる場所と、行・結果の置き場だけを持つ。

  /**
   * 記録だけを片づける（**実体は消えない**ので、必ず1枚挟む）。確認は窓の中の行ではなく ConfirmModal（行の幅を食わない）。
   * 赤くはしない（記録を消すだけ）が、押し直せなくなることがあるので、Return で選ばれるのはキャンセル。
   */
  const forgetRecord = async (e: PublishedEntry) => {
    await runForgetPublishRecord('記録を消去します。公開されたものは消えません。', {
      confirm: (body) => confirm({ title: '一覧から削除しますか', body, target: { label: PUBLISH_TARGET_LABEL[e.target], name: e.projectName }, confirmLabel: '一覧から削除', danger: false, initialFocus: 'cancel' }),
      forget: async () => { try { await clearPublishRecord(e.dir, e.target) } finally { await reload() } },
    })
  }

  const total = groups?.reduce((n, g) => n + g.entries.length, 0) ?? 0

  /**
   * 一覧の1行。**行の見た目は PublishedListRow だけが持つ**（共用型・HANAMII・専有型で同じ）。違うのは 🗑 のボタンと、行の下に出すもの
   * （削除中の進み具合）だけ——それは呼び出し側が渡す。
   * `rowBusy` はこの行の削除が走っているか。走っている間は「一覧から削除」も押せない——削除の最中に公開の記録だけを
   * 消すと、途中で止まったとき 🗑 で押し直せなくなり、行が消えたあとは一覧の実行中の印も戻らない。
   */
  const renderRow = (e: PublishedEntry, teardownButton: React.ReactNode, below: React.ReactNode, rowBusy = false) => (
    <PublishedListRow entry={e} teardownButton={teardownButton} below={below} rowBusy={rowBusy} forgetTitle={FORGET_TITLE} onOpenProject={openProject} onForget={forgetRecord} />
  )

  return (
    // 枠は ui/Modal（0.6.26）。Esc・背景クリックも ✕・「閉じる」と同じ onClose を通る（窓の中の削除の確認は枠の中のまま）。
    <Modal
      onRequestClose={onClose} labelledBy="published-list-title" backdropClassName="bg-black/50 backdrop-blur-sm"
      panelClassName="relative bg-base border border-line rounded-2xl shadow-xl w-[42rem] max-w-[92vw] flex flex-col"
    >
        <div className="flex items-center justify-between px-5 py-3 border-b border-line flex-none">
          <h2 id="published-list-title" className="text-lg font-bold text-ink">📡 公開したもの一覧</h2>
          <button onClick={onClose} aria-label="閉じる" className="w-8 h-8 -mr-2 rounded-lg text-ink-secondary hover:text-ink hover:bg-ink/[0.08] text-[16px] leading-none" title="閉じる">✕</button>
        </div>

        {/* 縦スクロールの箱は padding を持たない。おしらせの区画と記録の棚が、それぞれ持つ。 */}
        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
          {/* おしらせ: 破棄の結果。1回の操作で1本の帯（専有型・HANAMII・共用型のどれか）。無いときは見出しの右に「（なし）」だけ。 */}
          <section className="flex-none px-5 py-4 space-y-1.5">
            <div className="flex items-baseline gap-2">
              <SectionHeading text="おしらせ" />
              {!dedicatedOutcome && !hanamiiOutcome && !sharedOutcome && <span className="text-sm text-ink-secondary">（なし）</span>}
            </div>

            {/* 専有型の 🗑 の結果。共通の結果の部品（TeardownResultView）。保存場所だけが残った失敗には、押し直せる行の案内と「プロジェクトを開く」を添える。 */}
            {dedicatedOutcome && (
              <OutcomeBand tone={teardownBandToneOf({ view: dedicatedOutcome.outcome.view, nothingToDo: dedicatedOutcome.outcome.nothingToDo, notes: dedicatedOutcome.outcome.notes })} data-dedicated-outcome>
                <p className="text-[15px] font-bold text-ink">{dedicatedOutcome.entry.projectName}（{dedicatedOutcome.entry.label}）</p>
                <TeardownResultView
                  look="band"
                  view={dedicatedOutcome.outcome.view} notes={dedicatedOutcome.outcome.notes} words={dedicatedTeardownSpec.words}
                  retryHint="「🗑 削除」"
                  serviceConsoleUrl={PUBLISH_TARGET_CONSOLE['sakura-apprun-dedicated']} storageConsoleUrl={CONTROL_PANEL_URL}
                  storageRetryHint={LIST_STORAGE_RETRY_HINT}
                  storageRetryAction={{ label: 'プロジェクトを開く', onClick: () => openProject(dedicatedOutcome.entry.dir) }}
                />
                <KeptNothingHint outcome={dedicatedOutcome.outcome} rowListed={isRowListed(groups, dedicatedOutcome.entry)} />
              </OutcomeBand>
            )}

            {/* HANAMII の 🗑 の結果。共通の結果の部品（TeardownResultView）。行が消えても残る。 */}
            {hanamiiOutcome && (
              <OutcomeBand tone={teardownBandToneOf({ view: hanamiiOutcome.outcome.view, nothingToDo: hanamiiOutcome.outcome.nothingToDo, notes: hanamiiOutcome.outcome.notes })} data-hanamii-outcome>
                <p className="text-[15px] font-bold text-ink">{hanamiiOutcome.entry.projectName}（{hanamiiOutcome.entry.label}）</p>
                <TeardownResultView
                  look="band"
                  view={hanamiiOutcome.outcome.view} notes={hanamiiOutcome.outcome.notes} words={hanamiiTeardownSpec.words}
                  retryHint="「🗑 破棄」"
                  serviceConsoleUrl={PUBLISH_TARGET_CONSOLE.hanamii} storageConsoleUrl={CONTROL_PANEL_URL}
                />
                <KeptNothingHint outcome={hanamiiOutcome.outcome} rowListed={isRowListed(groups, hanamiiOutcome.entry)} />
              </OutcomeBand>
            )}

            {/* 共用型（さくらのAppRun）の 🗑 の結果。HANAMII と同じ共通の結果の部品。行が消えても残る。
                保存場所だけが残った失敗には、押し直せる場所（プロジェクトを開く）を添える（専有型と同じ形）。
                消すものが記録に無かった回（nothingToDo）は失敗ではないので、中立の知らせにして、この行を片づける口を教える。 */}
            {sharedOutcome && (
              <OutcomeBand tone={teardownBandToneOf({ view: sharedOutcome.outcome.view, nothingToDo: sharedOutcome.outcome.nothingToDo, notes: sharedOutcome.outcome.notes })} data-shared-outcome>
                <p className="text-[15px] font-bold text-ink">{sharedOutcome.entry.projectName}（{sharedOutcome.entry.label}）</p>
                {sharedOutcome.outcome.nothingToDo === true ? (
                  <p className={`${BAND_HEADLINE_CLASS} text-ink select-text`} data-shared-nothing-to-do>{SHARED_NOTHING_TO_DO_HEADLINE}</p>
                ) : (
                  <TeardownResultView
                    look="band"
                    view={sharedOutcome.outcome.view} notes={sharedOutcome.outcome.notes} words={sharedTeardownSpec.words}
                    retryHint="「🗑 破棄」"
                    serviceConsoleUrl={PUBLISH_TARGET_CONSOLE['sakura-apprun']} storageConsoleUrl={CONTROL_PANEL_URL}
                    storageRetryHint={LIST_SHARED_STORAGE_RETRY_HINT}
                    storageRetryAction={{ label: 'プロジェクトを開く', onClick: () => openProject(sharedOutcome.entry.dir) }}
                  />
                )}
                <KeptNothingHint outcome={sharedOutcome.outcome} rowListed={isRowListed(groups, sharedOutcome.entry)} />
              </OutcomeBand>
            )}
          </section>

          {/* 記録: 窓の幅いっぱいの灰の棚。公開先ごとの見出しと、公開1件ごとの白いカード（PublishedListRow） */}
          <section className="flex-1 bg-shelf border-t border-line px-5 pt-4 pb-5">
            <SectionHeading text="記録" />
            {groups === null && <div className="mt-3 text-sm text-ink-secondary">読み込んでいます…</div>}

            {error && (
              <OutcomeBand tone="red" className="mt-3"><FailureLines text={error} detailClassName={FAILURE_DETAIL_CLASS_LARGE} /></OutcomeBand>
            )}

            {groups !== null && total === 0 && !error && (
              <div className="mt-3 text-sm text-ink-secondary leading-relaxed">
                公開されたものはありません。
              </div>
            )}

            <div className="mt-3 space-y-5">
          {groups?.map(g => (
            <div key={g.target}>
              <div className="flex items-baseline justify-between gap-3 mb-2">
                <div className="text-[15px] font-bold text-ink">{g.label}<span className="ml-2 text-sm text-ink-secondary font-normal">{g.entries.length}件</span></div>
                {CONSOLE_LABEL[g.target] && (
                  // 外部リンクは <a href>（main の will-navigate が既定ブラウザへ流す。AppRunPanel と同じ作法）
                  <a
                    href={PUBLISH_TARGET_CONSOLE[g.target]}
                    className="text-sm text-ink-secondary hover:text-ink underline underline-offset-4"
                    title={PUBLISH_TARGET_CONSOLE[g.target]}
                  >{CONSOLE_LABEL[g.target]}を開く ↗</a>
                )}
              </div>
              {/* この公開先は Koto から止められない、と先に伝える（消す場所も添える）。
                  「できません」だけで終わらせると、課金が続くものを放置させることになる。 */}
              <ManualTeardownNote target={g.target} className="mb-2" large />
              <div className="flex flex-col gap-2">
                {g.entries.map((e, i) => {
                  const rowKey = `${e.dir}-${e.target}`
                  // 🗑 のある行（TeardownRow）は状態を持つ部品（フック状態・開いている確認ダイアログ）なので、key に**添字を含めない**（rowKey を直接使う）。
                  // 添字入りだと、上の行が消えた（別の削除の成功後の再読み込み・「一覧から削除」）とき下の行の添字が変わって
                  // 作り直され、確認ダイアログが消え、記録の結果を二度出して直前の結果欄を上書きする（2026-10-08 検分）。
                  // 同じ dir・target の行は一覧に1つしか出ない。状態を持たない行（破棄の口が無い公開先）だけ、従来どおり添字を含める。
                  // 破棄の口が無い公開先には 🗑 を出さず、下の案内に回す。押しても何も起きないボタンを並べない
                  // （判定は shared/teardownSupport.ts に一元化）。
                  const supported = teardownSupport(e.target) === 'supported'
                  // 専有型も TeardownRow（共通の流れ・段階3B）。専有型タブの手順6と同じ「すべて削除」。確認・窓を閉じる警告・進み具合・結果までを行い、公開の記録は main が消す。
                  // 保存場所だけが残った回は行が残る（D1=1）ので、この行の 🗑 で押し直せる。
                  if (e.target === 'sakura-apprun-dedicated' && supported) {
                    return (
                      <TeardownRow
                        key={rowKey}
                        spec={dedicatedTeardownSpec}
                        entry={e}
                        keyMissingMessage={DEDICATED_LIST_KEY_MISSING_MESSAGE}
                        blocked={busyKey !== null && busyKey !== rowKey}
                        onBusyChange={busy => {
                          setBusyKey(prev => (busy ? rowKey : (prev === rowKey ? null : prev)))
                          // 新しい削除が始まった（あるいは走っているのを見つけた）ら、前の結果は片づける。
                          if (busy) { setDedicatedOutcome(null); setHanamiiOutcome(null); setSharedOutcome(null) }
                        }}
                        onOutcome={(entry, outcome) => { setDedicatedOutcome({ entry, outcome }) }}
                        onFinished={() => reload()}
                        render={({ button, below, busy }) => renderRow(e, button, below, busy)}
                      />
                    )
                  }
                  // HANAMII は TeardownRow（共通の流れ）。確認・窓を閉じる警告・進み具合・結果までを行い、公開の記録は main が消す。
                  if (e.target === 'hanamii' && supported) {
                    return (
                      <TeardownRow
                        key={rowKey}
                        spec={hanamiiTeardownSpec}
                        entry={e}
                        keyMissingMessage={HANAMII_KEY_MISSING_MESSAGE}
                        blocked={busyKey !== null && busyKey !== rowKey}
                        onBusyChange={busy => {
                          setBusyKey(prev => (busy ? rowKey : (prev === rowKey ? null : prev)))
                          // 新しい破棄が始まった（あるいは走っているのを見つけた）ら、前の結果は片づける。
                          if (busy) { setDedicatedOutcome(null); setHanamiiOutcome(null); setSharedOutcome(null) }
                        }}
                        onOutcome={(entry, outcome) => { setHanamiiOutcome({ entry, outcome }) }}
                        onFinished={() => reload()}
                        render={({ button, below, busy }) => renderRow(e, button, below, busy)}
                      />
                    )
                  }
                  // 共用型（さくらのAppRun）も TeardownRow（共通の流れ・段階2の2b-2）。確認（レジストリを消すかの選択つき）・窓を閉じる警告・進み具合・結果までを行い、
                  // 公開の記録は main が消す。確認の材料は押した時点の main の記録（cloud:teardownRecord）。行の key は HANAMII と同じく添字を含めない。
                  if (e.target === 'sakura-apprun' && supported) {
                    return (
                      <TeardownRow
                        key={rowKey}
                        spec={sharedTeardownSpec}
                        entry={e}
                        keyMissingMessage={SHARED_KEY_MISSING_MESSAGE}
                        blocked={busyKey !== null && busyKey !== rowKey}
                        onBusyChange={busy => {
                          setBusyKey(prev => (busy ? rowKey : (prev === rowKey ? null : prev)))
                          // 新しい破棄が始まった（あるいは走っているのを見つけた）ら、前の結果は片づける。
                          if (busy) { setDedicatedOutcome(null); setHanamiiOutcome(null); setSharedOutcome(null) }
                        }}
                        onOutcome={(entry, outcome) => { setSharedOutcome({ entry, outcome }) }}
                        onFinished={() => reload()}
                        render={({ button, below, busy }) => renderRow(e, button, below, busy)}
                      />
                    )
                  }
                  // 破棄の口が無い公開先（レンタルサーバ・Vercel）の行。🗑 は出さず、上の案内に回す。
                  // Fragment（行の div を一覧の直下に置く。first: の枠線の効き方が、行ごとに変わらないように）
                  return <React.Fragment key={`${rowKey}-${i}`}>{renderRow(e, null, null)}</React.Fragment>
                })}
              </div>
            </div>
          ))}
            </div>
          </section>
        </div>

        <div className="px-5 py-3 border-t border-line flex-none flex items-center justify-between gap-3">
          <button onClick={onOpenCost} className={OPEN_BUTTON_CLASS} data-open-cost>💰 費用と上限</button>
          <button onClick={onClose} className="text-sm border border-line rounded-lg px-4 py-[6px] text-ink hover:bg-ink/[0.08]">閉じる</button>
        </div>
        {confirmElement}
    </Modal>
  )
}
