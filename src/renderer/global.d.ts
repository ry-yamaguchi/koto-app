interface FileEntry {
  name: string
  isDir: boolean
  path: string
}

// ── 📚 資料（さくらのAI Engine RAG API）の型。main 側 rag/parse.ts と一致させること ──
type RagDocumentStatus = 'pending' | 'processing' | 'available' | 'error' | 'deleted'
interface RagDocument {
  id: string
  name: string
  status: RagDocumentStatus | string
  tags: string[]
  model: string | null
  chunkSize: number | null
  chunkCount: number | null
  errorMessage: string | null
  content: string | null
  createdAt: string | null
  updatedAt: string | null
}
interface RagChunk {
  document: string | null
  chunkIndex: number | null
  content: string
  metadata: Record<string, unknown> | null
}
interface RagQueryHit {
  document: RagDocument | null
  chunkIndex: number | null
  distance: number | null
  content: string
  metadata: Record<string, unknown> | null
}
interface RagPageMeta {
  page: number | null
  pageSize: number | null
  totalPages: number | null
  count: number | null
  next: string | null
  previous: string | null
}

// ── さくらのクラウド連携（段階1）の型。main 側 cloud/spec.ts・planner.ts と一致させること ──
type CloudServiceSource =
  | { type: 'dockerfile'; context: string; image?: string; tag?: string }
  | { type: 'image'; ref: string }
interface CloudEnvSpec {
  version: number
  name: string
  provider: 'sakura-cloud'
  backend: 'apprun'
  region: string
  service: {
    source: CloudServiceSource
    port: number
    env: { name: string; value: string }[]
    secrets: { name: string; ref: string }[]
    scale: { min: number; max: number }
  }
  persistence: { objectStorage: { bucket: string }[] }
  guardrails: { ttlHours: number }
  // このプロジェクトの公開に使うクラウドキーのピン留め（任意）。EnvSpec の AuthSpec と一致させること。
  auth?: { keyId?: string; keyLabel?: string }
}
type CloudResourceKind = 'registry' | 'image' | 'apprun-app' | 'bucket'

// ── さくらのAppRun 専有型の記録（.sakuraide.json の publish.apprunDedicated）────────────
// src/shared/publishMeta.ts の ApprunDedicatedRecord をそのまま使う（掟10・複製しない）。
// このファイルは ambient 宣言（トップレベルの import/export を書くとモジュール扱いになり
// Window の拡張が壊れる）だが、型位置のインライン `import(...)` はトップレベル import ではないため
// 使える（このファイルの他の型・上の updatePolicy 等と同じ形）。
// apprunDedicated.state() と appStatus().record の両方がこの形を返す（D-4 で二重定義を避けるためここに1つ）。
type ApprunDedicatedRecordShape = import('../shared/publishMeta').ApprunDedicatedRecord

// ── プロジェクトごとの処理の記録（main のメモリ上・src/main/projectOps.ts）──────────────
// 型は main の定義をそのまま使う（複製しない・掟10。上と同じくインライン import）。
// `window.electronAPI.projectOps` が返す・押し出す形。
/** 1件の記録: { op, target, handler, startedAt, running, progress, finishedAt?, result?, seen }。 */
type ProjectOpRecordShape = import('../main/projectOps').ProjectOpRecord
/** { running, last, earlier }。 */
type ProjectOpsSnapshotShape = import('../main/projectOps').ProjectOpsSnapshot
/** どの公開先の操作か（記録の target と同じ。公開先の種類、または 'unknown'）。`publishMeta.runningOp` の戻りの公開先。 */
type RunningOpTargetShape = import('../main/projectOps').OpTarget

// ── fs.writeFileIfUnchanged の返り値（src/shared/editorSync.ts。main の writeIfUnchangedFs.ts と同じ形を使う）──────────
type WriteIfUnchangedResultShape = import('../shared/editorSync').WriteIfUnchangedResult

// ── cloud.twinFacts の引数と返り値（src/shared/twinFactsTypes.ts。main の cloud/twinFacts.ts と同じ形を使う）──────────
type TwinFactsArgsShape = import('../shared/twinFactsTypes').TwinFactsArgs
type TwinFactsResultShape = import('../shared/twinFactsTypes').TwinFactsResult

// ── チャットの打ちかけの写し（src/shared/composerDraftShape.ts。画面の composerDrafts.ts と main の composerDraftStore.ts が同じ形を使う）──────────
type ComposerDraftShape = import('../shared/composerDraftShape').ComposerDraft
type ComposerDraftMirrorOpShape = import('../shared/composerDraftShape').ComposerDraftMirrorOp

// ── remote（🗄 サーバー）の口（src/shared/serverEdit.ts。main の remote.ts と同じ形を使う）──────────
type RemoteApiShape = import('../shared/serverEdit').RemoteApi

/** 引き取りの候補（shared/publishImport.ts の ImportCandidate と同じ形）。 */
type ImportCandidate = {
  target: 'vercel' | 'sakura-apprun'
  id: string
  name: string
  url: string | null
  at: string | null
  note: string
  blocked?: string
  /** **このパソコンの Koto が既に公開している**ときのプロジェクト（画面側でつける印）。 */
  managedBy?: { projectName: string; dir: string }
}
/** 引き取れる AppRun の公開設定（shared/publishImport.ts の AppRunSettings と同じ形）。 */
/** 引き継ぎ（dev-plan ④ 第4段階）の見立て。main の cloud/adopt.ts が組む。 */
type AppRunAdoptionPreview = {
  canAdopt: boolean
  blocker: string | null
  /** Koto の中での公開名。さくら側のアプリ名と違うことがある。 */
  specName: string
  appName: string
  /** 次の公開で、いまのレジストリをそのまま使うか（＝月額が増えないか）。 */
  reusesRegistry: boolean
  warnings: string[]
}
type AppRunImportSettings = {
  /** 中の入れ物（component）の名前。再デプロイで**元のまま送り返す**ために要る。 */
  componentName: string | null
  port: number | null
  minScale: number | null
  maxScale: number | null
  maxCpu: string | null
  maxMemory: string | null
  timeoutSeconds: number | null
  env: { key: string; value: string }[]
  probePath: string | null
  secretKeys: string[]
}
interface CloudPlanAction {
  type: 'create' | 'update' | 'delete' | 'noop'
  kind: CloudResourceKind
  name: string
  stateful: boolean
  destructive: boolean
  description: string
  /** 作らずに使う行の印（既存のレジストリ・保存場所。main の planner.ts PlanAction と揃える）。 */
  reuse?: true
  /** 保存場所が無く、保存場所なしで公開するときの行の印（画面だけで付ける。planShownWith）。 */
  skipped?: true
  /** 保存場所が使えず公開を止めるときの行の印（画面だけで付ける。planShownWith）。 */
  blocked?: true
}
interface CloudPlan {
  actions: CloudPlanAction[]
  hasDestructive: boolean
  hasStatefulDelete: boolean
}

// ── バージョン一覧・トラフィック配分（roadmap #32・ロールバック）。
//    型は src/shared/apprunTraffic.ts の TrafficRow/TrafficState/VersionRow と一致させること ──
interface CloudTrafficRow {
  versionName: string | null
  percent: number
  isLatest: boolean
}
type CloudTrafficState =
  | { kind: 'latest' }
  | { kind: 'pinned'; versionName: string }
  | { kind: 'split' }
interface CloudVersionRow {
  id: string | null
  name: string | null
  status: string | null
  createdAt: string | null
}

// ── Claude頭脳モード（C2a/C2b）のストリームイベント型。main側 claude/events.ts の UiEvent と一致させること ──
type ClaudeUiEvent =
  | { kind: 'session'; sessionId: string; turn: string }
  | { kind: 'text'; text: string; turn: string }
  | { kind: 'tool'; name: string; detail: string; turn: string }
  | { kind: 'result'; totalCostUsd: number; sessionId: string | null; resumedFrom: string | null; durationMs: number; isError: boolean; turn: string }
  | { kind: 'error'; message: string; turn: string }
  // C2b: open_preview ツールの副作用通知（renderer が従来の open_preview ツールと同じ処理で開く）
  | { kind: 'openPreview'; id: string; path: string; projectDir: string; writeRoot: string; turn: string }
  // C3: delegate_implementation の実行後（AI Engine 側の使用量を usage.ts へ記録するために使う）
  | { kind: 'delegated'; model: string; promptTokens: number; completionTokens: number; turn: string }
  // Claude/委譲がファイルを書き込んだ直後（データ喪失バグ修正・2026-07-11）。
  // 開きタブをディスクから読み直す（stale tab のオートセーブ上書き防止）
  | { kind: 'fileWritten'; path: string; turn: string }
  // 成功で終わるターンの終わりに、書いた中身の点検で残った問題を知らせる（値は含まない）
  | { kind: 'writeCheck'; text: string; marks: import('../shared/securityFindings').WriteFixMark[]; projectDir: string; turn: string }
  // 同じプロジェクトの次の送信に、この回が止められたことの知らせ（吹き出しも費用も出さずに終える）
  | { kind: 'superseded'; turn: string }

// ── 「前の状態に戻す」（P2-⑧）の型。main 側 backup/plan.ts と一致させること ──
type BackupFileAction = 'overwrite' | 'create' | 'pre-restore'
interface BackupManifestFileEntry {
  path: string
  action: BackupFileAction
}
interface BackupSnapshotSummary {
  id: string
  createdAt: string
  /** この作業が何だったか（ユーザーの指示文の先頭・「手動で保存」など）。古い履歴には無い。 */
  label?: string
  /** この作業で変わったファイル数。 */
  fileCount: number
  files: BackupManifestFileEntry[]
  /** この時点に戻したときに変わるファイル数（対象以降を畳み込んだ累計）。 */
  restoreCount: number
  /** そのうち削除されるファイル数（この時点より後に新規作成されたもの）。 */
  deleteCount: number
}

