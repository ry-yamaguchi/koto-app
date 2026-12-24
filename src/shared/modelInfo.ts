// modelInfo.ts — さくらのAI Engine のモデル情報のうち、window/localStorage/electron に
// 依存しない純粋な部分（renderer の usage.ts / visionSupport.ts から実体を移した）。
//
// なぜ shared にあるか（B'-3b）: 次の段で main プロセスで動くループ（chatTurn.ts）の
// ports.h を、renderer からも main からも同じ実装で組み立てられるようにするため。

/** 利用可能なモデル（UI表示用ラベル付き） */
// ============================================================================
// 【メンテナンス】さくらのAI Engine の提供モデル・単価の変化に追従すること
//   1. 差分チェック:  SAKURA_API_KEY=<キー> npm run check:models
//      → 提供モデルと下記 MODELS/VISION_MODELS/PRICING を突き合わせ、
//        新規モデル／提供終了／価格未設定 を一覧表示する（scripts/check-models.mjs）
//        modelSpecs.ts の表の id とこの3つの一致は tests/modelSpecs.test.ts が固める
//   2. 公開単価はさくらの情報で確認（APIから取れないため手動）:
//      https://ai.sakura.ad.jp/sakura-ai/ai-engine/ ／ コントロールパネルの提供モデル
//      → 料金の照合（キー不要）: npm run check:pricing（製品ページの公式料金表 × PRICING・scripts/check-pricing.mjs）
//      公式の料金表にあるが入れないと決めたモデルは scripts/lib/pricingDeclined.mjs の DECLINED に足す（毎週の照合で新顔として失敗しなくなる）
//   3. 差分を MODELS / VISION_MODELS / PRICING と、仕様の表 src/shared/modelSpecs.ts（モデルの行）に
//      反映し、DEFAULT_MODEL を「その時点でコード作成に最も適したモデル」に見直す
//   最終確認: v0.1.0（2026-06 時点の最適は旧世代のコード特化480Bモデル）
//   2026-09-04 見直し: 旧世代のコード特化モデル（480B/30B）が提供終了。check:models 実測で
//     8モデルへ世代交代（詳細は下の MODELS のコメント）。
// ============================================================================

// さくらのAI Engine のモデルID（「Qwen/」等のプレフィックスは付かない）
// 2026-09-04 世代交代: 旧世代のコード特化モデル（480B版・30B版の2件）は提供終了
// （480B は実 API で「This model is not available」を確認）。check:models 実測の
// 提供モデルへ置き換えた。tools 実測（probe-models.mjs）: Kimi-K2.7-Code / Qwen3.6-35B-A3B /
// gemma-4-31B-it は ok(tool_call)、Phi-4-mini-instruct-cpu / Qwen3-0.6B-cpu は 400（非対応）。
export const MODELS: { id: string; label: string }[] = [
  { id: 'preview/Kimi-K2.7-Code', label: 'Kimi K2.7 Code（プレビュー）' },
  { id: 'preview/Qwen3.6-35B-A3B', label: 'Qwen3.6 35B（プレビュー）' },
  { id: 'preview/gemma-4-31B-it', label: 'Gemma 4 31B（プレビュー）' },
  { id: 'gpt-oss-120b', label: 'GPT-OSS 120B' },
  { id: 'llm-jp-3.1-8x13b-instruct4', label: 'llm-jp 3.1 8x13b（日本語）' },
  { id: 'preview/Qwen3-0.6B-cpu', label: 'Qwen3 0.6B（CPU・プレビュー）' },
  { id: 'preview/Phi-4-mini-instruct-cpu', label: 'Phi-4 mini（CPU・プレビュー）' },
  // 2026-11-18 提供開始（公式料金表）。2026-11-20 作者の実測: tools ok・推論型・どちらも画像を直接読める
  // （画像の扱いは modelLearning.ts の種で決める）。Kimi-K2.6 は
  // 2026-11-20 に公式料金表へ再び載っていたが、API の提供モデル（/v1/models）に無いので登録しない。
  { id: 'preview/GLM-5.3-Flash', label: 'GLM-5.3 Flash（プレビュー）' },
  { id: 'preview/DeepSeek-V4.1-Flash-1017', label: 'DeepSeek V4.1 Flash（プレビュー）' },
  // 2026-09-24 提供開始（医療特化・東京大学 松尾・岩澤研究室。gpt-oss-120b に日本語の医学論文・
  // 診療ガイドライン等で追加学習）。ツール対応は**書かない**——お知らせに記述が無く、
  // 実際に使ったときに modelLearning.ts が学ぶ（掟1: 推測しない）。
  { id: 'preview/Weblab-MedLLM-gpt-oss-120b', label: 'Weblab-MedLLM 120B（医療・プレビュー）' },
]

