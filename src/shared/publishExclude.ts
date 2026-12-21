// publishExclude.ts — 公開・配布のときにプロジェクトから必ず除外するものの唯一の定義。
//
// ── なぜ一元化したか（2026-08-05） ──────────────────────────────────────────
// 同じ除外リストが5箇所（Vercel / HANAMII / AppRun / GitHub保存 / レンタルサーバ）に
// 複製されており、**レンタルサーバへの公開だけ Koto の内部フォルダの除外が抜けていた**。
// その結果、`public/` を持たない構成で公開すると `.sakuraide`（チャット履歴の全文）と
// `.sakuraide-backup`（過去のソースの全文）が**公開Webルートへアップロードされていた**。
// 気づいたのは偶然で、テストは1件も無かった。
//
// **新しい公開先を足すときは、必ずこのモジュールを使うこと。** 手で並べ直さない。
// 各形式（rsync / zip / 名前の集合 / .dockerignore）への変換もここに置いてあるので、
// 呼び出し側は選ぶだけでよい。
//
// ── 公開経路の一覧（2026-09-23 に数え直した）──────────────────────────────
// 「5つ」と書いていたが、**AppRun には2つある**。数え違いのせいでエキスパート経路が
// 点検からも試験からも落ちていた（4回目の穴）。
//   1. レンタルサーバ（rsync）        … PublishModal.tsx → `rsyncExcludeArgs()`
//   2. Vercel（ディレクトリを歩く）    … vercel/client.ts → `publishExcludedDirNames()`
//   3. HANAMII（zip）                 … ipc/hanamii.ts   → `zipExcludePatterns()`
//   4. AppRun 標準（内蔵ビルダー）      … cloud/imageBuild.ts → `publishExcludedDirNames()`
//   5. AppRun エキスパート（docker）   … cloud/imagePublish.ts → `dockerignoreLines()`
//      ⚠️ ここだけは Koto がファイルを集めない。`docker build <公開の根>` が
//      コンテキストを丸ごと読むので、**除外は `.dockerignore` でしか効かない。**
//   6. GitHub保存（バックアップ）       … github/enumerate.ts → `excludedDirNames()`
//      （公開ではないので `PUBLISH_ONLY_DIRS` は外さない）
//
// このモジュールは fs/electron/DOM に依存しない純粋な定義のみ（renderer からも main からも使える）。

import { PUBLISH_DIR } from './publishRoot'
import { DATA_LAYER_LOCAL_DIR } from './objectStorage'
import { SERVER_EDIT_DIR } from './serverEdit'

