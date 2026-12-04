// appLog.ts — 公開したアプリの「ログ」「メトリクス」を残すかどうかの判断（純ロジック）。
//
// ── なぜ要るか（2026-08-14 Ryosuke 指摘）────────────────────────────────
// 「AppRun は単体でログを持っているのではなく、モニタリングスイートから確認する
// ように見える。ログが既定では ON になっていないので、作った時に ON にできないか」
//
// そのとおりだった。**作っただけではログが残らない。** そして今日、公開したアプリが
// 動かなかったとき、原因はログにしか無かった。非エンジニアがコントロールパネルで
// モニタリングスイートの連携を設定する、というのは現実的ではない。
//
// ── #30 でメトリクスへ拡張（2026-09-08）────────────────────────────────
// さくらの開発者から「ログとメトリクスは有効にしてて欲しい」と助言があった。
// ログと同じ AppRun 用モニタリングスイートに、メトリクス専用の publisher variant
// （`applicationmetrics`）が並んでいることを実測で確認した（掟1）。判断のロジックは
// ログとまったく同じ形なので、**種類（`TelemetryKind`）で分岐する1本にまとめる**
// （掟10・同じ形の処理を複製しない）。既存の名前（`decideLogAction` 等）は
// 呼び出し側の互換のため、`kind: 'logs'` 固定の薄い皮として残す。
//
// ── 実測で確定した値 ────────────────────────────────────────────────
//   ログ    （2026-08-14・Ryosuke の実アカウント）
//     POST /logs/routings/
//       { resource_id, publisher_code: 'apprun', variant: 'applicationlog', log_storage_id }
//   メトリクス（2026-09-08・Ryosuke の実アカウント。GET /publishers/apprun/ で確認）
//     POST /metrics/routings/
//       { resource_id, publisher_code: 'apprun', variant: 'applicationmetrics', metrics_storage_id }
//   ・resource_id      … `GET /applications/{id}` の `resource_id`（UUID とは別の数値）
//   ・{log,metrics}_storage_id … `GET /{logs,metrics}/storages/` の既定領域（例「デフォルト」）
//   ・`GET /management/provisioning/state/` は `{ logs: {...}, metrics: {...} }` と、
//     2つの種類を同じ形で並べて返す（実測）。
//   推測ではない。実際に設定済みのルーティングを読んで確かめた（掟1）。
//
// ── 費用の考え方 ──────────────────────────────────────────────────────
// 課金は**ストレージ単位**（ログ・メトリクスそれぞれで月額の基本料金・日割なし）。
// **ルーティングを足すこと自体には費用がかからない。** したがって:
//   ・ストレージが無い  → 作ると月額が発生する → **同意を取る**
//   ・ストレージが既にある → 追加費用なし → **黙って足してよい**（利用者の利益しかない）
// これはログ・メトリクスどちらでも同じ判断。

/** モニタリングスイートで扱う2つの種類。 */
export type TelemetryKind = 'logs' | 'metrics'

/**
 * kind が 'logs' | 'metrics' のどちらかであることを検証する（R・2026-09-10 レビューの修理・
 * バッチ3）。main の IPC ハンドラ（cloud:telemetryStatus / cloud:enableTelemetry）は renderer
 * から渡された kind を検証せずそのまま URL とPOST本文へ入れていた——ここが「最後の砦」として、
 * 不正な値なら fetch を一切呼ばせない（掟10と同じ形。TS の型注釈は実行時には効かない）。
 */
export function isTelemetryKind(v: unknown): v is TelemetryKind {
  return v === 'logs' || v === 'metrics'
}

/** AppRun 用の publisher（実測で確定・ログ／メトリクス共通）。 */
export const APPRUN_PUBLISHER = 'apprun'

/** 種類ごとの variant（実測で確定。`GET /publishers/apprun/` で確認）。 */
export const APPRUN_VARIANT: Record<TelemetryKind, string> = {
  logs: 'applicationlog',
  metrics: 'applicationmetrics',
}

// ── #38: AppRun 専有型（apprun-dedicated）─────────────────────────────────
// 専有型は共用型と違い、**クラスタ単位ではなくプロジェクト単位**でルーティングする
// （resource_id を送らない・実測は null。docs/apprun-dedicated-plan.md 5-12・2026-09-10）。
// publisher が別（'apprun-dedicated'）で variant も6種類（logs 3・metrics 3）に増えるが、
// 「置き場が無ければ同意を取ってから作る」という判断（decideTelemetryAction /
// decideEnableTelemetry）はまったく同じなので複製しない（掟10）。ここでは固定値だけを増やす。