/** マルチモーダル（画像入力）対応モデル（さくらのAI Engine パブリックプレビュー） */
// 2026-09-04: preview/Phi-4-multimodal-instruct は提供終了のため削除。Qwen3-VL は継続提供。
export const VISION_MODELS: { id: string; label: string }[] = [
  { id: 'preview/Qwen3-VL-30B-A3B-Instruct', label: 'Qwen3-VL 30B（画像対応・プレビュー）' },
]

/** 選択中のモデルが提供終了していて自動で切り替えたときの案内（IDE のチャットとチャットモードで共通・掟10）。 */
export function retiredModelNoticeText(retiredId: string, nextLabel: string): string {
  return `モデル「${retiredId}」は提供終了したため、「${nextLabel}」に自動で切り替えました。`
}

/**
 * 保存済みの既定モデルを、提供中の最適なモデルへ書き換えるべきか決める（IDE のチャットとチャットモードで共通）。
 * 書き換えるのは「一覧をサービスから実際に取得できた（live）」うえで、保存済みの既定がその一覧に無いときだけ。
 * 取得に失敗した／キャッシュ・予備の一覧のときは null（ユーザーが選んだ保存値は触らない）。
 */
export function retiredDefaultReplacement(
  storedDefault: string, offeredIds: string[], live: boolean, pick: (ids: string[]) => string,
): string | null {
  if (!live || offeredIds.length === 0) return null
  if (offeredIds.includes(storedDefault)) return null
  return pick(offeredIds)
}

export function modelLabel(id: string): string {
  return [...MODELS, ...VISION_MODELS].find(m => m.id === id)?.label ?? id
}

// ============================================================================
// 【UX-A・判断1】モデル選択を「目的ベース」のラベルにする（2026-09-11・利用者目線レビュー推奨(1)）。
// 技術名（preview/Kimi-K2.7-Code 等）はチャット欄ヘッダー・新規プロジェクト画面・設定の
// 3か所にそのまま並んでいたが、初めての利用者には読めない。**表示の元はここ1つ**に持ち、
// 各画面は purposeLabel() を呼ぶだけにする（複製しない・掟10）。技術名は title（ツールチップ）
// へ回す（modelLabel(id)＋id）。
// → 2026-09-15 Ryosuke さん実機判断で**表示を逆に**: 見える文字はモデル名（modelLabel）、目的の
//   説明はマウスオーバー。各画面は下の modelPickerText() を呼ぶ（purposeLabel は説明の元として残す）。
//
// 根拠: 2026-09-10 の実測と、上の MODELS/VISION_MODELS の各コメント（実測の tools/vision 対応）。
// README の (1) の「対応している機能」の表は、2026-12-17 に公式の記載と実測を並べる形にした。**表に無い新しいモデルは載せない**
// （推測で目的を付けない＝掟1の実測主義）→ purposeLabel は未知の id には技術名を返す。
// ============================================================================
export const MODEL_PURPOSE: Record<string, { purpose: string; note?: string }> = {
  'preview/Kimi-K2.7-Code': { purpose: '標準', note: 'おすすめ・コードが得意' },
  'preview/gemma-4-31B-it': { purpose: '高速・軽い', note: '相談向け' },
  'gpt-oss-120b': { purpose: '推論型' },
  'preview/Qwen3.6-35B-A3B': { purpose: '推論型', note: '長い応答は途中で切れることあり' },
  'preview/Qwen3-VL-30B-A3B-Instruct': { purpose: '画像読み取り用', note: 'ツール非対応' },
  'llm-jp-3.1-8x13b-instruct4': { purpose: '日本語特化', note: 'ツール非対応・文脈を無視することあり' },
  'preview/Qwen3-0.6B-cpu': { purpose: '小型', note: 'ツール非対応' },
  'preview/Phi-4-mini-instruct-cpu': { purpose: '小型', note: 'ツール非対応' },
  'preview/Weblab-MedLLM-gpt-oss-120b': { purpose: '医療特化', note: '利用枠の対象外' },
  // 2026-12-17 作者 問12「ア」: 画像は Kimi・Gemma 4・Qwen3.6 も読める（README の表）ので、「画像も読める」をやめて GPT-OSS・Qwen3.6 と同じ「推論型」にした
  'preview/GLM-5.3-Flash': { purpose: '推論型' },
  'preview/DeepSeek-V4.1-Flash-1017': { purpose: '推論型' },
}