/**
 * Koto が自分のためにプロジェクト内へ作るフォルダ。**公開物・配布物へ絶対に含めない。**
 * - `.sakuraide`        … チャット履歴（会話の全文。貼り付けたものが何であれ残る）
 * - `.sakuraide-backup` … 🕘 履歴のスナップショット（過去のソースの全文）
 * - `.sakura-cloud`     … クラウド連携の状態と環境変数（秘密が入り得る）
 * - `.koto-data`        … 手元で試すときのアプリのデータ（利用者が入力した実データ）
 *
 * ── `.koto-data` をここへ入れた理由（2026-09-23 実機・ScheduleAPP）────────────
 * データの保存（koto-data）を使い始めたアプリは、手元で試す間このフォルダへ書く。
 * 公開先ではオブジェクトストレージを使うので、**このフォルダは公開先では一切読まれない**。
 * それでも公開物に入っていたため、**手元で入力した名前や予定が公開先へアップロード**
 * されていた（④ 簡易セキュリティチェックが `data/*.db` に出す「公開するとデータの中身が
 * 丸見えになる」と同じ性質のもの）。
 *
 * **「⑤ 🧹 使われていないファイルの確認」に出ていたのも、根はここ1つ。**
 * あの一覧は公開と同じ除外定義（`publishExcludedDirNames()`。`src/main/ipc/fs.ts` の
 * `PUBLISH_VIEW_WALK_RULE`）でファイルを集めるので、ここへ入れれば一覧からも消える。
 * このフォルダの中身は実行時にしか読み書きされず、**どのコードからも名前で参照される
 * ことが永久に無い**ため、除外しない限り必ず「使われていない」に出て、
 * 「素材置き場へ移動」を押した利用者が**アプリのデータを失う**。
 * `shared/unusedFiles.ts` 側に**専用の例外は足さない**（二重定義を作らない・掟10）。
 * ただし 2026-09-24 に、判定の関数（`findUnusedFiles`）でも**この同じ定義**
 * （`publishExcludedDirNames()`）を当てて二重に守るようにした。集める段にしか
 * 守りが無いと、呼び口が1つ増えた瞬間に穴が開くため。**新しい定義は作っていない。**
 *
 * **素材置き場（`PUBLISH_ONLY_DIRS`）ではなくこちらに置く理由**: 中身は利用者が入力した
 * 実データで、名前や連絡先が入りうる。GitHub保存は private 固定とはいえ、**利用者が
 * 頼んでいない場所へデータを流す**ことになる。手元の試用データなので、失われても
 * 作り直せる。`.sakuraide`（チャット履歴）と同じ扱いにする。
 *
 * 名前は互換性のため変更しない（掟8）。`.koto-data` の名前の正は
 * `shared/objectStorage.ts` の `DATA_LAYER_LOCAL_DIR`（文字列を2か所に書かない・掟10）。
 */
export const KOTO_INTERNAL_DIRS = ['.sakuraide', '.sakuraide-backup', '.sakura-cloud', DATA_LAYER_LOCAL_DIR] as const

/** Koto が作る作業用のフォルダ。公開・GitHub保存・.dockerignore・.gitignore から外す。AI の書き込み・ゴミ箱は止めない（KOTO_INTERNAL_DIRS に入れない理由。🗄 サーバーで取得した写しを、AI と利用者が直す・捨てるため） */
export const KOTO_WORK_DIRS = [SERVER_EDIT_DIR] as const
/** 除外する Koto のフォルダの唯一の一覧。除外の5つの関数はこれだけを使う（関数ごとに足すと穴が空く。過去4回） */
export const KOTO_EXCLUDED_DIRS = [...KOTO_INTERNAL_DIRS, ...KOTO_WORK_DIRS] as const

/** Koto のメタ情報ファイル（公開設定などを持つ。公開物ではない）。 */
export const KOTO_INTERNAL_FILES = ['.sakuraide.json'] as const

/** 公開に含める意味が無い重い／環境依存のフォルダ。 */
export const HEAVY_DIRS = ['.git', 'node_modules'] as const

/**
 * 素材の置き場（2026-08-19 Ryosuke と決定）。
 *
 * 画像などを「アプリでは使わないが手元に置いておきたい」ときの場所。
 * **公開先（Webに出る場所）へは出さない**が、**GitHub保存（バックアップ）には含める**
 * ——Koto が作るリポジトリは private 固定なので、外へ出るわけではない。
 * 含めないと「パソコンを替えたら素材が消える」ことになる。
 *
 * **名前で判定する。** だから名前自体が説明になっているものを選んだ
 * （利用者が自分で作ったフォルダを勝手に除外しないため。今日の
 * 「名前が似ているだけで引き取らない」と同じ考え）。
 */
export const MATERIALS_DIR = '素材（公開しません）'

/**
 * **公開先にだけ出さない**もの（バックアップには含める）。
 *
 * ここに足したものは `publishExcludedDirNames` / `rsyncExcludeArgs` /
 * `zipExcludePatterns` の全部に効く。**公開経路が1つでも直接
 * `excludedDirNames()` を使っていると漏れる**ので、テストで縛ってある
 * （2026-08-05・08-09・08-14 と3回、同じ形で穴が空いた）。
 */
export const PUBLISH_ONLY_DIRS = [MATERIALS_DIR] as const

