// ProjectDeleteDialog.tsx — プロジェクトの削除の確認ダイアログ（開いたときの読み込み・「🗑 ゴミ箱に移動」を押したあとの流れ・描画）。
//
// 段階3A（3A-5a で Sidebar.tsx から移し、3A-5b で振る舞いを替えた）。設計書: docs/teardown-unify-plan.md の 10.9.5。
// Sidebar.tsx（1,000 行を超える巨大ファイル）にあった削除の確認の状態・読み込み・押したとき・描画を、ここへ移した
// （触った節は 400 行以下のモジュールへ。CLAUDE.md「調査のしかた」）。
//
// ── 判断は持たない。材料を読み、純関数の答えを描き、押したときは pressProjectDelete に任せる ──────────────────────
//   ・材料 facts … 開いたときに readProjectDeleteFacts を 1 回だけ読む（null は読み込みの前）。読み込みの前は「🗑 ゴミ箱に移動」を押せない
//     （公開が無いものとして扱い、破棄も専有型の停止もせずにフォルダが移るのを防ぐ）
//   ・止めるか・先に破棄する公開先 … planProjectDeleteTeardown(facts)（plan.block・plan.teardown）。赤い箱・ボタン・押したときの先頭が、同じ plan.block を見る
//   ・押したとき … pressProjectDelete 1 つ（経路は前回の phase で決まる。ここに分岐を書かない）。結果は run に入れ、ProjectDeleteResults が描く。
//     フォルダを移してよいかの判断は projectDeleteVerdict（失敗・やめた・残りが始まっていない公開先があれば移さない）。
//     残ったものがある回は見せてから、もう一度押したときに移す。window.alert・window.confirm は使わない。
//   ・背景を押しても Esc を押しても（窓は ui/Modal。閉じてよいかはここで決める）、押したあとの処理（破棄・フォルダを移す）が終わるまで閉じない。確認（ConfirmModal）の要素をこのダイアログが持つので、
//     閉じると答えを返せない確認が宙に浮き、破棄が進まなくなる。
//   ・赤い箱は開いたときの材料で描く。破棄が済んだ公開先（run の done）は、箱の一覧にもチェックの説明にも出さない（済んだ破棄を「これから消す」と言わない。
//     結果の欄が済んだと言う）。破棄が済まなかった回（stopped）は、pressProjectDelete が材料を読み直して返し、残った公開先だけの箱に更新する。
//   ・押し直しで、読み直した材料に見ていない注意（記録が読めなくなった・共用型の記録を確かめられなくなった・共用型の残り）が増えたら、移さずに箱を描き直す。見てからもう一度押す（seen）。
//   ・公開の記録（.sakuraide.json・state.json）を読めない回は、plan が record-unreadable で止める（ボタン不可・チェックと 💾 なし・止める文1つ）。共用型の記録の問い合わせだけが失敗した回
//     （facts.unconfirmed）は止めず、箱の先頭に弱い注意を1つ出す。
//   ・専有型の保存場所が全部「消さずに残す」ため plan が止めなかった回（plan.dedicatedKept）は、赤い箱に 💾 の1行（dedicatedKeptNoteOf）を足す。ボタンは押せる。
//     ほかの 💾 の行がすでに名指しした保存場所は出さない（共用型の記録を読めた回は、そちらが同じ保存場所を言う）。
// コンテナレジストリの注記（これまで開いたときに読んだ写しで「残します」と言っていた）は無い。消すかどうかは、続く確認で選ぶ。
// ただし、チェックを外したときの「コンテナレジストリの月額が続きます」は、このプロジェクトのために Koto が作った・ほかが借りていないレジストリがあるときだけ
// 言う（判断は ownRegistryBillingNote。材料は開いたときに読む facts.sharedRegistry）。共用型の行があるだけでは言わない（0.6.22-rc.1 の実機）。
//
// 行の無い保存場所・コンテナレジストリ・アプリ（共用型の公開先の行は無いのに、共用型の記録に消すものが残る回）は、plan が残りの段（plan.leftover）を足す（0.6.24 A）。
// ダイアログは、それを言い、走らせるだけ（判断は持たない）:
//   ・箱は、先に破棄する段があれば（shownTeardown）公開先の行が無くても出す（出さないとチェックが無く、行き止まりになる）
//   ・チェックの文・実行中のボタンの文は projectDeleteCheckWords（公開のある回は「公開を停止し削除する」。公開していない回は「保存場所を削除する」など。箱に出している段で決める）
//   ・💾 の行は projectDeleteWords.ts の3つ（rowStorageNotesOf・leftoverStorageNoteLine・keptStorageNoteOf）。公開先の行・残りの段の行・外したときの1行
//   ・押したとき、残りの段の印（plan.leftover）を teardownPublished の第4引数へ素通しする（deps.teardown の第3引数。渡さないと結果の見出し・尻が公開の言い方のままになる）
//   ・Vercel の案内は、保存場所を削除する回だけ最後の文（保存場所は残ります）を言わない（vercelStorageTornDown → ManualTeardownNote の storageTornDown）
//
// 別のプロジェクトを開き直したときは、Sidebar が key で作り直す（前の結果・チェック・材料を持ち越さない。掟11）。
// 確認の要素 {element} は、背景の div の外（後ろの兄弟）に描く。確認の背景を押した click が、このダイアログの背景の onClick まで届いて両方閉じるのを防ぐ。
// プロジェクトのフォルダをゴミ箱へ移す口（deps.trash）は、この削除の流れではここの 1 か所だけで、main の fs:trashProject を呼ぶ（0.6.24 E。fs:trash はプロジェクトの根を断る）。
// ファイルツリーの deleteEntry（Sidebar.tsx → fileEntryOps.ts）は、先に fs:trashCheck で聞き、プロジェクトの根ならこのダイアログを開く
// （親フォルダを開いていて、子のプロジェクトのフォルダの行を削除した回も、この判断〔止める理由・破棄・走っている操作の確認〕を通る）。
// 複製（同じ親フォルダの別のフォルダで、同じ公開の記録を持つもの）がある公開先は、破棄の対象に入れず「フォルダ『C』にも同じ公開の記録があるため、…は破棄しません。」と見せる（plan.twinned。0.6.24 I-3）。
// 複製を読めなかった回は何も外さない（main の破棄の骨が断る）。公開の記録は、ここでも画面でも消さない（消すのは main の破棄の骨の 1 か所）。
// 押したときの複製の判断は、開いたときの写し。移す直前に main が、外した公開先（skippedForTwins）の覆う複製を読み直し、無くなっていれば断る（R2-e）。
// その断りが返ったら、材料を読み直して plan を作り直す（pressProjectDelete の twinsGone。もう一度押すと、破棄から始める）。