/**
 * モデル選択UIに出す「目的ベース」のラベル。
 * MODEL_PURPOSE に無い id（表に無い新しいモデル）は、推測で目的を付けず技術名（modelLabel）のまま返す。
 */
export function purposeLabel(id: string): string {
  const p = MODEL_PURPOSE[id]
  if (!p) return modelLabel(id)
  return p.note ? `${p.purpose}（${p.note}）` : p.purpose
}

/**
 * 【UX-A2・2026-09-15 Ryosuke さん実機判断】モデル選択UIに出す文字（表示の元はここ1つ・掟10）。
 * v0.6.18 は目的ラベルを見せて技術名を title へ回していたが、実機で「IDE もチャットもモデル名を
 * 表示してほしい。目的の説明はマウスオーバーに」と判断が逆になった。
 *   name        … 見える文字＝モデル名。呼び出し側の一覧が持つ label（ModelOption.label）を渡せばそれ、
 *                 無ければ modelLabel（さくらの表。未知の id は id そのまま）。
 *                 **Claude 頭脳モードの一覧**（claudeMode.ts の『Claude Sonnet 5.5（バランス）』等・ライブ取得の
 *                 displayName）は さくらの表に無いので、label を渡さないと技術 id が見えてしまう
 *                 （v0.6.18 の purposeLabel→modelLabel→id から続いていた劣化。2026-09-15 検分で発覚）。
 *                 さくらの一覧（useModels）の label は modelLabel(id) そのものなので、渡しても結果は同じ。
 *                 空文字の label は無いものとして扱う（空の名前を出さない）。
 *   description … マウスオーバー（自前ツールチップ／設定は select 直下）に出す目的の説明。
 *                 MODEL_PURPOSE に無い未知の id は **空**（推測しない。name と同じ文を二重に出さない）。
 *                 label を渡しても description は id で引く（Claude の label の括弧書きを流用しない）。
 */
export function modelPickerText(id: string, label?: string): { name: string; description: string } {
  return { name: label || modelLabel(id), description: MODEL_PURPOSE[id] ? purposeLabel(id) : '' }
}

/**
 * モデル選択UIでの並び順を決める（純関数）。既定モデル（defaultId）が一覧にあれば先頭へ出し、
 * 残りは元の順序を保つ。重複は1つにまとめ、defaultId 以外の未知の id も落とさない。
 * defaultId が一覧に無ければ（例: Claudeモデル一覧に さくらの既定idを渡した場合）並びは変えない。
 */
export function orderModelsForPicker(ids: string[], defaultId: string): string[] {
  const rest: string[] = []
  const seen = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    if (id !== defaultId) rest.push(id)
  }
  return seen.has(defaultId) ? [defaultId, ...rest] : rest
}

const VISION_IDS = new Set(VISION_MODELS.map(m => m.id))

/** モデルが画像入力に対応しているか（ID命名からも推定）。
 *  名前の一覧（VISION_MODELS）と、-VL- / multimodal の命名で判定する。
 *  Kimi K2.6 は提供終了したため、判定からも外した（根拠: 公式の終了案内 2026-10-14、および 2026-11-11 の check-pricing で公開料金表に無いこと。K2.5 も提供終了済み）。
 *  これは「画像を送るときに使う画像用のモデル」を選ぶための判定。チャットのモデルが画像を直接読めるか
 *  （DeepSeek-V4.1-Flash-1017・GLM-5.3-Flash は読める＝2026-11-20 実測）は modelLearning.ts の種で持つ。
 *  ── B'-3d-1a で renderer/usage.ts からここ（shared）へ移した。main のターン実行
 *  （turnRunner.ts の vision.defaultModel）と renderer の両方が使うため。**複製しないこと**
 *  （掟10: 片方だけ直されて、ずれても誰も気づかない）。 */
export function isVisionModel(id: string): boolean {
  return VISION_IDS.has(id) || /-VL-|multimodal/i.test(id)
}