/** OS が勝手に作る雑音ファイル。 */
export const NOISE_FILES = ['.DS_Store'] as const

/**
 * **秘密が入るファイル。公開物・配布物へ絶対に含めない。**
 *
 * ── なぜ後から足したか（2026-08-09 の総点検で発覚）──────────────────────
 * `.env` を除外していたのは Vercel と GitHub保存だけで、**それぞれが独自に判定を
 * 実装していた**。一元定義であるこのモジュールには入っていなかったため、
 * **レンタルサーバ・HANAMII・AppRun の3経路では `.env` が公開物に入っていた**。
 * レンタルサーバは `~/www/` 直下へ置くので、`https://<アカウント>.sakura.ne.jp/.env` が
 * そのまま読める状態だった。
 *
 * これは 2026-08-05 の `.sakuraide` 流出（同じリストが5箇所にあり1つだけ抜けていた）と
 * **まったく同じ構造**である。そのとき作ったのがこのモジュールなのに、`.env` については
 * 同じ穴が残っていた。しかも protectedPaths.ts は `.env` を「AIに書かせない秘密」と判定し、
 * securityCheck.ts は「公開NGの可能性が高い」と判定していた。**コードベース自身が危険を
 * 知っていて、実際の除外だけが無かった。**
 *
 * ここに足すときの基準: **入っていたら秘密が漏れるもの**だけにする。広げすぎると
 * 利用者のアプリが動かなくなる（止めすぎも害である・掟10）。
 */
export const SECRET_FILE_PATTERNS: readonly RegExp[] = [
  /^\.env(\..*)?$/i,                    // .env / .env.local / .env.production …
  /^id_(rsa|dsa|ecdsa|ed25519)$/i,      // SSH秘密鍵（.pub は公開鍵なので対象外）
  /\.(pem|p12|pfx)$/i,                  // 証明書・秘密鍵
  /^\.(netrc|pgpass)$/i,                // 認証情報を平文で持つ設定
]

/**
 * そのファイル名が「秘密が入るので公開してはいけない」ものか。
 * 引数はファイル名（パスではない）。判定は SECRET_FILE_PATTERNS の唯一の定義に従う。
 */
export function isSecretFile(name: string): boolean {
  return SECRET_FILE_PATTERNS.some(re => re.test(name))
}

/** パスのどこかに credentials / secret を含む名前（フォルダ名でもよい）。 */
// 変えたら docs/security-checks.md の一覧も同じ作業で直す（網は tests/securityChecksDoc.test.ts）
export const SECRET_NAME_HINT_RE = /credentials|secret/i
/** サービスアカウントの鍵（service-account.json・serviceAccountKey.json・firebase-service-account.json など）。 */
// 変えたら docs/security-checks.md の一覧も同じ作業で直す（網は tests/securityChecksDoc.test.ts）
export const SERVICE_ACCOUNT_KEY_RE = /service[-_]?account[^/]*\.json$/i

/**
 * そのパスが「中身を見なくても、名前だけで秘密が入っていそうだ」と分かるものか。
 * 公開前セキュリティチェックが、**中身を読まず外へも送らず、名前だけを伝える**ファイルを決める唯一の定義。
 * 引数は相対パス（ファイル名だけでもよい）。
 *
 * `isSecretFile`（公開から外す名前）に、名前に credentials / secret を含むものと、サービスアカウントの鍵を足したもの。
 * **足したぶんは公開から外さない**（`SECRET_FILE_PATTERNS` とその書き下しは広げない）。広げると、
 * 利用者のアプリが動かなくなることがある（上の基準）。ここは「点検が中身を送らない」ための広い網。
 */
export function looksSecretByName(relPath: string): boolean {
  const base = relPath.split('/').pop() ?? relPath
  return isSecretFile(base) || SECRET_NAME_HINT_RE.test(relPath) || SERVICE_ACCOUNT_KEY_RE.test(base)
}

