// 使い方ガイド（docs/usage-guide.html）が言う事実の固定（2026-12-02 の3回目の書き直しに合わせて、言い回しではなく「言葉の組」で見る形にした。同じ日の仕上げで、src と合わせて事実を直した）。
//
// ガイドは、利用者が作業しながら読む文書。形は「操作（番号つき）→ 結果」で、1項目2文まで。ここが見るのは、短くしても落としてはいけない事実だけ:
// 費用（金額）・消えるもの／残るもの・元に戻せないこと・外へ送るもの・守り・使うのに必要なもの・操作の場所・免責・未確認のこと。
// 1つの事実は、同じ節の同じ項目（箇条書きの1項目・段落・表の1行）に、その言葉がそろっていることで見る。文の言い回しは固定しない。
// 失敗の場合分け・判断の仕組み・待ち時間・画面の文の引用は、ガイドに書かない（作者 2026-12-01「説明しすぎ」）。README が言う事実は tests/readmeFacts.test.ts。
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { REGISTRY_MONTHLY_YEN, BUCKET_MONTHLY_YEN, REGISTRY_EXTRA_GIB_YEN, REGISTRY_INCLUDED_STORAGE_GIB } from '../src/shared/cloudCost'
import { DEFAULT_KEEP } from '../src/shared/imageRetention'
import { MAX_SNAPSHOTS } from '../src/main/backup/plan'
import { scaleLabel } from '../src/shared/scaleDecision'
import { GREET_ON_OPEN_LABEL } from '../src/renderer/greetSetting'
import { TARGET_CHECK_BUTTON_LABEL } from '../src/renderer/targetCheck'
import { OSV_BUTTON_LABEL, OSV_CONFIRM_OK, OSV_CONFIRM_CANCEL, OSV_SETTINGS_TITLE, OSV_SETTINGS_REVOKE } from '../src/renderer/osvCheckWords'

const ROOT = path.join(__dirname, '..')
const GUIDE = fs.readFileSync(path.join(ROOT, 'docs/usage-guide.html'), 'utf-8')
const README = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf-8')

const untag = (html: string): string =>
  html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
/** 見える文字の数（空白は数えない）。 */
const count = (html: string): number => [...untag(html).replace(/\s+/g, '')].length