interface Window {
  electronAPI: {
    fs: {
      readFile(path: string): Promise<string>
      writeFile(path: string, content: string): Promise<void>
      /**
       * 開いたとき読んだ中身（expected）とディスクが同じときだけ書く。外で変わっていれば書かない。
       * expected が null なら「ファイルが無いときだけ作る」。
       */
      writeFileIfUnchanged(path: string, content: string, expected: string | null): Promise<WriteIfUnchangedResultShape>
      /** 読めるかを聞く（読むだけ）。readable / missing（ファイルが無い）/ unreadable（それ以外）。 */
      readCheck(path: string): Promise<'readable' | 'missing' | 'unreadable'>
      readForWriteFix(projectDir: string, rel: string): Promise<{ state: 'text'; content: string } | { state: 'missing' } | { state: 'unreadable' }>
      readForAiCheck(root: string, rel: string): Promise<{ state: 'text'; content: string; bytes: number } | { state: 'missing' } | { state: 'too-large' } | { state: 'binary' } | { state: 'unreadable' }>
      readFileInProject(projectDir: string, rel: string): Promise<string>
      writeFileInProject(projectDir: string, rel: string, content: string): Promise<void>
      openDialog(opts?: { filters?: { name: string; extensions: string[] }[] }): Promise<string | null>
      readDir(path: string): Promise<FileEntry[]>
      pickDirectory(): Promise<string | null>
      exists(path: string): Promise<boolean>
      readFileBase64(path: string): Promise<string>
      pathForFile(file: File): string
      /**
       * チャットに添付した画像（data URL）を、そのままプロジェクトへ入れる。
       * 元ファイルの場所を追わないので、**貼り付けた画像**でも入れられる。
       */
      importImageData(projectDir: string, name: string, dataUrl: string, purpose?: 'app' | 'material'): Promise<{ ok: boolean; rel?: string; message?: string }>
      /**
       * 手元のファイルをプロジェクトへ複製し、**プロジェクトからの相対パス**を返す。
       * `purpose` 未指定は 'app'（アプリで使う。公開されます）。
       * 'material' は「素材（公開しません）」へ入れる。
       */
      importFile(src: string, projectDir: string, purpose?: 'app' | 'material'): Promise<string>
      /** ふつうのファイル・フォルダだけ移す。記録・プロジェクトのフォルダ・中にプロジェクトがあるフォルダは、理由の文で投げる（0.6.24 E）。 */
      trash(p: string): Promise<void>
      /**
       * `trash` が通るかを、動かさずに聞く。`kind` は断った理由（`'project'` はプロジェクトの根＝削除の画面へ振り分ける・
       * `'denied'` はホームの深さの守り）。`message` はそのまま画面に出せる文。
       */
      trashCheck(p: string): Promise<{ ok: true } | { ok: false; kind: 'denied' | 'record' | 'project' | 'workspace' | 'unknown'; message: string }>
      /**
       * プロジェクトのフォルダをゴミ箱へ移す（プロジェクトの削除の最後の段）。`confirmed: true` が無い・処理が走っている・公開の記録（`.sakuraide.json`・`.sakura-cloud/state.json`）が読めない・専有型が残っている回は移さず `ok:false`。
       * 専有型が残っていても、資源の ID（アプリ・クラスタ・ASG・LB）が無く、残っている保存場所（印）の全部が「消さずに残す」（`keep` がある）なら通す（`dedicatedLeftoverAllKept`）。
       * `skippedForTwins` は**必須**（画面の plan が、覆う複製があるために破棄を外した公開先。無ければ `[]`）。main は移す直前に、その公開先の覆う複製を読み直し、
       * 1つでも無くなっていた・確かめられなかった回は移さず `reason: 'twins-gone'` で断る（文は言い分ける。画面は材料を読み直して plan を作り直す）。専有型の印だけが残り、全部を残す理由が無くなった回の断りにも付く。配列でない・知らない公開先の名前を含む回も断る。
       */
      trashProject(dir: string, opts: { confirmed: true; skippedForTwins: Array<'hanamii' | 'sakura-apprun' | 'sakura-apprun-dedicated' | 'sakura-rental' | 'vercel'> }): Promise<{ ok: true } | { ok: false; message: string; reason?: 'twins-gone' }>
      /** 同じフォルダの中での名前の変更。記録・プロジェクトのフォルダは理由の文で投げる。 */
      rename(oldPath: string, newName: string): Promise<string>
      watchDir(dir: string, cb: () => void): () => void
      homeDir(): Promise<string>
      projectFiles(dir: string): Promise<string[]>
      /**
       * 同上＋一覧そのものが打ち切られたか（`maxFiles` 既定200件を超えた・深さ上限を超えた等）。
       * 公開前セキュリティチェックが「部分検査を完全検査の顔で報告しない」ために使う。
       *
       * `opts.publishView`（既定 false）: true のとき、除外規則を**公開と同じ定義**
       * （`src/shared/publishExclude.ts` の publishExcludedDirNames/excludedFileNames）に差し替える。
       * 既定（false）は従来どおり fs:projectFiles と同じ除外規則のまま（roadmap #17 追補）。
       */
      projectFilesInfo(dir: string, opts?: { maxFiles?: number; publishView?: boolean }): Promise<{ files: string[]; truncated: boolean }>
      // AIの search_in_files ツール用：プロジェクト内の全文検索（単純な部分一致・大文字小文字は区別しない）
      searchInProject(projectDir: string, query: string, pathPattern?: string): Promise<{
        ok: boolean
        matches: { path: string; line: number; text: string }[]
        scanned: number
        truncated: boolean
        message?: string
      }>
      // プロジェクトの最終変更時刻（【公開】の「公開状況」で、公開後にコードが変わっていないかの判定に使う）
      latestChangeAt(projectDir: string): Promise<{ ok: boolean; latest: string | null; files: number; message?: string }>
      /** 「📡 公開したもの一覧」用: ワークスペース配下の全プロジェクトの公開記録（ローカルの記録であり、
       *  各サービスの現在の状態ではない）。publish は .sakuraide.json の publish、apprunState は
       *  .sakura-cloud/state.json（AppRunのレガシー救済用）。
       *  metaUpdatedAtMs は .sakuraide.json の更新時刻（ミリ秒・無ければ null）。専有型の手順2が
       *  「前のプロジェクトで使ったサービスプリンシパルID」を新しい順に並べるために使う（2026-10-06）。 */
      publishedRecords(workspaceDir: string): Promise<{
        ok: boolean
        projects: { dir: string; name: string; publish: unknown; apprunState: unknown; metaUpdatedAtMs?: number | null }[]
        message?: string
      }>
      /**
       * `public/` の形へ移す必要があるか調べる（**何も変えない**）。
       * `plan.move` が移すもの、`plan.keep` が直下に残すもの。
       */
      migrateCheck(projectDir: string): Promise<{ needed: boolean; plan: { move: string[]; keep: string[] } }>
      /**
       * 実際に移す。**途中で失敗したら移した分を元へ戻す**（`restored` で分かる）。
       * `snapshotOk` は 🕘 履歴に「移す直前」を残せたか。
       */
      migrate(projectDir: string, snapshotId: string): Promise<{
        ok: boolean; moved: string[]; restored: boolean; snapshotOk?: boolean; message?: string
      }>
      /**
       * 未使用ファイルの検出（roadmap #18・#22 で Node/PHP にも対応。何も変えない）。
       * `unused` は projectFilesInfo(publishView:true) の一覧のうち、どこからも参照が
       * 見つからなかったもの（相対パスは公開の根＝resolvePublishRoot からの相対）。
       * `runtime` は 'static'（静的サイト）か 'dynamic'（Node/PHP 等・プログラムが動く）。
       * `supported: false` は projectDir が不正なときだけ（ランタイムでは落とさない）。
       */
      unusedCheck(projectDir: string): Promise<{ supported: boolean; unused: string[]; runtime: 'static' | 'dynamic'; truncated?: boolean; dataFilesReferenced?: number }>
      /**
       * 未使用ファイルを「素材（公開しません）」へ移す。移動先の同名衝突（既に同名がある／
       * 一括内で basename が重複）は全体を中止せず、shared/unusedFiles.ts の
       * nextFreeMaterialName で空いている名前を自動で採る（2026-09-04 実機で判明した
       * 不具合の修理: 以前移動した同名ファイルが居るだけで新しい同名ファイルを二度と
       * 移動できなかった）。`renamed` は base と違う名前で移動した分。
       * 移す前に 🕘 履歴へ退避するので、あとから元に戻せる。`snapshotOk` はその退避を残せたか。
       */
      moveToMaterials(projectDir: string, files: string[]): Promise<{
        ok: boolean; moved: string[]; snapshotOk: boolean
        renamed?: { from: string; to: string }[]; message?: string
      }>
      /**
       * 任意のファイルを手で移す（roadmap #9②「ファイルの移動手段が無い」）。Sidebar.tsx の
       * 右クリックメニューから呼ぶ。`files` は**プロジェクト直下からの相対パス**（moveToMaterials
       * とは基準が違うので注意——公開の根の外側のファイルも指せるよう、根の概念を持ち込まない）。
       * `dest`: 'materials' は素材置き場（公開されないもの）へ、'publish' は公開されるもの
       * （PUBLISH_DIR）へ。戻り型・守り（保護パス拒否・同名衝突の自動改名・🕘 履歴退避・
       * 失敗時ロールバック）は moveToMaterials と共通（main/ipc/unused.ts の moveFilesToFs）。
       */
      moveFiles(projectDir: string, files: string[], dest: 'materials' | 'publish'): Promise<{
        ok: boolean; moved: string[]; snapshotOk: boolean
        renamed?: { from: string; to: string }[]; message?: string
      }>
      /**
       * 移す前に、断りの規則に当たらないかを聞く（**何も変えない**）。`moveFiles` と同じ引数で、断りの文も同じ。
       * `ok: true` のときだけ確認へ進む。`renamed` は、移動先に同名があって別の名前で移す分の予告
       * （動かす時にさらに変わることはある）。書き込めるかは見ないので、`ok: true` のあとでも `moveFiles` が失敗することはある。
       */
      moveCheck(projectDir: string, files: string[], dest: 'materials' | 'publish'): Promise<
        { ok: true; renamed: { from: string; to: string }[] } | { ok: false; message: string }
      >
      /** withPublishDir: 最初から public/ を掘るか（改善1・2026-08-29。NewProjectModal.tsx が判断する）。 */
      createProject(
        parentDir: string,
        name: string,
        files: { path: string; content: string }[],
        allowExisting?: boolean,
        withPublishDir?: boolean
      ): Promise<{ root: string; merged: boolean; skipped: string[] }>
    }
    term: {
      create(cwd?: string): Promise<number>
      write(id: number, data: string): Promise<void>
      shellIdle(id: number): Promise<boolean | null> // シェルが入力待ちなら true・別のコマンドが前面なら false・不明なら null
      resize(id: number, cols: number, rows: number): Promise<void>
      destroy(id: number): Promise<void>
      onData(id: number, cb: (data: string) => void): () => void
      onExit(id: number, cb: () => void): () => void
    }
    web: {
      // opts.maxChars省略時は既定12000（AIの文脈に渡す用の上限）。資料化用途は大きい値を明示指定する。
      fetchPage(url: string, opts?: { maxChars?: number }): Promise<{ url: string; title: string; content: string }>
      search(provider: 'tavily' | 'brave', key: string, query: string): Promise<{ title: string; url: string; description: string }[]>
      // 認証情報の窓の接続テスト。ok のとき message は「接続OK…」、ng のとき message は失敗の文（詳細つき）
      testTavily(key: string): Promise<{ ok: boolean; message?: string }>
      testBrave(key: string): Promise<{ ok: boolean; message?: string }>
    }
    shell: {
      openPath(p: string): Promise<string>
      showInFolder(p: string): Promise<void>
      which(cmd: string): Promise<string | null>
      portOpen(port: number): Promise<boolean>
    }
    proc: {
      run(cwd: string, command: string): Promise<{ code: number; timedOut: boolean; stdout: string; stderr: string }>
    }
    remote: RemoteApiShape
    app: {
      getVersion(): Promise<string>
      onOpenCredentials(cb: () => void): () => void
      /** 「表示 → 公開したもの一覧…」メニューの購読（解除関数を返す）。 */
      onOpenPublished(cb: () => void): () => void
      /** 「表示 → 費用と上限…」メニューの購読（解除関数を返す）。 */
      onOpenCost(cb: () => void): () => void
      /** 「Koto → 設定…」（⌘,）メニューの購読（解除関数を返す）。 */
      onOpenSettings(cb: () => void): () => void
      /** 「更新を確認…」メニュー（アプリのメニューとヘルプ）の購読（解除関数を返す）。 */
      onCheckUpdate(cb: () => void): () => void
    }
    /** 永続データ（保存場所）。値は読まず、扱いだけを調べる。 */
    storage: {
      /**
       * `writesFiles` は**どのファイルの何行目か**まで返す（2026-09-23）。
       * 場所を名指しできないと、AI の「完了しました」と画面の「まだです」の
       * 間で利用者が立ち往生する。
       *
       * `keepsInMemory` は、入力されたデータを**メモリ（変数・配列）だけに持っている**と
       * 思われる場所（2026-10-01）。同じ形（ファイルと、書き換えている行）で、推定である。
       */
      scan(projectDir: string): Promise<{ ok: boolean; usesDataLayer: boolean; usedBy: string[]; writesFiles: { file: string; lines: number[] }[]; keepsInMemory: { file: string; lines: number[] }[]; truncated?: boolean; message?: string }>
      /**
       * koto-data（.js / .cjs）を用意する。**既にあれば触らない。**
       *
       * `ready` は「読み込み先のファイルが実際にあるか」。**AI へ依頼文を送って
       * よいかは、`placed` ではなくこれで決める**（既にあるときは置かないが、
       * 頼んでよい）。`moduleKind` は依頼文を import と require のどちらで
       * 書くかに使う（2026-09-23）。
       */
      ensureLayer(projectDir: string): Promise<{
        ok: boolean
        placed: boolean
        ready?: boolean
        file?: string | null
        moduleKind?: 'esm' | 'cjs'
        /** 既にあった koto-data を、新しい版へ差し替えたか（印が一致したときだけ）。 */
        replaced?: boolean
        /** 古いままだが、Koto が置いた印が無いので差し替えなかった（触っていない）。 */
        needsUpdate?: boolean
        message?: string
      }>
      /**
       * 書き直したあとに残った「中身のある古いデータ」。**何も変えない・何も消さない。**
       *
       * `files[].file` は**AI への依頼文にだけ**使う（画面にファイル名を出さない・
       * 2026-09-23 作者の指摘）。`detail` は「joinCode あり、dates 0件」のような
       * 中身の手がかりで、これも依頼文に入れる（渡さないと AI は記憶で答える）。
       */
      leftoverData(projectDir: string): Promise<{
        ok: boolean
        files: { file: string; detail: string }[]
        /** 走査を打ち切ったか（見ていない範囲がある）。**0件を「無かった」と断定しない**ために使う。 */
        truncated?: boolean
        /** 名前がどこかに出ていたので未使用に出なかった、データらしきファイルの件数。 */
        referenced?: number
        message?: string
      }>
      status(): Promise<{ ok: boolean; siteId?: string; siteName?: string; s3Endpoint?: string; siteReady: boolean; buckets: { name: string }[]; suggested?: string; message?: string }>
      createBucket(name: string): Promise<{ ok: boolean; bucket?: string; message?: string }>
      /**
       * `placement` は先頭の1件（「用意済みか」の表示に使う）。
       * **「何が消えるか」を見せる画面は `placements`（全件）を使うこと**——破棄は確認で見せた保存場所だけを
       * 消すので（0.6.24 F）、1件だけ名指しすると、名前が出なかった保存場所は消されずに残り、月額が続く
       * （F の前は、全件を片づけていたので、名前が出ないまま消えていた。2026-09-25 検分の指摘23・掟10）。
       */
      placement(projectDir: string): Promise<{
        ok: boolean
        placement: { bucket: string; prefix: string; shared: boolean; consentedAt: string } | null
        placements?: { bucket: string; prefix: string; shared: boolean; consentedAt: string }[]
        message?: string
      }>
      /** **課金に直結する。** 呼ぶ前に金額を見せて同意を得ること。 */
      prepare(projectDir: string, opts?: { mode?: 'shared' | 'dedicated'; bucket?: string }): Promise<{
        ok: boolean
        placement?: { bucket: string; prefix: string; shared: boolean }
        siteName?: string
        startedSite?: boolean
        dataLayerPlaced?: boolean
        /**
         * 実際に置いたデータ層のファイル名（`koto-data.js` / `koto-data.cjs`）。
         * **画面はこれを表示する。** 名前を書き写すと、require のアプリで
         * 置いていないファイル名を伝えることになる（2026-09-23 検分）。
         */
        dataLayerFile?: string | null
        note?: string
        /**
         * 保存場所は用意できたが、**目印（.koto-keep）を置けなかった**ときの知らせ。
         * 置けたときは入らない。**画面は必ずこれを出すこと**——目印が無いと、まだ何も
         * 保存していないプロジェクトはバケットの一覧に現れず、同じ保存場所を共有する別の
         * プロジェクトを手順6で破棄したときに**巻き込まれて消える**（2026-09-25 検分の指摘9・14）。
         */
        markerNote?: string
        message?: string
      }>
    }
    /** 自動更新。判定は main 側（shared/updatePolicy.ts）にあり、ここは表示と操作のみ。 */
    update: {
      /** いまの状態を取る（画面を開いた直後に一度）。 */
      state(): Promise<import('../shared/updatePolicy').UpdateState>
      /** 手動で確認する。 */
      check(): Promise<import('../shared/updatePolicy').UpdateState>
      /** いますぐ再起動して適用する。作業中なら断られ、理由が返る。 */
      apply(): Promise<import('../shared/updatePolicy').ApplyDecision>
      /** 状態の変化を購読する（解除関数を返す）。 */
      onState(cb: (state: import('../shared/updatePolicy').UpdateState) => void): () => void
      /** 更新ログを Finder で表示する。 */
      openLog(): Promise<{ ok: boolean; path: string; message?: string }>
    }
    sakura: {
      models(apiKey: string): Promise<string[]>
      chat(
        args: { apiKey: string; model: string; messages: { role: string; content: any }[]; maxTokens?: number; temperature?: number },
        /** 「⏹ 停止」用の中断関数を受け取る（chatStream の onStart と同じ形）。
         *  **要求を送る前に**呼ばれるので、返事が一度も返ってこない相手でも止められる。 */
        onStart?: (abort: () => void) => void,
      ): Promise<{ content: string; usage: { prompt_tokens?: number; completion_tokens?: number } | null }>
      chatStream(
        args: { apiKey: string; model: string; messages: { role: string; content: any; tool_calls?: any[]; tool_call_id?: string }[]; maxTokens?: number; tools?: any[] },
        onChunk: (delta: string) => void,
        onStart?: (abort: () => void) => void,
        /** 推論モデルの「思考」の差分。届いた分をそのまま渡す（進行中の表示に使う）。 */
        onReasoning?: (delta: string) => void,
        /** timedOut: 待ち時間の上限（shared/chatTimeouts.ts）で打ち切ったとき。
         *  'first'＝返事が始まらなかった／'idle'＝返事の途中で止まった。⏹ 停止（aborted）とは別物。 */
      ): Promise<{ usage: { prompt_tokens?: number; completion_tokens?: number } | null; aborted?: boolean; timedOut?: 'first' | 'idle'; toolCalls?: any[] | null; reasoningText?: string | null }>
    }
    secure: {
      available(): Promise<boolean>
      encrypt(plain: string): Promise<string | null>
      /** 復号できなかったときは **null**（未登録の '' と混ぜないこと）。 */
      decrypt(b64: string): Promise<string | null>
    }
    cloud: {
      saveKey(token: string, secret: string): Promise<{ ok: boolean; message?: string }>
      clearKey(): Promise<{ ok: boolean; message?: string }>
      hasKey(): Promise<boolean>
      // 保存済みのトークン/シークレットを読み戻す（未保存なら null）
      loadKey(): Promise<{ token: string; secret: string } | null>
      testConnection(creds?: { token: string; secret: string }): Promise<{ ok: boolean; checks: { apprun: { ok: boolean; status?: number; message?: string }; registry: { ok: boolean; status?: number; message?: string }; billing: { ok: boolean; status?: number; message?: string }; storage: { ok: boolean; status?: number; message?: string } }; message?: string }>
      loadEnv(projectDir: string): Promise<{ ok: true; spec: CloudEnvSpec | null } | { ok: false; errors: string[] }>
      saveEnv(projectDir: string, spec: CloudEnvSpec): Promise<{ ok: true; spec: CloudEnvSpec } | { ok: false; errors: string[] }>
      scaffoldEnv(projectDir: string, name: string): Promise<{ ok: true; spec: CloudEnvSpec } | { ok: false; errors: string[] }>
      plan(projectDir: string): Promise<{ ok: true; plan: CloudPlan } | { ok: false; errors: string[] }>
      // 段階2a: 構築/破棄の実行（破壊操作は confirmed:true が必須）。
      // detail は失敗時の生ログ（stderr要約等・診断用。renderer側で折りたたみ表示する・所見12）。
      /**
       * `hint: 'app-unhealthy'` は「公開はできたが、アプリが起動しなかった」。
       * そのとき `logUrl`（コンパネのログ）と `askAi`（相談の文面）が付く。
       */
      /** `pending: true` は「失敗ではなく、まだ確認できていない」（起動に時間がかかっている）。 */
      /** `verifyNote`: 公開先の中身が本当に新しくなったかの確認結果（確認できたときだけ入る）。 */
      apply(projectDir: string, opts?: { confirmed?: boolean; scaleDecision?: 'koto' | 'sakura' }): Promise<{ ok: boolean; executed?: string[]; skipped?: string[]; message?: string; detail?: string; hint?: string; pending?: boolean; logUrl?: string; askAi?: string; verifyNote?: string; staleImages?: { total: number; removable: number; keep: number }; needsScaleDecision?: { appId: string; recorded: number; actual: number }; adoptedScaleMin?: number }>
      /** deleteRegistry は true のときだけコンテナレジストリを消す。省略・false は残す（月額課金は続く）。 */
      /** `keptBucketName` は「破棄したのに残った保存場所」。残っていれば月額も続く。`keptRegistryName` は利用者が「残す」と選んだ
       *  コンテナレジストリの名前（月額が続く）。`keptRegistryUnnamed` は「残す」と選んだが、記録に名前が無い（残っているかもしれない）。
       *  警告は**この事実から**作る（画面の破棄の結果も、開き直したあとの記録も、同じ返り値から同じ関数で作る）。
       *  破棄の成否に関わらず、残す選択のレジストリは残るので、失敗した回にも付く。 */
      /**
       * 公開する前の確認（改善案 1-2）。**何も作らず、何も変えない。**
       * `canPublish` が false なら、押しても失敗すると分かっている。
       */
      preflight(projectDir: string): Promise<{
        ok: boolean
        canPublish: boolean
        summary: string
        /** `fix: 'ai-fix'` のときは `fixPrompt` を AI に送って直させる（押したら直しにいく）。 */
        checks: { id: string; label: string; status: 'ok' | 'warn' | 'ng'; note: string; fix?: 'reset-registry' | 'ask-ai' | 'ai-fix'; fixPrompt?: string; unusedFiles?: string[]; skippedBucket?: string; blockedBucket?: string }[]
        message?: string
      }>
      /**
       * `shownPlacements` は確認で見せた保存場所（名前と prefix の組）。必須（付け忘れを型で止める）。main は、この組と一致する保存場所だけを消す（0.6.24 F）。確認が「消しません」と言った保存場所には `keepData: true` が付き、main はそれを消さない。
       * 見せていない・形が違うものは消さない。`skippedBuckets` は、その理由で消さなかった保存場所（残れば月額が続く）。
       */
      teardown(projectDir: string, auth: { heldByMain: true }, opts: { confirmed: boolean; deleteRegistry: boolean; registryName: string | null; shownPlacements: Array<{ bucket: string; prefix: string; keepData?: true }> }): Promise<{
        ok: boolean; appDeleted?: boolean; executed?: string[]; skipped?: string[]
        remainingBucket?: string; remainingBuckets?: string[]
        skippedBuckets?: string[]
        keptBucketName?: string | null; keptBucketNames?: string[]; keptRegistryName?: string; keptRegistryUnnamed?: boolean
        /** 残した保存場所の理由（ほかのプロジェクトも使っている／Koto が作ったのではないファイルがある）。警告が「後で消す場合は削除して」と言ってよいかを決める。 */
        keptBucketsUsedByOthers?: string[]; keptBucketsWithOwnFiles?: string[]
        /** 残したコンテナレジストリの由来と、使っているほかのプロジェクト（調べられなかった回は keptRegistryUsers が無い）。警告は、このプロジェクトだけのものにだけ月額と「後で消す場合は」を言う。 */
        keptRegistryOrigin?: 'owned' | 'adopted' | 'unknown'; keptRegistryUsers?: string[]
        /** 成功した回のうち、アプリもレジストリも消さず、保存場所もデータごと残した回だけ true。結果の見出しが「破棄していません」と言い分ける。 */
        keptOnly?: true
        message?: string
      }>
      /** 破棄の確認に出す材料。読むだけ（外部へ要求を出さない）。env.json が無い・読めないときは ok:false。 */
      teardownRecord(projectDir: string): Promise<
        | { ok: true; record: { appNames: string[]; registryName: string | null; registryOrigin: 'owned' | 'adopted' | 'unknown'; registryUsers: string[]; placements: Array<{ bucket: string; prefix: string; shared: boolean }>; stateOnlyBuckets: string[]; keyRecorded: boolean } }
        | { ok: false; message: string }>
      /**
       * 同じ公開の記録（HANAMII の projectId・共用型の apprun-app の id・専有型のリソース ID）を持つ、同じ親フォルダの別のフォルダ（複製）の名前を、公開先ごとに返す。
       * 読むだけ（外部へ要求を出さない・何も書かない）。複製の判断は、3つの破棄の main が破棄の前に確かめるものと同じ（0.6.24 I-3）。`projectDir` が不正なら ok:false。
       */
      recordTwins(projectDir: string): Promise<
        | { ok: true; twins: { hanamii: string[]; 'sakura-apprun': string[]; 'sakura-apprun-dedicated': string[] } }
        | { ok: false; message: string }>
      /**
       * 破棄を押す前に読む。同じ公開の記録を持つ別のフォルダがあるか（`refusal`。破棄の骨が断る判断と同じ）と、渡した保存場所ごとに、破棄が消さずに残すか
       * （`keep`。同じ保存場所の同じ prefix を使うフォルダがいる `twin`・複製かどうか確かめられない `unread`。保存場所の破棄と同じ判断）を返す。
       * 読むだけ（外部へ要求を出さない・何も書かない）。引数が正しくなければ `{ ok: false }`。
       */
      twinFacts(projectDir: string, args: TwinFactsArgsShape): Promise<TwinFactsResultShape>
      /** 破棄画面に出すレジストリ名（保存済み資格情報の名前のみ。パスワードは返らない）。 */
      registryName(projectDir: string): Promise<{ ok: boolean; name: string | null }>
      checkExpiry(projectDir: string): Promise<{ ok: boolean; expired?: boolean; createdAt?: string | null; ttlHours?: number | null; message?: string }>
      // 公開済みか（state.json に apprun-app リソースがあるか）の軽量チェック。APIキー不要。
      isPublished(projectDir: string): Promise<{ ok: boolean; published?: boolean; message?: string }>
      // 構築の前提チェック（内蔵ビルダー / レジストリ認証の有無）
      checkPrereqs(projectDir: string): Promise<{ sourceType: 'dockerfile' | 'image' | null; builderMode: 'builtin' | 'docker'; builder?: boolean; docker?: boolean; dockerfile?: boolean; registry: boolean; message?: string }>
      // 環境スペックのビルド方式を切り替える（標準=builtin / エキスパート=docker）。
      setBuilderMode(projectDir: string, mode: 'builtin' | 'docker'): Promise<{ ok: boolean; message?: string }>
      /**
       * 古いイメージの片づけ。**confirmed を付けなければ何も消さず、計画だけ返す**
       * （画面はそれを確認ダイアログに出してから、confirmed で呼び直す）。
       */
      cleanupImages(projectDir: string, opts?: { confirmed?: boolean; keep?: number }): Promise<{
        ok: boolean
        dryRun?: boolean
        plan?: { remove: string[]; keep: string[]; untouched: string[] }
        currentTag?: string | null
        // 専有型でいま動いているタグ（2026-09-17 の穴・A）。読めなかった／専有型未使用なら null。
        dedicatedTag?: string | null
        // 専有型のアプリはあるはずなのに、稼働タグを把握できなかった（黙って通さない）。
        dedicatedTagUnknown?: boolean
        keep?: number
        deleted?: string[]
        failed?: Array<{ digest: string; message: string; detail: string }>
        sharedWithKept?: string[]
        message?: string
        detail?: string
        hint?: string
      }>
      // 直近に確定した請求額（コスト実額・円）と対象月(asOf, 例 "2026年5月")を取得する。
      cost(): Promise<{ ok: boolean; amountYen?: number; asOf?: string; message?: string }>
      // コンテナレジストリを自動作成（無ければ作成・あれば再利用）し push 用認証を保存する。
      ensureRegistry(projectDir: string): Promise<{ ok: boolean; server?: string; created?: boolean; message?: string }>
      // デプロイ済み AppRun アプリの公開URLを取得する（未デプロイ時は url:null）。
      appUrl(projectDir: string): Promise<{ ok: boolean; url?: string | null; message?: string }>
      /**
       * いまアプリが動いているかを、もう一度聞く（**何も作らず、何も変えない**）。
       * `ok` は「聞けたか」、`healthy` は「動いているか」。
       */
      appHealth(projectDir: string): Promise<{
        ok: boolean
        healthy?: boolean
        pending?: boolean
        note?: string
        detail?: string
        logUrl?: string
        askAi?: string
        message?: string
      }>
      /** バージョン一覧を取得する（roadmap #32。**何も作らず、何も変えない**）。 */
      listVersions(projectDir: string): Promise<{ ok: boolean; versions?: CloudVersionRow[]; message?: string }>
      /** いまのトラフィック配分と、その分類（最新追従／固定／分散）を取得する（**何も変えない**）。 */
      getTraffics(projectDir: string): Promise<{ ok: boolean; rows?: CloudTrafficRow[]; state?: CloudTrafficState; message?: string }>
      /**
       * 指定したバージョンへ切り替える（100%固定）。`versionName` が `null` なら
       * 「最新に追従」する状態へ戻す。確認ダイアログは呼び出し側（画面）で行うこと（掟5）。
       * **`opts.confirmed` は window.confirm を通ったときだけ true を渡す**——main 側でも
       * `confirmed === true` を要求しており、渡さない（または false）と何も実行しない
       * （2026-09-08 検分で main 側の歯止めを追加）。
       */
      rollback(projectDir: string, versionName: string | null, opts?: { confirmed?: boolean }): Promise<{ ok: boolean; message?: string }>
      /**
       * ログ／メトリクスが残るようになっているかを聞く（#30。**何も作らず、何も変えない**）。
       * `action.kind`: 'none'＝すでに繋がっている／'route'＝繋ぐだけでよい（費用は増えない）／
       * 'ask'＝領域が無いので、費用の同意を得てから `enableTelemetry` を呼ぶ。
       */
      telemetryStatus(projectDir: string, kind: 'logs' | 'metrics'): Promise<{
        ok: boolean
        action?:
          | { kind: 'none'; note?: string }
          | { kind: 'route'; storageId: string }
          | { kind: 'ask'; note: string }
        message?: string
      }>
      /**
       * ログ／メトリクスを有効にする（#30）。
       * **領域が無ければ新しく作る＝月額課金の始まり。**
       * `opts.consented` は「費用に同意する」ボタンを押したときだけ `true` を渡す
       * （#30 検分の直し・2026-09-08）。渡さない・false のときは、置き場が無ければ
       * 初期化を呼ばずに `needsConsent: true` を返す（判断は `decideEnableTelemetry` に一元化）。
       */
      enableTelemetry(projectDir: string, kind: 'logs' | 'metrics', opts?: { consented?: boolean }): Promise<
        { ok: true } | { ok: false; needsConsent?: boolean; message?: string; detail?: string }
      >
      /**
       * さくら側にあるものの棚卸し（**何も作らず、何も消さない**）。
       * `project` が null の行は「このパソコンの Koto に心当たりがない」もの。
       * `partial` は引けなかった種類（**黙って0件にしない**）。
       */
      inventory(projects: unknown): Promise<{
        ok: boolean
        rows?: Array<{
          kind: 'apprun-app' | 'registry' | 'bucket'
          id: string
          name: string
          project: string | null
          dir: string | null
          monthlyYen: number
          /** `apprun-app` のみ意味を持つ最小スケール。読み取れなければ null（0と決めつけない）。 */
          scaleMin: number | null
          note: string
        }>
        /** 4種とも確かめられなかったときは null（0円と言わない）。 */
        totalYen?: number | null
        notice?: string
        partial?: string[]
        message?: string
      }>
      // 限定公開（アクセス制限＝パケットフィルタ）。デプロイ済みアプリの許可IPを読み書きする。
      getAccessLimit(projectDir: string): Promise<{ ok: boolean; deployed?: boolean; isEnabled?: boolean; ips?: Array<{ ip: string; prefix: number }>; message?: string }>
      setAccessLimit(projectDir: string, payload: { isEnabled: boolean; ips: Array<{ ip: string; prefix: number }> }): Promise<{ ok: boolean; message?: string }>
      myIp(): Promise<{ ok: boolean; ip?: string; message?: string }>
      // 段階3b: 構築（apply）の進捗メッセージ購読。戻り値の関数を呼ぶと購読解除。
      onApplyProgress(cb: (msg: string) => void): () => void
    }
    // HANAMII（国産PaaS）連携。トークンは中央ストア（認証情報）から renderer が渡す（方式B）。
    hanamii: {
      testConnection(token: string): Promise<{ ok: boolean; status?: number; message?: string }>
      listWorkspaces(token: string): Promise<{ ok: boolean; workspaces?: Array<{ id: string; name: string; role: string }>; message?: string }>
      // detail は失敗時の生API応答（JSON短縮・診断用。renderer側で折りたたみ表示する・所見11）。
      //
      // 2026-09-29: **公開のあとの後始末は main が画面に依らずに行う**。この IPC は、HANAMII が公開の依頼を
      // 受け付けたあと、**新しい版が動いた（READY）と確かめるまで（最長およそ5分）返らない**。確かめたら
      // 公開記録の url を書き、**そのあとで**古い保存場所の鍵を片づける。画面はもう READY を待つ
      // setInterval も cleanUpKeys の呼び出しも持たない。結果は次で読む:
      //   ・ok … 依頼が受け付けられたか（設定を保存する条件。動いたかではない）
      //   ・deployState … 'ready'（動いたと確かめた）／'error'（新しい版が起動に失敗）／'pending'（待つ時間のうちに
      //     動かなかった）／'unknown'（確かめられなかった）。'ready' 以外では古い保存場所の鍵を消していない
      //   ・url / readyState / errorCode … 確かめた結果
      //   ・warnings … 見逃してはいけない知らせ（まだ動いていない・確かめられなかった・鍵を片づけられなかった）
      //   ・message … deployState:'error' のときの本文（ok は true のまま）
      //   ・storagePermissionId / storageProjectName … **使わない**（旧い画面の片づけ用の互換。main が古い鍵を
      //     片づけ切れなかったときだけ入る。次に動いたと確かめられた公開で片づく）
      // 待っている間の進み具合・閉じて開き直したあとの結果は projectOps（上）から読む。
      publish(projectDir: string, opts: { token: string; workspaceId: string; projectId?: string; name: string; envs?: Array<{ key: string; value: string; type?: 'plain' | 'secret' }>; healthCheck?: { enabled: boolean; path: string; port: number | null }; withStorage?: boolean }): Promise<{ ok: boolean; projectId?: string | null; deploymentId?: string | null; storagePermissionId?: string; storageProjectName?: string; executed?: string[]; message?: string; detail?: string; deployState?: 'ready' | 'error' | 'pending' | 'unknown'; readyState?: string; errorCode?: string; url?: string; warnings?: string[] }>
      /**
       * この公開先の古い鍵を片づける（**動いたと確かめてから呼ぶこと**）。
       * ほかの公開先（AppRun）の鍵には触れない。
       * 2026-09-29: 公開のあとの片づけは main（`publish`）が行うので、**画面はもう呼ばない**。口は互換のために残してある。
       */
      cleanUpKeys(opts: { projectName: string; keepId: string }): Promise<{ ok: boolean; deleted?: number; message?: string }>
      status(projectId: string, token: string): Promise<{ ok: boolean; url?: string | null; readyState?: string | null; errorCode?: string | null; runtime?: { status: string | null; detail: string | null; syncedAt: string | null }; message?: string }>
      // A-5: env/ヘルスチェックの変更を再公開（ビルドし直し）なしで反映する高速経路（PATCH /env・PUT /health-check → POST /restart）。
      // detail は失敗時の生API応答（診断用）。noop=true は HANAMII 側で変更がなく再起動が不要だった場合。
      restart(projectId: string, opts: { token: string; envs?: Array<{ key: string; value: string; type?: 'plain' | 'secret' }>; healthCheck?: { enabled: boolean; path: string; port: number | null } }): Promise<{ ok: boolean; noop?: boolean; unconfirmed?: boolean; envsSaved?: boolean; healthCheckSaved?: boolean; message?: string; detail?: string }>
      /**
       * HANAMII のプロジェクトを削除し、続けて**保存場所も片づける**
       * （2026-09-25 検分。バケット・このプロジェクトのデータ・`koto-<名前>-hanamii` の鍵）。
       *
       * 引数は 3つとも必須（共用型・専有型と同じ形）。`confirmed` が true でなければ、main は何も呼ばずに断る。
       * `projectId` は、プロジェクトの記録（.sakuraide.json）が指すものと一致するときだけ消すための照合。
       * 公開の記録（📡 の行・projectId）は **main が**、全部片づいた回だけ消す（画面は消さない）。
       *
       * - `appDeleted` … HANAMII のプロジェクトは消えた。**保存場所だけ失敗しても true**
       *   （`ok:false` だけを見て記録を残すと、存在しない公開が 📡 一覧に並び続ける）
       * - `executed` … 片づけたこと・片づけ切れなかったことの一覧（画面にそのまま出す）
       * - `remainingBucket`／`remainingBuckets` … まだ残っている保存場所（先頭の1件／全件。**消すまで月額が続く**）
       * - `keptBucketName`／`keptBucketNames` … 片づけたが、**バケットごとは消さなかった**保存場所
       *   （利用者が自分で置いたファイルがある・ほかのプロジェクトが使っている）。**残れば月額も続く**
       * - `deletionAccepted` … HANAMII が削除を受け付けたが、Koto が最長で約5分待っても、まだ済んだと確かめられていない（原本は 202）。このとき
       *   `ok:false`・`appDeleted:false` で、保存場所にも記録の行にも触れていない（記録に「受け付けの印」が残り、次に開いたとき自動で続ける）。専有型の `inProgress` とは別の事実
       * - `deletionReview` … `deletionAccepted` のうち、HANAMII が「この削除には確認が要る」と答えた回（Koto は待たずに止める）
       * - `shownPlacements`（opts）… 確認で見せた保存場所（名前と prefix の組）。必須。main は、この組と一致する保存場所だけを消す（0.6.24 F）。確認が「消しません」と言った保存場所には `keepData: true` が付き、main はそれを消さない。
       * - `skippedBuckets` … 見せていない・形が違うために消さなかった保存場所（残れば月額が続く）
       */
      teardown(projectDir: string, auth: { token: string }, opts: { confirmed: boolean; projectId: string; shownPlacements: Array<{ bucket: string; prefix: string; keepData?: true }> }): Promise<{
        ok: boolean; appDeleted?: boolean; executed?: string[]; remainingBucket?: string; remainingBuckets?: string[]
        skippedBuckets?: string[]
        keptBucketName?: string; keptBucketNames?: string[]; message?: string
        keptBucketsUsedByOthers?: string[]; keptBucketsWithOwnFiles?: string[]
        deletionAccepted?: boolean
        deletionReview?: boolean
      }>
      /**
       * 破棄の自動の続き。HANAMII が削除を受け付けた（202）あと、待ち切れなかった・確認が要る・Koto を終えた回の続きを、次に開いたときに自動で確かめて片づける。
       * `confirmed` も `shownPlacements` も受け取らない: main が、記録（.sakuraide.json）の「受け付けの印」を鍵の中で確かめ、印が無い・projectId が違う・
       * 複製があるときは HANAMII へも保存場所へも1本も要求を出さずに断る。消すのは、最初の破棄の確認で見せた保存場所（印の中）だけ。
       * トークンは画面が使う瞬間に読んで渡す（掟4）。返り値は `teardown` と同じ形（`deletionAccepted`＝まだ済んでいない・`deletionReview`＝HANAMII の確認が要る）。
       */
      resumeTeardown(projectDir: string, auth: { token: string }, opts: { projectId: string }): Promise<{
        ok: boolean; appDeleted?: boolean; executed?: string[]; remainingBucket?: string; remainingBuckets?: string[]
        skippedBuckets?: string[]
        keptBucketName?: string; keptBucketNames?: string[]; message?: string
        keptBucketsUsedByOthers?: string[]; keptBucketsWithOwnFiles?: string[]
        deletionAccepted?: boolean
        deletionReview?: boolean
      }>
      detectEnvKeys(projectDir: string): Promise<{ ok: boolean; keys: string[]; message?: string }>
      // デプロイログ取得（JSON形式）。limit 既定100・最大500。
      logs(token: string, projectId: string, opts?: { limit?: number; since?: string }): Promise<{ ok: boolean; logs?: Array<{ timestamp: string; message: string }>; message?: string }>
    }
    // Vercel（海外PaaS）連携。トークン/チームIDは中央ストア（認証情報）から renderer が渡す（方式B）。
    /** 公開済みのものを引き取る（dev-plan ④）。読み取りと、選んだあとの取り込みだけ。 */
    import: {
      /** 引き取りの候補を一覧する。 */
      list(args: { target: 'vercel' | 'sakura-apprun'; token?: string; teamId?: string }): Promise<
        { ok: true; candidates: ImportCandidate[] } | { ok: false; message: string }>
      /** 取り込む前に、何が起きるかを調べる（Git 由来ならここで断る）。 */
      inspect(args: { target: 'vercel' | 'sakura-apprun'; id: string; token?: string; teamId?: string }): Promise<
        | {
            ok: true; fileCount?: number; stripped?: string | null; files?: string[]; image?: string
            settings?: AppRunImportSettings; secretKeys?: string[]
            /** 引き継ぎの見立て（AppRun のみ）。**押す前に**URLと月額がどうなるかを言うため。 */
            adopt?: AppRunAdoptionPreview
          }
        | { ok: false; gitBacked?: boolean; message: string }>
      /** 取り込む（ここで初めてディスクへ書く）。 */
      run(args: {
        target: 'vercel' | 'sakura-apprun'; id: string; destDir: string
        token?: string; teamId?: string
        /** `'update'` のときだけ AppRun のアプリを引き継ぐ（`.sakura-cloud/` を書く）。 */
        intent?: 'update' | 'fork' | 'undecided'
      }): Promise<
        | {
            ok: true; fileCount: number; failed?: string[]; stripped?: string | null; settings?: AppRunImportSettings
            /** 取り込んだ直後の「戻れる起点」（🕘 履歴）。作れなかったときは null。 */
            historySnapshotId?: string | null
            /** 起点を作らなかった・作れなかった理由（**黙って省かない**）。 */
            historyNote?: string | null
            /** AppRun を引き継げたか（次の公開が、いま動いているアプリを更新する）。 */
            adopted?: boolean
            /** 引き継げなかった理由（**黙って省かない**）。 */
            adoptNote?: string | null
          }
        | { ok: false; message: string }>
      /** 取り込みの実況。戻り値を呼ぶと購読を解除する。 */
      onProgress(cb: (message: string) => void): () => void
    }

    /**
     * 公開の記録（`<projectDir>/.sakuraide.json`）の更新（2026-09-29）。**差分だけ**を渡す——
     * main が書く直前にディスクから読み直して当てて書くので、画面が持っている古い写しで
     * main が書いた記録（専有型の資源ID など）を消すことがない。
     * renderer は直接呼ばず、`src/renderer/projectMeta.ts` を通す。
     */
    publishMeta: {
      /** 差分を当てる。プレーンオブジェクトは再帰でマージ・それ以外は置き換え・`undefined` は取り除く。戻り値の meta は書いた結果の全体。 */
      merge(projectDir: string, patch: Record<string, unknown>): Promise<{ ok: true; meta: Record<string, unknown> } | { ok: false; message: string }>
      /** 「記録を片づける」: その公開先の記録だけを消す（専有型の資源ID・ほかの公開先・pending は残る）。 */
      forgetTarget(projectDir: string, target: string): Promise<{ ok: true; meta: Record<string, unknown> } | { ok: false; message: string }>
      /** 「確認しました」: 中断の可能性の印（publish.pending）を消す。公開が走っているあいだは `running: true` で断る。 */
      dismissInterrupted(projectDir: string): Promise<{ ok: true; meta: Record<string, unknown> } | { ok: false; message: string; running?: true }>
      /**
       * いま main が走らせている操作とその公開先（`{ op: '作成' | '削除' | '公開', target }`）。走っていなければ null。
       * `projectOps.get(projectDir).running` の op・target と**同じ記録から答える**（2026-09-29）。画面が projectOps へ
       * 移り終えたら、この口は3点セットごと消してよい。
       * `op` は記録の語で、共用型・HANAMII の破棄も専有型の削除も '削除'。画面に出す言葉は `opWordFor(op, target)`（src/shared/opWord.ts）を通す。
       */
      runningOp(projectDir: string): Promise<{ op: '作成' | '削除' | '公開'; target: RunningOpTargetShape } | null>
    }

    /**
     * プロジェクトごとの「いま走っている操作」と「終わった操作」の記録（main のメモリ上・
     * src/main/projectOps.ts）。公開・破棄・作成の8本（共用型 apply／teardown・HANAMII publish／teardown・
     * Vercel publish・専有型 create／teardown／publishApp）が**自動で**記録される。
     * **Koto を終了すると消える**（処理も止まるため）。
     *
     * 画面の使い方: 開いたとき `get`。`running` があれば進み具合を出す。`last`（と `earlier`）があれば
     * 結果と警告を出し、出したら `ack(projectDir, last.startedAt)`。開いている間は `onChanged`。
     * `onChanged` の `projectDir` は正規化した形（末尾の / なし）なので、**比べる前に自分の projectDir も
     * 末尾の / を取ってから**比べ、**別のプロジェクトの知らせは無視する**（掟11）。
     */
    projectOps: {
      /** { running: 走っている記録|null, last: 終わった直近1件（まだ見られていないもの）|null, earlier: それより前の見られていないもの（古い順） }。 */
      get(projectDir: string): Promise<ProjectOpsSnapshotShape>
      /** 結果を見せたと伝える。`upToStartedAt`（見せた記録の startedAt）を渡すと、その記録までだけ見たことにする（省略で全部）。 */
      ack(projectDir: string, upToStartedAt?: number): Promise<{ ok: true; acked: number } | { ok: false; message: string }>
      /** 記録が変わるたび（始まった・進んだ・終わった・見たことにした）届く。購読解除関数を返す。 */
      onChanged(cb: (p: { projectDir: string } & ProjectOpsSnapshotShape) => void): () => void
    }

    /**
     * 段ごとの目安（どこにどれくらい時間がかかったか・2026-10-07）。キーは段の内部名（shared/stageTiming.ts の STAGE）で、
     * **目安のある段だけ**入っている（この Mac で測れた段は最近5回の中央値・測れていない段は開発時の実測・どちらも無い段は無い）。
     * 画面は値を `readEstimate`（shared/stageEstimate.ts）で読んでから `estimateText` で文にする。読み取りだけ。
     */
    stageTiming: {
      estimates(): Promise<Record<string, import('../shared/stageEstimate').StageEstimate>>
    }

    publishScan: {
      run(projectDir: string, scope: import('../shared/publishScanTypes').PublishScanScope): Promise<import('../shared/publishScanTypes').PublishScanReply>
    }
    osv: {
      preview(projectDir: string): Promise<import('../shared/osvTypes').OsvPreview>
      check(projectDir: string, consented: boolean): Promise<import('../shared/osvTypes').OsvCheckReply>
    }

    vercel: {
      /** 疎通テスト。`warn: true` は「トークンは有効だが、公開する範囲が見えていない」。 */
      testConnection(token: string, teamId?: string): Promise<{ ok: boolean; warn?: boolean; status?: number; message?: string }>
      /**
       * 公開する前の確認（**何も作らず、何も送らない**）。
       * `canPublish` が false なら、公開しても壊れると分かっている。
       */
      preflight(projectDir: string): Promise<{
        ok: boolean
        canPublish?: boolean
        summary?: string
        checks?: { id: string; label: string; status: 'ok' | 'warn' | 'ng'; note: string; fix?: 'reset-registry' | 'ask-ai' | 'ai-fix'; fixPrompt?: string; unusedFiles?: string[] }[]
        message?: string
      }>
      // ファイルアップロード→デプロイ作成→READYまでのポーリングを main 側で一括して行い、完了後に結果を返す
      // （MVP: 途中経過は返さない。detail は失敗時の生API応答＝JSON短縮・診断用）。
      // `notice` は「公開はできたが、利用者に伝えるべきことが残っている」ときの一言
      // （初回の公開では、Vercel 側にプロジェクトが無いため保存場所の設定が次の公開から効く）。
      publish(projectDir: string, opts: { token: string; teamId?: string; name: string }): Promise<{ ok: boolean; deploymentId?: string | null; url?: string | null; readyState?: string | null; message?: string; detail?: string; notice?: string }>
      // 公開中の進捗メッセージを購読する。戻り値の関数で購読解除。
      onProgress(cb: (msg: string) => void): () => void
    }
    // GitHub保存（バックアップ・共有・P3-⑬）。トークンは中央ストア（認証情報）から renderer が渡す（方式B）。
    github: {
      test(token: string): Promise<{ ok: boolean; login?: string; message?: string }>
      createRepo(token: string, name: string): Promise<{ ok: boolean; repoFullName?: string; message?: string }>
      save(projectDir: string, token: string, repoFullName: string, message?: string): Promise<{
        ok: boolean
        commitSha?: string
        savedCount?: number
        excluded?: Array<{ path: string; reason: 'env' | 'size' }>
        message?: string
      }>
      status(token: string, repoFullName: string): Promise<{ ok: boolean; login?: string; message?: string }>
    }
    // Claude（Anthropic API）連携（C系 C1）。キーは中央ストア（認証情報）から renderer が渡す（方式B）。
    claude: {
      test(token: string): Promise<{ ok: boolean; modelCount?: number; message?: string }>
      // Agent SDK のネイティブCLIバイナリがパッケージから実行できるか確認する（開発者向け・スモークテスト用）。
      binaryCheck(): Promise<{ ok: boolean; version?: string; path?: string; message?: string }>
      // Claudeモデル一覧のライブ取得（GET /v1/models）。起動時に実際の提供ラインナップを取得し、
      // renderer側の埋め込み表（claudeMode.ts CLAUDE_MODELS）を置き換えるために使う（useClaudeModels フック）。
      models(token: string): Promise<{ ok: boolean; models?: { id: string; displayName: string; createdAt: string }[]; message?: string }>
      // Claude頭脳モード（C2a/C2b）: query() を開始する。ハンドラは即 {ok:true} を返し、
      // 応答本体は onStream の連続イベント（claude:stream）として届く。
      // aiEngineKey は search_docs ツール用（方式B: renderer が使う瞬間に読んで渡す。無ければ null）。
      // model は C2c（Claudeモデル選択）: 送る回のプロジェクトの記憶 → 既定で決めたモデルID（projectAi.ts の resolveAiChoice）。
      // images は C2d: ユーザーが添付した画像（data URL配列・空配列可）。1枚以上あればClaude自身が
      // 直接画像を読む（main側 agent.ts がストリーミング入力モードへ切り替える）。
      // writeMode は W-18: 「✋ 毎回確認」なら、Write/Edit/Bash の前に承認ダイアログを出す
      // （さくらのAI Engine 経路と同じ approval:* の仕組みを使い回す）。'auto' | 'confirm'。
      chatStart(projectDir: string, apiKey: string, prompt: string, images: string[], snapshotId: string, resumeSessionId: string | null, aiEngineKey: string | null, model: string, writeMode: string, rag: { tags: string[] } | null, turn: string, standardInstruction: string): Promise<{ ok: boolean; busy?: boolean; message?: string }>
      // 進行中の Claude セッションを中断する。turn は止める回の印（合わなければ何もしない）。
      chatCancel(turn: string): Promise<{ ok: boolean; stopped?: boolean }>
      // open_preview の知らせへの返事（存在確認・拡張子の確認のうえ開いた結果の文）。id は知らせの id。
      openPreviewResult(id: string, result: string): Promise<{ ok: boolean }>
      // ストリームイベント購読。戻り値の関数を呼ぶと購読解除。
      onStream(cb: (event: ClaudeUiEvent) => void): () => void
    }
    registry: {
      saveKey(name: string, user: string, password: string): Promise<{ ok: boolean; message?: string }>
      clearKey(): Promise<{ ok: boolean; message?: string }>
      // 接続テスト（GET だけ・何も作らない）。warn のときは ok:true で、message は ⚠️ なしの文
      testLogin(name: string, user: string, password: string): Promise<{ ok: boolean; warn?: boolean; message: string }>
      hasKey(): Promise<boolean>
      // 保存済みの name/user/password を読み戻す（未保存なら null）
      loadKey(): Promise<{ name: string; user: string; password: string } | null>
    }
    // さくらのVPS 公開機能 V1a（手順1 接続の2ルート）。方式B: 秘密鍵・パスワードは中央ストア（認証情報）／
    // renderer側stateから渡す（main には保存しない）。AIチャットのツールには一切公開しない（docs/vps-plan.md §2.5）。
    vps: {
      generateKeypair(): Promise<{ ok: boolean; publicKey?: string; privateKey?: string; message?: string }>
      // ルートA用: コンパネ「マイスクリプト」に貼る初期設定スクリプトを生成する（公開鍵のみ埋め込み・秘密情報なし）。
      buildStartupScript(publicKey: string): Promise<{ ok: boolean; script?: string; message?: string }>
      // ホスト鍵の指紋を取得する（TOFU用）。呼び出し側が .sakuraide.json へ記録する。
      scanHostKey(host: string, port: number): Promise<{ ok: boolean; fingerprint?: string; keyLine?: string; message?: string }>
      // 鍵認証で疎通確認する。fingerprint は記録済みの既知の値（不一致なら接続を中断してエラーになる）。
      testConnection(host: string, port: number, user: string, privateKey: string, fingerprint: string): Promise<{ ok: boolean; message?: string }>
      // ルートB用: 初回のみパスワードで鍵を設置する（sshd強化は含まない）。成功時は fingerprint（今回判明した
      // ホスト鍵指紋。呼び出し側が初回記録に使う）を返す。
      installKeyWithPassword(host: string, port: number, user: string, password: string, publicKey: string): Promise<{ ok: boolean; fingerprint?: string; message?: string }>
      // 鍵認証の疎通確認（testConnection）が取れた後にだけ呼ぶこと（締め出し防止・順序保証）。
      hardenSshd(host: string, port: number, user: string, privateKey: string, fingerprint: string): Promise<{ ok: boolean; message?: string }>
    }
    // さくらのAppRun 専有型（roadmap #23）。段階1（下調べ・GETのみ）に加え、
    // 段階2「作る」＋段階4「破棄」を持つ。
    // auth は cloud.loadKey() 等で読んだ token/secret をそのまま渡す（方式B・main には保存しない）。
    apprunDedicated: {
      // 接続テスト（roadmap #35）＝共用型 cloud.testConnection と同じ「チェックリスト」の形。
      // (1) 専有型API 参照（制限・プラン） (2) コンテナレジストリ 一覧 (3) 請求（コスト）参照。
      // W-38（2026-09-27 決定）: 専有型はすでに手順8でアプリを公開でき、公開にレジストリの権限が要るため、
      // 共用型と同じくここでも確かめる（以前の「まだ確認しない」注記は消した）。
      testConnection(auth: { token: string; secret: string }): Promise<{
        ok: boolean
        checks: {
          api: { ok: boolean; status?: number; message?: string }
          registry: { ok: boolean; status?: number; message?: string }
          billing: { ok: boolean; status?: number; message?: string }
          storage: { ok: boolean; status?: number; message?: string }
        }
      }>
      limits(auth: { token: string; secret: string }): Promise<{ ok: true; data: unknown } | { ok: false; message: string; detail?: string }>
      // ワーカとロードバランサのプランをまとめて返す（それぞれ独立に成否を持つ）。
      plans(auth: { token: string; secret: string }): Promise<{
        worker: { ok: true; data: unknown } | { ok: false; message: string; detail?: string }
        lb: { ok: true; data: unknown } | { ok: false; message: string; detail?: string }
      }>
      clusters(auth: { token: string; secret: string }): Promise<{ ok: true; data: unknown } | { ok: false; message: string; detail?: string }>
      // GET /zone（さくらのクラウドのゾーン一覧。roadmap #28）。手順5のゾーン選択式化に使う。GETのみ。
      zones(auth: { token: string; secret: string }): Promise<{ ok: true; data: unknown } | { ok: false; message: string; detail?: string }>
      // 段階2「作る」: クラスタ→ASG→LB の順で作り、各段の成功直後に .sakuraide.json へ記録する。
      // 同意（consentedAt）が記録に無ければ main 側が API を一度も呼ばずに中止する。
      // opts.confirmed は「確認ダイアログを通ったか」の印（2026-09-10 レビューの修理・A）。
      // confirmed !== true なら main 側は API を一切呼ばず stage:'consent' で中止する。
      create(projectDir: string, auth: { token: string; secret: string }, spec: {
        name: string
        ports: { port: number; protocol: 'http' | 'https' }[]
        servicePrincipalID: string
        letsEncryptEmail?: string
        zone: string
        workerServiceClassPath: string
        minNodes: number
        maxNodes: number
        lbServiceClassPath: string
      }, opts?: { confirmed?: boolean }): Promise<{
        ok: boolean
        stage: 'consent' | 'invalid' | 'existing' | 'record' | 'limits' | 'cluster-create' | 'cluster-verify' | 'asg-create' | 'asg-verify' | 'lb-create' | 'lb-verify' | 'done'
        message: string
        clusterID?: string | null
        asgID?: string | null
        loadBalancerID?: string | null
        // 段ごとの所要時間と合計（2026-10-07・「かかった時間を見る」に出す）。段を渡さなかった・早く止まったときは無い。
        // 閉じて開き直したときは projectOps の記録（result.extra.stageTimings）から同じ形で出す。
        stageTimings?: import('../shared/stageTiming').StageTimings
      }>
      // 段階4「破棄」: 記録にある ID だけを アプリ→LB→ASG→クラスタ の順で削除する
      // （B・2026-09-17でコメントを実装（apprunDedicatedApply.ts teardownFlow）に合わせて訂正。
      // 以前は「LB→ASG→クラスタ」と書いていたが、実装はアプリの段が先頭にある）。
      // opts.confirmed は上と同じ意味。共通の骨（main の cloud/teardownShell.ts）に載っている（0.6.22 段階3B-1）。
      // opts は必須（`?` のままだと、確認の印を付け忘れた呼び出しが型で止まらない。HANAMII・共用型と同じ）。
      // opts.shownPlacements は確認で見せた保存場所（名前と prefix の組）。必須。main は、この組と一致する保存場所だけを消す（0.6.24 F）。確認が「消しません」と言った保存場所には `keepData: true` が付き、main はそれを消さない。
      // skippedBuckets は、見せていない・形が違うために消さなかった保存場所（残れば月額が続く）。
      // #39: 各段は一覧から消えるまで待つ。待ち切れず(timeout)止まったときだけ inProgress が立つ
      // （「まだ残っています」＝失敗、とは区別する。画面は黄色い注意＋再開導線を出す）。
      // opts.shownLeftoverMarks は、「記録を外す」確認（資源の ID が無く、設定に名前のある保存場所が無い回）で名前を挙げた印。その確認を出した回だけ付く。main は、記録の印とこの名前が全部一致するときだけ印を外す（保存場所は削除しない）。
      teardown(projectDir: string, auth: { token: string; secret: string }, opts: { confirmed: boolean; shownPlacements: Array<{ bucket: string; prefix: string; keepData?: true }>; shownLeftoverMarks?: string[] }): Promise<{
        ok: boolean
        executed: string[]
        message: string
        skippedBuckets?: string[]
        // 2026-09-24 検分の指摘5: storageBucket は**保存場所だけ**毛色が違う（IDではなくバケット名）。
        // 片づけに失敗した回、ここが空のままだと画面の「残っています＝課金が続きます」に1件も出ない。
        remaining: { applicationID?: string; loadBalancerID?: string; asgID?: string; clusterID?: string; storageBucket?: string }
        inProgress?: { applicationID?: string; loadBalancerID?: string; asgID?: string; clusterID?: string }
        // 2026-09-24 検分の指摘4・9・13: 計算資源（アプリ・LB・ASG・クラスタ）は消し切れたか。
        // 保存場所だけが失敗すると ok は false だが、アプリは消えている（結果欄の管理画面への導線などが使う）。
        // 公開記録（📡 の行）を消すかには使わない: 消すのは保存場所まで片づいた ok の回のうち、何かを消した回だけ（main の shouldForgetPublishRecord。
        // D1=1・0.6.22 段階3B-1。保存場所だけ残った回と、何も消さなかった keptOnly の回は行を残し、📡 から押し直せる。画面は消さない）。
        appDeleted?: boolean
        // 保存場所が2件以上で途中で止まった回の、残りの全件（HANAMII の remainingBuckets と同じ。先頭は止まった1件で remaining.storageBucket と同じ。0.6.22 段階3B-2）。
        remainingBuckets?: string[]
        // 片づけたが、バケットごとは消さなかった保存場所（残れば月額も続く）。共用型 cloud.teardown の keptBucketName と同じ事実。
        keptBucketName?: string
        keptBucketNames?: string[]
        // 残した理由（共用型・HANAMII と同じ。ほかのプロジェクトも使っている／Koto が作ったのではないファイルがある）。
        keptBucketsUsedByOthers?: string[]
        keptBucketsWithOwnFiles?: string[]
        // 成功した回のうち、計算資源を消さず、保存場所をデータごと全部残した回だけ true。結果の見出しが「削除していません」と言い分ける。
        keptOnly?: true
        // この回に計算資源を消し終え、コンテナレジストリが残る（月額が続く）回だけ true。結果の見出しが「すべて削除しました」と言わない。
        keptRegistry?: true
        // 段ごとの所要時間と合計（2026-10-07・create と同じ）。
        stageTimings?: import('../shared/stageTiming').StageTimings
      }>
      // #39: 破棄の進捗メッセージ購読（「〜の削除を待っています（N分経過）…」を30秒ごとに1回）。
      // 戻り値の関数を呼ぶと購読解除。
      onTeardownProgress(cb: (msg: string) => void): () => void
      // いま何が作られているか（.sakuraide.json の publish.apprunDedicated）を返す。API は呼ばない。
      // 形は上部の ApprunDedicatedRecordShape（D-4 でアプリの記録 applicationID 等が増えた）。
      state(projectDir: string): Promise<ApprunDedicatedRecordShape>
      // 削除の確認が言う「残るコンテナレジストリ」の事実（state.json を読むだけ。結果と同じ読み口。投げない）。
      registryFacts(projectDir: string): Promise<{ name: string | null; origin: 'owned' | 'adopted' | 'unknown'; users: string[] | null; sharedApps: boolean }>
      /**
       * #38「手順7 ログ・メトリクス」: 専有型はクラスタ単位ではなく**プロジェクト単位**
       * （resource_id を送らない・5-12実測）。6 variant（logs 3・metrics 3）それぞれの
       * 接続状況と、logs/metrics ごとの `action`（共用型 cloud.telemetryStatus と同じ形。
       * 'none'＝全部繋がっている／'route'＝置き場はあるので繋ぐだけ／'ask'＝置き場が無く
       * 同意が要る）を返す。**何も作らない**（GETのみ）。
       */
      telemetryStatus(auth: { token: string; secret: string }): Promise<
        | {
            ok: true
            variants: { variant: string; label: string; kind: 'logs' | 'metrics'; routed: boolean }[]
            actions: {
              logs: { kind: 'none'; note?: string } | { kind: 'route'; storageId: string } | { kind: 'ask'; note: string }
              metrics: { kind: 'none'; note?: string } | { kind: 'route'; storageId: string } | { kind: 'ask'; note: string }
            }
          }
        | { ok: false; message: string; detail?: string }
      >
      /**
       * 専有型（プロジェクト単位）の、指定した種類の未接続 variant を繋ぐ。
       * `opts.consented` は「費用に同意する」ボタンを押したときだけ `true` を渡す
       * （共用型 cloud.enableTelemetry と同じ約束）。渡さない・false のときは、置き場が
       * 無ければ初期化を呼ばずに `needsConsent: true` を返す。
       */
      enableTelemetry(auth: { token: string; secret: string }, kind: 'logs' | 'metrics', opts?: { consented?: boolean }): Promise<
        { ok: true } | { ok: false; needsConsent?: boolean; message?: string; detail?: string }
      >
      // ── 手順8「アプリを公開する」（D-4）────────────────────────────────────────
      /**
       * 前提を1回で返す（GET のみ・何も作らない）。hasLetsEncryptEmail は記録に clusterID があり auth が
       * 使えるときだけ確かめ、取れなければ null（画面は null を false と同じに扱いメール欄を出す）。
       * envReady は env.json があるか（無ければ「公開の設定を作る」を出す）。
       */
      appStatus(projectDir: string, auth: { token: string; secret: string }): Promise<
        | { ok: true; hasLetsEncryptEmail: boolean | null; envReady: boolean; port: number | null; envCount: number; record: ApprunDedicatedRecordShape }
        | { ok: false; message: string }
      >
      /**
       * 手順8「🔄 IP を取り直す」（D-5・2026-09-16）: 記録の clusterID/asgID/loadBalancerID で LB ノードの一覧を
       * 1回引き、DNS の A レコードに向ける**素の IP**（`59.106.222.212/24` → `59.106.222.212`）を記録
       * （lbAddresses）して返す。GET と記録の書き込みだけ・何も作らない・待たない。空なら記録は触らず
       * ok:false（「まだ付いていません」）。ノードのアドレスは付くまで数分かかることがある（5-13）。
       */
      lbAddresses(projectDir: string, auth: { token: string; secret: string }): Promise<
        | { ok: true; lbAddresses: string[] }
        | { ok: false; message: string }
      >
      /**
       * 手順8「🔎 公開先と https を確かめる」（O-1・2026-09-17）: 記録のホスト名へ実際に繋ぎ、
       * ドメインの向き先・証明書・ブラウザで開けるか・アプリの応答の**4つを別々に**調べる
       * （DNS を設定したあとに押す。手順8の公開直後の確認は DNS を向ける前に走るので、そちらには
       * 足せない＝時間軸が違う）。**読むだけ・何も作らない・鍵は要らない。**
       * lines は画面にそのまま並べる行（判断は shared/publishVerify.ts の siteCheckLines）。
       */
      checkSite(projectDir: string): Promise<
        | {
            ok: true
            host: string
            dns: import('../shared/publishVerify').DnsCheck
            cert: import('../shared/publishVerify').CertCheck
            httpsOpen: import('../shared/publishVerify').HttpsOpenCheck
            app: import('../shared/publishVerify').DedicatedVerifyOutcome | null
            resolved: string[] | null
            recorded: string[]
            issuer: string | null
            lines: string[]
          }
        | { ok: false; message: string }
      >
      /**
       * 記録済みのクラスタの上にアプリを公開する（イメージの組み立て→レジストリへ push→アプリ/バージョン作成→有効化）。
       * opts.confirmed は「確認ダイアログを通ったか」の印。confirmed !== true なら main 側はイメージの組み立てにも
       * API にも入らず stage:'consent' で中止する。stage:'image' はイメージの段の失敗（hint:'reset-registry' は
       * レジストリの接続情報が古い印。画面は共用型タブの「レジストリを設定し直す」ボタンへ誘導する案内文を
       * 出すだけで、ボタン自体は複製しない）。成功時の url は `https://<host>/`、lbAddresses は
       * DNS の A レコードに向ける IP（取れなかったときは無い）。
       */
      publishApp(projectDir: string, auth: { token: string; secret: string }, input: {
        host: string
        cpu: number
        memory: number
        fixedScale: number
        healthCheckPath?: string
        letsEncryptEmail?: string
      }, opts?: { confirmed?: boolean }): Promise<{
        ok: boolean
        stage: import('../main/cloud/apprunDedicatedAppApply').PublishAppStage
        message: string
        applicationID?: string
        version?: number
        url?: string
        lbAddresses?: string[]
        /**
         * D-7: 公開のあと、アプリが本当に応答したか（確認をとばしたときは付かない）。
         * 画面は publishHeadline（shared/publishLabels.ts）でこの値から見出しを決める。
         */
        verify?: import('../shared/publishVerify').DedicatedVerifyOutcome
        /**
         * D-8: verify が `no-backend` のときだけ引く「いまのコンテナの様子」。
         * 引けなかったときは付かない（0件＝1つも動いていない、と区別する）。
         * 200 でも応答が原本の形でなければ「引けなかった」扱い（分からないものを0件として出さない）。
         * 画面は containerStateSummary（shared/publishLabels.ts）で1行にして描く。
         */
        containerStates?: { state: string; status: string }[]
        warnings?: string[]
        detail?: string
        hint?: 'reset-registry'
        // 段ごとの所要時間と合計（2026-10-07・create と同じ）。
        stageTimings?: import('../shared/stageTiming').StageTimings
      }>
      /** 公開の進捗メッセージ購読（onTeardownProgress と同じ形）。戻り値の関数を呼ぶと購読解除。 */
      onPublishProgress(cb: (msg: string) => void): () => void
    }
    // 📚 資料（さくらのAI Engine RAG API）。apiKey は認証情報の中央ストアから renderer が渡す（方式B）。
    rag: {
      list(apiKey: string, opts?: { page?: number; pageSize?: number; name?: string; tag?: string }): Promise<{ ok: boolean; meta?: RagPageMeta; documents?: RagDocument[]; error?: string }>
      get(apiKey: string, id: string): Promise<{ ok: boolean; document?: RagDocument | null; error?: string }>
      upload(apiKey: string, args: { filePath?: string; content?: string; filename: string; name?: string; tags?: string[] }): Promise<{ ok: boolean; document?: RagDocument | null; error?: string }>
      update(apiKey: string, id: string, fields: { name?: string; tags?: string[] }): Promise<{ ok: boolean; document?: RagDocument | null; error?: string }>
      delete(apiKey: string, id: string): Promise<{ ok: boolean; error?: string }>
      chunks(apiKey: string, documentId: string, opts?: { page?: number; pageSize?: number }): Promise<{ ok: boolean; meta?: RagPageMeta; chunks?: RagChunk[]; error?: string }>
      query(apiKey: string, args: { query: string; tags?: string[]; topK?: number; threshold?: number }): Promise<{ ok: boolean; hits?: RagQueryHit[]; error?: string }>
      chat(apiKey: string, args: { query: string; chatModel: string; tags?: string[] }): Promise<{ ok: boolean; answer?: string; sources?: RagQueryHit[]; error?: string }>
      // R3: Webから作った資料のローカル控えフォルダ（userData/knowledge）の絶対パスを取得（無ければ作成）
      knowledgeDir(): Promise<string>
    }
    win: {
      setDirty(dirty: boolean): void
      // 実行中状態をメインプロセスに通知。busy/label は「何かしら実行中か」（自動更新の再起動
      // ゲートに使う）、closeBlockingBusy/closeBlockingLabel は「閉じると本当に中断されるか」
      // （終了時の「実行中です」警告に使う。B'-3d-3: AI応答は main で完走するため対象外）。
      // closeBlockingDetail/closeBlockingConfirm はその警告文言の差し替え（roadmap #14）。
      setBusy(busy: boolean, label: string, closeBlockingBusy: boolean, closeBlockingLabel: string, closeBlockingDetail: string, closeBlockingConfirm: string): void
      onSaveAll(cb: (route: import('../shared/closeRoute').CloseRoute) => void): () => void
      quitAfterSave(): Promise<void>
    }
    // 「前の状態に戻す」（P2-⑧）。作業単位のスナップショット一覧・復元。
    backup: {
      snapshotBeforeWrite(projectDir: string, snapshotId: string, rel: string, newContent: string, label?: string): Promise<{ ok: boolean; backedUp: boolean; message?: string }>
      list(projectDir: string): Promise<{ ok: boolean; snapshots: BackupSnapshotSummary[]; message?: string }>
      restore(projectDir: string, snapshotId: string): Promise<{ ok: boolean; restored?: string[]; deleted?: string[]; failed?: string[]; failedReason?: string; preRestoreSnapshotId?: string; message?: string }>
    }
    // チャット履歴のファイル保存。IDEのプロジェクト別は `<project>/.sakuraide/chat.json`、
    // 単独チャット（ChatApp）は `<workspace>/.sakuraide/chats/chat-app.json`。JSON文字列をそのまま読み書きする。
    chat: {
      // ⚠️ B'-3c で持ち主が main（src/main/chat/convStore.ts）へ移り、ChatPanel はもう
      // loadProject/saveProject を呼ばない（下の load/ops に置き換わった）。
      loadProject(projectDir: string): Promise<{ ok: boolean; json: string | null; message?: string }>
      saveProject(projectDir: string, json: string): Promise<{ ok: boolean; message?: string }>
      loadApp(workspaceDir: string): Promise<{ ok: boolean; json: string | null; message?: string }>
      saveApp(workspaceDir: string, json: string): Promise<{ ok: boolean; message?: string }>
      /** B'-3c: IDEのプロジェクト別チャットの読み込み。ファイルが無ければ messages は null
       *  （空配列と区別する。src/renderer/chatConvClient.ts の旧localStorage移行判定に使う）。
       *  記録が壊れていた回は、読めた分（途中の壊れた行の手前まで）を messages に、何も読めなければ null を返し、
       *  どちらも unreadable で「無い」と区別できる（写しの名前を運ぶ。作れなかった回は backupName が null）。読めた回は unreadable が null。
       *  読めた回でも、同じフォルダに読めなかった記録の写しが残っていれば、その名前を copies で運ぶ。 */
      load(projectDir: string): Promise<
        | { ok: true; messages: import('../shared/chatTurn').TurnMessage[] | null; unreadable: import('../shared/chatUnreadable').UnreadableChat | null; copies?: string[] }
        | { ok: false; messages: null; message: string }
      >
      /** B'-3c: 会話への書き換え（src/renderer/chatConvClient.ts の Op と同じ形）を main へ送る。 */
      ops(projectDir: string, ops: unknown[], opts?: { flushNow?: boolean }): Promise<{ ok: true } | { ok: false; message: string }>
      /**
       * B-1a: main の convStore が会話を1件当てるたびに届く通知（画面更新経路の押し出し口）。
       * renderer 発の書き換え（上の ops）・main のターンの出来事（chatTurn.start）・
       * 🕘「元に戻す」の記録、すべてこれ1本に集約されている（chat:appended は廃止）。
       * op は当てた1件そのもの、length は当てた直後の件数
       * （画面側の同期照合に使う・src/shared/chatEvents.ts の viewSyncDecision）。
       * 購読解除関数を返す（fs.watchDir と同じ作り）。
       */
      onApplied(cb: (p: {
        projectDir: string
        op: import('../shared/chatEvents').ChatEvent<import('../shared/chatTurn').TurnMessage>
          | { kind: 'replaceAll'; messages: import('../shared/chatTurn').TurnMessage[] }
        length: number
      }) => void): () => void
    }
    /**
     * モデルの「ツール対応」「画像対応」学習キャッシュ（B'-3d-1a）。持ち主は main の
     * src/main/learningStore.ts（userData/learning.json）。renderer は起動時に get() で
     * 写しを作り、onChanged() の押し出しで最新化する（src/renderer/learningMirror.ts）。
     */
    learning: {
      get(): Promise<{
        toolSupport: import('../shared/modelLearning').LearnStore
        visionSupport: import('../shared/modelLearning').LearnStore
      }>
      record(kind: 'tool' | 'vision', model: string, supported: boolean): Promise<void>
      forget(kind: 'tool' | 'vision', model?: string): Promise<void>
      /** 旧 renderer/localStorage からの片道移行。main 側が「新しい at だけ勝つ」ため、
       *  何度呼んでも安全（primeLearningMirror が起動のたび呼ぶ）。 */
      migrate(payload: { toolSupport?: unknown; visionSupport?: unknown }): Promise<void>
      /** main が学習記録を変えるたび届く通知（chat.onApplied と同じ作法）。
       *  購読解除関数を返す（fs.watchDir と同じ作り）。 */
      onChanged(cb: (snapshot: {
        toolSupport: import('../shared/modelLearning').LearnStore
        visionSupport: import('../shared/modelLearning').LearnStore
      }) => void): () => void
    }
    /**
     * 単独チャット（ChatApp）のセッション索引（B'-3e-a）。持ち主は main の
     * src/main/appSessionsStore.ts（`<workspace>/.sakuraide-app-chat/sessions.json`）。
     * メッセージ本文は含まない（各セッションの擬似 dir を chat.load/chat.ops（convStore.ts）へ
     * そのまま渡す。src/shared/appChatDirs.ts の sessionDir・renderer/chatConvClient.ts を再利用する）。
     */
    appSessions: {
      /** 一覧。索引のファイルが読めなかった回は sessions が空で、unreadable が写しの名前を運ぶ
       *  （作れなかった回は backupName が null）。読めた回は unreadable が null。 */
      list(workspaceDir: string): Promise<{
        sessions: { id: string; title: string; model: string; createdAt: number }[]
        unreadable: import('../shared/chatUnreadable').UnreadableChat | null
      }>
      create(workspaceDir: string, meta: { id: string; title: string; model: string; createdAt: number }): Promise<void>
      rename(workspaceDir: string, id: string, title: string): Promise<void>
      setModel(workspaceDir: string, id: string, model: string): Promise<void>
      delete(workspaceDir: string, id: string): Promise<void>
      /** その会話専用のプロジェクトを用意する（2026-09-04・掟11: チャットからの保存を無関係な
       *  プロジェクトへ流し込ませないための修正）。既にあれば作り直さず同じものを返す（created:false）。 */
      ensureProject(workspaceDir: string, id: string, projectWorkspaceDir: string, title: string): Promise<{
        ok: boolean; projectDir?: string; created?: boolean; name?: string; message?: string
      }>
      /** main が索引を変えるたび届く通知（learning.onChanged と同じ作法）。購読解除関数を返す。 */
      onChanged(cb: (p: { workspaceDir: string; sessions: { id: string; title: string; model: string; createdAt: number }[] }) => void): () => void
    }
    /**
     * 予算設定（sakura_budget_settings）・利用実績（sakura_usage_by_month）（B'-3d-1b）。
     * 持ち主は main の src/main/usageStore.ts（userData/usage.json）。renderer は起動時に
     * get() で写しを作り、onChanged() の押し出しで最新化する（src/renderer/usageMirror.ts）。
     * usage:check は無い（main のターンは usageStore を直接呼び、renderer 側の読み取りも
     * ミラーに対して shared/usageBudget.ts の純関数を直接呼ぶ・IPC 往復を必要としない）。
     */
    usage: {
      get(): Promise<{
        settings: import('../shared/usageBudget').BudgetSettings
        months: import('../shared/usageBudget').UsageStore
      }>
      record(fp: string, model: string, promptTokens: number, completionTokens: number): Promise<void>
      setSettings(raw: unknown): Promise<void>
      /** 消すときは { clear: true } を渡す（undefined は IPC で「省略」と区別しにくいため）。 */
      setKeyLimit(fp: string, limit: number | null | { clear: true }): Promise<void>
      reset(): Promise<void>
      /** 旧 renderer/localStorage からの片道移行。main 側の migrated フラグが縛るため、
       *  何度呼んでも二重計上しない。 */
      migrate(payload: { settings?: unknown; months?: unknown }): Promise<void>
      /** main が設定・実績を変えるたび届く通知（learning.onChanged と同じ作法）。
       *  購読解除関数を返す。 */
      onChanged(cb: (snapshot: {
        settings: import('../shared/usageBudget').BudgetSettings
        months: import('../shared/usageBudget').UsageStore
      }) => void): () => void
    }
    /**
     * 承認（approveToolCall）の main 一元化＋駐機（B'-3d-3）。持ち主は main の
     * src/main/chat/approvalStore.ts（メモリのみ）。要否判定・文面組み立ては main
     * （turnRunner.ts）が src/shared/approvalPlan.ts の純関数で行う。renderer は
     * 「渡された文面のダイアログを出して答えるだけ」の純UI（ChatPanel.tsx）。
     */
    approval: {
      /** 承認待ち一覧（画面が（再）起動したときの取りこぼし回収＝駐機の再提示に使う）。 */
      list(): Promise<{ id: string; dir: string | null; label: string }[]>
      /** 許可=true／拒否=false で回答する。知らない id・二重回答は false（無視）。 */
      answer(id: string, approved: boolean): Promise<boolean>
      /** main が一覧を変えるたび届く通知（learning.onChanged と同じ作法）。購読解除関数を返す。 */
      onChanged(cb: (list: { id: string; dir: string | null; label: string }[]) => void): () => void
    }
    /**
     * チャットの打ちかけ（文・添付・「画像を使う」の印）の写し。持ち主は画面の src/renderer/composerDrafts.ts で、
     * main（src/main/composerDraftStore.ts）はメモリにだけ持つ（ディスクにも localStorage にも書かない・Koto を終えると消える）。
     */
    composerDrafts: {
      /** 置き場の変化を写す（打鍵ごと。画像は変わったときだけ）。形の違う操作は main が捨てる */
      apply(ops: readonly ComposerDraftMirrorOpShape[]): Promise<void>
      /** 写しを全部（[鍵, 下書き] の組）。画面の始まりに1回読む。読んでも写しは消えない */
      snapshot(): Promise<Array<[string, ComposerDraftShape]>>
    }
    /**
     * AI Engine 経路の1ターンを main で走らせる（B'-3b・土台の入れ替え その1）。
     * renderer 側の配線（useAiChat.ts 等）はまだこの API を呼ばない（その2で行う）。
     */
    chatTurn: {
      /**
       * `payload.spec` は直列化可能な形（`import('../shared/chatTurn').EngineTurnSpec`）。
       * main からの出来事は `handlers.onEvent`（emit）/ `handlers.onActivity` に届く。
       * main からの問い合わせは `handlers.onAsk(path, args)` を呼び、その結果（reject なら
       * エラー文言）を main へ返す。返り値の Promise は、そのターンが終わるまで解決しない。
       */
      start(
        payload: import('../shared/chatTurnRpc').TurnStartPayload,
        handlers: {
          onEvent: (ev: unknown) => void
          onActivity: () => void
          onAsk: (path: string, args: unknown[]) => Promise<unknown> | unknown
        },
      ): Promise<{ ok: boolean; endedWithError?: boolean }>
      /** 進行中のターンを止める（turnId が無ければ何もしない）。 */
      abort(turnId: string): Promise<void>
    }
  }
}