/**
 * `looksSecretByName` に当たり、かつ**公開から外していない**名前か（`isSecretFile` に当たらないもの）。
 * `credentials.json`・`service-account.json` のように、名前では疑わしいのに公開物に入るもの。
 * 公開前セキュリティチェックが、AIの答えに関わらず「要確認」にする対象を決める唯一の定義。
 * `.env`・`*.pem` などは、どの公開先でも、下の階層のものも除外されて公開されないので含めない
 * （Docker〔エキスパート〕は `dockerignoreLines` の、先頭に `**` と `/` を付けた行で）
 * （含めると、`.env` のある普通のプロジェクトがいつも「要確認」になる。止めすぎも害）。
 */
export function looksSecretButPublished(relPath: string): boolean {
  const base = relPath.split('/').pop() ?? relPath
  return looksSecretByName(relPath) && !isSecretFile(base)
}

/** ディレクトリを歩くときに丸ごと飛ばす名前（Set で名前一致に使う）。 */
/**
 * **公開先へ出さないフォルダ名**（GitHub保存では使わない）。
 * 公開の経路（レンタルサーバ・AppRun・HANAMII・Vercel）は必ずこちらを使う。
 */
export function publishExcludedDirNames(extra: readonly string[] = []): Set<string> {
  return new Set<string>([...excludedDirNames(extra), ...PUBLISH_ONLY_DIRS])
}

export function excludedDirNames(extra: readonly string[] = []): Set<string> {
  return new Set<string>([...HEAVY_DIRS, ...KOTO_EXCLUDED_DIRS, ...extra])
}

/**
 * ビルドのための設定ファイル。**そのまま配信される公開先には入れない。**
 *
 * ── なぜ（2026-08-20 実測）────────────────────────────────────────────
 * 標準の公開は `python -m http.server` で `/app` を**まるごと配信**する。
 * 公開中のサイトで実際に測ったところ、次がすべて **HTTP 200** で読めていた:
 *   `/Dockerfile` `/nginx.conf` `/README.md` `/.dockerignore`
 * このうち Dockerfile と nginx.conf は **AI がビルドのために書いたもの**で、
 * サイトの一部ではない。配信する意味が無く、構成が読めるのも避けたい。
 *
 * ⚠️ **適用してよいのは「静的に配信される公開先」だけ**（AppRun標準 / Vercel / レンタルサーバ）。
 *   ・Docker（エキスパート）経路の**ビルドコンテキストからは外さない**——そこでは入力そのもの。
 *     その経路は `copyTree` を通らないので、ここを使う限り触れない。
 *   ・**HANAMII は対象外**。zip からコンテナをビルドし、マニフェストの有無で挙動が変わる。
 *     外して壊れないことを確かめられていないので、`zipExcludePatterns` には足していない。
 *   ・**GitHub保存も対象外**。Dockerfile はリポジトリに入っているべきもの。
 *
 * `README.md` は外さない（**公開したい人がいる**ため。サイトの一部になりうる）。
 */
export const BUILD_CONFIG_FILES = ['Dockerfile', '.dockerignore', 'nginx.conf'] as const

/**
 * **そのまま配信される公開先**で除外するファイル名。
 * 通常の除外に、上のビルド設定を足したもの。
 */
export function servedExcludedFileNames(extra: readonly string[] = []): Set<string> {
  return new Set<string>([...excludedFileNames(extra), ...BUILD_CONFIG_FILES])
}

/** 除外すべきファイル名（Set で名前一致に使う）。 */
export function excludedFileNames(extra: readonly string[] = []): Set<string> {
  return new Set<string>([...NOISE_FILES, ...KOTO_INTERNAL_FILES, ...extra])
}