const body = GUIDE.slice(GUIDE.indexOf('<body'))
const head = body.slice(0, body.indexOf('<section id='))
const sections = new Map<string, string>([...body.matchAll(/<section id="([^"]+)">([\s\S]*?)<\/section>/g)].map(m => [m[1], m[2]]))

/** 節（`publish`）か、節の中の h3 の小見出し（`publish/公開をやめる`）。節だけを指したときは、h3 より前だけ。 */
const part = (key: string): string => {
  const [id, sub] = key.split('/')
  const html = sections.get(id)
  expect(html, `節 ${id} が無い`).toBeDefined()
  const parts = html!.split(/(?=<h3>)/)
  if (sub === undefined) return parts[0]
  const hit = parts.filter(p => p.startsWith(`<h3>${sub}`))
  expect(hit.length, `節 ${id} に、小見出し「${sub}」が1つだけ無い`).toBe(1)
  return hit[0]
}
/** 項目（箇条書きの1項目・段落・囲み・表の1行）の文章。 */
const unitsOf = (html: string): string[] =>
  [...html.matchAll(/<(p|li|tr)\b[^>]*>([\s\S]*?)<\/\1>|<div class="(?:tip|warn)"[^>]*>([\s\S]*?)<\/div>/g)].map(m => untag(m[2] ?? m[3]).replace(/\s+/g, ' ').trim())
/** 文の数を見る単位（表はセルごと）。 */
const cellsOf = (html: string): string[] =>
  [...html.matchAll(/<(p|li|td|th)\b[^>]*>([\s\S]*?)<\/\1>|<div class="(?:tip|warn)"[^>]*>([\s\S]*?)<\/div>/g)].map(m => untag(m[2] ?? m[3]).replace(/\s+/g, ' ').trim())

const SHARED = 'publish/さくらのAppRun 共用型</h3>'
const COMMON = 'publish/さくらのAppRun 共用型・専有型の共通事項'
const LIST = 'publish/📡 公開したもの一覧'
const COST = 'publish/💰 費用と上限'
const TEARDOWN = 'publish/公開をやめる（🗑 破棄・🗑 削除）'
const PROJECT_DELETE = 'publish/プロジェクトを削除する'
const VERCEL = 'publish/HANAMII・Vercel'
const DNS = 'apprun-dedicated/手順8のあとの設定（DNS と https）'
const INSTALL = 'about/インストールと更新'
const SENDS = 'about/おもな送信先'
const UNVERIFIED = 'trouble/未検証の項目'

type Fact = { what: string; in: string; words: string[] }

/** 公開・破棄の「残す事実」（番号は書き直しの指示の一覧と同じ）。 */
const PUBLISH_FACTS: Fact[] = [
  { what: '1 共用型の費用', in: 'publish', words: ['さくらのAppRun 共用型', '実行した分の課金', 'コンテナレジストリ', `月額${REGISTRY_MONTHLY_YEN}円（税込）`, `${REGISTRY_INCLUDED_STORAGE_GIB}GiBまで含み`, `1GiBごとに月${REGISTRY_EXTRA_GIB_YEN}円`] },
  { what: '1 共用型のレジストリの月額が始まる操作', in: SHARED, words: ['6 公開・破棄', '「🛠 レジストリを自動作成」', 'コンテナレジストリ', `月額${REGISTRY_MONTHLY_YEN}円（税込）`, '始まります', '「公開する」を押すと、公開URL'] },
  { what: '1 データの保存の費用', in: 'publish', words: ['データの保存', 'オブジェクトストレージ', '保存場所1つにつき', `月額${BUCKET_MONTHLY_YEN}円（税込）`] },
  { what: '1 専有型の費用', in: 'publish', words: ['さくらのAppRun 専有型', '月2万円〜の常時課金', '動いていなくても請求', '削除するまで続きます'] },
  { what: '1 専有型にもレジストリの月額がかかる', in: 'publish', words: ['さくらのAppRun 専有型', `コンテナレジストリの月額${REGISTRY_MONTHLY_YEN}円（税込）もかかります`] },
  { what: '1 専有型のレジストリは共用型タブで作る', in: 'apprun-dedicated', words: ['8 アプリを公開する', 'コンテナレジストリが無いときは、「共用型」タブの手順6で作成します'] },
  { what: '1 専有型の費用（作成の直前）', in: 'apprun-dedicated', words: ['5 クラスタを作る', '月2万円〜の常時課金', '動いていなくても請求', '削除するまで続きます'] },
  { what: '1 専有型の費用が発生する操作', in: 'apprun-dedicated', words: ['「クラスタを作成する」', '費用が発生します'] },
  { what: '1 レンタルサーバの費用', in: 'publish', words: ['さくらのレンタルサーバ', '契約済みのサーバーの料金'] },
  { what: '1 HANAMII の費用', in: 'publish', words: ['HANAMII', '公式サイトで確認'] },
  { what: '1 Vercel の費用', in: 'publish', words: ['Vercel', '公式サイトで確認'] },
  { what: '1 保存場所の用意（操作と費用への同意）', in: 'publish', words: ['保存場所の用意', 'データを保存するアプリでは', '「保存場所を用意する…」', '費用に同意して作成'] },
  { what: '2 アプリの削除だけでは月額は止まらない（公開先を問わない）', in: 'publish', words: ['公開先の管理画面でアプリを削除しただけでは', 'コンテナレジストリ', '保存場所', '止まりません'] },
  { what: '3 Vercel のデータの場所・常駐サーバー', in: VERCEL, words: ['Vercel', '国外', '国内', 'さくらのオブジェクトストレージ', '常駐サーバーは動きません'] },
  { what: '3 Vercel のトークンの範囲', in: VERCEL, words: ['Vercel のトークンの範囲', '「Full Account」', '「チーム」'] },
  { what: '4 公開URL（共用型の話。再公開では変わらない）', in: SHARED, words: ['公開URL', '再公開では変わりません', '破棄すると使えなくなり', '元に戻せず', '別の URL'] },
  { what: '5 コンテナ内のデータ', in: COMMON, words: ['コンテナ内に書いたデータ', '再公開', '自動の入れ替え', '消えます'] },
  { what: '5 台数2以上', in: COMMON, words: ['コンテナを2台以上', 'コンテナごとに別のデータ'] },
  { what: '5 残すデータの置き場所', in: 'publish', words: ['残すデータ', 'オブジェクトストレージ', 'データベース'] },
  { what: '5 HANAMII もコンテナ内のデータは残らない', in: VERCEL, words: ['HANAMII', 'コンテナ内に書いたデータは残らない', 'アプリもデータも国内'] },
  { what: '5 プログラムのファイル', in: COMMON, words: ['標準のビルド方式', '公開したアプリから書き換えられないように'] },
  { what: '6 最小スケール', in: SHARED, words: ['最小スケール', 'コンテナの最小の台数', `「${scaleLabel(0)}」`, '費用を抑えられ', `「${scaleLabel(1)}」`, '待機中も料金がかかります'] },
  { what: '6 期限', in: SHARED, words: ['期限', '破棄をすすめる', '自動では削除しません'] },
  { what: '6 限定公開', in: SHARED, words: ['7 限定公開（アクセス制限）', 'IP アドレス'] },
  { what: '7 ログ・メトリクス（接続したときに保存する）', in: SHARED, words: ['8 ログ・メトリクス', '接続すると', 'さくらのモニタリングスイート', '保存先を作成するときだけ', '費用', '同意'] },
  { what: '7 専有型のログ・メトリクス', in: 'apprun-dedicated', words: ['7 ログ・メトリクス', '共用型の手順8と同じ', 'プロジェクト全体'] },
  { what: '8 ロールバック', in: SHARED, words: ['9 ⏪ 公開したものを前のバージョンに戻す', '公開中のアプリを前のバージョンに戻します', '公開し直すと最新に戻ります'] },
  { what: '9 古いイメージ', in: SHARED, words: ['🧹 古いイメージを削除する', '公開中のもの', `直近${DEFAULT_KEEP}件`, '自動では削除しません'] },
  { what: '10 ビルド方式', in: SHARED, words: ['手順6', '標準（Docker不要）', 'エキスパート（自分のDockerfile・Docker使用）', 'Docker が必要'] },
  { what: '11 ホスト名（独自ドメイン）', in: 'apprun-dedicated', words: ['独自ドメイン', 'ホスト名が必要'] },
  { what: '11 サービスプリンシパル', in: 'apprun-dedicated', words: ['サービスプリンシパル', 'コントロールパネルで作成', 'ロールを付け', '使い回せます', '別のアカウント', '別のプロジェクト', '使えません'] },
  { what: '11 DNS', in: DNS, words: ['A レコード', 'ロードバランサの IP', '「🔄 IP を再取得」'] },
  { what: '11 IP を直接開くと 404', in: DNS, words: ['IP を直接開くと 404'] },
  { what: '11 https の証明書', in: DNS, words: ["Let's Encrypt", 'メールアドレス', '手順8'] },
  { what: '11 https の確認', in: DNS, words: ['「🔎 公開先と https を確かめる」', '証明書', 'アプリの応答'] },
  { what: '11 公開の実行', in: COMMON, words: ['公開の実行', '画面を閉じても進みます', 'Koto を終了すると停止します'] },
  { what: '11 手順6で削除', in: 'apprun-dedicated', words: ['「すべて削除する」', '📡 公開したもの一覧の 🗑 削除'] },
  { what: '12 公開後の確認（共用型は応答を見ない）', in: COMMON, words: ['静的サイト（標準のビルド方式）', '公開した内容が配信されているか', '専有型では応答の有無', '共用型ではさくら側の起動の状態'] },
  { what: '13 一覧は公開の記録', in: LIST, words: ['メニュー「表示」→「公開したもの一覧…」', 'この Mac の Koto の公開の記録'] },
  { what: '13 一覧に出ないもの・公開中かの確認', in: LIST, words: ['別の PC や管理画面から公開したものは出ません', '各サービスの管理画面で確認'] },
  { what: '14 🗑 の対象', in: TEARDOWN, words: ['AppRun（共用型・専有型）と HANAMII', '破棄できます'] },
  { what: '14 🗑 のボタンの名前', in: TEARDOWN, words: ['「🗑 破棄する（削除）」', '「🗑 この公開を破棄する」', '「すべて削除する」', '「🗑 破棄」', '「🗑 削除」'] },
  { what: '14 Vercel とレンタルサーバは、各サービスで削除', in: TEARDOWN, words: ['Vercel・レンタルサーバ', '各サービスで削除', 'アクセスキー', 'koto-<プロジェクト名>_vercel', 'コントロールパネルで削除'] },
  { what: '15 アプリ・専有型の構成要素', in: TEARDOWN, words: ['アプリ', 'ロードバランサ', 'オートスケーリンググループ', 'クラスタ', '削除します'] },
  { what: '15 データ・アクセスキー', in: TEARDOWN, words: ['このプロジェクトのデータ', 'アプリ用のアクセスキー', '削除します'] },
  { what: '15 保存場所そのもの', in: TEARDOWN, words: ['保存場所', 'ほかに使うプロジェクトも、ほかのファイルも無いときだけ', '月額が止まります', `残ったときは、月額${BUCKET_MONTHLY_YEN}円（税込）が続きます`] },
  { what: '15 ほかのプロジェクトのデータ', in: TEARDOWN, words: ['ほかのプロジェクトのデータ', '自分で置いたファイル', '残ります'] },
  { what: '15 コンテナレジストリ（共用型）', in: TEARDOWN, words: ['コンテナレジストリ（共用型）', 'チェックしたときだけ', `月額${REGISTRY_MONTHLY_YEN}円（税込）が続きます`] },
  { what: '15 コンテナレジストリ（専有型の削除では残る）', in: TEARDOWN, words: ['コンテナレジストリ（専有型）', '残り', `月額${REGISTRY_MONTHLY_YEN}円（税込）が続きます`] },
  { what: '15 チェックの操作は共用型だけ', in: TEARDOWN, words: ['共用型でコンテナレジストリも削除するとき', 'チェックをオン'] },
  { what: '15 使われているコンテナレジストリを消すと動かなくなる', in: TEARDOWN, words: ['コンテナレジストリのチェック', 'ほかのアプリが使っているもの', '動かなくなります'] },
  { what: '15 コンテナレジストリの既定', in: TEARDOWN, words: ['既定でオン', 'Koto がこのプロジェクトのために作り', '同じ親フォルダのほかのプロジェクトが使っていないもの'] },
  { what: '15 A レコード', in: TEARDOWN, words: ['DNS の A レコード', '残ります', 'DNS の管理画面で削除'] },
  { what: '16 消す保存場所', in: TEARDOWN, words: ['削除する保存場所', '確認の画面に名前を出したものだけ'] },
  { what: '16 破棄は元に戻せない', in: TEARDOWN, words: ['破棄できます', '元に戻せません'] },
  { what: '17 複製したフォルダ', in: TEARDOWN, words: ['同じ公開の記録を持つフォルダ', '破棄しません', '要らないほうのフォルダを削除すると、残ったほうから破棄できます'] },
  { what: '17 保存場所の共有', in: TEARDOWN, words: ['同じ保存場所を使うフォルダ', 'データ・保存場所・アクセスキーを削除せずに残します'] },
  { what: '17 複製の判定の範囲', in: TEARDOWN, words: ['同じ親フォルダの中だけ', '別の Mac の複製は分かりません'] },
  { what: '17 プロジェクトの削除と複製', in: PROJECT_DELETE, words: ['同じ公開の記録を持つフォルダがある公開先', '破棄せずにフォルダだけを移します'] },
  { what: '18 途中で止まった破棄', in: TEARDOWN, words: ['再度 🗑', '残りだけを削除', '月額が続くもの', '結果に表示'] },
  { what: '19 HANAMII の削除', in: TEARDOWN, words: ['HANAMII の削除', '最長約5分', '次の起動時に自動で続けます'] },
  { what: '20 一覧から削除（公開されたものと月額は残る）', in: LIST, words: ['一覧から削除', '行の記録だけを消去', '公開されたものは残ります', '月額がかかるものは続きます', 'AppRun は「💰 費用と上限」の「↻ 調べる」', '各サービスの管理画面で確認'] },
  { what: '21 フォルダはゴミ箱へ', in: PROJECT_DELETE, words: ['「🗑 ゴミ箱に移動」', 'フォルダをゴミ箱へ移します'] },
  { what: '21 公開を停止し削除する', in: PROJECT_DELETE, words: ['公開を停止し削除する', '既定でオン', '失敗したときはフォルダを移しません'] },
  { what: '21 オフにしたとき', in: PROJECT_DELETE, words: ['公開を停止し削除する', 'オフ', '公開されたものは残り', '破棄できなくなります'] },
  { what: '22 削除できないとき', in: PROJECT_DELETE, words: ['公開の記録を読めない', '公開や破棄が進んでいる', '専有型のリソースが残っている', '先に 🗑 削除'] },
  { what: '22 共用型の記録を確認できないとき', in: PROJECT_DELETE, words: ['共用型の記録を確認できないとき', '削除できます', '月額が続くことがあります'] },
  { what: '23 費用と上限の場所（AI の月間上限は設定にある）', in: COST, words: ['メニュー「表示」→「費用と上限…」', 'AI の月間上限は、設定'] },
  { what: '23 費用と上限（調べるのは4種・月額を出すのは2種）', in: COST, words: ['「↻ 調べる」を押したときだけ', 'さくらのクラウド', 'AppRun のアプリ・コンテナレジストリ・保存場所・専有型のクラスタ', 'コンテナレジストリと保存場所の月額'] },
  { what: '23 記録されていないもの', in: COST, words: ['この Mac の Koto に記録されていないものも表示します'] },
  { what: '1 レンタルサーバは、キーではなくアカウント名とホスト名を入力する', in: 'publish', words: ['公開先のキーを登録します', 'レンタルサーバでは、アカウント名とホスト名を入力します'] },
  { what: '14 Vercel の保存場所は残り、月額が続く（削除前にほかのプロジェクトの利用を確認）', in: TEARDOWN, words: ['Vercel の保存場所', '破棄の対象外', '月額495円（税込）', 'ほかのプロジェクトが使っていないか確認', 'そのデータも消えます'] },
  { what: '17 ほかの公開先が同じ保存場所を使うと、そのアプリのデータも消える', in: TEARDOWN, words: ['ほかの公開先', '同じ保存場所', 'そのアプリのデータも消えます'] },
  { what: '1 レジストリの自動作成は、表示されたときだけ（新しく作ると月額）', in: SHARED, words: ['「🛠 レジストリを自動作成」が表示されたら押します', '新しく作成すると', '月額220円（税込）'] },
  { what: '11 手順の表示条件（共用型の7〜9は公開後・専有型の8は手順5のあと）', in: SHARED, words: ['手順7〜9は、公開したあとに表示されます'] },
  { what: '11 専有型の手順8の表示条件', in: 'apprun-dedicated', words: ['手順8は、手順5が終わると表示されます'] },
]

/** 公開・破棄のほかの節（お金・外へ送るもの・消えるもの・守り・要るもの・環境・操作の場所）。 */
const OTHER_FACTS: Fact[] = [
  { what: '使える環境', in: INSTALL, words: ['Apple シリコン', 'macOS 13 以上', 'Intel の Mac では動きません'] },
  { what: 'インストール', in: INSTALL, words: ['最新版のダウンロードページ', '「Applications」フォルダ'] },
  { what: '更新', in: INSTALL, words: ['更新', '起動時', '自動でダウンロード', '次に起動したときに切り替わります', '【いますぐ再起動して更新する】'] },
  { what: '2つのモード', in: 'about', words: ['画面上部の「IDE」「チャット」'] },
  { what: 'APIキーの登録の場所', in: 'setup', words: ['メニュー「Koto」→「認証情報（APIキー）…」', '⇧ ⌘ ,'] },
  { what: 'キーの保存', in: 'setup', words: ['キーチェーン', '暗号化'] },
  { what: '接続テスト', in: 'setup', words: ['🔌 接続テスト', '押したときだけ'] },
  { what: 'Brave の接続テストはクレジットを使う', in: 'make', words: ['Brave の 🔌 接続テスト', '検索を1回', 'Brave のクレジット'] },
  { what: '送信先: AI Engine', in: SENDS, words: ['さくらのAI Engine', 'ファイルの内容と指示', '添付した画像', '読んだページ・Web検索の結果', 'コマンドの出力', '資料と検索語', '🗂 まとめ'] },
  { what: '送信先: Anthropic', in: SENDS, words: ['Anthropic（米国）', 'コードと指示', '添付した画像', '読んだページの内容', '資料の抜粋（「📚 資料を使う」のプロジェクトだけ）'] },
  { what: '送信先: Tavily・Brave', in: SENDS, words: ['Tavily・Brave', '質問から作った検索語'] },
  { what: '送信先: OSV.dev', in: SENDS, words: ['OSV.dev', 'ライブラリの名前とバージョン'] },
  { what: '送信先: 公開先・GitHub', in: SENDS, words: ['公開先・GitHub', '公開・保存するファイル', '環境変数'] },
  { what: '送信先: 参照した URL のサイト', in: SENDS, words: ['参照した URL のサイト', 'IP アドレス', 'URL参照', '資料の更新の確認', 'Webから資料を作る', '資料パックの取り込み'] },
  { what: '送信先: api.ipify.org', in: SENDS, words: ['api.ipify.org', 'IP アドレス', '「📍 今アクセスしている場所のIPを追加」'] },
  { what: '送信先: GitHub（更新）', in: SENDS, words: ['GitHub（更新の配布元）', 'IP アドレス', '更新の確認'] },
  { what: '新規プロジェクトの場所', in: 'new', words: ['「新規プロジェクト（AI）」', '「新しく作る」'] },
  { what: '作業するAI とモデルの選択', in: 'new', words: ['作業するAI', 'モデルを選びます'] },
  { what: 'モデルはプロジェクトごと', in: 'claude', words: ['モデルの保存', 'プロジェクトごとに保存'] },
  { what: 'プロジェクト名は変えられない', in: 'new', words: ['プロジェクト名', '後から変更できません'] },
  { what: 'APIキーが無いとき', in: 'new', words: ['APIキーが無いとき', 'AI へ依頼せず', '最小限のファイルだけ'] },
  { what: 'インポートの場所', in: 'import', words: ['「公開先からインポート」'] },
  { what: 'インポートは公開先を変えない', in: 'import', words: ['「インポート」', 'インポートの時点では、公開先のものは変更も削除もされません'] },
  { what: 'インポート: 更新', in: 'import', words: ['いまの公開を更新していく', '上書きされます', '公開中のアプリが更新', 'URL は変わりません'] },
  { what: 'インポート: 別物', in: 'import', words: ['別物として公開する', 'もとは残ります', 'コンテナレジストリが1つ増え', `月額${REGISTRY_MONTHLY_YEN}円（税込）`] },
  { what: 'インポート: まだ決めていない', in: 'import', words: ['まだ決めていない', '「別物として公開する」と同じ'] },
  { what: 'インポートとシークレット（消えるのは AppRun だけ）', in: 'import', words: ['シークレット環境変数', '取り込めません', 'さくらのAppRun で「いまの公開を更新していく」', '消える', '残すときは「別物として公開する」'] },
  { what: 'さくら以外のレジストリのときは1つ増える', in: 'import', words: ['もとがさくら以外のレジストリのとき', 'コンテナレジストリが1つ増え', '月額220円（税込）'] },
  { what: '残ったもとのアプリ', in: 'import', words: ['「別物として公開する」を選んだとき', 'コントロールパネルでもとのアプリと、ほかに使っていないコンテナレジストリを削除してください'] },
  { what: '引き継いだコンテナレジストリ', in: 'import', words: ['「いまの公開を更新していく」を選んだとき', '引き継いだコンテナレジストリ', '既定でオフ', `月額${REGISTRY_MONTHLY_YEN}円（税込）が続きます`] },
  { what: 'GitHub 連携はインポートできない', in: 'import', words: ['GitHub と連携', 'インポートできません'] },
  { what: 'おまかせでも確認するもの', in: 'make', words: ['🪄 おまかせ', '危険なコマンド（Claude では実行しません）', 'インストール', '外部との通信', 'コードの直接実行', '作業フォルダの外への移動', 'プロジェクトの外へ書き込むコマンド', '確認します', 'システムの設定の変更'] },
  { what: '毎回確認', in: 'make', words: ['✋ 毎回確認', 'ファイルの変更', 'コマンドの実行', '確認します'] },
  { what: '画像の保存', in: 'make', words: ['画像の添付', '「画像を使う」を選んだ画像だけ', 'プロジェクトに保存'] },
  { what: 'Web検索の送り先', in: 'make', words: ['Tavily か Brave のAPIキー', '質問から作った検索語が、Tavily または Brave に送られます'] },
  { what: '資料の保存先', in: 'make', words: ['登録した資料はさくらのAI Engine（さくらインターネットのサーバー）に保存されます'] },
  { what: '資料は抜粋だけを送る', in: 'make', words: ['📚 資料を使う／使わない', '抜粋だけを AI へ送ります'] },
  { what: '試すは公開しない', in: 'run', words: ['この Mac で実行', 'インターネットには公開されません'] },
  { what: 'サーバーの停止', in: 'run', words: ['「⏹ サーバー停止」'] },
  { what: '試すに要るもの', in: 'run', words: ['PHP・Node.js・Python', 'この Mac にインストールされているもの'] },
  { what: '試すに要るものが無いとき', in: 'run', words: ['インストールされていないとき', 'Homebrew', '案内'] },
  { what: '初めての公開の準備', in: 'publish', words: ['レンタルサーバと Vercel', '「🔰 初めて公開する方へ」'] },
  { what: '公開先の変更', in: 'publish', words: ['「公開先 ▾」', `「${TARGET_CHECK_BUTTON_LABEL}」を押すと`, 'AI の利用料金がかかります'] },
  { what: 'VPS は接続の確認まで', in: 'trouble', words: ['さくらのVPS・さくらのクラウド', '対応していません', '接続の確認だけ'] },
  { what: '🛡 は押したときだけ', in: 'seccheck', words: ['ボタンを押したときだけ', '公開時に自動では実行しません'] },
  { what: 'Koto の点検の操作', in: 'seccheck', words: ['【ファイルを点検する】'] },
  { what: 'Koto の点検は送らない', in: 'seccheck', words: ['Koto の点検', '送信しません', 'AI も使いません'] },
  { what: 'AI の確認の操作', in: 'seccheck', words: ['【AIに確認してもらう】', '【⏹ 中止する】'] },
  { what: 'AI の確認は送る・かかる', in: 'seccheck', words: ['AI の確認', 'さくらのAI Engine へ送り', 'AI の利用料金がかかります', '名前だけ', '完全ではありません', 'SQL インジェクション', '.svg を除く'] },
  { what: 'OSV.dev の操作', in: 'seccheck', words: [`【${OSV_BUTTON_LABEL}】`, '初回', `【${OSV_CONFIRM_OK}】`, `【${OSV_CONFIRM_CANCEL}】`] },
  { what: 'OSV.dev へ送るもの', in: 'seccheck', words: ['ライブラリの名前とバージョンが、脆弱性データベース OSV.dev に送られます', '送信元の IP アドレスは OSV.dev に伝わります'] },
  { what: 'OSV.dev の同意と取り消し', in: 'seccheck', words: ['OSV.dev への通信', '初回の確認で同意したときだけ', `「${OSV_SETTINGS_TITLE}」`, `【${OSV_SETTINGS_REVOKE}】`] },
  { what: 'OSV.dev へ送らないもの・非公開のライブラリ', in: 'seccheck', words: ['ソースコード・ファイルの中身・プロジェクト名は送りません', '非公開のライブラリも、名前とバージョンが送られます'] },
  { what: 'ライブラリの対象外', in: 'seccheck', words: ['npm 以外', 'CDN', 'package-lock.json が無い', '調べません'] },
  { what: '修正は自動でしない', in: 'seccheck', words: ['【🛠 AIに修正させる】', 'AI の利用料金がかかります', '自動では修正しません'] },
  { what: '点検の範囲（app/ は調べない）', in: 'seccheck', words: ['点検の範囲', '公開されるフォルダ', 'app/ は調べません'] },
  { what: '点検の対象外（素材・ロックファイル・ビルド設定・見本）', in: 'seccheck', words: ['点検の対象外', '素材', 'ロックファイル', 'ビルド設定', '見本の名前のファイル', '調べません', '文字として読めないファイル', '.zip'] },
  { what: '点検できなかったファイル', in: 'seccheck', words: ['点検できなかったファイル', '名前', '問題なしとは扱いません'] },
  { what: 'AI が書いたファイルの点検の範囲', in: 'seccheck', words: ['AI が書いたファイルの点検', 'チャットで知らせます', 'コマンドで書いたファイルは対象外'] },
  { what: 'GitHub へ保存する前の点検', in: 'seccheck', words: ['🛡 保存するファイルの点検', 'AI は使わず', '警告が出ても保存できます'] },
  { what: '調べている項目の一覧', in: 'seccheck', words: ['調べている項目の一覧', 'セキュリティチェックが調べていること'] },
  { what: '安全とは限らない', in: 'seccheck', words: ['見つからなくても、安全とは限りません'] },
  { what: 'public フォルダ', in: 'files', words: ['公開するファイル', 'public'] },
  { what: 'AI とターミナルの作業場所', in: 'files', words: ['作業フォルダ', 'AI とターミナル', 'public フォルダ'] },
  { what: '公開しないものへ移す', in: 'files', words: ['「📦 公開しないものへ移動」', '「素材（公開しません）」フォルダ', '公開されません'] },
  { what: '公開されるものの表示', in: 'files', words: ['「公開されるもの」', '「公開されないもの」'] },
  { what: '公開物から除く内部フォルダ', in: 'files', words: ['.sakuraide', '.sakuraide-backup', '.sakura-cloud', '.koto-data', '.sakuraide.json'] },
  { what: '公開物から除く秘密', in: 'files', words: ['.env', 'SSH秘密鍵', '*.pem', '.netrc', '.pgpass'] },
  { what: '公開物から除くそのほか', in: 'files', words: ['.git', 'node_modules', '.DS_Store'] },
  { what: '素材は公開しない', in: 'files', words: ['素材', '素材（公開しません） フォルダ'] },
  { what: 'レンタルサーバの app/ は .env も送る', in: 'files', words: ['レンタルサーバの app/ フォルダ', '~/app', '.env なども含めて送ります'] },
  { what: '環境変数の置き場所', in: 'files', words: ['環境変数', '.env に書かず', 'HANAMII は【公開】の画面', 'Vercel はダッシュボード'] },
  { what: 'AppRun の環境変数は次の公開で消える', in: 'files', words: ['さくらのAppRun の環境変数', 'シークレット環境変数は、Koto から設定できません', 'コントロールパネルで設定した値は、次の公開で消えます'] },
  { what: 'HANAMII のシークレットは保存しない', in: 'files', words: ['HANAMII のシークレット環境変数', '保存せず', '公開のたびに入力'] },
  { what: 'ビルド設定', in: 'files', words: ['Dockerfile', 'AppRun（エキスパート）・HANAMII・GitHub への保存', 'AppRun（標準）・Vercel・レンタルサーバ'] },
  { what: 'Koto の管理ファイル', in: 'files', words: ['Koto の管理ファイル', '削除も名前の変更もできません', '.koto-data', '除く'] },
  { what: '🕘 履歴の範囲', in: 'history', words: [`直近${MAX_SNAPSHOTS}件`, 'コマンドによる変更', 'ゴミ箱へ移したファイル', '対象外'] },
  { what: '🕘 履歴の場所', in: 'history', words: ['「🕘 元に戻す」'] },
  { what: '🕘 履歴: 時点の行の「この時点に戻す」', in: 'history', words: ['戻したい時点の「この時点に戻す」を押します'] },
  { what: '🕘 履歴: 確認でもう一度押す', in: 'history', words: ['内容を確認し、もう一度「この時点に戻す」を押します'] },
  { what: '🕘 履歴から戻す操作', in: 'history', words: ['「この時点に戻す」'] },
  { what: '🕘 履歴から戻したときに消えるもの', in: 'history', words: ['それより後の変更を取り消します', '後から作られたファイルは削除されます'] },
  { what: '🕘 戻す直前の状態', in: 'history', words: ['戻す直前の状態', '履歴に残ります'] },
  { what: '🕘 と公開したもの', in: 'history', words: ['公開したもの', '変わりません', '手順9「⏪ 公開したものを前のバージョンに戻す」'] },
  { what: '会話の要約で元の会話は消えない', in: 'compact', words: ['自動で要約', 'AI へ送ります', '元の会話は消えません'] },
  { what: '会話の要約の操作', in: 'compact', words: ['手動で要約', '【🗂 まとめる】'] },
  { what: '会話の要約の料金', in: 'compact', words: ['要約', 'さくらのAI Engine の利用料金がかかります', 'Claudeモードでは要約しません'] },
  { what: '最初のあいさつ', in: 'usage', words: ['最初のあいさつ', '会話が空のプロジェクトを開いたとき'] },
  { what: '最初のあいさつをオフにする', in: 'usage', words: ['最初のあいさつの設定', `「${GREET_ON_OPEN_LABEL}」でオフにできます`] },
  { what: 'AI の確認の場面', in: 'usage', words: ['🛡 簡易セキュリティチェック', '【AIに確認してもらう】を押したとき'] },
  { what: '公開先の確認の場面', in: 'usage', words: ['公開先を変えたあとの確認', `【${TARGET_CHECK_BUTTON_LABEL}】を押したとき`] },
  { what: '依頼のボタンの場面', in: 'usage', words: ['【✨ AIで作成】', '【🛠 AIに修正させる】', '【📁 画像を使う】'] },
  { what: 'AI を使わない操作', in: 'usage', words: ['AI を使わない操作', '試す', '公開', '🕘 履歴'] },
  { what: '月間上限', in: 'usage', words: ['「上限に達したら さくらのAI Engine を止める」', '送信を止め', '知らせるだけ'] },
  { what: '利用額の推定', in: 'usage', words: ['概算', '月ごとの利用枠を差し引かない', '大きくなる'] },
  { what: '料金表に無いモデルは少なく数えることがある', in: 'usage', words: ['料金表に無いモデル', '実際より少ないことがあります', '月間上限も、この額で判定'] },
  { what: '資料の料金', in: 'usage', words: ['登録している量に応じて', '料金がかかります', '利用額の推定と月間上限に入りません'] },
  { what: 'Claude は自分のキーだけ', in: 'claude', words: ['自分の Anthropic APIキー', 'サブスクリプションでのログインは提供しません'] },
  { what: 'Claude の登録の場所', in: 'claude', words: ['「認証情報（APIキー）…」', '「Claude（Anthropic API）」'] },
  { what: 'AI の切り替えはプロジェクトごと', in: 'claude', words: ['「🧠 Claude ⇄」', '「🧠 AI Engine ⇄」', 'プロジェクトごと', '両方のキーがあるとき'] },
  { what: 'Claude の料金と同意', in: 'claude', words: ['Anthropic の従量課金', '別に請求', '資料の検索には、さくらのAI Engine の料金がかかります', '初回に同意'] },
  { what: 'Claude の警告の目安額', in: 'claude', words: ['警告の目安額', '知らせるだけ', '止まりません'] },
  { what: 'Anthropic へ送るもの', in: 'claude', words: ['Anthropic（米国）への送信', 'コードと指示', '「おもな送信先」'] },
  { what: 'Claude は同時に1つ', in: 'claude', words: ['Claude', '同時に1つのプロジェクト'] },
  { what: 'フォールバックは押したときだけ', in: 'claude', words: ['【さくらのAI Engine に切り替えて続ける】', '押したときだけ'] },
  { what: 'Claude の読み取りの範囲', in: 'claude', words: ['アクセスの範囲', 'プロジェクトの中だけ'] },
  { what: 'おまかせの限界', in: 'claude', words: ['「🪄 おまかせ」', 'プロジェクトの外のファイルを読み取り', '外部へ送信', '完全には防げません'] },
  { what: '外部の文の指示は止める仕組みではない', in: 'make', words: ['Webページ・資料の中の指示', 'Koto が技術的に防ぐものではありません'] },
  { what: '再送', in: 'trouble', words: ['AI の返事が失敗した', '【もう一度送る】', '「詳細を表示」'] },
  { what: '公開の失敗', in: 'trouble', words: ['公開に失敗した', '「🤖 AIに相談する」'] },
  { what: '証明書情報', in: 'trouble', words: ['専有型を https で開けない', 'コントロールパネル', '「証明書情報」'] },
  { what: '公開の記録を読めないとき', in: 'trouble', words: ['公開の記録を読めず', 'ファイル一覧の 👁 で隠しファイルを表示', '.sakuraide.json', '.sakura-cloud', '修正', '再度削除'] },
  { what: '外で変わったファイル', in: 'trouble', words: ['Koto の外で変更された', '「外の内容を読み込む」を選ぶと、未保存の編集は消えます'] },
  { what: '画面の停止', in: 'trouble', words: ['画面が停止した・表示されない', '「この部分を読み込み直す」', '「もう一度読み込む」', '「再読み込み」', 'どれか', '保存していない編集は失われます'] },
  { what: '診断情報', in: 'trouble', words: ['開発者に報告', '「診断情報をコピー」', '伏せた', '完全ではありません'] },
  { what: '未検証: OSV.dev の記録', in: UNVERIFIED, words: ['OSV.dev での記録の扱いと利用条件'] },
  { what: '未検証: キーの引き継ぎ', in: UNVERIFIED, words: ['APIキーの引き継ぎ', 'Electron', 'バージョンが変わる自動更新'] },
  { what: "未検証: Let's Encrypt", in: UNVERIFIED, words: ["Let's Encrypt の証明書"] },
  { what: '未検証: プログラムのファイル', in: UNVERIFIED, words: ['公開したアプリから書き換えられないこと（さくらのサーバー）'] },
  { what: '未検証: ロードバランサの IP', in: UNVERIFIED, words: ['別の利用者に割り当てられるか'] },
  { what: '未検証: HANAMII の管理画面での操作のあと', in: UNVERIFIED, words: ['HANAMII の削除', '管理画面での操作', 'その後の動作', '5分で終わらなかった削除の続き'] },
  { what: 'フィードバックは公開', in: UNVERIFIED, words: ['「フィードバックを送る…」', '誰でも読める'] },
  { what: '🗄 サーバーは取得した場所へ戻す', in: 'publish', words: ['🗄 サーバー', '取得した場所へアップロード', '~/koto-backup', 'SSH の鍵認証だけ'] },
  { what: '取得したファイルは公開しない', in: 'files', words: ['.server-edit'] },
  // 確かめていないことの断り（2つに分ける。rc で鍵が通ったら、後ろの1行だけ消す）
  { what: '未検証: 🗄 サーバーの取得とアップロード', in: UNVERIFIED, words: ['さくらのレンタルサーバ', '🗄 サーバーの取得とアップロード'] },
  { what: '未検証: パスフレーズ付きの SSH 鍵', in: UNVERIFIED, words: ['さくらのレンタルサーバ', 'パスフレーズ付きの SSH 鍵'] },
]

/** README の節（見出しの行が head と同じもの）の、手順の表の「番号 名前」。 */
const readmeSteps = (head: string): string[] => {
  const hit = README.split(/^(?=#{1,4} )/m).filter(p => p.split('\n')[0] === head)
  expect(hit, `README に「${head}」が1つだけ無い`).toHaveLength(1)
  return [...hit[0].matchAll(/^\| (\d) ([^|]+) \|/gm)].map(m => `${m[1]} ${m[2]}`)
}
const says = (key: string, words: readonly string[]): boolean => unitsOf(partOf(key)).some(u => words.every(w => u.includes(w)))
// 共用型の見出しは「共用型・専有型の共通事項」の書き出しでもあるので、閉じの印まで書いた鍵で取る
const partOf = (key: string): string => (key === SHARED ? (sections.get('publish') ?? '').split(/(?=<h3>)/).find(p => p.startsWith('<h3>さくらのAppRun 共用型</h3>')) ?? '' : part(key))

describe('使い方ガイド: 公開・破棄の「残す事実」（同じ節の同じ項目に、言葉がそろっている）', () => {
  it.each(PUBLISH_FACTS)('★★ $what', ({ in: key, words }) => {
    expect(says(key, words), `「${key}」の1項目に、言葉がそろっていない: ${words.join(' / ')}`).toBe(true)
  })

  it('★★ 23の事実が、どれも1つ以上ある（番号が欠けると落ちる）', () => {
    const numbers = new Set(PUBLISH_FACTS.map(f => Number(f.what.split(' ')[0])))
    expect([...numbers].sort((a, b) => a - b)).toEqual(Array.from({ length: 23 }, (_, i) => i + 1))
  })

  it('★★ 専有型の手順の表に、手順1〜8がこの順で並ぶ（README と同じ名前）', () => {
    const steps = [...part('apprun-dedicated').matchAll(/<tr><td>(\d) ([^<]+)<\/td>/g)].map(m => `${m[1]} ${m[2]}`)
    expect(steps).toEqual([
      '1 APIキー', '2 サービスプリンシパルの用意', '3 使えるプランと制限', '4 費用の確認と同意',
      '5 クラスタを作る', '6 作ったものを削除する', '7 ログ・メトリクス', '8 アプリを公開する',
    ])
    expect(readmeSteps('#### さくらのAppRun 専有型')).toEqual(steps)
  })

  it('★★ 共用型の手順の表に、手順1〜9がこの順で並ぶ（README と同じ名前）', () => {
    const steps = [...partOf(SHARED).matchAll(/<tr><td>(\d) ([^<]+)<\/td>/g)].map(m => `${m[1]} ${m[2]}`)
    expect(steps).toHaveLength(9)
    expect(readmeSteps('#### さくらのAppRun 共用型')).toEqual(steps)
  })

  it('★★ 直した事実の、直す前の言い方に戻っていない', () => {
    for (const bad of [
      '公開の記録だけが残った行', '公開し直すと、別の URL', '公開先の設定画面で登録', 'AppRun のアプリを削除しただけ', 'さくらのクラウドにあるもの',
      '別の利用者に割り当てられることがあります', '確認していません', '確認できていません', '利用量', 'モデルの記憶', 'AI を呼', 'コードで止める仕組み', 'IP は使えなくなります',
    ]) expect(GUIDE, bad).not.toContain(bad)
    expect(GUIDE.replaceAll('レンタルサーバ', '').replaceAll('ロードバランサ', '')).not.toMatch(/サーバ(?!ー)/)
  })
})

describe('使い方ガイド: 公開・破棄のほかの節の、残す事実', () => {
  it.each(OTHER_FACTS)('★★ $what', ({ in: key, words }) => {
    expect(says(key, words), `「${key}」の1項目に、言葉がそろっていない: ${words.join(' / ')}`).toBe(true)
  })

  it('★★ 免責が、目次より前にある', () => {
    const tip = unitsOf(head.slice(0, head.indexOf('class="toc"'))).filter(u => u.includes('非公式ツール'))
    expect(tip).toHaveLength(1)
    for (const w of ['個人が開発・提供する非公式ツールであり、さくらインターネット株式会社の製品ではありません', '同社が提供・保証するものではありません']) expect(tip[0]).toContain(w)
  })

  it('★★ 約束しすぎない: 予定を書かない・「発行されます」「必ず」と言い切らない', () => {
    for (const bad of ['実装予定', '対応予定', '自動で発行します', '数分で https', '必ず']) expect(GUIDE, bad).not.toContain(bad)
  })
})

describe('使い方ガイド: README と同じ事実は、同じ言葉で言う', () => {
  const norm = (s: string): string => s.replace(/`|\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, '')
  const readmeItems = new Map<string, string[]>()
  for (const m of README.matchAll(/^- \*\*(.+?)\*\* — (.+)$/gm)) readmeItems.set(norm(m[1]), [...(readmeItems.get(norm(m[1])) ?? []), norm(m[2])])
  const guideItems = [...body.matchAll(/<li><b>(.+?)<\/b> — (.+?)<\/li>/g)].map(m => ({ name: norm(untag(m[1])), text: norm(untag(m[2])) }))

  // ガイドだけが操作の場所などを足している項目（README の1文目は、そのまま含む）
  // 🔌 接続テストは、ガイドが1文目だけを言う（Brave のクレジットは「Brave の 🔌 接続テスト」が言う）。Anthropic への送信は、指す表の場所だけが違う
  const EXTENDED = new Set(['OSV.devへの通信', '公開したもの', '🔌接続テスト', 'Anthropic（米国）への送信'])

  it('★★★ 同じ名前の項目は、同じ文（ガイドだけの操作の場所を足した項目は、README の1文目を含む）', () => {
    const same = guideItems.filter(i => readmeItems.has(i.name))
    expect(same.length).toBeGreaterThan(30)
    for (const { name, text } of same) {
      const readme = readmeItems.get(name)!
      if (EXTENDED.has(name)) expect(readme.some(r => text.includes(r.slice(0, r.indexOf('。') + 1))), name).toBe(true)
      else expect(readme, name).toContain(text)
    }
    for (const name of EXTENDED) expect(same.some(i => i.name === name), `もう要らない例外: ${name}`).toBe(true)
  })

  const readmeRows = (from: string, to: string): string[] =>
    README.slice(README.indexOf(from), README.indexOf(to, README.indexOf(from) + from.length)).split('\n')
      .filter(l => l.startsWith('| ')).slice(1).map(l => norm(l.replace(/^\| | \|$/g, '').split(' | ').join('／')))
  const guideRows = (html: string): string[] =>
    [...html.matchAll(/<tr>((?:<td>[\s\S]*?<\/td>)+)<\/tr>/g)].map(m => norm([...m[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map(c => untag(c[1])).join('／')))

  it('★★★ 破棄したときの表は、README と同じ行', () => {
    const rows = guideRows(part(TEARDOWN))
    expect(rows).toHaveLength(6)
    expect(rows).toEqual(readmeRows('#### 🗑 破棄', '- **Vercel・レンタルサーバ**'))
  })

  it('★★★ おもな送信先の表は、README と同じ行', () => {
    const rows = guideRows(part(SENDS))
    expect(rows).toHaveLength(8)
    expect(rows).toEqual(readmeRows('#### おもな送信先', '## 開発・ビルド'))
  })

  it('★★★ 公開しないファイルの表は、README と同じ行', () => {
    const rows = guideRows(part('files'))
    expect(rows).toHaveLength(6)
    expect(rows).toEqual(readmeRows('次のものは、公開しません。', '- **レンタルサーバの').filter(r => !r.startsWith('ビルド設定のファイル')))
  })

  it('★★★ 公開先の表の費用と、🛡 の表の「外部への送信と費用」は、README と同じ', () => {
    const last = (rows: string[]): string[] => rows.map(r => r.slice(r.lastIndexOf('／') + 1))
    const publish = last(guideRows(part('publish')))
    expect(publish).toHaveLength(5)
    expect(publish).toEqual(last(readmeRows('【公開】の画面で公開先を選び', '- **データの保存**')))
    const seccheck = last(guideRows(part('seccheck')))
    expect(seccheck).toHaveLength(3)
    expect(seccheck).toEqual(last(readmeRows('### (12)', '- **OSV.dev への通信**')))
  })

  it('★★★ 未検証の項目は、README の「未検証の項目」と同じ行（項目の名前の並びも同じ。https の案内は、困ったときの表に置く）', () => {
    const rows = guideRows(part(UNVERIFIED))
    const known = readmeRows('## 未検証の項目', '## 技術スタック')
    expect(rows).toHaveLength(18)
    // 並びは公開先 → AI・資料 → Mac。行を足す・並べ替えるときは、ここも直す（norm が空白を除くので、名前の空白は無い形）
    expect(rows.map(r => r.split('／')[0])).toEqual(['さくらのレンタルサーバ', 'さくらのVPS', 'Vercelへの公開', 'GitHubへの保存', 'AppRun共用型', 'AppRun専有型', '専有型の削除', 'アプリのプログラムのファイル', 'ログ・メトリクス', 'HANAMIIの削除', 'AIのチャット', 'さくらのAIEngine', '資料・Web検索', '費用と上限', 'ライブラリの脆弱性', 'APIキーの引き継ぎ', 'Mac', 'プロジェクトの置き場所'])
    expect(rows).toEqual(known)
    expect(rows.map(r => r.split('／')[0])).toEqual(known.map(r => r.split('／')[0]))
  })
})

describe('使い方ガイド: ボタン・画面の名前は、src の実物と同じ', () => {
  const SRC = (() => {
    const out: string[] = []
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.tsx?$/.test(e.name)) out.push(fs.readFileSync(p, 'utf-8').replace(/(^|\s)\/\/[^\n]*/g, '$1'))
      }
    }
    walk(path.join(ROOT, 'src'))
    return out.join('\n')
  })()
  const text = untag(body)
  const LABELS = [
    '認証情報（APIキー）…', '🔌 接続テスト', 'いますぐ再起動して更新する', 'Koto の更新', '新規プロジェクト（AI）', '新しく作る', '🌐 Webサイト', '⚙️ アプリ', '📄 空のプロジェクト',
    '✨ AIで作成', '📂 既存のフォルダを開く', '公開先からインポート', 'このあと、どうしますか？', 'このあと起きること', 'いまの公開を更新していく', '別物として公開する', 'まだ決めていない',
    '🪄 おまかせ', '✋ 毎回確認', '⏹ 停止', '画像を使う', '📚 資料を使う', '⏹ サーバー停止', '🚀 公開する', '🔰 初めて公開する方へ', '公開先 ▾', 'AIに確認', '🌐 開く', 'Full Account',
    '☁ 公開の設定を作成', '🔍 公開前に確かめる', '標準（Docker不要）', 'エキスパート（自分のDockerfile・Docker使用）', '限定公開（アクセス制限）', '⏪ 公開したものを前のバージョンに戻す', '🧹 古いイメージを削除する',
    '保存場所を用意する…', '公開したもの一覧…', '一覧から削除', '費用と上限…', '↻ 調べる', '破棄する', '削除する', '🗑 このプロジェクトを削除…', '公開を停止し削除する', '🗑 ゴミ箱に移動',
    '🗑 破棄する（削除）', '🗑 この公開を破棄する', '🗑 破棄', '🗑 削除', '🛠 レジストリを自動作成', '公開の設定', '事前チェック', '🧹 使われていないファイルの確認', '公開・破棄', '📍 今アクセスしている場所のIPを追加',
    '🛡 簡易セキュリティチェック', 'Koto の点検', 'ファイルを点検する', 'AIに確認してもらう', '⏹ 中止する', '🛠 AIに修正させる', '🛡 保存するファイルの点検', '💾 GitHubに保存',
    '公開されるもの', '公開されないもの', '📦 公開しないものへ移動', '素材（公開しません）', '🗄 サーバー', '🔰 SSH鍵の登録手順', '🕘 元に戻す', 'この時点に戻す', '🗂 まとめる', 'まとめを見る', '📄 素材に残す', '今月のさくらのAI Engine 利用額（推定）', '上限に達したら さくらのAI Engine を止める',
    '専有型（上級者向け）', 'サービスプリンシパルの用意', '使えるプランと制限', '費用の確認と同意', '同意して次へ進む', 'クラスタを作る', 'クラスタを作成する', '作ったものを削除する', 'すべて削除する', 'アプリを公開する', '🔄 IP を再取得', '🔎 公開先と https を確かめる',
    'Claude（Anthropic API）', 'さくらのAI Engine に切り替えて続ける', 'もう一度送る', '詳細を表示', '🤖 AIに相談する', '外の内容を読み込む', '自分の編集を保存する', 'この部分を読み込み直す', 'もう一度読み込む', '再読み込み', '診断情報をコピー', 'フィードバックを送る…',
  ]
  it.each(LABELS)('★★ 「%s」はガイドにあり、src にもある', label => {
    expect(text.includes(label), 'ガイドに無い').toBe(true)
    expect(SRC.includes(label), 'src に無い').toBe(true)
  })

  it('★★ 📁 画像を使う のボタンの名前は、src の組み立てと同じ', () => {
    expect(text).toContain('【📁 画像を使う】')
    expect(SRC).toContain('`📁 ${ASSET_USE_LABEL}`')
  })
})

describe('使い方ガイド: 書き方（操作 → 結果・1項目2文まで・ふくらみ直さない）', () => {
  it('★★★ 1項目（段落・箇条書きの1つ・囲み・表の1つのセル）は2文まで', () => {
    const over = cellsOf(body).filter(u => u.split('。').length - 1 > 2).map(u => u.slice(0, 60))
    expect(over).toEqual([])
  })

  it('★★ 箇条書き（ul）は「名前 — 」で始まり、操作の節には番号つきの手順（ol）がある', () => {
    const bad: string[] = []
    for (const [id, html] of sections) {
      for (const ul of html.matchAll(/<ul>([\s\S]*?)<\/ul>/g)) {
        for (const li of ul[1].matchAll(/<li>([\s\S]*?)<\/li>/g)) if (!/^<b>[\s\S]+?<\/b> — /.test(li[1])) bad.push(`${id}: ${untag(li[1]).slice(0, 40)}`)
      }
    }
    expect(bad).toEqual([])
    for (const id of ['setup', 'new', 'import', 'make', 'run', 'publish', 'seccheck', 'files', 'history', 'compact', 'apprun-dedicated', 'claude']) {
      expect(sections.get(id) ?? '', `節 ${id} に手順が無い`).toContain('<ol>')
    }
  })

  it('★★ 1つの段落・箇条書きの1項目は 150 字以下', () => {
    const over = [...body.matchAll(/<(p|li)\b[^>]*>([\s\S]*?)<\/\1>/g)].filter(m => count(m[2]) > 150).map(m => `${count(m[2])}字: ${untag(m[2]).slice(0, 40)}…`)
    expect(over).toEqual([])
  })

  it('★★ 全体は 14,014 字以下・公開する 4,078・🛡 1,330・専有型 1,200（タグと空白を除いた文字）', () => {
    expect(count(body)).toBeLessThanOrEqual(14014) // 13,978 から +36（実測 13,994 ＋20）: 作者 2026-12-17 問1「上げる」（画像の枚数の項目）。13,909 から +69（実測 13,958 ＋20）: 作者 2026-12-14（P-231・P-232。カードと電話認証の文と解約の項目）。12,900 から +600: 作者の問いで未検証の項目を網羅したため（2026-12-02）。13,500 から +22（実測 13,502 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（資料（RAG））。13,522 から +144（実測 13,646 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（SQL の確認・AI の確認の範囲）。seccheck は 1,100 から +161（実測 1,241 ＋20）: 同上。13,666 から +77（実測 13,723 ＋20）・seccheck は 1,261 から +69（実測 1,310 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（調べている項目の一覧）。13,743 から +166（実測 13,889 ＋20）・公開する 4,000 から +78（実測 4,058 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（🗄 サーバー）
    const caps: Array<[string, number]> = [['publish', 4078], ['seccheck', 1330], ['apprun-dedicated', 1200]]
    for (const [id, cap] of caps) expect(count(sections.get(id) ?? ''), `節 ${id} が ${cap} 字を超えている`).toBeLessThanOrEqual(cap)
  })

  it('★★ 擬人化・たとえ・話し言葉・造語・使わない語が無い', () => {
    // 「AIに確認してもらう」はボタンの名前なので除く
    const text = untag(body).replaceAll('AIに確認してもらう', '')
    for (const bad of ['Koto がまとめて', '片づけ', '足元', 'してもらう', 'してもらい', 'ふつうは', 'あなた', '借りた', '行が残', '見立て', '辿れ', '後始末', '実機', 'Claude Code', '無償', '無料']) expect(text, bad).not.toContain(bad)
    expect(text).not.toMatch(/[①-⑳㉑-㊿]/)
  })

  it('★★ 調べている項目の一覧へのリンクは、絶対の URL（ガイドは Koto の中で開くので、相対だと .md の生の文字が出る）', () => {
    expect(sections.get('seccheck')).toContain('<a href="https://github.com/ry-yamaguchi/koto-app/blob/main/docs/security-checks.md">セキュリティチェックが調べていること</a>')
    expect(GUIDE).not.toMatch(/href="(?!https:\/\/github\.com\/ry-yamaguchi\/koto-app\/blob\/main\/)[^"]*security-checks\.md"/)
  })

  it('★★ 節の id は、15個とも変えない（目次・アプリ・ほかの文書が指す）。目次の名前は、節の見出しと同じ', () => {
    expect([...sections.keys()]).toEqual(['about', 'setup', 'new', 'import', 'make', 'run', 'publish', 'seccheck', 'files', 'history', 'compact', 'usage', 'apprun-dedicated', 'claude', 'trouble'])
    const toc = [...head.matchAll(/<li><a href="#([^"]+)">([^<]+)<\/a><\/li>/g)].map(m => [m[1], m[2]])
    expect(toc).toEqual([...sections].map(([id, html]) => [id, (html.match(/<h2>([^<]+)<\/h2>/) ?? [])[1]]))
  })

  it('★ 目次の番号は、3つの組を通して 1〜15（組の先頭の番号が、前の組の続き）', () => {
    let n = 1
    for (const m of head.matchAll(/<ol(?: start="(\d+)")?>([\s\S]*?)<\/ol>/g)) {
      expect(Number(m[1] ?? 1)).toBe(n)
      n += [...m[2].matchAll(/<li>/g)].length
    }
    expect(n).toBe(16)
  })
})