import { projectNameOf } from '../teardown/facts'
import { teardownFailureText } from '../teardown/failureNote'
import FailureLines from './FailureLines'
import { useState, useEffect } from 'react'
import { PUBLISH_TARGET_LABEL } from '../publishStatus'
import { readRunningOp } from '../projectMeta'
import { notifyTeardownFinished } from '../teardown/flow'
import { teardownPublished, pressProjectDelete, TwinsGoneError, type ProjectDeletePhase, type ProjectDeleteRunDeps } from '../teardown/projectDelete'
import { readProjectDeleteFacts } from '../teardown/projectDeleteFacts'
import { twinnedNote } from '../teardown/projectDeleteTwins'
import { dedicatedKeptNoteOf } from '../teardown/projectDeleteDedicatedKept'
import {
  planProjectDeleteTeardown, projectDeleteBlockNote, ownRegistryBillingNote, PUBLISH_RECORD_UNCONFIRMED_NOTE, withoutDoneTargets,
  type ProjectDeleteFacts,
} from '../teardown/projectDeletePlan'
import { projectDeleteBusyLabel, PROJECT_TRASHED_NOTICE_TITLE, PROJECT_ALREADY_GONE_NOTICE_TITLE, projectTrashedNoticeBody, projectAlreadyGoneNoticeBody, type ProjectDeleteStage, projectDeleteCheckWords, rowStorageNotesOf, leftoverStorageNoteLine, keptStorageNoteOf, unsteppedLeftoverNote, vercelStorageTornDown } from '../teardown/projectDeleteWords'
import { useConfirmChoices } from '../useConfirmChoices'
import type { NotifyOptions } from '../notifyQueue'
import Modal from '../ui/Modal'
import { emphasizeNames } from '../ui/emphasizeNames'
import ConfirmTarget from './ConfirmTarget'
import ManualTeardownNote from './teardown/ManualTeardownNote'
import ProjectDeleteResults from './teardown/ProjectDeleteResults'
import ProjectDeleteProgressLine from './teardown/ProjectDeleteProgressLine'