/**
 * その名前のものが **公開物に入るか**。
 *
 * ── なぜ一元定義に置くか（2026-08-20 Ryosuke 要望）──────────────────────
 * ファイル一覧を「公開されるもの／公開されないもの」に分けて見せるための判定。
 * **画面の表示と、実際に公開されるものが食い違ってはいけない。**
 * だから4経路（AppRun / Vercel / HANAMII / レンタルサーバ）が使っているのと
 * まったく同じ定義から導く。**画面側で名前を並べ直さないこと**
 * （手で組み直して穴が空いた事故が過去に3回ある。CLAUDE.md 掟10）。
 */
export function isPublished(name: string, isDir: boolean, extra: readonly string[] = []): boolean {
  if (isDir) return !publishExcludedDirNames(extra).has(name)
  return !excludedFileNames(extra).has(name) && !isSecretFile(name)
}

/**
 * ファイル一覧の**いちばん上の階層**の振り分け（Sidebar.tsx が使う）。
 *
 * ── なぜ isPublished と別に要るか（2026-08-27 発見の不具合）─────────────────
 * `isPublished` は「その名前が除外リストに載っているか」しか見ない。だから
 * `public/` へ移行したプロジェクト（`hasPublishDir=true`）では、直下の
 * 普通のファイル（除外リストに載らない `test2.txt` 等）を「公開されるもの」と
 * 誤って表示していた——実際に公開先へ行くのは `public/` の中身だけなのに。
 *
 * `isPublished` **自体の意味は変えない**（公開経路の除外判定として全経路が使っている。
 * CLAUDE.md 掟10）。ここは「いちばん上の階層で、どちらの見出しに出すか」だけを別に持つ。
 *
 * - `hasPublishDir=true`（移行後）: 公開されるのは `public/` ディレクトリそのものだけ
 *   （`public/` の中身が公開先へ行くのであって、直下の他のファイルは行かない）
 * - `hasPublishDir=false`（移行前）: 従来どおり `isPublished` で分ける
 *
 * @param hasPublishDir その階層に `public/`（PUBLISH_DIR）ディレクトリがあるか
 */
export function isPublishedTop(name: string, isDir: boolean, hasPublishDir: boolean): boolean {
  return hasPublishDir ? (isDir && name === PUBLISH_DIR) : isPublished(name, isDir)
}

/**
 * 秘密ファイルを rsync / zip の「名前パターン」で表したもの。`.dockerignore` も（`dockerignoreLines` が先頭に `**` と `/` を付けて）。
 * どれもワイルドカードは `*` なので、SECRET_FILE_PATTERNS と同じ範囲を
 * これらの形式で書き下す（正規表現をそのまま渡せないため）。
 * **SECRET_FILE_PATTERNS を増やしたらここも必ず足すこと**（tests/publishExclude.test.ts で対応を固定している）。
 */
// 変えたら docs/security-checks.md の一覧も同じ作業で直す（網は tests/securityChecksDoc.test.ts）
export const SECRET_GLOBS = [
  '.env', '.env.*',
  'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519',
  '*.pem', '*.p12', '*.pfx',
  '.netrc', '.pgpass',
] as const

/** rsync の `--exclude='x'` を並べた文字列（先頭に空白1つ付く）。extra は呼び出し側固有の追加分。 */
export function rsyncExcludeArgs(extra: readonly string[] = []): string {
  // レンタルサーバは `~/www/` へそのまま置く＝**静的に配信される**ので、ビルド設定も外す。
  const names = [...HEAVY_DIRS, ...KOTO_EXCLUDED_DIRS, ...PUBLISH_ONLY_DIRS, ...KOTO_INTERNAL_FILES, ...NOISE_FILES, ...BUILD_CONFIG_FILES, ...SECRET_GLOBS, ...extra]
  return names.map(n => ` --exclude='${n}'`).join('')
}