// 画像送信時に既定で使うvisionモデル（コード理解も得意な Qwen3-VL を優先）。isVisionModel と同じ理由で shared に置く。
export const DEFAULT_VISION_MODEL = 'preview/Qwen3-VL-30B-A3B-Instruct'

// IDE（コード/エージェント）は品質重視、チャット（会話/調査）は速度重視を既定にする。
// ※ バージョンアップ時は npm run check:models / probe:models で見直すこと
// 2026-09-04 見直し。旧コード特化モデルの提供終了に伴い、実測で tools ok のコード系へ
export const DEFAULT_MODEL = 'preview/Kimi-K2.7-Code'   // IDE 既定（コード最適）

/**
 * 提供中のモデル一覧から「コード作成に最適な」モデルを選ぶ。
 * 既定モデルが提供終了した場合のフォールバックに使う
 * （Kimi-K2.x-Code系 → coder系 → Qwen3系（-cpu の小型版・VL の画像用は除外） → 先頭）。
 * qwen3 の枝で -cpu/VL を除外するのは、0.6B（preview/Qwen3-0.6B-cpu）のような
 * 非力な小型モデルが既定に選ばれる事故を防ぐため。
 */
export function pickBestModel(ids: string[]): string {
  if (!ids.length) return DEFAULT_MODEL
  return (
    ids.find(id => /kimi-k2[.\d]*-code/i.test(id)) ??
    ids.find(id => /coder/i.test(id)) ??
    ids.find(id => /qwen3/i.test(id) && !/-cpu|vl/i.test(id)) ??
    ids[0]
  )
}

/**
 * system ロールの**本文がテンプレートで捨てられる**モデル（2026-09-04 Ryosuke 実測で確定）。
 *
 * 証跡（llm-jp）: (1)probe-openfile の実測で、system に4,000字を注入しても prompt_tokens が
 * user 文＋雑費ぶんしか増えない (2)「にゃテスト」= system の「語尾ににゃ」を完全無視、
 * **同じ指示を user ロールに入れると完全に従う**（対の実測）＝指示追従の弱さではなくロールの問題。
 * このままでは境界ガード（untrustedBlock）・現在日時・IDEの全指示が届かないため、
 * 送信の一元の通り道（main/sakura/engine.ts）で user への畳み込みを行う（roadmap #21）。
 */
export const SYSTEM_ROLE_UNSUPPORTED = ['llm-jp-3.1-8x13b-instruct4']

/**
 * system が捨てられるモデル向けに、先頭の system メッセージを
 * 「user（指示）→ assistant（了解）」の往復へ畳み込む（純関数・roadmap #21）。
 *
 * 対象外のモデル・先頭に system が無い場合は、渡された配列をそのまま返す（複製しない）。
 * 万一 2つ目以降に system が混ざっていた場合も、user へ変換して落とさない（防御・
 * 本来は v0.5.0 の「先頭 system へ畳み込み」で先頭1つに揃っている）。
 */
export function foldSystemForModel(
  model: string,
  messages: { role: string; content: any }[],
): { role: string; content: any }[] {
  if (!SYSTEM_ROLE_UNSUPPORTED.includes(model)) return messages
  if (!messages.some(m => m.role === 'system')) return messages
  const out: { role: string; content: any }[] = []
  let foldedFirst = false
  for (const m of messages) {
    if (m.role !== 'system') { out.push(m); continue }
    out.push({ role: 'user', content: `（Koto からの実行指示。以降のやり取り全体に必ず適用すること）\n\n${m.content}` })
    if (!foldedFirst) {
      foldedFirst = true
      out.push({ role: 'assistant', content: 'わかりました。指示に従います。' })
    }
  }
  return out
}

/** 大まかなトークン見積り（APIがusageを返さない場合のフォールバック）。 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  let tokens = 0
  for (const ch of text) tokens += ch.charCodeAt(0) > 0x7f ? 1 : 0.25
  return Math.ceil(tokens)
}

/**
 * 「このモデルは画像を受け付けない」というサーバーの返事か（純関数）。
 *
 * **見分けられないものを非対応と決めつけない。** 通信エラーや混雑（429・500）で
 * 記録してしまうと、対応しているモデルが二段構えのまま固定される。
 */
export function isImageUnsupportedError(message?: string): boolean {
  const m = String(message ?? '')
  if (/\b(429|500|502|503|504)\b|timeout|network|ECONN/i.test(m)) return false
  return /image|vision|multimodal|image_url|content type|not support.*image|画像.*(対応|使えま)/i.test(m)
}