/** 専有型用の publisher（実測 5-12・description「AppRun専有型」）。 */
export const DEDICATED_PUBLISHER = 'apprun-dedicated'

/**
 * 専有型の variant 一覧（6件。実測 docs/apprun-dedicated-plan.md 5-12）。
 *
 * label は 6件とも 2026-09-10 の実測（`scripts/probe-monitoring-suite.mjs` の6番目の出力 `GET /publishers/`）どおり。
 * 「コンテナーメトリクス」「ロードバランサーアクセスログ」の長音は実物の表記（docs/apprun-dedicated-plan.md 5-12）。
 */
export const DEDICATED_VARIANTS: { kind: TelemetryKind; name: string; label: string }[] = [
  { kind: 'logs', name: 'agent_logs', label: 'エージェントログ' },
  { kind: 'logs', name: 'container_logs', label: 'コンテナログ' },
  { kind: 'logs', name: 'lb_access_logs', label: 'ロードバランサーアクセスログ' },
  { kind: 'metrics', name: 'node_metrics', label: 'ノードメトリクス' },
  { kind: 'metrics', name: 'container_metrics', label: 'コンテナーメトリクス' },
  { kind: 'metrics', name: 'lb_metrics', label: 'ロードバランサーメトリクス' },
]

/** 画面文言に使う、種類ごとの言い回し。 */
const TELEMETRY_COPY: Record<TelemetryKind, { label: string; already: string; ask: string; preparing: string }> = {
  logs: {
    label: 'ログ',
    already: 'ログはすでに残るようになっています。',
    ask: 'ログを残せます。保存場所をこのアカウントに用意します（さくらのモニタリングスイートを利用）。',
    preparing: 'ログの保存場所を用意しています…',
  },
  metrics: {
    label: 'メトリクス',
    already: 'メトリクスはすでに残るようになっています。',
    ask: 'メトリクスを残せます。保存場所をこのアカウントに用意します（さくらのモニタリングスイートを利用）。',
    preparing: 'メトリクスの保存場所を用意しています…',
  },
}

/** いまのモニタリングスイートの状態（ログ・メトリクス共通の形）。 */
export type TelemetrySetup = {
  /** ユーザーの領域が用意されているか（`provisioning/state` の `<kind>.user_exist`）。 */
  storageReady: boolean
  /** 使えるストレージのID（無ければ null）。 */
  storageId: string | null
  /** このアプリの分がすでに流れているか。 */
  alreadyRouted: boolean
}

/** 公開のときに何をするか（ログ・メトリクス共通の形）。 */
export type TelemetryAction =
  /** 何もしない（既に流れている／対象外）。 */
  | { kind: 'none'; note?: string }
  /** そのまま繋ぐ（追加費用なし）。 */
  | { kind: 'route'; storageId: string }
  /** 費用が発生するので、同意を取ってから。 */
  | { kind: 'ask'; note: string }

/**
 * 残すために、公開のときに何をすべきかを決める（純関数）。ログ・メトリクス共通。
 *
 * **費用の発生する操作だけを「同意」に回す。** 追加費用のかからない接続まで
 * 尋ねると、利用者は意味の分からない確認を1つ増やされるだけになる。
 */
export function decideTelemetryAction(
  setup: TelemetrySetup,
  kind: TelemetryKind,
  opts: { consented?: boolean } = {},
): TelemetryAction {
  const copy = TELEMETRY_COPY[kind]
  if (setup.alreadyRouted) return { kind: 'none', note: copy.already }

  // 領域があるなら、繋ぐだけ。**費用は増えない**ので確認しない
  if (setup.storageReady && setup.storageId) return { kind: 'route', storageId: setup.storageId }

  // 領域が無い＝作ると月額が発生する。同意が要る
  if (!opts.consented) return { kind: 'ask', note: copy.ask }
  // 同意済みだが領域がまだ無い → 呼び出し側が用意してから繋ぐ
  return { kind: 'ask', note: copy.preparing }
}

