// pricingDeclined.mjs — 「公式の料金表にはあるが、Koto には入れない」と決めたモデルの一覧（1か所）。
// scripts/check-pricing.mjs（npm run check:pricing）が読む。これに載せると、料金が一致している間は
// 毎週の照合で「新顔」として失敗しない。
//
// 決めごと（2026-11-25）:
// - 確かめた日（checkedAt）が古くなっても知らせない。見直したいときは作者が自分で見る。
// - 載せたモデルの料金が公式で変わったとき、公式の料金表から消えたときは、これまでどおり失敗にする
//   （入れるか・一覧から外すかを決め直すため）。
// - PRICING や MODELS に同じ id があると矛盾として失敗にする（入れたなら一覧から外す）。
// - アプリの提供モデルの一覧を絞る NON_CHAT（appConfig.mjs）にはこの手のモデルを足さない
//   （Koto が出すモデルの一覧まで絞ってしまう）。
//
// 1件の形: { id, name, reason, checkedAt, price: { in, out } }
//   id        … apiIdCandidate と同じ（通常 → 表の名前そのまま、プレビュー → 'preview/'＋表の名前）
//   checkedAt … 入れないと確かめた日（YYYY-MM-DD・未来は不可）
//   price     … 公式の料金表の値。PRICING と同じ単位（円/100万トークン）

// 履歴（外したもの）:
// - preview/Kimi-K2.6 … 2026-11-25 に載せ、2026-12-03 に外した。公式の料金表（https://ai.sakura.ad.jp/sakura-ai/ai-engine/）から
//   名前ごと消えている（2026-11-30 の Check Pricing で「見当たらない」、2026-12-03 に原本のページを読んで "K2.6" が0件と確かめた）。
//   同じ Kimi の行は Kimi-K2.7-Code（PRICING に入っていて、料金も一致）。もし表に戻れば、毎週の照合が「新顔」として知らせる。
export const DECLINED = []
