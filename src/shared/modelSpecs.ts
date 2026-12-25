// modelSpecs.ts — さくらのAI Engine のモデルの仕様の表（公式の原本の値と、Koto の判定の種）。
//
// 出典:
//   仕様  https://manual.sakura.ad.jp/cloud/ai-engine/chat-models.html
//   料金表 https://ai.sakura.ad.jp/sakura-ai/ai-engine/ の料金の表
// 単価（PRICING・usageBudget.ts）・表示名（MODELS・modelInfo.ts）・説明（MODEL_PURPOSE）は
// 今の場所のまま動かさない（scripts/lib/appConfig.mjs がソースの文字を読むため）。
// この表の id の集合は MODELS＋VISION_MODELS の id とも PRICING のキーとも同じにする
// （tests/modelSpecs.test.ts で結ぶ）。モデルを足す・外すときはこの表も直す。
//
// 引くのは id の完全一致だけ。表に無い id は「分からない」（null）で、今の学ぶ作りに任せる。
// 公式の ✓ を seed にしない（掟1）。seed は Koto が実測で確かめた値だけ。

/** 月ごとの利用枠の対象か。excluded は対象外（申請制など）。 */
export type ModelQuota = 'included' | 'excluded'
/** 公式の表のツール欄。yes=対応 / no=非対応。 */
export type ModelOfficialTools = 'yes' | 'no'
/** 公式の表の画像欄。ignored は送っても黙って捨てる。 */
export type ModelOfficialVision = 'yes' | 'no' | 'ignored'
/** 考える挙動。on=止められない / onCanOff=止められる / offCanOn=既定で考えない / none=考えない。 */
export type ModelReasoning = 'on' | 'onCanOff' | 'offCanOn' | 'none'

/** 考える量を減らす指定（reasoning_effort）の値。 */
export type LightEffort = 'none' | 'low'

/** Koto が実測で確かめた種。無い項目は種なし（未確認）。 */
export interface ModelSeed {
  tools?: boolean
  vision?: boolean
}

export interface ModelSpec {
  id: string
  quota: ModelQuota
  /** 読める長さ（トークン）。null は原本に無い。 */
  context: number | null
  /** 出力の上限。noFixed は固定の上限なしで「読める長さ−入力」まで。null は原本に無い。 */
  maxOutput: number | 'noFixed' | null
  tools: ModelOfficialTools | null
  vision: ModelOfficialVision | null
  /** 1回に付けられる画像の上限。null は上限の記載なし（または原本に無い）。 */
  maxImages: number | null
  reasoning: ModelReasoning | null
  seed: ModelSeed
  /** まとめ・あいさつで考える量を減らすときに送る値。実測で、エラーにならず・考えが減り・本文に混ざらないと
   *  確かめたモデルだけ。null は指定を付けない。 */
  lightEffort: LightEffort | null
}

/** この表を原本と突き合わせたときの、仕様ページの更新日。ページの更新日が変わったら、全文を読み直して表を確かめ、この値を直す。 */
export const MODEL_SPECS_PAGE_UPDATED = '2026-12-08'

