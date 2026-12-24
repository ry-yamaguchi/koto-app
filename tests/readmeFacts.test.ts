// README が言う事実の固定（2026-12-02 の3回目の書き直しに合わせて、言い回しではなく「言葉の組」で見る形にした。同じ日の仕上げで、src と合わせて事実を直した）。
//
// README は「機能ごとに何ができるか」だけを短く書く文書。ここが見るのは、短くしても落としてはいけない事実だけ:
// 費用（金額）・消えるもの／残るもの・元に戻せないこと・外へ送るもの・守り・使うのに必要なもの・免責・未確認のこと。
// 1つの事実は、同じ節の同じ行（箇条書きの1項目・表の1行）に、その言葉がそろっていることで見る。文の言い回しは固定しない。
// 失敗の場合分け・判断の仕組み・待ち時間・画面の文の引用は、README に書かない（作者 2026-12-01「説明しすぎ」）。
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { REGISTRY_MONTHLY_YEN, BUCKET_MONTHLY_YEN, REGISTRY_EXTRA_GIB_YEN, REGISTRY_INCLUDED_STORAGE_GIB } from '../src/shared/cloudCost'
import { DEFAULT_KEEP } from '../src/shared/imageRetention'
import { MAX_SNAPSHOTS } from '../src/main/backup/plan'
import { scaleLabel } from '../src/shared/scaleDecision'
import { GREET_ON_OPEN_LABEL } from '../src/renderer/greetSetting'

const ROOT = path.join(__dirname, '..')
const README = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf-8')

