// teardown/projectDeleteFacts.ts — プロジェクトの削除の材料を、ダイアログを開いたときに1回読む。
//
// 段階3A（3A-4b）。設計書: docs/teardown-unify-plan.md の 10.9.4 の(2)。判断（止めるか・先に何を破棄するか）は projectDeletePlan.ts の純関数。
// ここは読むだけ（外へ要求を出さない・何も書かない）。**投げない**: 読めなかった材料は、安全な空の値に倒す（公開の記録が読めなかったことは unreadable で返す）。
//
//   targets / unreadable … 公開先（旧い記録だけの公開先も数える。読めなかった回は、読めた分）。publishRecord.ts の読み口。
//                           unreadable は main が削除を断る原因（.sakuraide.json・state.json の読み失敗・壊れ・形違い）だけで立つ。画面は止める（plan の record-unreadable）
//   unconfirmed          … 公開の記録は読めた（unreadable でない）が、行が無い回に、共用型の記録の問い合わせが失敗した（main は断らない）。止めず、弱い注意だけを出す。
//                           unreadable と同時には立てない（止める文が出る回に、見えない弱い注意を数えない。押し直しの「増えた注意」の数えが取りこぼさないため）
//   dedicated            … 専有型の記録（apprunDedicated.state。読めなければ null）
//   placements           … 保存場所の全件（読めなければ []）
//   running              … いま main が走らせている操作（readRunningOp。聞けなければ null）。**公開の記録より先に聞く**（下の注）
//   sharedLeftover       … 共用型の行が無いのに、共用型の記録に消すものがある（10.9.18 の E）。アプリの名前（appNames。📡 の「一覧から削除」で行だけ外した回に、アプリが残っていることを言う。0.6.24 A-1）・
//                           レジストリの名前・由来・借り手と保存場所（月額を言ってよいかは由来と借り手で決まる）。残りの段を足すか（A の門）は projectDeletePlan.ts。
//                           読めなかったら null にして unconfirmed を立てる
//   sharedRegistry       … 共用型の行があるときの、共用型の記録のコンテナレジストリ（名前・由来〔owned・adopted・unknown〕・使っているほかのプロジェクト）。
//                           「公開を停止し削除する」を外したときに、月額が続くと言ってよいかの材料（判断は projectDeletePlan.ts の ownRegistryBillingNote）。
//                           記録にレジストリが無い・読めなかったら null（言わない）。行は読めているので、読めなかったことで unreadable・unconfirmed は立てない
//   twins               … 覆う複製（同じ親フォルダの別のフォルダで、自分の公開の記録をすべて持つもの）の名前を公開先ごとに（readRecordTwins〔cloud:recordTwins〕。0.6.24 I-3・R2-d）。
//                           読めなかったら null（plan は何も外さない。main の破棄の骨が改めて確かめて断る）
//   placements・sharedLeftover.placements の keep … 保存場所ごとの「消さずに残す」（同じデータを使うフォルダがいる・確かめられない。cloud:twinFacts〔読むだけ〕）。
//                           **読めた回の、残す保存場所にだけ付ける**。口が無い・投げた・ok:false・形の違う答えは、何も付けない（今までどおり。残りの段の門は足す側に倒れる）。
//                           main が実行時に最後の判断を下すので、読めないことで破棄を止めない
// 共用型の記録は、行の有無に関わらず 1 回だけ読む（readSharedTeardownRecord。新しい IPC は作らない）。
// コンテナレジストリの名前（cloud.registryName）は読まない（選ぶのは続く確認。10.9.18 の D）。
// 専有型のパネルの部品（apprunDedicatedActions.ts・AppRunDedicatedPanel.tsx ほか）は import しない（10.3.1）。

import { readPublishTargetsWithLegacyChecked } from '../publishRecord'
import { readRunningOp } from '../projectMeta'
import { readSharedTeardownRecord, sharedTeardownHasWork } from './targets/shared'
import { readRecordTwins } from './readTwins'
import { electronTeardownFactsApi, placementsWithKeep } from './facts'
import type { PlacementKeep } from '../../shared/twinFactsTypes'
import type { DedicatedResourceIds, ProjectDeleteFacts, SharedLeftover, SharedRegistry } from './projectDeletePlan'

type PlacementRef = { bucket: string; prefix: string }
const keepKey = (p: PlacementRef): string => `${p.bucket}\u0000${p.prefix}`

/**
 * 保存場所の一覧（複数でもよい）の `keep` を、`cloud:twinFacts` に**1回**聞いて、名前と prefix の組で返す。残す保存場所だけが入る。
 * 読み方・突き合わせは確認の材料と同じ `placementsWithKeep`（facts.ts）の1つ。口が無い・投げた・読めなかった回は、空の Map（何も付けない）。投げない。
 */