/**
 * `cloud:enableTelemetry` が実際に何をすべきかの4状態（純関数）。
 *
 * ── なぜ足したか（#30 検分・2026-09-08）────────────────────────────────
 * 検分役が実物を読んだところ、`cloud:enableTelemetry`（IPCハンドラ）は
 * `decideTelemetryAction` を**一度も参照せず**、無条件で `initializeProvisioning`
 * （課金の始まる呼び出し）から始まっていた。画面（`TelemetryNotice.tsx`）に
 * 「置き場がある（route）」の分岐があっても無くても、同じ初期化から始まる形で、
 * **同意なしに課金される経路**になっていた。
 *
 * 直し方は「判断をここに一元化し、IPCハンドラ（`src/main/cloud/monitoring.ts` の
 * `enableTelemetry` 経由）はこの関数の結果に従うだけにする」。**`'initialize-then-route'`
 * は `opts.consented === true` のときにしか返さない**——呼び出し側（画面）が
 * 明示的に同意を渡さない限り、課金の始まる操作は実行されない。
 *
 * - `'nothing'`               … 既に繋がっている。何もしない
 * - `'route'`                 … 保存場所は既にある。**追加費用は無いので同意は不要**
 * - `'need-consent'`          … 保存場所が無い（作ると課金が始まる）。同意が無いので、
 *                                ここで止まる（初期化を呼ばせない）
 * - `'initialize-then-route'` … 保存場所が無く、**利用者が同意した**ときだけ。
 *                                このときに限り初期化してよい
 */
export type EnableTelemetryDecision =
  | { do: 'nothing' }
  | { do: 'route'; storageId: string }
  | { do: 'need-consent' }
  | { do: 'initialize-then-route' }

export function decideEnableTelemetry(
  setup: TelemetrySetup,
  opts: { consented: boolean },
): EnableTelemetryDecision {
  if (setup.alreadyRouted) return { do: 'nothing' }
  // 保存場所があるなら、繋ぐだけ。**費用は増えないので同意は要らない**
  if (setup.storageReady && setup.storageId) return { do: 'route', storageId: setup.storageId }
  // ここに来るのは「保存場所が無い（またはIDが取れない）」→ 作ると課金が始まる
  if (!opts.consented) return { do: 'need-consent' }
  return { do: 'initialize-then-route' }
}

/** `management/provisioning/state/` の応答から、指定した種類のユーザー領域があるかを読む。 */
export function parseProvisioningState(data: unknown, kind: TelemetryKind): boolean {
  const d = (data ?? {}) as Record<string, unknown>
  const section = (d[kind] ?? {}) as Record<string, unknown>
  return section.user_exist === true
}

/**
 * `{logs,metrics}/storages/` の応答から、使うストレージのIDを選ぶ。
 * 応答の形はログ・メトリクスで同じなので、種類の区別は要らない。
 */
export function pickStorageId(data: unknown): string | null {
  const d = (data ?? {}) as Record<string, unknown>
  const results = Array.isArray(d.results) ? d.results : []
  // システム領域ではなく、利用者の領域を使う
  const usable = results.filter((r: any) => r && r.is_system !== true && r.id)
  if (usable.length === 0) return null
  return String(usable[0].id)
}

/**
 * 一覧の1行が、**このアプリの**、指定した種類のルーティングか（resource_id・publisher・variant の3つが全部一致）。
 * 専有型（publisher 'apprun-dedicated'）や、別の variant（logs の一覧にある applicationmetrics など）は偽。
 * サーバの絞り込みには頼らず、手元で決める。
 */
export function isAppRouting(r: unknown, resourceId: string, kind: TelemetryKind): boolean {
  if (!resourceId || !r || typeof r !== 'object') return false
  const row = r as any
  if (row.resource_id === null || row.resource_id === undefined) return false
  if (String(row.resource_id) !== String(resourceId)) return false
  if (String(row?.publisher?.code ?? '') !== APPRUN_PUBLISHER) return false
  return String(row.variant ?? '') === APPRUN_VARIANT[kind]
}

/**
 * 一覧の応答から、このアプリの、指定した種類のルーティングの uid を集める（アプリを消すときに、残る経路を消すため）。
 * 照合は `isAppRouting`。削除は数値の id ではなく **uid（uuid）** で呼ぶ（原本 monitoring-suite-api.json v1.3.0）。
 * uid の無い行は入らない（数えるのは呼び出し側。`isAppRouting` で数えて、uid の数と比べる）。
 */
export function appRoutingUids(data: unknown, resourceId: string, kind: TelemetryKind): string[] {
  const d = (data ?? {}) as Record<string, unknown>
  const results = Array.isArray(d.results) ? d.results : []
  const uids: string[] = []
  for (const r of results as any[]) {
    if (!isAppRouting(r, resourceId, kind)) continue
    if (typeof r.uid !== 'string' || r.uid === '') continue
    uids.push(r.uid)
  }
  return uids
}

/** アプリを消したあと、ログ／メトリクスを残す設定（ルーティング）を消せなかったときの文。 */
export const TELEMETRY_ROUTINGS_LEFT = 'ログとメトリクスを残す設定を削除できませんでした。さくらのクラウドのコントロールパネル（モニタリングスイート）で削除できます。'