export default function ProjectDeleteDialog({ projectDir, onClose, onDeleted, notify }: {
  projectDir: string
  onClose: () => void
  /** フォルダをゴミ箱へ移したあとの後始末（タブ・最近の一覧・ワークスペースの一覧）。 */
  onDeleted: (path: string) => void | Promise<void>
  /** 移し終えたことの知らせ（Koto の通知の部品。窓が閉じても残るよう、親の useConfirm の notify を渡す。window.alert は使わない。P-164）。 */
  notify: (opts: NotifyOptions) => Promise<void>
}) {
  /** 削除しようとしているプロジェクトの公開の記録・専有型の記録・保存場所・走っている操作（開いたときに 1 回読む。null は読み込みの前）。「何が公開されたままか」を見せないと、破棄の判断ができない。 */
  const [facts, setFacts] = useState<ProjectDeleteFacts | null>(null)
  /** 「公開を停止し削除する」（既定オン＝消し忘れによる課金を止める側を既定にする）。 */
  const [teardownOnDelete, setTeardownOnDelete] = useState(true)
  /** 押したあとの処理の実行中（ボタンと背景を止めて、二重実行と、確認の宙づりを防ぐ）。 */
  const [busy, setBusy] = useState(false)
  /** 押したあとの段（ボタンの文字を決める）。確認の前は 'check'。「公開を停止しています…」「削除しています…」は、確認で「破棄する」が選ばれた（onStart）あとの 'teardown' だけ。 */
  const [stage, setStage] = useState<ProjectDeleteStage>('check')
  /** 「🗑 ゴミ箱に移動」を押したあとの状態（null は、まだ押していない）。 */
  const [run, setRun] = useState<ProjectDeletePhase | null>(null)
  /** 押したあとの処理が思いがけず投げたときの知らせ（フォルダは移していない）。 */
  const [crashed, setCrashed] = useState<string | null>(null)
  /** 公開先ごとの破棄の確認（confirm）と、共用型の「コンテナレジストリも削除する」つきの確認（confirmWithChoices）を、1 つの ConfirmModal で出す。 */
  const { confirm, confirmWithChoices, element } = useConfirmChoices()
  // 確認を出すたびに 'check'（確かめています…）へ戻す。公開先が2つある回は、1つ目の「破棄する」で 'teardown' になったあとも、2つ目の確認の答えを待つ間は「公開を停止しています…」「削除しています…」と言わない。
  const askConfirm: typeof confirm = o => { setStage('check'); return confirm(o) }
  const askConfirmWithChoices: typeof confirmWithChoices = o => { setStage('check'); return confirmWithChoices(o) }

  const plan = facts ? planProjectDeleteTeardown(facts) : null

  useEffect(() => {
    let cancelled = false
    // 読めなかった材料は、読む関数が安全な空の値に倒す（公開の記録が読めなかったことは facts.unreadable、共用型の記録を確かめられなかったことは facts.unconfirmed）。閉じたあとに届いた答えは捨てる。
    readProjectDeleteFacts(projectDir)
      .then(f => { if (!cancelled) setFacts(f) })
      .catch(() => { /* 読む関数は投げない作り。万一投げても、読み込みの前のまま（押せない側に倒れる） */ })
    return () => { cancelled = true }
  }, [projectDir])

  /** 押したときの口。破棄・フォルダの有無・ゴミ箱は、ここで渡す。 */
  const deps: ProjectDeleteRunDeps = {
    readFacts: readProjectDeleteFacts,
    // 第3引数（残りの段の印。plan.leftover の noun）を素通しする（渡さないと、残りの段の step に印と呼び名が付かず、結果の見出し・尻が公開の言い方のままになる。0.6.24 A-5）
    teardown: (d, ts, o) => teardownPublished(d, ts, { confirm: askConfirm, confirmWithChoices: askConfirmWithChoices, onStart: () => setStage('teardown') }, o),
    runningOp: readRunningOp,
    exists: p => window.electronAPI.fs.exists(p),
    // フォルダを移す口は fs.trashProject（確認の印と、plan が覆う複製のために破棄を外した公開先 skippedForTwins つき）。main が、走っている操作・専有型の残り・中にプロジェクトがあるフォルダ・記録・
    // 覆う複製（skippedForTwins の公開先それぞれを移す直前に読み直す）を改めて確かめ、断れば ok:false（文つき）。
    // ok:true 以外はすべて移せなかった扱い（moveProjectToTrash の catch が trashFailed にする）。ただし覆う複製が見つからなくなった断り（reason: 'twins-gone'）は
    // TwinsGoneError で投げ、材料を読み直して plan を作り直す道（twinsGone）に乗せる（R2-e）。
    trash: async (p, skippedForTwins) => {
      setStage('move')
      const r = await window.electronAPI.fs.trashProject(p, { confirmed: true, skippedForTwins })
      if (r?.ok === true) return
      if (r?.reason === 'twins-gone') throw new TwinsGoneError(r.message)
      throw new Error(r?.message ?? '削除できませんでした。')
    },
  }

  const press = async () => {
    // 先頭の守り（ボタンも同じ条件で止めてある。ここが最後の砦）。読み込みの前・止める理由があるときは何もしない。
    if (busy || facts === null || plan === null || plan.block !== null) return
    setStage('check')
    setBusy(true)
    setCrashed(null)
    try {
      const { run: next, facts: fresh } = await pressProjectDelete(projectDir, { plan, run, seen: facts }, teardownOnDelete, deps)
      if (fresh) setFacts(fresh) // 破棄が途中で止まった直後と押し直しで、一覧・チェック・赤い箱を最新にする（増えた注意はここで見せる）
      if (next.phase === 'trashed') {
        // 移し終えたことを一言で知らせる（窓が黙って閉じると、押せたか分からない。P-164）。OK を待たない（待つと窓が閉じない）。移せなかった回はここへ来ない。
        void notify(next.alreadyGone
          ? { title: PROJECT_ALREADY_GONE_NOTICE_TITLE, body: projectAlreadyGoneNoticeBody(projectDir) } // もうフォルダが無く、何も移していない回（見出しも「削除しました」と言わない）
          : { title: PROJECT_TRASHED_NOTICE_TITLE, body: projectTrashedNoticeBody(projectDir) })
        try { await onDeleted(projectDir) } finally { onClose() }
        return
      }
      // フォルダを移さずに止まった回でも、公開先の破棄が1件でも走っていたら（済んだ・失敗した・やめた）、開いている画面（📡・ステータスバー）へ知らせる。
      // main は済んだ公開先の記録を外している。知らせないと、いま開いているプロジェクトの画面が古い記録のまま残る（P-150）。
      if (next.steps.length > 0) notifyTeardownFinished()
      setRun(next)
    } catch (e: any) {
      // 思いがけない失敗。フォルダは移していない（移すのは pressProjectDelete の最後の 1 回だけ）。もう一度押すと、前回の続きの経路で走り直す。
      setCrashed(`削除の途中でエラーになりました: ${teardownFailureText(e)}`)
    } finally {
      setBusy(false)
    }
  }

  // 箱に出すのは、まだ破棄していない公開先だけ（済んだ公開先を「これから消す」と言わない。全部済んだ review・移せなかった回では、一覧もチェックも出ない）
  const doneSteps = run?.steps ?? []
  const shownTargets = facts ? withoutDoneTargets(facts.targets, doneSteps) : []
  const shownTeardown = plan ? withoutDoneTargets(plan.teardown, doneSteps) : []
  // チェックを外したときに言うレジストリの月額。このプロジェクトのために Koto が作った、ほかが使っていないレジストリがあるときだけ（判断は純関数）
  const registryBillingNote = facts ? ownRegistryBillingNote(facts, shownTeardown) : ''
  // チェックの文（公開のある回は「公開を停止し削除する」。公開していない回は「{保存場所・コンテナレジストリ}を削除する」。0.6.24 A-3）。箱に出している段で決める（済んだ段を数えない）。
  const words = plan ? projectDeleteCheckWords({ teardown: shownTeardown, leftover: plan.leftover }, facts) : null
  // 💾 の行（判断は純関数。チェックがオンのときの公開先の行・残りの段の行と、オフのときの1行。0.6.24 A-4）
  const rowNotes = facts && plan ? rowStorageNotesOf(plan, facts, shownTeardown) : []
  const leftoverLine = facts && plan ? leftoverStorageNoteLine(plan, facts, shownTeardown) : ''
  const keptNote = facts ? keptStorageNoteOf(facts) : ''
  // 段を足さなかった残り（共用型の記録に残りがあるのに plan.leftover が無い。借り手のいるレジストリだけの回〔K2〕・覆う複製がある回など）の注意。HANAMII の行などで
  // 破棄する段があっても、チェックがオンのときに出す（0.6.24 R4-d。以前は teardown が空の回だけで、K2 のレジストリが「残ります」と言われなかった）。
  // チェックを外した回は、外したときの 💾（keptNote。同じ残りを含む）が言うので、重ねない。
  const keptNoteShown = plan !== null && plan.block === null && shownTeardown.length > 0 && !teardownOnDelete && keptNote !== ''
  // 削除を断る回（止める理由があるとき・公開の記録を読めないとき）は出さない。まだ何も消しておらず、止める文か注意が理由を言うので、残る話は要らない
  // （専有型の保存場所だけが残る回は、止める文が月額を言う。手順6が片づける保存場所に「残ります」と言うと食い違う）。
  // 保存場所が全部「消さずに残す」回（同じデータを使うフォルダがいる・確かめられない）は、plan が段を足さないので、チェックも確認も出ず、この文が「残ります」と理由を言う。
  const leftoverNote = facts && plan && plan.block === null && !facts.unreadable && facts.sharedLeftover !== null && !plan.leftover && !keptNoteShown ? unsteppedLeftoverNote(facts, teardownOnDelete && rowNotes.length > 0) : ''
  // 共用型の記録の問い合わせだけが失敗した回の弱い注意（止めない）。止める回（公開の記録を読めない・走っている操作など）は、止める文が1つだけ言う
  const unconfirmedShown = facts !== null && plan !== null && plan.block === null && facts.unconfirmed === true
  // 専有型の保存場所が全部「消さずに残す」ため、plan が止めなかった回（plan.dedicatedKept）の 💾 の1行。ほかの 💾 の行がすでに名指しした保存場所は除き、残りが無ければ出さない
  // （共用型の記録を読めた回は、leftoverNote が同じ保存場所を理由つきで言う）。判断と文は純関数。ここは、どの行が出ているかを渡すだけ。
  const stepRegion = plan !== null && plan.block === null && shownTeardown.length > 0
  const dedicatedKeptNote = facts && plan && plan.block === null ? dedicatedKeptNoteOf(plan, facts, {
    rowNotes: stepRegion && teardownOnDelete && rowNotes.length > 0,
    leftoverLine: stepRegion && teardownOnDelete && leftoverLine !== '',
    keptNote: keptNoteShown,
    leftoverNote: leftoverNote !== '',
  }) : ''
  // Vercel の案内の最後の文を言わない回（保存場所を削除する回だけ。0.6.24 A-9）
  const vercelStorageGone = facts && plan ? vercelStorageTornDown(plan, facts, teardownOnDelete, shownTeardown) : false

  return (
    <>
      {/* プロジェクト削除の確認ダイアログ（掟5: 破壊操作は必ず確認）。ゴミ箱移動なので復元可能な旨と、
          公開済みのもの・GitHubのバックアップはローカル削除の対象外である旨を明記する。 */}
      <Modal
        labelledBy="project-delete-title"
        describedBy="project-delete-note"
        backdropClassName="bg-black/30"
        panelClassName="bg-elevated border border-line rounded-xl p-4 w-[24rem] max-w-[92vw]"
        onRequestClose={() => { if (!busy) onClose() }}
      >
          <div id="project-delete-title" className="text-[13px] font-semibold text-ink mb-2">
            プロジェクトを削除しますか？
          </div>
          <div className="mb-2">
            <ConfirmTarget label="プロジェクト" name={projectNameOf(projectDir)} note={projectDir} danger />
          </div>
          <div className="text-[11px] text-ink-secondary leading-relaxed space-y-1.5">
            <p id="project-delete-note">フォルダごと<b>ゴミ箱へ移動</b>します。チャット履歴・🕘履歴も一緒に移動し、Finder のゴミ箱から戻せます。</p>

            {/* ── 公開したものの後始末（2026-08-09 Ryosuke の指摘）──────────────
                フォルダを消すと .sakura-cloud/state.json（どのレジストリを使っているかの
                唯一の記録）も一緒に消える。消えた後は Koto から後片付けできず、
                月220円が黙って続く。だから削除の前にここで止められるようにする。 */}
            {facts && plan && (shownTargets.length > 0 || unconfirmedShown || plan.block !== null || leftoverNote !== '' || dedicatedKeptNote !== '' || plan.twinned.length > 0 || shownTeardown.length > 0) && (
              <div className="rounded-lg border border-brand-red/50 bg-surface p-2.5 space-y-1.5">
                {unconfirmedShown && (
                  <p className="text-brand-yellow select-text" data-note="warn">{emphasizeNames(PUBLISH_RECORD_UNCONFIRMED_NOTE)}</p>
                )}
                {shownTargets.length > 0 && (
                  <>
                    <p className="text-ink font-medium">公開されています</p>
                    <ul className="list-disc pl-4 text-ink-secondary">
                      {shownTargets.map(t => (
                        <li key={t}>
                          {PUBLISH_TARGET_LABEL[t]}
                          <ManualTeardownNote target={t} storageTornDown={vercelStorageGone} />
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {/* 複製（同じ親フォルダの別のフォルダが、同じ公開の記録を持つ）がある公開先は、破棄しない。フォルダだけ移す（0.6.24 I-3・K1）。
                    破棄しないことを見せる（チェックの対象には出ない）。文は projectDeleteTwins.ts の twinnedNote の1つ。 */}
                {plan.twinned.map(x => (
                  <p key={x.target} className="text-ink-secondary select-text">{emphasizeNames(twinnedNote(x))}</p>
                ))}
                {plan.block !== null ? (
                  // 止める文は、ここの 1 か所だけ（T094）。専有型の資源（クラスタ・ASG・LB）や保存場所が残っている間・公開や破棄が進んでいる間は、
                  // この画面から削除できない（記録はフォルダの中にしかなく、フォルダを先に消すと月額を二度と止められなくなる）。
                  // 公開先が空でも、クラスタだけ作っていれば同じく止めるので、「公開されています」の見出しが無くてもこの赤字は単独で出る。
                  // チェックの有無に関わらず、ここで完全に止める。
                  <p className="text-brand-red font-medium select-text" data-note="warn">
                    {emphasizeNames(projectDeleteBlockNote(plan.block))}
                  </p>
                ) : shownTeardown.length > 0 && (
                  <>
                    <label className="flex items-start gap-1.5 cursor-pointer pt-0.5">
                      <input
                        type="checkbox"
                        checked={teardownOnDelete}
                        onChange={e => setTeardownOnDelete(e.target.checked)}
                        disabled={busy}
                        className="mt-0.5 accent-[rgb(var(--sakura-rgb))]"
                      />
                      <span className="text-ink font-medium">{words!.label}</span>
                    </label>
                    <p className={`pl-5 ${teardownOnDelete ? 'text-ink-muted' : 'text-brand-red'}`}>
                      {emphasizeNames(teardownOnDelete
                        ? words!.on
                        : words!.off + registryBillingNote)}
                    </p>
                    {/* W-22（案1後半）: チェックを外して破棄しないときも、保存場所が残ることをその場で伝える（下の💾行は teardownOnDelete のときだけ
                        描くため、外したときはこちらが無いと保存場所の話が画面から消えてしまう）。同じ保存場所をプレフィックス違いで2件持つと
                        bucket 名が重複するので、名前の重複を除き、2件以上あるときは「1つにつき」と明記する（remainingPlacementsNote）。 */}
                    {keptNoteShown && (
                      <p className="pl-5 text-brand-red select-text" data-note="storage">
                        {emphasizeNames(keptNote)}
                      </p>
                    )}
                    {/* ── 保存場所のデータも消える（2026-09-25 検分の指摘2・3巡目の指摘3）──────
                        破棄はバケットの中のこのプロジェクトのデータと鍵まで片づけ、ほかに使っているプロジェクトが無ければ**バケットそのものも消す**。
                        チェックひとつで一気に進む操作なので、**消えるものを名指しで見せてから押させる**（掟5・掟10）。
                        ⚠️ **公開先を決め打ちで書かない。** 判定は一元定義（teardownRemovesStorage）に通し、**新しい公開先が増えても勝手に正しくなる**形にする。
                        先に破棄する公開先（plan.teardown）だけを回し、文の組み立ては shared/teardownSupport.ts の純関数に任せ、placements（全件）で
                        組み立てる。公開先ごとに1行出すので、HANAMII と共用型が両方ある案件でも取りこぼさない。 */}
                    {teardownOnDelete && rowNotes.map(x => (
                      <p key={x.target} className="pl-5 text-brand-red select-text" data-note="storage">
                        {PUBLISH_TARGET_LABEL[x.target]}: {emphasizeNames(x.note)}
                      </p>
                    ))}
                    {/* 共用型の行は無いのに、記録の残りを破棄する段（plan.leftover）の行。公開先の名前は前に付けない。前の行（HANAMII）が名指しした保存場所は除く（0.6.24 A-4）。 */}
                    {teardownOnDelete && leftoverLine !== '' && (
                      <p className="pl-5 text-brand-red select-text" data-note="storage">
                        {emphasizeNames(leftoverLine)}
                      </p>
                    )}
                  </>
                )}
                {/* 共用型の公開先の行は無いのに、共用型の記録（保存場所・コンテナレジストリ）に消すものが残っているとき。
                    破棄はしない・止めない（利用者が決められる。フォルダはゴミ箱から戻せる）が、フォルダと一緒に記録が移り、月額が Koto から辿れなくなる。 */}
                {leftoverNote !== '' && (
                  <p className="text-brand-red select-text" data-note="storage">{emphasizeNames(leftoverNote)}</p>
                )}
                {/* 専有型の保存場所が全部「消さずに残す」回（止めずにフォルダを移す）の 💾。ほかの行が同じ保存場所を言わない回だけ出る。 */}
                {dedicatedKeptNote !== '' && (
                  <p className="text-brand-red select-text" data-note="storage">{emphasizeNames(dedicatedKeptNote)}</p>
                )}
              </div>
            )}

            <p className="text-ink-muted">GitHub に保存したコードは<b>残ります</b>。アプリのデータは GitHub に入っていません。</p>
            {busy && <ProjectDeleteProgressLine projectDir={projectDir} />}
            {run !== null && <ProjectDeleteResults run={run} showBlockNote={plan === null || plan.block === null} />}
            {crashed !== null && <p className="text-brand-red select-text" data-note="warn"><FailureLines text={crashed} /></p>}
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button
              onClick={onClose}
              disabled={busy}
              className="px-3 py-1.5 rounded-md text-[12px] text-ink-secondary hover:bg-overlay transition-colors disabled:opacity-40"
            >キャンセル</button>
            <button
              onClick={press}
              disabled={busy || plan === null || plan.block !== null}
              className="px-3 py-1.5 rounded-md text-[12px] font-semibold text-white bg-brand-red-fill hover:opacity-90 transition-opacity disabled:opacity-40"
            >{busy ? projectDeleteBusyLabel(stage, words?.running ?? '公開を停止しています…') : '🗑 ゴミ箱に移動'}</button>
          </div>
      </Modal>
      {element}
    </>
  )
}