const SPECS: readonly ModelSpec[] = [
  {
    id: 'gpt-oss-120b', quota: 'included', context: 131072, maxOutput: 32000,
    tools: 'yes', vision: 'ignored', maxImages: null, reasoning: 'on',
    // 2026-07-16 実測（probe-models.mjs）: tools=ok（Kimi K2.6 は提供終了のため外した。根拠: 公式の終了案内 2026-10-14、2026-11-11 の check-pricing で公開料金表に無いこと）
    seed: { tools: true },
    // 2026-12-24 実測: low にすると、まとめに残る決めごとが減った。付けなくても上限に足りる。
    lightEffort: null,
  },
  {
    id: 'preview/gemma-4-31B-it', quota: 'included', context: 262144, maxOutput: 32000,
    tools: 'yes', vision: 'yes', maxImages: null, reasoning: 'offCanOn',
    seed: {},
    lightEffort: null,
  },
  {
    id: 'llm-jp-3.1-8x13b-instruct4', quota: 'included', context: 4096, maxOutput: 'noFixed',
    tools: 'no', vision: 'no', maxImages: null, reasoning: 'none',
    // 2026-07-14 実測: サーバー側がツール非対応で400
    seed: { tools: false },
    lightEffort: null,
  },
  {
    id: 'preview/Phi-4-mini-instruct-cpu', quota: 'included', context: 4096, maxOutput: 'noFixed',
    tools: 'no', vision: 'no', maxImages: null, reasoning: 'none',
    // 2026-12-17 実測（probe-models.mjs）: サーバー側がツール非対応で400
    seed: { tools: false },
    lightEffort: null,
  },
  {
    id: 'preview/Qwen3-0.6B-cpu', quota: 'included', context: 40960, maxOutput: 'noFixed',
    tools: 'no', vision: 'no', maxImages: null, reasoning: 'none',
    // 2026-12-17 実測（probe-models.mjs）: サーバー側がツール非対応で400
    seed: { tools: false },
    lightEffort: null,
  },
  {
    id: 'preview/Qwen3-VL-30B-A3B-Instruct', quota: 'included', context: 262144, maxOutput: 32000,
    tools: 'no', vision: 'yes', maxImages: 3, reasoning: 'none',
    // 画像専用として提供されているモデル（名前に -VL-）
    // 2026-12-17 実測（probe-models.mjs）: サーバー側がツール非対応で400
    seed: { tools: false, vision: true },
    lightEffort: null,
  },
  {
    id: 'preview/Qwen3.6-35B-A3B', quota: 'included', context: 262144, maxOutput: 32000,
    tools: 'yes', vision: 'yes', maxImages: null, reasoning: 'onCanOff',
    seed: {},
    lightEffort: 'none',
  },
  {
    id: 'preview/Kimi-K2.7-Code', quota: 'included', context: 262144, maxOutput: 32000,
    tools: 'yes', vision: 'yes', maxImages: null, reasoning: 'on',
    // ツールの true を種にしない。種にすると、一覧に Kimi がある限り毎回 Kimi が替える先になる。
    seed: {},
    // 絶対に送らない（公式: 考えを止める指定で、考えが本文に混ざる）。
    lightEffort: null,
  },
  {
    id: 'preview/GLM-5.3-Flash', quota: 'included', context: 1048575, maxOutput: 32000,
    tools: 'yes', vision: 'yes', maxImages: null, reasoning: 'on',
    // 2026-11-20 実測: 実際に画像を送って内容を理解したことを確かめた（verify-vision.mjs の見本は
    // 半分透けた赤で「黒」と答えたが、透明を黒の背景として読んだもので、読めていた）。
    seed: { vision: true },
    // 公式の表に low は無い。2026-12-24 の実測で、あいさつ2回・まとめ1回の3回とも 200 で考えが減った。
    lightEffort: 'low',
  },
  {
    id: 'preview/DeepSeek-V4.1-Flash-1017', quota: 'included', context: 1048575, maxOutput: 32000,
    tools: 'yes', vision: 'yes', maxImages: null, reasoning: 'onCanOff',
    // 2026-11-20 実測: verify-vision.mjs で画像に答え（見本の色も合った）、実際の写真も正しく答えた。
    seed: { vision: true },
    lightEffort: 'none',
  },
  {
    // 公式の仕様の表に無い。利用枠の対象外であることだけが原本（料金表）にある。
    id: 'preview/Weblab-MedLLM-gpt-oss-120b', quota: 'excluded', context: null, maxOutput: null,
    tools: null, vision: null, maxImages: null, reasoning: null,
    seed: {},
    lightEffort: null,
  },
]

const BY_ID: ReadonlyMap<string, ModelSpec> = new Map(SPECS.map((s) => [s.id, s]))

/** 表の全 id（テスト用）。 */
export const MODEL_SPEC_IDS: readonly string[] = SPECS.map((s) => s.id)

/** id の完全一致で表の行を返す。表に無ければ null（部分一致・プロトタイプは拾わない）。 */
export function modelSpecOf(id: string): ModelSpec | null {
  return BY_ID.get(id) ?? null
}

/** 考える量を減らす指定の値。id の完全一致で引き、表に無ければ null（指定を付けない）。 */
export function lightEffortOf(id: string): LightEffort | null {
  return modelSpecOf(id)?.lightEffort ?? null
}

/**
 * ツールの崩れで替える先にしてよいか。表にあり、月ごとの利用枠の対象で、
 * 公式でツールが非対応（'no'）でないものだけ真。表に無いモデルは偽（利用枠の対象か分からない）。
 */
export function isRouteCandidate(id: string): boolean {
  const spec = modelSpecOf(id)
  return !!spec && spec.quota === 'included' && spec.tools !== 'no'
}