/** zip の `-x` に渡すパターン配列（ディレクトリは配下ごと除外するため `/*` を付ける）。 */
export function zipExcludePatterns(extra: readonly string[] = []): string[] {
  return [
    ...HEAVY_DIRS.map(d => `${d}/*`),
    ...KOTO_EXCLUDED_DIRS.map(d => `${d}/*`),
    ...PUBLISH_ONLY_DIRS.map(d => `${d}/*`),
    ...NOISE_FILES,
    ...KOTO_INTERNAL_FILES,
    // zip の -x はパスに対して照合するので、配下のどの階層でも効くよう */ を前置する
    ...SECRET_GLOBS.flatMap(g => [g, `*/${g}`]),
    ...extra,
  ]
}

/**
 * `.dockerignore` に必ず入っていてほしい行。
 *
 * ── なぜ要るか（2026-09-23 検分・4回目の穴）─────────────────────────────
 * AppRun の「エキスパート（Docker）」は、Koto がファイルを集めない**唯一の公開経路**。
 * `docker build <公開の根>` がコンテキストを丸ごと読むので、
 * `publishExcludedDirNames()` も `zipExcludePatterns()` も `rsyncExcludeArgs()` も効かない。
 * 利用者の Dockerfile が `COPY . .` なら、手元のデータ（`.koto-data`）やチャット履歴が
 * **イメージに焼き込まれ、レジストリへ push され、公開先で配られる**。
 * この経路で除外を効かせる方法は `.dockerignore` **しか無い**。
 *
 * ビルド設定（`BUILD_CONFIG_FILES`）は入れない——この経路では Dockerfile が入力そのもの。
 *
 * 秘密ファイルは、下の階層に当てる行も書く（本体の行コメントを参照）。`.dockerignore` の `.env` はコンテキストの直下だけに当たり、
 * 下の階層には `**` が要る（Docker の公式文書 https://docs.docker.com/build/concepts/context/ の
 * .dockerignore の節。2026-12-07 確かめた）。
 */
export function dockerignoreLines(): string[] {
  return [
    ...HEAVY_DIRS,
    ...KOTO_EXCLUDED_DIRS,
    ...PUBLISH_ONLY_DIRS,
    ...KOTO_INTERNAL_FILES,
    ...NOISE_FILES,
    ...SECRET_GLOBS,
    // 下の階層にも当てる（.dockerignore の .env は直下だけ。**/.env は任意の深さ）
    ...SECRET_GLOBS.map(g => `**/${g}`),
  ]
}

/** `.dockerignore` の1行を比べられる形にする（前後の `/` と空白を落とす）。 */
function normalizeIgnoreLine(line: string): string {
  return line.trim().replace(/^\/+/, '').replace(/\/+$/, '')
}

/**
 * その `.dockerignore` の中身に、**まだ入っていない除外行**（`dockerignoreLines()` の順）。
 * 中身が空（ファイルが無い）なら全部返る。すべて入っていれば空配列。
 */
export function missingDockerignoreLines(content: string): string[] {
  const have = new Set(
    String(content ?? '').split('\n').map(normalizeIgnoreLine).filter(Boolean),
  )
  return dockerignoreLines().filter(l => !have.has(normalizeIgnoreLine(l)))
}

/**
 * 新規プロジェクトへ書き出す `.gitignore` のうち、**Koto が面倒を見る行**。
 *
 * ── なぜ要るか（2026-09-23 検分）───────────────────────────────────────
 * Koto 自身の GitHub保存は `excludedDirNames()` を通るので守られているが、
 * 利用者や AI がターミナルで `git init && git add . && git push` をすると、
 * 手元の実データ（`.koto-data`）やチャット履歴がそのままリポジトリへ入る。
 * **プロジェクトに置く `.gitignore` も、同じ一元定義から組み立てる**（掟10）。
 *
 * `KOTO_INTERNAL_FILES`（`.sakuraide.json`）は入れない。Koto 自身の GitHub保存
 * （`github/enumerate.ts`）も**これは保存している**ので、`.gitignore` だけ外すと
 * 「Koto で保存すると入るのに、自分で push すると入らない」という食い違いになる。
 */
export function kotoIgnoreLines(): string[] {
  return KOTO_EXCLUDED_DIRS.map(d => `${d}/`)
}