async function readKeeps(dir: string, lists: ReadonlyArray<ReadonlyArray<PlacementRef>>): Promise<Map<string, PlacementKeep>> {
  const kept = new Map<string, PlacementKeep>()
  const unique = new Map<string, PlacementRef>()
  for (const l of lists) for (const p of l) unique.set(keepKey(p), { bucket: p.bucket, prefix: p.prefix })
  if (unique.size === 0) return kept
  try {
    const read = await placementsWithKeep(electronTeardownFactsApi(), dir, 'sakura-apprun', [...unique.values()])
    for (const p of read) if (p.keep) kept.set(keepKey({ bucket: p.bucket, prefix: p.prefix ?? '' }), p.keep)
  } catch { /* 読めなければ keep を付けない（今までどおり） */ }
  return kept
}

/** 一覧のうち、残す保存場所に `keep` を付ける（付かないものは渡したオブジェクトのまま）。 */
function withKeeps<P extends PlacementRef>(list: readonly P[], kept: ReadonlyMap<string, PlacementKeep>): Array<P & { keep?: PlacementKeep }> {
  return list.map(p => { const keep = kept.get(keepKey(p)); return keep ? { ...p, keep } : p })
}

export async function readProjectDeleteFacts(dir: string): Promise<ProjectDeleteFacts> {
  // **走っているかを先に聞き、公開の記録は後で読む。この順序が要る**（projectMeta.ts の loadPublishSnapshot と同じ。2026-09-29）。
  // 記録を先に読むと、その直後に初回の公開が終わったとき、読んだ写しには公開先の行が無いのに、走っているかの答えは「走っていない」になり、
  // 「公開なし・走っていない」と読んでフォルダを移せてしまう（移す直前の確認は runningOp しか聞かない）。先に聞けば、終わったあとに読んだ記録には行がある。
  const running = await readRunningOp(dir)

  const read = await readPublishTargetsWithLegacyChecked(dir)
  const targets = read.targets
  const unreadable = read.unreadable
  let unconfirmed = false

  let dedicated: DedicatedResourceIds = null
  try { dedicated = (await window.electronAPI.apprunDedicated.state(dir)) ?? null } catch { /* 読めなくても削除はできる（targets 側の判断は残る） */ }

  let placements: ProjectDeleteFacts['placements'] = []
  let placementsRead = false
  try {
    const r = await window.electronAPI.storage.placement(dir)
    if (r.ok) {
      const all = r.placements ?? (r.placement ? [r.placement] : [])
      placements = all.map(p => ({ bucket: p.bucket, prefix: p.prefix, shared: p.shared }))
      placementsRead = true
    }
  } catch { /* 読めなくても削除はできる（消えるものが増えるわけではない） */ }

  let sharedLeftover: SharedLeftover | null = null
  let sharedRegistry: SharedRegistry | null = null
  const hasSharedRow = targets.includes('sakura-apprun')
  try {
    const rec = await readSharedTeardownRecord(dir)
    if (hasSharedRow) {
      if (rec.registryName) sharedRegistry = { registryName: rec.registryName, origin: rec.registryOrigin, users: rec.registryUsers }
    } else if (sharedTeardownHasWork(rec)) {
      sharedLeftover = { appNames: rec.appNames, registryName: rec.registryName, registryOrigin: rec.registryOrigin, registryUsers: rec.registryUsers, placements: rec.placements }
    }
  } catch {
    // 行が無い回: 共用型の記録が読めなかった。消すものがあるか分からないので、確かめられなかったことの弱い注意を出す（止めない。main はこの回を断らない）。
    // ただし公開の記録が読めない回（unreadable）は、止める文が理由を言うので立てない。
    // 行がある回: 行は読めているので注意は出さない。レジストリのことは分からないまま（sharedRegistry は null）で、月額は言わない。
    if (!hasSharedRow && !unreadable) unconfirmed = true
  }

  // 複製（同じ公開の記録を持つ別のフォルダ）。読めなければ null（外さない側。読む関数は投げない）
  const twins = await readRecordTwins(dir)

  // 保存場所ごとの「消さずに残す」。保存場所が無い回は聞かない。読めなければ何も付けない
  const kept = await readKeeps(dir, [placements, sharedLeftover?.placements ?? []])
  if (kept.size > 0) {
    placements = withKeeps(placements, kept)
    if (sharedLeftover) sharedLeftover = { ...sharedLeftover, placements: withKeeps(sharedLeftover.placements, kept) }
  }

  return { targets, unreadable, unconfirmed, dedicated, placements, placementsRead, running, sharedLeftover, sharedRegistry, twins }
}