/**
 * `{logs,metrics}/routings/` の応答に、このアプリの、指定した種類のルーティングが既にあるか。
 *
 * **同じものを二重に作らない。** 作っても害は小さいが、一覧が汚れて
 * 「どれが効いているのか」が分からなくなる。**ログとメトリクスも取り違えない**
 * （variant で区別する）。
 */
export function hasAppRouting(data: unknown, resourceId: string, kind: TelemetryKind): boolean {
  const d = (data ?? {}) as Record<string, unknown>
  const results = Array.isArray(d.results) ? d.results : []
  return results.some((r: any) =>
    r
    && String(r.resource_id ?? '') === String(resourceId)
    && String(r?.publisher?.code ?? '') === APPRUN_PUBLISHER
    && String(r.variant ?? '') === APPRUN_VARIANT[kind],
  )
}

/**
 * 専有型（プロジェクト単位）用: `resource_id` を見ず、publisher.code と variant だけで
 * このプロジェクトの、指定した variant のルーティングが既にあるかを判定する。
 *
 * 共用型の `hasAppRouting`（resource_id が一致すること必須）とは別の関数として持つ——
 * **既存の関数の挙動は変えない**（呼び出し側を分けるだけで、判定ロジックは複製しない
 * よう、一致判定の骨組み自体は hasAppRouting と同じ形にしてある）。5-12実測: 専有型の
 * ルーティング行は `resource_id: null`（クラスタ単位ではなくプロジェクト単位のため）。
 */
export function hasProjectRouting(data: unknown, publisherCode: string, variant: string): boolean {
  const d = (data ?? {}) as Record<string, unknown>
  const results = Array.isArray(d.results) ? d.results : []
  return results.some((r: any) =>
    r
    && String(r?.publisher?.code ?? '') === publisherCode
    && String(r.variant ?? '') === variant,
  )
}

// ── F-1 B-1（2026-09-16）: 手順7「ログ・メトリクス」を1行に畳んでよいか ──────────────────
// Ryosuke さんの指摘: 手順1〜8はクラスタごとの手順だが手順7だけプロジェクト全体の設定で、番号の
// 並びに混ざると「クラスタを作るのに必要な手順」に見える。繋がったあとは✅が6行、常に出ており、
// 隣の手順6の赤い警告の重みを薄める。**すべて繋がっていて、かつ行動（ボタン）が要らないときだけ**
// 1行に畳む。1つでも未接続がある、またはボタン（route/ask）が出るときは、行動が要るので
// 畳まない（隠さない）。

/**
 * 手順7の一覧を `<details>`（閉じた状態）に畳んでよいか（純関数）。
 * `variants` が空（一覧をまだ取れていない）のときは畳まない（呼び出し側は元々この関数を
 * telemetryVariants/telemetryActions が両方揃っているときにしか呼ばない想定だが、
 * 安全側に倒す）。
 */
export function shouldCollapseTelemetrySection(
  variants: { routed: boolean }[],
  actions: { kind: TelemetryAction['kind'] }[],
): boolean {
  if (variants.length === 0) return false
  const allRouted = variants.every(v => v.routed)
  const anyActionShown = actions.some(a => a.kind !== 'none')
  return allRouted && !anyActionShown
}

// ── 後方互換の薄い皮（`kind: 'logs'` 固定）─────────────────────────────
// 既存の呼び出し側（src/main/ipc/cloud.ts の旧経路・tests）を壊さないために残す。
// 中身は上の一般化した関数を呼ぶだけで、判断を複製しない（掟10）。

/** @deprecated `APPRUN_PUBLISHER` を使う。 */
export const APPRUN_LOG_PUBLISHER = APPRUN_PUBLISHER
/** @deprecated `APPRUN_VARIANT.logs` を使う。 */
export const APPRUN_LOG_VARIANT = APPRUN_VARIANT.logs

/** @deprecated `LogSetup` は `TelemetrySetup` の別名。 */
export type LogSetup = TelemetrySetup
/** @deprecated `LogAction` は `TelemetryAction` の別名。 */
export type LogAction = TelemetryAction

/** @deprecated `decideTelemetryAction(setup, 'logs', opts)` を使う。 */
export function decideLogAction(setup: LogSetup, opts: { consented?: boolean } = {}): LogAction {
  return decideTelemetryAction(setup, 'logs', opts)
}

/** @deprecated `pickStorageId(data)` を使う（ログ専用の判断は無い）。 */
export function pickLogStorageId(data: unknown): string | null {
  return pickStorageId(data)
}

/** @deprecated `hasAppRouting(data, resourceId, 'logs')` を使う。 */
export function hasAppLogRouting(data: unknown, resourceId: string): boolean {
  return hasAppRouting(data, resourceId, 'logs')
}