/** `## ` / `### ` / `#### ` の見出しごとに分けた節（見出し行を含む。下の階層は含まない）。 */
const sections = new Map<string, string>()
for (const part of README.split(/^(?=#{1,4} )/m)) sections.set(part.split('\n')[0], part)

const section = (head: string): string => {
  const hit = [...sections].filter(([h]) => h.startsWith(head))
  expect(hit.length, `見出し「${head}」で始まる節が1つだけ無い`).toBe(1)
  return hit[0][1]
}
/** 節の中の1行に、言葉が全部そろっているか。 */
const saysInOneLine = (text: string, words: readonly string[]): boolean => text.split('\n').some(l => words.every(w => l.includes(w)))

const COMMON = '#### さくらのAppRun 共用型・専有型の共通事項'
const SHARED = '#### さくらのAppRun 共用型'
const DEDICATED = '#### さくらのAppRun 専有型'
const LIST = '#### 📡 公開したもの一覧'
const TEARDOWN = '#### 🗑 破棄'
const PROJECT_DELETE = '#### プロジェクトの削除'
const HISTORY = '#### 履歴と保存'
const SENDS = '#### おもな送信先'
const COST = '#### 💰 費用と上限'

type Fact = { what: string; in: string; words: string[] }

// 共用型の見出しは「共用型・専有型の共通事項」の書き出しでもあるので、完全一致で取る
const textOf = (head: string): string => (head === SHARED ? sections.get(SHARED) ?? '' : section(head))

/** 公開・破棄の「残す事実」（番号は書き直しの指示の一覧と同じ）。 */
const PUBLISH_FACTS: Fact[] = [
  { what: '1 共用型の費用', in: '### (11)', words: ['さくらのAppRun 共用型', '実行した分の課金', 'コンテナレジストリ', `月額${REGISTRY_MONTHLY_YEN}円（税込）`, `${REGISTRY_INCLUDED_STORAGE_GIB}GiBまで含み`, `1GiBごとに月${REGISTRY_EXTRA_GIB_YEN}円`] },
  { what: '1 共用型のレジストリの月額が始まる操作', in: SHARED, words: ['6 公開・破棄', '「🛠 レジストリを自動作成」', 'コンテナレジストリ', `月額${REGISTRY_MONTHLY_YEN}円（税込）`, '始まります'] },
  { what: '1 データの保存の費用', in: '### (11)', words: ['データの保存', 'オブジェクトストレージ', '保存場所1つにつき', `月額${BUCKET_MONTHLY_YEN}円（税込）`] },
  { what: '1 専有型の費用', in: '### (11)', words: ['さくらのAppRun 専有型', '月2万円〜の常時課金', '動いていなくても請求', '削除するまで続きます'] },
  { what: '1 専有型にもレジストリの月額がかかる', in: '### (11)', words: ['さくらのAppRun 専有型', `コンテナレジストリの月額${REGISTRY_MONTHLY_YEN}円（税込）もかかります`] },
  { what: '1 専有型のレジストリは共用型タブで作る', in: DEDICATED, words: ['8 アプリを公開する', 'コンテナレジストリが無いときは、「共用型」タブの手順6で作成します'] },
  { what: '1 専有型の費用が発生する操作', in: DEDICATED, words: ['5 クラスタを作る', '費用が発生します'] },
  { what: '1 レンタルサーバの費用', in: '### (11)', words: ['さくらのレンタルサーバ', '契約済みのサーバーの料金'] },
  { what: '1 HANAMII の費用', in: '### (11)', words: ['HANAMII', '公式サイトで確認'] },
  { what: '1 Vercel の費用', in: '### (11)', words: ['Vercel', '公式サイトで確認'] },
  { what: '3 Vercel では常駐サーバーが動かない', in: '### (10)', words: ['Vercel', '常駐サーバーは動きません'] },
  { what: '2 アプリの削除だけでは月額は止まらない（公開先を問わない）', in: '### (11)', words: ['公開先の管理画面でアプリを削除しただけでは', 'コンテナレジストリ', '保存場所', '止まりません'] },
  { what: '3 Vercel のデータの場所', in: '### (10)', words: ['Vercel', '国外', '国内', 'さくらのオブジェクトストレージ'] },
  { what: '3 Vercel のトークンの範囲', in: '### (15)', words: ['Vercel のトークンの範囲', '「Full Account」', '「チーム」'] },
  { what: '4 公開URL（共用型の話。再公開では変わらない）', in: SHARED, words: ['公開URL', '再公開では変わりません', '破棄すると使えなくなり', '元に戻せず', '別の URL'] },
  { what: '5 コンテナ内のデータ', in: COMMON, words: ['コンテナ内に書いたデータ', '再公開', '自動の入れ替え', '消えます'] },
  { what: '5 台数2以上', in: COMMON, words: ['コンテナを2台以上', 'コンテナごとに別のデータ'] },
  { what: '5 残すデータの置き場所', in: '### (11)', words: ['残すデータ', 'オブジェクトストレージ', 'データベース'] },
  { what: '5 HANAMII もコンテナ内のデータは残らない', in: '### (10)', words: ['HANAMII', 'コンテナ内に書いたデータは残らない', 'アプリもデータも国内'] },
  { what: '5 プログラムのファイル', in: COMMON, words: ['標準のビルド方式', '公開したアプリから書き換えられないように'] },
  { what: '6 最小スケール', in: SHARED, words: ['最小スケール', 'コンテナの最小の台数', `「${scaleLabel(0)}」`, '費用を抑えられ', `「${scaleLabel(1)}」`, '待機中も料金がかかります'] },
  { what: '6 期限', in: SHARED, words: ['期限', '破棄をすすめる', '自動では削除しません'] },
  { what: '6 限定公開', in: SHARED, words: ['限定公開（アクセス制限）', 'IP アドレス'] },
  { what: '7 ログ・メトリクス（接続したときに保存する）', in: SHARED, words: ['8 ログ・メトリクス', '接続すると', 'さくらのモニタリングスイート', '保存先を作成するときだけ', '費用', '同意'] },
  { what: '7 専有型のログ・メトリクス', in: DEDICATED, words: ['7 ログ・メトリクス', '共用型の手順8と同じ', 'プロジェクト全体'] },
  { what: '8 ロールバック', in: SHARED, words: ['9 ⏪ 公開したものを前のバージョンに戻す', '公開中のアプリを前のバージョンに戻します', '公開し直すと最新に戻ります'] },
  { what: '8 🕘 履歴は、公開したものを変えない', in: HISTORY, words: ['公開したもの', '🕘 履歴では変わりません'] },
  { what: '9 古いイメージ', in: SHARED, words: ['🧹 古いイメージを削除する', '公開中のもの', `直近${DEFAULT_KEEP}件`, '自動では削除しません'] },
  { what: '10 ビルド方式', in: SHARED, words: ['標準（Docker不要）', 'エキスパート（自分のDockerfile・Docker使用）', 'Docker が必要'] },
  { what: '11 ホスト名（独自ドメイン）', in: DEDICATED, words: ['独自ドメイン', 'ホスト名が必要'] },
  { what: '11 サービスプリンシパル', in: DEDICATED, words: ['サービスプリンシパル', 'コントロールパネルで作成', 'ロールを付け', '使い回せます', '別のアカウント', '別のプロジェクト', '使えません'] },
  { what: '11 DNS', in: DEDICATED, words: ['手順8のあと', 'A レコード', 'ロードバランサの IP', '404'] },
  { what: '11 https', in: DEDICATED, words: ['手順8のあと', "Let's Encrypt", '「🔎 公開先と https を確かめる」'] },
  { what: '11 公開の実行', in: COMMON, words: ['公開の実行', '画面を閉じても進みます', 'Koto を終了すると停止します'] },
  { what: '12 公開後の確認（共用型は応答を見ない）', in: COMMON, words: ['静的サイト（標準のビルド方式）', '公開した内容が配信されているか', '専有型では応答の有無', '共用型ではさくら側の起動の状態'] },
  { what: '13 一覧は公開の記録', in: LIST, words: ['この Mac の Koto の公開の記録'] },
  { what: '13 一覧に出ないもの・公開中かの確認', in: LIST, words: ['別の PC や管理画面から公開したものは出ません', '各サービスの管理画面で確認'] },
  { what: '14 🗑 の対象', in: TEARDOWN, words: ['AppRun（共用型・専有型）と HANAMII', '破棄でき'] },
  { what: '14 Vercel とレンタルサーバは、各サービスで削除', in: TEARDOWN, words: ['Vercel・レンタルサーバ', '各サービスで削除', 'アクセスキー', 'koto-<プロジェクト名>_vercel', 'コントロールパネルで削除'] },
  { what: '15 アプリ・専有型の構成要素', in: TEARDOWN, words: ['アプリ', 'ロードバランサ', 'オートスケーリンググループ', 'クラスタ', '削除します'] },
  { what: '15 データ・アクセスキー', in: TEARDOWN, words: ['このプロジェクトのデータ', 'アプリ用のアクセスキー', '削除します'] },
  { what: '15 保存場所そのもの', in: TEARDOWN, words: ['保存場所', 'ほかに使うプロジェクトも、ほかのファイルも無いときだけ', '月額が止まります', `残ったときは、月額${BUCKET_MONTHLY_YEN}円（税込）が続きます`] },
  { what: '15 ほかのプロジェクトのデータ', in: TEARDOWN, words: ['ほかのプロジェクトのデータ', '自分で置いたファイル', '残ります'] },
  { what: '15 コンテナレジストリ（共用型）', in: TEARDOWN, words: ['コンテナレジストリ（共用型）', 'チェックしたときだけ', `月額${REGISTRY_MONTHLY_YEN}円（税込）が続きます`] },
  { what: '15 コンテナレジストリ（専有型の削除では残る）', in: TEARDOWN, words: ['コンテナレジストリ（専有型）', '残り', `月額${REGISTRY_MONTHLY_YEN}円（税込）が続きます`] },
  { what: '15 使われているコンテナレジストリを消すと動かなくなる', in: TEARDOWN, words: ['コンテナレジストリのチェック', 'ほかのアプリが使っているもの', '動かなくなります'] },
  { what: '15 コンテナレジストリの既定', in: TEARDOWN, words: ['既定でオン', 'Koto がこのプロジェクトのために作り', '同じ親フォルダのほかのプロジェクトが使っていないもの'] },
  { what: '15 A レコード', in: TEARDOWN, words: ['DNS の A レコード', '残ります', 'DNS の管理画面で削除'] },
  { what: '16 消す保存場所・元に戻せない', in: TEARDOWN, words: ['元に戻せません', '削除する保存場所は', '確認の画面に名前を出したものだけ'] },
  { what: '17 複製したフォルダ', in: TEARDOWN, words: ['同じ公開の記録を持つフォルダ', '破棄しません', '要らないほうのフォルダを削除すると、残ったほうから破棄できます'] },
  { what: '17 保存場所の共有', in: TEARDOWN, words: ['同じ保存場所を使うフォルダ', 'データ・保存場所・アクセスキーを削除せずに残します'] },
  { what: '17 プロジェクトの削除と複製', in: PROJECT_DELETE, words: ['同じ公開の記録を持つフォルダがある公開先', '破棄せずにフォルダだけを移します'] },
  { what: '17 複製の判定の範囲', in: TEARDOWN, words: ['同じ親フォルダの中だけ', '別の Mac の複製は分かりません'] },
  { what: '18 途中で止まった破棄', in: TEARDOWN, words: ['再度 🗑', '残りだけを削除', '月額が続くもの', '結果に表示'] },
  { what: '19 HANAMII の削除', in: TEARDOWN, words: ['HANAMII の削除', '最長約5分', '次の起動時に自動で続けます'] },
  { what: '20 一覧から削除（公開されたものと月額は残る）', in: LIST, words: ['一覧から削除', '行の記録だけを消去', '公開されたものは残ります', '月額がかかるものは続きます', 'AppRun は「💰 費用と上限」の「↻ 調べる」', '各サービスの管理画面で確認'] },
  { what: '21 公開を停止し削除する', in: PROJECT_DELETE, words: ['公開を停止し削除する', '既定でオン', '失敗したときはフォルダを移しません', 'オフ', '公開されたものは残り', '破棄できなくなります'] },
  { what: '21 フォルダはゴミ箱へ', in: PROJECT_DELETE, words: ['フォルダをゴミ箱へ移します'] },
  { what: '22 共用型の記録を確認できないとき', in: PROJECT_DELETE, words: ['共用型の記録を確認できないとき', '削除できます', '月額が続くことがあります'] },
  { what: '22 削除できないとき', in: PROJECT_DELETE, words: ['公開の記録を読めない', '公開や破棄が進んでいる', '専有型のリソースが残っている', '先に 🗑 削除'] },
  { what: '23 費用と上限の場所', in: COST, words: ['メニュー「表示」→「費用と上限…」'] },
  { what: '13 一覧の場所', in: LIST, words: ['メニュー「表示」→「公開したもの一覧…」'] },
  { what: '23 費用と上限（調べるのは4種・月額を出すのは2種）', in: COST, words: ['「↻ 調べる」を押したときだけ', 'さくらのクラウド', 'AppRun のアプリ・コンテナレジストリ・保存場所・専有型のクラスタ', 'コンテナレジストリと保存場所の月額', 'この Mac の Koto に記録されていないもの'] },
  { what: '14 Vercel の保存場所は残り、月額が続く（削除前にほかのプロジェクトの利用を確認）', in: TEARDOWN, words: ['Vercel の保存場所', '破棄の対象外', '月額495円（税込）', 'ほかのプロジェクトが使っていないか確認', 'そのデータも消えます'] },
  { what: '17 ほかの公開先が同じ保存場所を使うと、そのアプリのデータも消える', in: TEARDOWN, words: ['ほかの公開先', '同じ保存場所', 'そのアプリのデータも消えます'] },
  { what: '1 レジストリの自動作成は、表示されたときだけ（新しく作ると月額）', in: SHARED, words: ['「🛠 レジストリを自動作成」が表示されたら押します', '新しく作成すると', '月額220円（税込）'] },
  { what: '11 手順の表示条件（共用型の7〜9は公開後・専有型の8は手順5のあと）', in: SHARED, words: ['手順7〜9は、公開したあとに表示されます'] },
  { what: '11 専有型の手順8の表示条件', in: DEDICATED, words: ['手順8は、手順5が終わると表示されます'] },
]

/** 公開・破棄のほかの節（お金・外へ送るもの・消えるもの・守り・要るもの・環境・操作の場所）。 */
const OTHER_FACTS: Fact[] = [
  { what: '免責', in: '# Koto', words: ['個人が開発・提供する非公式ツールであり、さくらインターネット株式会社の製品ではありません', '同社が提供・保証するものではありません'] },
  { what: '使える環境', in: '## ダウンロードとインストール', words: ['Apple シリコン', 'macOS 13 以上', 'Intel の Mac では動きません'] },
  { what: '更新', in: '## ダウンロードとインストール', words: ['更新', '起動時', '自動でダウンロード', '次に起動したときに切り替わります', '【いますぐ再起動して更新する】'] },
  { what: 'APIキーの登録の場所', in: '## クイックスタート', words: ['さくらのAI Engine', '「認証情報（APIキー）…」（⇧⌘,）'] },
  { what: '会話の要約で元の会話は消えない', in: '### (1)', words: ['会話の要約（🗂 まとめ）', '自動で要約', '元の会話は消えず'] },
  { what: 'Claude は自分のキーだけ', in: '### (2)', words: ['自分の Anthropic APIキー', 'サブスクリプションでのログインは提供しません'] },
  { what: 'Claude の料金と同意', in: '### (2)', words: ['Anthropic の従量課金', '別に請求', '資料の検索には、さくらのAI Engine の料金がかかります', '初回に同意'] },
  { what: 'Claude の警告の目安額', in: '### (2)', words: ['警告の目安額', '知らせるだけ', '止まりません'] },
  { what: 'Anthropic へ送るもの', in: '### (2)', words: ['Anthropic（米国）への送信', 'コードと指示', '「おもな送信先」'] },
  { what: 'Claude は同時に1つ', in: '### (2)', words: ['Claude', '同時に1つのプロジェクト'] },
  { what: 'AI の切り替えはプロジェクトごと', in: '### (2)', words: ['「🧠 Claude ⇄」', '「🧠 AI Engine ⇄」', 'プロジェクトごと', '両方のキーがあるとき'] },
  { what: 'フォールバックは押したときだけ', in: '### (2)', words: ['【さくらのAI Engine に切り替えて続ける】', '押したときだけ'] },
  { what: 'Claude の読み取りの範囲', in: '### (2)', words: ['アクセスの範囲', 'プロジェクトの中だけ'] },
  { what: 'おまかせの限界', in: '### (2)', words: ['「🪄 おまかせ」', 'プロジェクトの外のファイルを読み取り', '外部へ送信', '完全には防げません'] },
  { what: 'おまかせでも確認するもの', in: '### (4)', words: ['🪄 おまかせ', '危険なコマンド', 'インストール', '外部との通信', 'コードの直接実行', '作業フォルダの外への移動', 'プロジェクトの外へ書き込むコマンド', '確認します', 'システムの設定の変更'] },
  { what: '毎回確認', in: '### (4)', words: ['✋ 毎回確認', 'ファイルの変更', 'コマンドの実行', '確認します'] },
  { what: '危険なコマンドの例（Claude では実行しない）', in: '### (4)', words: ['`rm`', '`sudo`', '`git push`', '`reset --hard`', 'Claude では、危険なコマンドは実行しません'] },
  { what: '画像を読むのはどのモデルか（利用者は選ばなくてよい）', in: '### (5)', words: ['対応していなければ画像対応のモデル', 'Claudeモードでは Claude'] },
  { what: 'Web 検索の送り先', in: '### (6)', words: ['質問から作った検索語が、Tavily または Brave に送られます'] },
  { what: '資料の保存先', in: '### (7)', words: ['登録した資料はさくらのAI Engine（さくらインターネットのサーバー）に保存されます'] },
  { what: '資料の料金', in: '### (7)', words: ['登録している量に応じて', '料金がかかります', '利用額の推定と月間上限に入りません'] },
  { what: '資料は抜粋だけを送る', in: '### (7)', words: ['📚 資料を使う／使わない', '抜粋だけを AI へ送ります'] },
  { what: 'インポートとシークレット', in: '### (8)', words: ['公開先からインポート', 'シークレット環境変数の値は取り込めません'] },
  { what: 'インポートして更新するとシークレットが消える（AppRun だけ）', in: '### (8)', words: ['さくらのAppRun で「いまの公開を更新していく」', 'シークレット環境変数も消えます', '「別物として公開する」'] },
  { what: '試すに要るもの', in: '### (9)', words: ['PHP・Node.js・Python', 'この Mac にインストールされているもの'] },
  { what: '公開先の確認は AI の料金がかかる', in: '### (9)', words: ['「AIに確認」を押すと', 'AI の利用料金がかかります'] },
  { what: '🛡 は押したときだけ', in: '### (12)', words: ['ボタンを押したときだけ', '公開時に自動では実行しません'] },
  { what: 'Koto の点検は送らない', in: '### (12)', words: ['Koto の点検', '【ファイルを点検する】', '送信しません', 'AI も使いません'] },
  { what: 'AI の確認は送る・かかる', in: '### (12)', words: ['【AIに確認してもらう】', 'さくらのAI Engine へ送り', 'AI の利用料金がかかります', '名前だけ', '完全ではありません', 'SQL インジェクション', '`.svg` を除く'] },
  { what: 'OSV.dev へ送るもの', in: '### (12)', words: ['【ライブラリの脆弱性を調べる】', 'ライブラリの名前とバージョンが、脆弱性データベース OSV.dev に送られます', '送信元の IP アドレスは OSV.dev に伝わります'] },
  { what: 'OSV.dev の同意', in: '### (12)', words: ['OSV.dev への通信', '初回の確認で同意したときだけ', '取り消せます'] },
  { what: 'OSV.dev へ送らないもの・非公開のライブラリ', in: '### (12)', words: ['ソースコード・ファイルの中身・プロジェクト名は送りません', '非公開のライブラリも、名前とバージョンが送られます'] },
  { what: '修正は自動でしない', in: '### (12)', words: ['【🛠 AIに修正させる】', 'AI の利用料金がかかります', '自動では修正しません'] },
  { what: 'GitHub へ保存する前の点検', in: HISTORY, words: ['🛡 保存するファイルの点検', 'AI は使わず', '警告が出ても保存できます'] },
  { what: '点検の対象外（素材・ロックファイル・ビルド設定・見本）', in: '### (12)', words: ['点検の対象外', '素材', 'ロックファイル', 'ビルド設定', '見本の名前のファイル', '調べません', '文字として読めないファイル', '`.zip`'] },
  { what: 'ライブラリの対象外', in: '### (12)', words: ['npm 以外', 'CDN', '`package-lock.json` が無い', '調べません'] },
  { what: '点検の範囲（app/ は調べない）', in: '### (12)', words: ['点検の範囲', '公開されるフォルダ', '`app/` は調べません'] },
  { what: '点検できなかったファイル', in: '### (12)', words: ['点検できなかったファイル', '名前', '問題なしとは扱いません'] },
  { what: '調べている項目の一覧', in: '### (12)', words: ['調べている項目の一覧', '[セキュリティチェックが調べていること](docs/security-checks.md)'] },
  { what: '安全とは限らない', in: '### (12)', words: ['点検の限界', '見つからなくても、安全とは限りません'] },
  { what: '公開物から除く内部フォルダ', in: '### (13)', words: ['`.sakuraide`', '`.sakuraide-backup`', '`.sakura-cloud`', '`.koto-data`', '`.sakuraide.json`'] },
  { what: '公開物から除く秘密', in: '### (13)', words: ['`.env`', 'SSH秘密鍵', '`*.pem`', '`.netrc`'] },
  { what: '素材は公開しない', in: '### (13)', words: ['`素材（公開しません）`'] },
  { what: '環境変数の置き場所', in: '### (15)', words: ['環境変数', '`.env` に書かず', 'HANAMII は【公開】の画面', 'Vercel はダッシュボード', '公開のたびに入力'] },
  { what: 'AppRun の環境変数は次の公開で消える', in: '### (15)', words: ['さくらのAppRun の環境変数', 'シークレット環境変数は、Koto から設定できません', 'コントロールパネルで設定した値は、次の公開で消えます'] },
  { what: 'ビルド設定', in: '### (13)', words: ['`Dockerfile`', 'AppRun（エキスパート）・HANAMII・GitHub への保存', 'AppRun（標準）・Vercel・レンタルサーバ'] },
  { what: 'レンタルサーバの app/ は .env も送る', in: '### (13)', words: ['レンタルサーバの `app/` フォルダ', '`~/app`', '`.env` なども含めて送ります'] },
  { what: '外で変わったファイル', in: '### (14)', words: ['エディタの外', '変更されたファイル', '上書きしません', '「外の内容を読み込む」を選ぶと、未保存の編集は消えます'] },
  { what: '公開されるものの表示', in: '### (13)', words: ['公開されるものと公開されないもの'] },
  { what: 'public/ フォルダ', in: '### (13)', words: ['`public/` フォルダ', '公開するファイル'] },
  { what: 'AI とターミナルの作業場所', in: '### (14)', words: ['ターミナル', 'AI が作業するフォルダ', '`public/` フォルダ'] },
  { what: 'Koto の管理ファイル', in: '### (14)', words: ['Koto の管理ファイル', '削除も名前の変更もできません', '.koto-data', '除く'] },
  { what: '🕘 履歴の範囲', in: HISTORY, words: ['🕘 履歴', `直近${MAX_SNAPSHOTS}件`, 'コマンドによる変更', '対象外'] },
  { what: '🕘 履歴から戻す', in: HISTORY, words: ['それより後の変更を取り消します', '後から作られたファイルは削除されます', '戻す直前の状態'] },
  { what: 'GitHub へ保存するもの', in: HISTORY, words: ['💾 GitHubに保存', '非公開のリポジトリ', '秘密ファイルは保存しません'] },
  { what: '接続テスト', in: '### (15)', words: ['🔌 接続テスト', '押したときだけ', 'Brave のクレジット'] },
  { what: '月間上限', in: '### (15)', words: ['「上限に達したら さくらのAI Engine を止める」', '送信を止め', '知らせるだけ'] },
  { what: '利用額の推定', in: '### (15)', words: ['概算', '月ごとの利用枠を差し引かない', '大きくなる'] },
  { what: '料金表に無いモデルは少なく数えることがある', in: '### (15)', words: ['料金表に無いモデル', '実際より少ないことがあります', '月間上限も、この額で判定'] },
  { what: '最初のあいさつ', in: '### (1)', words: ['最初のあいさつ', 'AI の利用料金がかかります', `「${GREET_ON_OPEN_LABEL}」でオフにできます`] },
  { what: 'APIキーの保存', in: '### (16)', words: ['APIキー', 'キーチェーン', '暗号化'] },
  { what: 'APIキーの送信（モデル一覧の取得でも送る）', in: '### (16)', words: ['APIキーの送信', 'そのサービスの API を呼ぶときだけ', '起動時のモデル一覧の取得でも送ります'] },
  { what: 'AI の書き込みの範囲', in: '### (16)', words: ['プロジェクトのフォルダの外を操作できません', '`.git`', '`.env`', '書き込めません'] },
  { what: '外部の文の指示は止める仕組みではない', in: '### (16)', words: ['Webページ・資料の中の指示', 'Koto が技術的に防ぐものではありません'] },
  { what: '伏せ字は完全ではない', in: '### (16)', words: ['秘密の伏せ字', '完全ではありません'] },
  { what: 'AI が書いたファイルの点検の範囲', in: '### (16)', words: ['AI が書いたファイルの点検', 'コマンドで書いたファイルは対象外'] },
  { what: '異常終了', in: '### (16)', words: ['異常終了', '保存していない編集は失われます', '`crash.log`'] },
  { what: 'フィードバックは公開', in: '### (16)', words: ['「フィードバックを送る…」', '誰でも読める'] },
  { what: '画面の移り先', in: '### (16)', words: ['レンダラの隔離', 'ほかのファイルへ移らず', '外部リンクは既定のブラウザで開きます'] },
  { what: '送信先: AI Engine', in: SENDS, words: ['| さくらのAI Engine |', 'ファイルの内容と指示', '添付した画像', '読んだページ・Web検索の結果', 'コマンドの出力', '資料と検索語', '🗂 まとめ'] },
  { what: '送信先: Anthropic', in: SENDS, words: ['| Anthropic（米国） |', 'コードと指示', '添付した画像', '読んだページの内容', '資料の抜粋（「📚 資料を使う」のプロジェクトだけ）'] },
  { what: '送信先: Tavily・Brave', in: SENDS, words: ['| Tavily・Brave |', '検索語'] },
  { what: '送信先: OSV.dev', in: SENDS, words: ['| OSV.dev |', 'ライブラリの名前とバージョン'] },
  { what: '送信先: 公開先・GitHub', in: SENDS, words: ['| 公開先・GitHub |', '公開・保存するファイル'] },
  { what: '送信先: 参照した URL のサイト', in: SENDS, words: ['| 参照した URL のサイト |', 'IP アドレス', 'URL参照', '資料の更新の確認', 'Webから資料を作る', '資料パックの取り込み'] },
  { what: '送信先: api.ipify.org', in: SENDS, words: ['| api.ipify.org |', 'IP アドレス', '「📍 今アクセスしている場所のIPを追加」'] },
  { what: '送信先: GitHub（更新）', in: SENDS, words: ['| GitHub（更新の配布元） |', 'IP アドレス', '更新の確認'] },
  { what: '制約: VPS・さくらのクラウド', in: '### (10)', words: ['さくらのVPS・さくらのクラウド', '公開には対応していません', '接続の確認だけ'] },
  { what: '未検証: OSV.dev の記録', in: '## 未検証の項目', words: ['OSV.dev での記録の扱いと利用条件'] },
  { what: '未検証: キーの引き継ぎ', in: '## 未検証の項目', words: ['APIキーの引き継ぎ', 'Electron', 'バージョンが変わる自動更新'] },
  { what: "未検証: Let's Encrypt", in: '## 未検証の項目', words: ["Let's Encrypt の証明書"] },
  { what: '未検証: プログラムのファイル', in: '## 未検証の項目', words: ['公開したアプリから書き換えられないこと（さくらのサーバー）'] },
  { what: '未検証: ロードバランサの IP', in: '## 未検証の項目', words: ['別の利用者に割り当てられるか'] },
  { what: '未検証: HANAMII の管理画面での操作のあと', in: '## 未検証の項目', words: ['HANAMII の削除', '管理画面での操作', 'その後の動作', '5分で終わらなかった削除の続き'] },
  { what: 'ライセンスと NOTICE', in: '## ライセンス', words: ['[NOTICE](NOTICE)', '引き継ぐ必要があります'] },
  { what: '🗄 サーバーは取得した場所へ戻す', in: '### (9)', words: ['🗄 サーバー', '取得した場所へアップロード', '`~/koto-backup`', 'SSH の鍵認証だけ'] },
  { what: '取得したファイルは公開しない', in: '### (13)', words: ['`.server-edit`'] },
  // 確かめていないことの断り（2つに分ける。rc で鍵が通ったら、後ろの1行だけ消す）
  { what: '未検証: 🗄 サーバーの取得とアップロード', in: '## 未検証の項目', words: ['さくらのレンタルサーバ', '🗄 サーバーの取得とアップロード'] },
  { what: '未検証: パスフレーズ付きの SSH 鍵', in: '## 未検証の項目', words: ['さくらのレンタルサーバ', 'パスフレーズ付きの SSH 鍵'] },
]

describe('README: 公開・破棄の「残す事実」（同じ節の同じ行に、言葉がそろっている）', () => {
  it.each(PUBLISH_FACTS)('★★ $what', ({ in: head, words }) => {
    const text = textOf(head)
    expect(saysInOneLine(text, words), `「${head}」の1行に、言葉がそろっていない: ${words.join(' / ')}`).toBe(true)
  })

  it('★★ 23の事実が、どれも1つ以上ある（番号が欠けると落ちる）', () => {
    const numbers = new Set(PUBLISH_FACTS.map(f => Number(f.what.split(' ')[0])))
    expect([...numbers].sort((a, b) => a - b)).toEqual(Array.from({ length: 23 }, (_, i) => i + 1))
  })

  it('★★ 専有型の手順の表に、手順1〜8がこの順で並ぶ', () => {
    const steps = [...section(DEDICATED).matchAll(/^\| (\d) ([^|]+) \|/gm)].map(m => `${m[1]} ${m[2]}`)
    expect(steps).toEqual([
      '1 APIキー', '2 サービスプリンシパルの用意', '3 使えるプランと制限', '4 費用の確認と同意',
      '5 クラスタを作る', '6 作ったものを削除する', '7 ログ・メトリクス', '8 アプリを公開する',
    ])
  })

  it('★★ 共用型の手順の表に、手順1〜9がこの順で並ぶ（画面の見出しと同じ名前）', () => {
    const steps = [...textOf(SHARED).matchAll(/^\| (\d) ([^|]+) \|/gm)].map(m => `${m[1]} ${m[2]}`)
    expect(steps).toEqual([
      '1 APIキー', '2 公開の設定', '3 事前チェック', '4 🛡 簡易セキュリティチェック', '5 🧹 使われていないファイルの確認',
      '6 公開・破棄', '7 限定公開（アクセス制限）', '8 ログ・メトリクス', '9 ⏪ 公開したものを前のバージョンに戻す',
    ])
  })

  it('★★ 直した事実の、直す前の言い方に戻っていない', () => {
    for (const bad of [
      '公開の記録だけが残った行', '公開し直すと、別の URL', '公開先の設定画面で登録', 'AppRun のアプリを削除しただけ', 'さくらのクラウドにあるもの',
      '別の利用者に割り当てられることがあります', '確認していません', '確認できていません', '利用量', 'モデルの記憶', 'オンデマンドDB', 'コードで止める仕組み',
    ]) expect(README, bad).not.toContain(bad)
    // サービス名・製品の部位（レンタルサーバ・ロードバランサ）のほかは「サーバー」
    expect(README.replaceAll('レンタルサーバ', '').replaceAll('ロードバランサ', '')).not.toMatch(/サーバ(?!ー)/)
  })
})

describe('README: 公開・破棄のほかの節の、残す事実', () => {
  it.each(OTHER_FACTS)('★★ $what', ({ in: head, words }) => {
    expect(saysInOneLine(textOf(head), words), `「${head}」の1行に、言葉がそろっていない: ${words.join(' / ')}`).toBe(true)
  })

  it('★★ 約束しすぎない: 予定を書かない・「発行されます」「必ず」と言い切らない', () => {
    for (const bad of ['実装予定', '対応予定', '自動で発行します', '必ず']) expect(README, bad).not.toContain(bad)
  })

  // 上の事実の行は、描かれない HTML のコメントの中の言葉でも満たせてしまう（2026-12-09・P-230 の検分で見つけた）
  it('★★ README に HTML のコメント（<!-- -->）が無い', () => {
    expect(README).not.toContain('<!--')
  })
})

describe('README: ボタン・画面の名前は、src の実物と同じ', () => {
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
  const LABELS = [
    '認証情報（APIキー）…', '新規プロジェクト（AI）', 'いますぐ再起動して更新する', 'Koto の更新', '🗂 まとめる',
    'さくらのAI Engine に切り替えて続ける', '🪄 おまかせ', '✋ 毎回確認', '画像を使う', '🌐 Webから資料を作る', '📦 さくらの資料パック', '📥 取り込む',
    '🌐 Webサイト', '⚙️ アプリ', '📄 空のプロジェクト', '公開先からインポート', 'いまの公開を更新していく', '別物として公開する', 'あとで決める（おすすめ）', '⏹ サーバー停止', '公開先 ▾', 'AIに確認',
    '🚀 公開する', '🔰 初めて公開する方へ', '☁ 公開の設定を作成', '公開の設定', '🔍 公開前に確かめる', '事前チェック', '🧹 使われていないファイルの確認', '公開・破棄', '🛠 レジストリを自動作成',
    '📍 今アクセスしている場所のIPを追加', '専有型（上級者向け）', 'サービスプリンシパルの用意', '標準（Docker不要）', 'エキスパート（自分のDockerfile・Docker使用）', '限定公開（アクセス制限）',
    '⏪ 公開したものを前のバージョンに戻す', '🧹 古いイメージを削除する', '使えるプランと制限', '費用の確認と同意', 'クラスタを作る', '作ったものを削除する', 'すべて削除する', 'アプリを公開する',
    '🔎 公開先と https を確かめる', 'Full Account', '公開したもの一覧…', '一覧から削除', '公開を停止し削除する', '費用と上限…', '↻ 調べる',
    '🛡 簡易セキュリティチェック', 'Koto の点検', 'ファイルを点検する', 'AIに確認してもらう', 'ライブラリの脆弱性を調べる', '🛠 AIに修正させる', '🛡 保存するファイルの点検', '💾 GitHubに保存',
    '素材（公開しません）', '🗄 サーバー', '🔰 SSH鍵の登録手順', '🔌 接続テスト', '上限に達したら さくらのAI Engine を止める', '今月のさくらのAI Engine 利用額（推定）', 'フィードバックを送る…',
  ]
  it.each(LABELS)('★★ 「%s」は README にあり、src にもある', label => {
    expect(README.includes(label), 'README に無い').toBe(true)
    expect(SRC.includes(label), 'src に無い').toBe(true)
  })
})

describe('README: 書き方（2026-12-01 作者「何の項目で何を言っているのかが分かる・説明しすぎない」）', () => {
  /** コードの囲みを除いた行。 */
  const lines = (): string[] => {
    let inCode = false
    return README.split('\n').filter(l => {
      if (l.startsWith('```')) { inCode = !inCode; return false }
      return !inCode && l.trim() !== ''
    })
  }

  it('★★★ 1項目（箇条書きの1つ・段落・表の1つのセル）は2文まで', () => {
    const over: string[] = []
    for (const l of lines()) {
      for (const cell of l.startsWith('|') ? l.replace(/^\||\|$/g, '').split(' | ') : [l]) {
        if (cell.split('。').length - 1 > 2) over.push(cell.slice(0, 60))
      }
    }
    expect(over).toEqual([])
  })

  it('★★ 箇条書きは「- **正式な名前** — 」で始まる（目次を除く）', () => {
    const bad = lines().filter(l => /^\s*- /.test(l) && !/^\s*- \[/.test(l) && !/^- \*\*[^*]+\*\* — /.test(l) && !/^- \*\*.+?\*\*.* — /.test(l))
    expect(bad).toEqual([])
  })

  it('★★ 擬人化・たとえ・話し言葉・造語を使わない', () => {
    // 「AIに確認してもらう」はボタンの名前なので除く
    const text = README.replaceAll('AIに確認してもらう', '')
    for (const bad of ['Koto がまとめて', '片づけ', '足元', 'してもらう', 'してもらい', 'ふつうは', 'あなた', '借りた', '行が残る', '見立て', '辿れ', '後始末']) expect(text, bad).not.toContain(bad)
  })

  it('★★ 全体は 18,968 字以下・(11) は 4,500 字以下', () => {
    expect([...README].length).toBeLessThanOrEqual(18968) // 18,888 から +80（実測 18,948 ＋20）: 作者 2026-12-17 問1「上げる」・問11「イ」（対応している機能の表に公式と実測を並べた）。18,843 から +45（実測 18,868 ＋20）: 作者 2026-12-17 問1「上げる」（画像の枚数の項目）。18,706 から +137（実測 18,823 ＋20）: 作者 2026-12-14（P-231・P-232）。17,700 から +500: 作者の問いで未検証の項目を網羅したため（2026-12-02）。18,200 から +174（実測 18,354 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（SQL の確認・AI の確認の範囲）。18,374 から +117（実測 18,471 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（調べている項目の一覧）。18,491 から +215（実測 18,686 ＋20）: 作者 2026-12-07「上限を上げよう、なにかした後にすぐ修正をしないと忘れてしまう」（🗄 サーバー）
    const at = README.indexOf('### (11)')
    const part = README.slice(at, README.indexOf('\n### (12)') + 1)
    expect([...part].length).toBeLessThanOrEqual(4500)
  })

  it('★★ 1つの段落・箇条書きの1項目は 160 字以下（表・免責の囲みは数えない）', () => {
    const over = lines().filter(l => !l.startsWith('|') && !l.startsWith('>') && [...l].length > 160 && !l.includes('](')).map(l => `${[...l].length}字: ${l.slice(0, 40)}…`)
    expect(over).toEqual([])
  })

  it('★ 見出しの番号が (1)〜(16) の順に並び、目次のリンクが指す見出しがある', () => {
    const heads = [...README.matchAll(/^### \((\d+)\) /gm)].map(m => Number(m[1]))
    expect(heads).toEqual(Array.from({ length: 16 }, (_, i) => i + 1))
    // GitHub の見出しの id（小文字にし、英数字・かな・漢字・ハイフン以外を除き、空白をハイフンにする）
    const slug = (h: string): string => h.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
    const ids = new Set([...README.matchAll(/^#{1,4} (.+)$/gm)].map(m => slug(m[1])))
    const links = [...README.matchAll(/\]\(#([^)]+)\)/g)].map(m => m[1])
    expect(links.length).toBeGreaterThan(20)
    for (const l of links) expect(ids.has(l), `目次の #${l} が指す見出しが無い`).toBe(true)
  })
})
