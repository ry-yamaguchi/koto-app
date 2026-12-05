// HANAMII（国産PaaS）連携の IPC（hanamii:*）。staticServerFiles / zipProjectToBuffer もここに移動。
// deps は使わない（トークンは方式B＝renderer が引数で渡す）。
import { app, ipcMain } from 'electron'
import * as path from 'path'
import * as fs from 'fs'
import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import { HanamiiClient, extractProjectIds, extractProjectStatus, extractLogs, normalizeHealthCheck, hanamiiFailureMessage, hanamiiStatusTag, readRestartReply, type HanamiiEnv, type HanamiiHealthCheck, type HanamiiResult } from '../hanamii/client'
import { detectEnvKeysInProject } from '../envDetect'
import { issueStorageEnvFor, cleanUpOldKeysFor, storageStopBeforeSend } from '../cloud/storageForTarget'
// 公開が途中で止まったとき、いま発行した鍵を取り消す（公開の側の守り）。破棄の保存場所の片づけは hanamiiTeardown.ts に移した。
import { revokeIssuedKey } from '../cloud/storageForTarget'
import type { IpcDeps } from './types'
import { zipExcludePatterns, BUILD_CONFIG_FILES } from '../../shared/publishExclude'
import { resolvePublishRoot } from '../publishRootFs'
import { ensureDataLayer } from '../dataLayer'
// koto-data を差し替えたときの1行（文面は共用型・Vercel・専有型と同じ一元定義を通す・掟10）。
import { dataLayerUpdateLine } from '../../shared/storageNoticeText'
import { markPendingFs, clearPendingFs, writePublishRecordFs, writeHanamiiProjectIdFs, readHanamiiProjectIdFs, readPublishedUrlFs } from '../publishMetaFs'
import { readPublishedAtFs } from '../publishMetaFs'
import { withProjectLock, projectBusyMessage } from '../projectLock'
// 進捗の送り口は1つ（記録の更新を兼ねる）。公開のあと（動いたと確かめる）は hanamii/aftercare.ts。2026-09-29
import { progressReporter } from '../projectOps'
import { failureText, failureDetailOf, withFailureDetail, withHttpDetail } from '../../shared/failureText'
import { maskSecretShapes } from '../../shared/secretShapes'
import { publishButtonLabel } from '../../shared/publishLabels'
import { describeErrorCode } from '../../shared/hanamiiErrorCode'
import { wrapFailureText, joinFailureDetail } from '../../shared/failureDetail'
import { commandFailureOf } from './commandFailure'
import { waitForNewVersion, acceptedPublishRecord, confirmedPublishRecord, type NewVersionOutcome } from '../hanamii/aftercare'
// 破棄（hanamii:teardown）は hanamiiTeardown.ts に切り出した（共通の骨 teardownShell の上）。テストが registerHanamiiHandlers 経由でハンドラを取り出すので、
// 登録はここから呼び、PROJECT_MISMATCH_TEARDOWN と結果の型はここからも読めるようにしておく。
import { registerHanamiiTeardownHandler } from './hanamiiTeardown'
import { registerHanamiiResumeHandler } from './hanamiiResumeTeardown'
export { PROJECT_MISMATCH_TEARDOWN } from './hanamiiTeardown'
export type { HanamiiTeardownResult } from './hanamiiTeardown'

// ── HANAMII（国産PaaS）連携 ──────────────────────────────────────────
// HANAMII は言語マニフェスト(package.json 等)が無いと「対応言語を検出できない」と拒否する。
// 静的サイト(index.html のみ)でも公開できるよう、依存なしの最小静的サーバを同梱するためのファイルを返す。
function staticServerFiles(name: string): { name: string; content: string }[] {
  const pkg = {
    name: (name.replace(/[^A-Za-z0-9._-]/g, '-').toLowerCase() || 'app'),
    version: '1.0.0',
    private: true,
    scripts: { start: 'node .hanamii-static.js' },
  }
  const server = `// .hanamii-static.js — 静的ファイルを配信する最小サーバ（依存なし・HANAMII/AppRun 用）。
// Koto が「静的サイトを HANAMII で公開」する際に自動同梱します。ポートは環境変数 PORT。
const http = require('http'), fs = require('fs'), path = require('path');
const port = process.env.PORT || 8080, root = __dirname;
const TYPES = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.webp':'image/webp', '.ico':'image/x-icon', '.woff':'font/woff', '.woff2':'font/woff2', '.txt':'text/plain; charset=utf-8' };
http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.normalize(path.join(root, p));
  if (!f.startsWith(root)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(f, (err, data) => {
    if (err) {
      fs.readFile(path.join(root, 'index.html'), (e2, idx) => {
        if (e2) { res.writeHead(404); return res.end('Not Found'); }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(idx);
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(port, () => console.log('static server listening on ' + port));
`
  // HANAMII(AppRun基盤)はコンテナをビルドし、待受ポートを EXPOSE から判定する。
  // 自動生成 Dockerfile には EXPOSE が付かないため、EXPOSE 付きの Dockerfile を明示的に同梱する。
  const dockerfile = `FROM node:20-alpine
WORKDIR /app
COPY . .
ENV PORT=8080
EXPOSE 8080
CMD ["node", ".hanamii-static.js"]
`
  return [
    { name: 'package.json', content: JSON.stringify(pkg, null, 2) + '\n' },
    { name: '.hanamii-static.js', content: server },
    { name: 'Dockerfile', content: dockerfile },
  ]
}

// プロジェクトをZIP化する（macOS 同梱の zip を使用。node_modules 等は除外）。
// extraFiles があればアーカイブ直下へ追加同梱する（静的サイト用の最小サーバ等）。
//
// ── dropBuildConfig（2026-08-20）────────────────────────────────────────
// **Koto が Dockerfile を同梱するとき（静的サイト）だけ**、プロジェクト側の
// ビルド設定（Dockerfile / nginx.conf / .dockerignore）を外す。理由は2つ:
//   ・同じ `Dockerfile` が2つ入り、**どちらが使われるか決まらない**。
//     HANAMII は**待受ポートを Dockerfile の EXPOSE から判定する**ので（2026-07-03 実測）、
//     AI が AppRun 向けに書いた Dockerfile が拾われると公開が失敗しうる。
//   ・同梱する最小サーバは**カレントの中身をそのまま配る**ので、
//     Dockerfile や nginx.conf が公開URLから読めてしまう。
//
// **マニフェストがある場合（Nodeアプリ等）は外さない。** そのときは Koto は
// Dockerfile を同梱せず、HANAMII がプロジェクトのものを使う可能性がある。
// 外して壊れないことを確かめられていないので触らない（掟1）。
function zipProjectToBuffer(
  projectDir: string,
  extraFiles?: { name: string; content: string }[],
  dropBuildConfig = false,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // 名前は**乱数**で決める。時刻だけだと、同じミリ秒に始まった別のプロジェクトの公開と同じファイルを取り合い、
    // zip が既にあるファイルへ足して**別のプロジェクトのファイルが ZIP に混ざる**（tests/hanamiiZipTmpName.test.ts）。
    const tmp = path.join(app.getPath('temp'), `hanamii-${randomUUID()}.zip`)
    const args = ['-r', '-q', '-X', tmp, '.', '-x', ...zipExcludePatterns(dropBuildConfig ? [...BUILD_CONFIG_FILES] : [])]
    execFile('zip', args, { cwd: projectDir, timeout: 60000, maxBuffer: 8 * 1024 * 1024 }, (err) => {
      if (err) { try { fs.rmSync(tmp) } catch {}; reject(new Error(withFailureDetail('ZIP化に失敗しました。zip コマンドが必要です。', commandFailureOf(err)))); return }
      if (!extraFiles?.length) {
        try { const buf = fs.readFileSync(tmp); resolve(buf) } catch (e: any) { reject(e) } finally { try { fs.rmSync(tmp) } catch {} }
        return
      }
      // 追加ファイルを一時ディレクトリに書き、-j でパスを落としてアーカイブ直下へ追加する。
      let tmpDir = ''
      try {
        tmpDir = fs.mkdtempSync(path.join(app.getPath('temp'), 'hanamii-inject-'))
        const names = extraFiles.map(f => { const p = path.join(tmpDir, f.name); fs.writeFileSync(p, f.content); return p })
        execFile('zip', ['-jgq', tmp, ...names], { timeout: 30000 }, (err2) => {
          try {
            if (err2) { reject(new Error(withFailureDetail('静的サーバの同梱に失敗しました。', commandFailureOf(err2)))); return }
            resolve(fs.readFileSync(tmp))
          } catch (e: any) { reject(e) }
          finally { try { fs.rmSync(tmp) } catch {}; try { fs.rmSync(tmpDir, { recursive: true }) } catch {} }
        })
      } catch (e: any) {
        try { fs.rmSync(tmp) } catch {}; try { if (tmpDir) fs.rmSync(tmpDir, { recursive: true }) } catch {}
        reject(e)
      }
    })
  })
}

/** hanamii:publish が返す形（画面が読む項目だけ型にし、あとは読み流す）。 */
type HanamiiPublishReply = {
  ok: boolean
  message?: string
  detail?: string
  projectId?: string | null
  deploymentId?: string | null
  /** 互換のため（画面の旧い片づけ用）。**main が古い鍵を片づけ切れなかったときだけ**入る。 */
  storagePermissionId?: string
  storageProjectName?: string
  executed?: string[]
  /** 見逃してはいけない知らせ（まだ動いていない・確かめられなかった・鍵を片づけられなかった）。 */
  warnings?: string[]
  /** 新しい版が動いたと確かめられたか。'ready' 以外は古い保存場所の鍵を消していない。 */
  deployState?: 'ready' | 'error' | 'pending' | 'unknown'
  readyState?: string
  errorCode?: string
  url?: string
  [k: string]: unknown
}

/**
 * 画面が持っている HANAMII の projectId が、このプロジェクトの記録（.sakuraide.json）が指すものと違うとき、
 * **何もせずに断る**文（2026-09-30 検分・掟11）。画面が別のプロジェクトの projectId を持ち越したまま呼ぶと、
 * 別のプロジェクトの稼働中のアプリを上書き（公開）・削除（破棄）してしまう。最後の砦は main の側に置く。
 * この断りが出るのは、画面が projectId を持っていた（＝公開済みと見ていた）回だけなので、ボタン名は公開済みの名前（publishButtonLabel(true)）。
 */
export const PROJECT_MISMATCH_PUBLISH =
  'HANAMII のプロジェクトが記録と一致しません。何も公開していません。'
  + `【公開】を開き直し、再度「${publishButtonLabel(true)}」を押してください。`

/**
 * 失敗の応答の原文（画面の「詳細」）。JSON を短く（400 字）して、failureDetailOf（秘密の形とホームのパスを伏せ、1 行にして切る）を通す。
 * 主の文には載せず、原因の見分けに使う原文として残す。
 */
function dbg(x: unknown): string {
  let raw: string
  try { raw = JSON.stringify(x) ?? String(x) } catch { raw = String(x) }
  // 先に切らずに渡す。failureDetailOf が伏せてから切る（切れ目に秘密がまたがると、伏せの形に当たらない断片が詳細に残るため）
  return failureDetailOf(raw)
}

/**
 * 初回の作成（POST /projects）が「作られたか分からない」まま終わった回の文。作成は keepalive のストリームで返り、始まったあとの失敗は
 * 200＋本文 error で返る（公式文書: 作成・発行の結果は不明のことがある）。この回は記録を書かないので 📡 には出ない。
 */
function projectNotConfirmedMessage(name: string): string {
  return `プロジェクト『${name}』が作られたか確認できませんでした。HANAMII の管理画面で確認してください。`
}

/** errorCode の説明（表にある値だけ。表に無い値は上の文の括弧に出ているので重ねない）。無ければ ''。 */
function errorCodeSentence(code: string | null | undefined, healthCheckEnabled: boolean): string {
  const text = describeErrorCode(code, { healthCheckEnabled })
  return text && !text.startsWith('エラーコード: ') ? text : ''
}

/** 待った時間を画面の文にする（90秒未満は秒、それ以上は約N分）。 */
function waitedText(sec: number): string {
  return sec < 90 ? `${Math.max(1, sec)}秒` : `約${Math.round(sec / 60)}分`
}

/**
 * HANAMII の公開の**後段**（2026-09-29）: 依頼が受け付けられたあと、**画面に依らずに**最後まで進める。
 *
 *   (1) 新しい版が動いた（READY）と確かめる（aftercare.ts の waitForNewVersion。今回の deployment の id で見る）
 *   (2) 確かめられたら、公開記録の url を書く
 *   (3) 確かめられたら、**そのあとで**古い保存場所の鍵を片づける
 *
 * **古い鍵を消すのは、新しい版が READY になったと確かめてから**（CLAUDE.md 掟10「切り替わる前に、古いほうの
 * 足元を外さない」・2026-08-14 の 403 事故）。READY にならなかった（ERROR・時間切れ・状態を取れない・
 * どの deployment か分からない）ときは**消さず**、結果に「まだ動いていない／確かめられなかった」を正直に載せる。
 *
 * これまでは HanamiiPanel の setInterval がこれを担い、**ダイアログを閉じると行われなかった**
 * （古い鍵が残る・記録の url が null のまま）。**鍵（withProjectLock）の中で行う**——待っている間に
 * 次の公開が始まると、その公開が新しく発行した鍵を、こちらの片づけが「古い鍵」として消しかねない。
 *
 * `ok` は「依頼が受け付けられた」の意味のまま（画面が設定を保存する条件に使っている）。
 * 動いたかどうかは `deployState` で伝える。
 */
async function finishHanamiiPublish(args: {
  projectDir: string
  token: string
  requested: HanamiiPublishReply
  /** 既存のプロジェクトへの再公開か（失敗しても前の版が動き続けている場合があるため、文を分ける）。 */
  redeployed: boolean
  /** 再公開で、この版に載せるファイルをまとめた時刻（ISO）。確かめられたら、これを新しい公開日時にする（無ければ確かめた時刻）。 */
  packedAt: string | null
  /** この公開で、ヘルスチェックを有効にして送ったか（deploy_error の文に足す一文の条件。送っていなければ false＝足さない）。 */
  healthCheckEnabled: boolean
  progress: (message: string, extra?: { detail?: string }) => void
}): Promise<HanamiiPublishReply> {
  const { projectDir, requested, progress } = args
  // 依頼の段で載った知らせ（目印を置けなかった）は、後段の知らせと**重ねて**返す（後段の warnings で上書きしない）
  const { storagePermissionId, storageProjectName, warnings: carriedWarnings, ...rest } = requested
  const carried = carriedWarnings ?? []
  const hasKey = !!(storagePermissionId && storageProjectName)
  const keepNote = hasKey ? '保存場所の古いアクセスキーは残っています。' : ''
  const keepKeys = hasKey ? { storagePermissionId, storageProjectName } : {}
  const client = new HanamiiClient({ token: args.token })

  progress('新しいバージョンの起動を待っています…')
  const outcome: NewVersionOutcome = await waitForNewVersion({
    getProject: () => client.getProject(String(requested.projectId)),
    deploymentId: typeof requested.deploymentId === 'string' ? requested.deploymentId : null,
    onProgress: (label, detail) => progress(label, { detail }),
  })

  if (outcome.kind === 'ready') {
    // 公開記録の url は、READY になった応答から（HANAMII 公式 API リファレンスの案内どおり）。
    // 依頼を受け付けたときに書いた公開日時は保つ（url だけを足す）。
    // 再公開（更新）は、ここで初めて公開日時と URL が新しい版のものになる（依頼を受け付けた時点では前の版の記録のまま）。
    const confirmed = confirmedPublishRecord({
      redeployed: args.redeployed, readyUrl: outcome.url ?? null,
      recordedPublishedAt: readPublishedAtFs(projectDir, 'hanamii'), recordedUrl: readPublishedUrlFs(projectDir, 'hanamii'),
      packedAt: args.packedAt, now: new Date(),
    })
    if (confirmed) writePublishRecordFs(projectDir, 'hanamii', confirmed)
    const warnings: string[] = [...carried]
    let keysDone = !hasKey
    if (hasKey) {
      progress('保存場所の古いアクセスキーを削除しています…')
      try {
        await cleanUpOldKeysFor({ projectName: storageProjectName!, target: 'hanamii', keepId: storagePermissionId! })
        keysDone = true
      } catch {
        warnings.push('保存場所の古いアクセスキーを削除できませんでした。次回の公開で再度削除します。')
      }
    }
    return {
      ...rest, deployState: 'ready', readyState: 'READY',
      ...(outcome.url ? { url: outcome.url } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(keysDone ? {} : keepKeys),
    }
  }

  if (outcome.kind === 'error') {
    return {
      ...rest, deployState: 'error', readyState: 'ERROR',
      ...(outcome.errorCode ? { errorCode: outcome.errorCode } : {}),
      // エラーコードの説明（直し方の案内を含む）は詳細へ。古いアクセスキーが残る件は、お金・安全に関わるので警告の行に分けて残す。
      message: joinFailureDetail(
        '新しいバージョンを起動できませんでした。'
          + (args.redeployed ? '前のバージョンが動き続けている場合があります。' : ''),
        [errorCodeSentence(outcome.errorCode, args.healthCheckEnabled), outcome.errorCode ? `エラーコード: ${outcome.errorCode}` : ''].filter(Boolean).join(' '),
      ),
      ...(keepNote || carried.length > 0 ? { warnings: [...(keepNote ? [keepNote] : []), ...carried] } : {}),
      ...keepKeys,
    }
  }

  if (outcome.kind === 'pending') {
    const waited = waitedText(outcome.waitedSec)
    return {
      ...rest, deployState: 'pending',
      ...(outcome.readyState ? { readyState: outcome.readyState } : {}),
      warnings: [
        outcome.readyState
          ? `新しいバージョンが${waited}待っても起動しませんでした（状態: ${outcome.readyState}）。「↻ 状態を更新」で確認してください。${keepNote}`
          : `${waited}待っても、起動を確認できませんでした。「↻ 状態を更新」で確認してください。${keepNote}`,
        ...carried,
      ],
      ...keepKeys,
    }
  }

  return {
    ...rest, deployState: 'unknown',
    warnings: [joinFailureDetail(`起動を確認できませんでした。HANAMII の管理画面で状態を確認してください。${keepNote}`, outcome.message), ...carried],
    ...keepKeys,
  }
}

export function registerHanamiiHandlers(_deps: IpcDeps) {
  // 方式B（中央ストア一元・都度参照）: トークンは renderer が引数で渡す。main には保存しない。
  ipcMain.handle('hanamii:testConnection', async (_, token: string) => {
    if (!token) return { ok: false, message: 'HANAMII のトークンが未登録です。「認証情報」で登録してください。' }
    return new HanamiiClient({ token }).testConnection()
  })
  ipcMain.handle('hanamii:listWorkspaces', async (_, token: string) => {
    if (!token) return { ok: false, message: 'HANAMII のトークンが未登録です。「認証情報」で登録してください。' }
    try {
      const r = await new HanamiiClient({ token }).listWorkspaces()
      if (!r.ok) return { ok: false, message: (r.status === 401 || r.status === 403) ? withHttpDetail('認証に失敗しました。トークンを確認してください。', { status: r.status, body: r.data }) : hanamiiFailureMessage('取得', r) }
      const raw = (r.data as any)?.workspaces
      const workspaces = Array.isArray(raw) ? raw.map((w: any) => ({ id: String(w.id), name: String(w.name ?? w.id), role: String(w.role ?? '') })) : []
      return { ok: true, workspaces }
    } catch (e: any) {
      // 回線が切れても例外を画面へ投げない（読み込み中のまま止まる）
      return { ok: false, message: failureText(e, { readOnly: true }) }
    }
  })
  ipcMain.handle('hanamii:publish', async (_, projectDir: string, opts: { token: string; workspaceId: string; projectId?: string; name: string; envs?: Array<{ key: string; value: string; type?: 'plain' | 'secret' }>; healthCheck?: HanamiiHealthCheck; withStorage?: boolean }) => {
    // 失敗時の生応答（JSON短縮・診断用）は、モジュール先頭の dbg（failureDetailOf を通す）で detail フィールドに返し、
    // renderer 側が折りたたみ（詳細を見る）で表示する（所見11: 生JSON連結の修正。原因究明に役立つので捨てずに残す）。
    // 失敗の主の文は hanamiiFailureMessage（理由の取り出しと、2xx なのに本文の error で失敗した回の書き分け）が作る。
    // 同じプロジェクトの公開・破棄を二重に走らせない（2026-09-29・src/main/projectLock.ts）。
    // 画面を閉じて開き直して、もう一度「公開」を押すと二重に走る。とくに**projectId を保存する前
    // （初回の公開の最中）に二重に走ると、HANAMII のプロジェクトが二重に作られる**。
    // 断ったときは**外部の API を1件も呼ばない**。**開始マーカー（markPendingFs）より外側で
    // 鍵を取る**——断られた側が、走っている公開の印を後始末の finally で消さないため。
    // 進み具合は処理の記録へ通す（projectOps.ts の1つの送り口。この公開は renderer へ進捗を送っていない）。
    // 公開ダイアログを閉じて開き直した画面が、いまの段（アップロード・起動待ち…）を続きから読める。
    const progress = progressReporter(projectDir)
    const locked = await withProjectLock(projectDir, '公開', async () => {
    // 公開開始マーカー（途中で中断・失敗しても後から検知できるようにする）。main の1 invoke は
    // 完走するが、記録（下の成功時の書き込み）が起きるのは最後なので、開始時点でも分かるように
    // 残す。API呼び出しが成功/失敗いずれで終わっても、最下部の finally で必ず消す（roadmap #20）。
    markPendingFs(projectDir, 'hanamii')
    // koto-data を新しい版へ差し替えたときの1行（下の ensureDataLayer で入る。何もしていなければ空）。
    let dataLayerLine = ''
    // 再公開かどうか（失敗したとき、前の版が動き続けている場合があるかで文を分ける）。
    let redeployed = false
    // ファイルをまとめた時刻（再公開が READY と確かめられたとき、これを公開日時にする）。
    let packedAt: string | null = null
    /**
     * 公開の結果に「koto-data を差し替えた」の1行を**必ず**載せる（2026-09-25 検分の指摘13）。
     *
     * `ensureDataLayer` は 2026-09-24 から「印があって版が古いもの」を**上書き**する。
     * ここは戻り値を捨てていたので、公開ボタンを押しただけで利用者のファイルが書き換わるのに
     * 画面にも 🕘 履歴にも何も出なかった（退避も通らないので戻せない）。
     * 成功したときは `executed`（隣の `hanamii:teardown` と同じ形で、画面がそのまま並べる）、
     * 失敗したときはメッセージの末尾に足す（失敗の画面は message しか出さないため）。
     * 共用型（executed）・Vercel（notice）・専有型（warnings）の同じ守りと形を揃えてある。
     */
    const withDataLayerNote = <T extends { ok: boolean; message?: string; executed?: string[] }>(r: T): T => {
      if (!dataLayerLine) return r
      return r.ok
        ? { ...r, executed: [...(r.executed ?? []), dataLayerLine] }
        // 詳細の行を最後に保つ（後ろに足すと、詳細が最後の行でなくなり分けて描けない）
        : { ...r, message: wrapFailureText(r.message ?? '', t => [t, dataLayerLine].filter(Boolean).join('\n')) }
    }
    // ── 依頼が受け付けられるところまで（開始マーカーはここで外す）────────────────────
    // 「動いたと確かめる」後段は、開始マーカーの外で行う（依頼が通り projectId を記録した時点で、
    // 公開の途中で止まったとは言えない。後段は下の finishHanamiiPublish）。
    const requested = await (async (): Promise<HanamiiPublishReply> => {
    try {
      const token = opts?.token
      if (!token) return { ok: false, message: 'HANAMII のトークンが未登録です。「認証情報」で登録してください。' }
      if (!opts?.workspaceId) return { ok: false, message: 'ワークスペースが選択されていません' }
      const client = new HanamiiClient({ token })
      // **プロジェクトが既にあるなら、必ずそれへ再公開する**（新しく作らない）。
      // 画面が渡した projectId が第一。無ければ**ディスクの記録**（main が公開の最後に書く）で補う。
      // 公開ダイアログを閉じて開き直した画面は、記録を読む前に「公開」を押せてしまう。初回の公開が
      // 終わったあとにそこから押されると、projectId 無しで createProject がもう一度走り、
      // プロジェクトが二重に作られて記録の projectId が上書きされる（1つ目は Koto から辿れなくなる）。
      // 鍵（withProjectLock）の中で読むので、「1回目が終わったあと」の記録を必ず見る。
      //
      // ⚠️ ただし、**画面が渡した projectId は、このプロジェクトの記録が指すものと一致するときだけ**使う（2026-09-30 検分・掟11）。
      // 公開は最長およそ5分かかるようになり、その間に📡 一覧から別のプロジェクトへ切り替えると、画面が前のプロジェクトの
      // projectId を持ち越したまま、いまのプロジェクトの projectDir で「公開する」を押せた。画面の値を優先していたので、
      // **別のプロジェクトのコードを、前のプロジェクトの HANAMII の稼働中のアプリへ再デプロイして上書きした**。
      // 食い違うときは、何も送らずに断る（外部の API は1件も呼ばない・koto-data にも触らない）。ディスクが正。
      const recordedProjectId = readHanamiiProjectIdFs(projectDir)
      if (opts.projectId && opts.projectId !== recordedProjectId) {
        return { ok: false, message: PROJECT_MISMATCH_PUBLISH }
      }
      const knownProjectId: string | undefined = recordedProjectId || undefined
      redeployed = !!knownProjectId
      // 送る前に、保存場所の有無を確かめる（鍵は作らない）。無いと確かめて止めるなら、zip もアップロードも data layer も通らない
      if (opts.withStorage) {
        progress('保存場所を確認しています…')
        const pre = await storageStopBeforeSend({ projectDir })
        if (pre.stop) return { ok: false, message: pre.message }
      }
      // 静的サイト(マニフェスト無し + index.html)は HANAMII が言語を検出できず拒否するため、最小の静的サーバを同梱する。
      // 送るのは`public/` の中身（無ければプロジェクト直下＝移行前）。
      // HANAMII は **ZIPのルート直下**の言語マニフェストを見るので、根がずれると公開が拒否される。
      const root = resolvePublishRoot(projectDir)
      // **ZIP に詰める前に、koto-data を置く**（2026-09-23 検分）。AI への指示は
      // 「Koto が用意します」と約束しているので、公開の直前にも約束を果たす。
      //
      // **「既にあれば触らない」ではない**（2026-09-24 以降）。印（`// koto-data-template:`）が
      // 付いていて版が古いものは**上書きされる**ので、ここに「何度呼んでも安全」と書くのは嘘になる。
      // 書き換えたことは withDataLayerNote で公開の結果に必ず載せる（指摘13）。
      try {
        const layer = ensureDataLayer(root, projectDir)
        if (layer.replaced) dataLayerLine = dataLayerUpdateLine({ ok: true, file: layer.file, replaced: true })
      } catch { /* 置けなくても公開は続ける */ }
      const hasManifest = ['package.json', 'requirements.txt', 'pyproject.toml', 'composer.json'].some(f => fs.existsSync(path.join(root, f)))
      const hasIndex = fs.existsSync(path.join(root, 'index.html'))
      const extra = (!hasManifest && hasIndex) ? staticServerFiles(opts.name || 'app') : undefined
      // extra が付く＝Koto が Dockerfile を同梱する＝プロジェクト側のものは外す（上記）。
      progress('公開するファイルをまとめています…')
      packedAt = new Date().toISOString()
      const zip = await zipProjectToBuffer(root, extra, !!extra)
      if (!zip.length) return withDataLayerNote({ ok: false, message: '公開できるファイルが見つかりません。' })
      // マニフェストも index.html も無い＝HANAMIIが公開形態を判定できない。分かりやすく案内する。
      if (!hasManifest && !hasIndex) {
        return withDataLayerNote({ ok: false, message: '公開できる形になっていません。静的サイトは index.html、アプリは package.json などが必要です。' })
      }
      progress('アップロードしています…')
      const up = await client.createUpload(opts.workspaceId, `${opts.name || 'app'}.zip`)
      if (!up.ok) return withDataLayerNote({ ok: false, message: hanamiiFailureMessage('アップロードの準備', up), detail: dbg(up.data) })
      // 応答形の揺れに強く: { upload: {...} } でも {...} 直下でも拾う。
      const upload = (up.data as any)?.upload ?? (up.data as any)
      const uploadUrl = upload?.uploadUrl
      const uploadId = upload?.id
      if (!uploadUrl || !uploadId) return withDataLayerNote({ ok: false, message: 'アップロードURLを取得できませんでした。', detail: dbg(up.data) })
      const put = await client.uploadZip(uploadUrl, zip)
      if (!put.ok) return withDataLayerNote({ ok: false, message: `アップロードに失敗しました（HTTP ${put.status}）` })
      progress('内容を検証しています…')
      const chk = await client.checkUpload(uploadId)
      if (!chk.ok) return withDataLayerNote({ ok: false, message: hanamiiFailureMessage('アップロードの検証', chk), detail: dbg(chk.data) })
      // 応答の揺れに強く: result は直下/トップレベル どちらでも拾う。
      const result = (chk.data as any)?.result ?? (chk.data as any)
      // 「公開できない」判定を先に（HANAMIIの errors を分かりやすく表示）。checkId は canDeploy:true のときだけ返る。
      if (result?.canDeploy === false) {
        // HANAMII の文は主の文に出すので、1件ずつ秘密の形を伏せて1行・200 字に切り、件数も絞る。原文は伏せた詳細に必ず残す。
        const errs = Array.isArray(result.errors)
          ? result.errors.map((e: any) => e?.message ?? e?.type ?? '').filter((m: unknown) => typeof m === 'string' && m.trim())
            .slice(0, 10).map((m: string) => maskSecretShapes(m).replace(/\s+/g, ' ').trim().slice(0, 200)).join('\n')
          : ''
        return withDataLayerNote({
          ok: false,
          message: `公開を受け付けられませんでした:\n${errs || `${result.errorCount ?? 0}件のエラー`}`,
          detail: dbg(result.errors ?? chk.data),
        })
      }
      const checkId = result?.checkId ?? (chk.data as any)?.checkId
      if (!checkId) return withDataLayerNote({ ok: false, message: '検証結果を取得できませんでした。', detail: dbg(chk.data) })
      let envs = Array.isArray(opts.envs)
        ? opts.envs.filter(e => e && typeof e.key === 'string' && e.key.trim()).map(e => ({ key: e.key.trim(), value: e.value ?? '', type: e.type ?? 'plain' as const }))
        : undefined
      // ── データの保存を持っていく（2026-08-15）────────────────────────
      // データはオブジェクトストレージにあり、**計算とは別の場所**にある。
      // 鍵を発行して環境変数で渡せば、AppRun で作ったデータをそのまま読める。
      // **シークレットはここ（main）で受け取り、そのまま HANAMII へ渡し切る。**
      // renderer には渡さず、ディスクにも書かない（掟4）。
      let storagePermissionId: string | null = null
      let storageProjectName = ''
      // 目印（.koto-keep）を置けなかったときの知らせ（issueStorageEnvFor が置き直す。公開が受け付けられた回の結果に載せる）
      let storageMarkerNote: string | undefined
      /**
       * 公開が途中で止まったときに、**いま発行したばかりの鍵だけ**を取り消す
       * （2026-09-25 検分の指摘14。専有型・Vercel・共用型 apply.ts の `revokeJustIssuedKey` と同じ形）。
       *
       * 片づけ（`cleanUpOldKeysFor`＝下の `hanamii:cleanUpKeys`）は**公開が成功して、READY まで
       * 確かめられたときにしか走らない**。だから途中で止まった回の鍵は誰も片づけず、
       * ビルドが直らない間に押した回数だけ「バケットへ読み書きできる本物の鍵」が溜まる
       * （実機で5件・src/shared/storageKeys.ts 冒頭）。
       *
       * **呼んでよいのは createProject / redeploy が通る前だけ。** 版（デプロイ）が作られたあとは、
       * その版があとから立ち上がって**この鍵で動き出す**ので、取り消すと 403 で落ちる
       * （2026-08-14 の事故と同じ形）。**消すのは引数の1件だけ**なので、古い鍵には触れない。
       * 後始末の失敗で公開の結果を変えない（ほかの3経路と同じ扱い）。
       */
      const revokeJustIssuedKey = async (): Promise<void> => {
        if (!storagePermissionId) return
        try { await revokeIssuedKey({ permissionId: storagePermissionId }) } catch { /* 後始末の失敗で結果を変えない */ }
        storagePermissionId = null
      }
      if (opts.withStorage) {
        progress('保存場所のアクセスキーを用意しています…')
        const st = await issueStorageEnvFor({ projectDir, target: 'hanamii' })
        if (!st.ok) {
          // 「保存場所が無い」だけなら黙って続ける（使っていないアプリもある）
          if (st.reason === 'error') return withDataLayerNote({ ok: false, message: st.message })
        } else {
          storagePermissionId = st.permissionId
          storageProjectName = st.projectName
          storageMarkerNote = st.markerNote
          const storageEnvs = st.envs.map(e => ({ key: e.key, value: e.value, type: (e.secret ? 'secret' : 'plain') as 'plain' | 'secret' }))
          // 利用者が同じ名前を手で入れていたら、**そちらを優先しない**
          // （こちらは今この瞬間に発行した鍵で、手入力は古い可能性がある）
          const names = new Set(storageEnvs.map(e => e.key))
          envs = [...(envs ?? []).filter(e => !names.has(e.key)), ...storageEnvs]
        }
      }
      const healthCheck = opts.healthCheck ? normalizeHealthCheck(opts.healthCheck) : undefined
      progress('公開を依頼しています…')
      let dep: HanamiiResult
      // 再公開で、新しい鍵を載せた環境変数を HANAMII へ保存し終えたか。保存し終えたあとは、保存された env がこの鍵を指すので取り消さない。
      let envSaved = false
      const projectName = opts.name || 'app'
      if (knownProjectId) {
        // 既存プロジェクトの再公開: envs/healthCheck は正規経路（PATCH /env・PUT /health-check）で先に保存し、
        // その後 redeploy する（redeploy 自体が保存済みの設定を反映する。restart は不要）。
        if (envs && envs.length) {
          const envRes = await client.patchEnv(knownProjectId, envs)
          if (!envRes.ok) {
            await revokeJustIssuedKey()   // 新しい鍵はまだ HANAMII に保存されていない（検分の指摘14）
            return withDataLayerNote({ ok: false, message: hanamiiFailureMessage('環境変数の保存', envRes), detail: dbg(envRes.data) })
          }
          envSaved = true
        }
        if (healthCheck) {
          const hcRes = await client.putHealthCheck(knownProjectId, healthCheck)
          if (!hcRes.ok) {
            // 環境変数の保存が済んでいれば、HANAMII の env は新しい鍵を指している。取り消すと次の「再起動」で 403 になる。
            // 残った新しい鍵は、次に READY を確かめた公開の cleanUpOldKeysFor が名前で片づける（古い鍵はまだ消していない）。
            if (!envSaved) await revokeJustIssuedKey()
            return withDataLayerNote({ ok: false, message: hanamiiFailureMessage('ヘルスチェック設定の保存', hcRes), detail: dbg(hcRes.data) })
          }
        }
        dep = await client.redeploy(knownProjectId, checkId)
      } else {
        try {
          dep = await client.createProject({
            name: projectName,
            workspaceId: opts.workspaceId,
            source: { type: 'zip', checkId },
            ...(envs && envs.length ? { envs } : {}),
            // 新規作成で enabled:false を送る意味はない（無効=未設定）。有効時のみボディに含める
            ...(healthCheck && healthCheck.enabled ? { healthCheck } : {}),
          })
        } catch (e: any) {
          // 時間切れ・切断: 作られたか分からない。鍵は取り消さない（作られていたら、そのアプリがこの鍵で動く）。記録も書かない。
          return withDataLayerNote({ ok: false, message: projectNotConfirmedMessage(projectName), detail: failureDetailOf(e) })
        }
      }
      if (!dep.ok) {
        if (knownProjectId) {
          // 再公開の redeploy が通らなかった: 環境変数の保存が済んでいれば鍵は取り消さない（上と同じ理由。次の公開の cleanUpOldKeysFor が片づける）。
          if (!envSaved) await revokeJustIssuedKey()
          return withDataLayerNote({ ok: false, message: hanamiiFailureMessage('公開', dep), detail: dbg(dep.data) })
        }
        // 初回の作成: **ストリームが始まる前の断り（HTTP 4xx。400・401・403・409・413・415・429 など）だけ**が「作られていない」と言い切れる。
        // その回だけ、いま発行した鍵を取り消す（検分の指摘14）。2xx の本文 error・5xx（502 external_api_error は「結果が不明のことがある」）は
        // 作られているかもしれない: 取り消すと、実は作られたアプリが取り消した鍵で動いて保存場所へ 403 になり、Koto は記録していないので消せず、
        // 次の公開は同じ名前で 409 になる。鍵を残し、記録に projectId は書かない。
        if (dep.status >= 400 && dep.status < 500) {
          await revokeJustIssuedKey()
          return withDataLayerNote({ ok: false, message: hanamiiFailureMessage('公開', dep), detail: dbg(dep.data) })
        }
        return withDataLayerNote({ ok: false, message: projectNotConfirmedMessage(projectName), detail: `${hanamiiStatusTag(dep)} ${dbg(dep.data)}`.trim() })
      }
      const ids = extractProjectIds(dep.data)
      const projectId = knownProjectId ?? ids.projectId
      // 作成の応答が通っても projectId が取り出せなければ、プロジェクトが作られたか確かめられない。
      // 「公開した」と記録せず（projectId=null の行を書かない）、鍵も取り消さない（作られているかもしれない。上と同じ扱い）。
      if (!projectId) {
        return withDataLayerNote({ ok: false, message: projectNotConfirmedMessage(projectName), detail: dbg(dep.data) })
      }
      // 公開記録を main 側で残す（renderer が閉じても失われない・roadmap #20）。
      // projectId を保存しないと、次回公開が新規プロジェクトとして二重作成されうる。
      // 初回の公開の URL は READY まで分からないため null（動いたと確かめたあとに finishHanamiiPublish が書く）。
      // **再公開（更新）は、いま動いている版の URL を消さない**: 新しい版が起動しなかったとき HANAMII は前の版を動かし続けるので、
      // ここで null にすると 📡 と【公開】が動いているサイトの URL を失う（2026-11-11 実機）。新しい URL は READY の確認後に上書きされる。
      // 作った回だけ、同じ書き込みで name も残す（公開し直しの回は、HANAMII 側の名前が変わらないので記録の name に触らない・P-154）。
      writeHanamiiProjectIdFs(projectDir, projectId ?? null, knownProjectId ? undefined : projectName)
      writePublishRecordFs(projectDir, 'hanamii', acceptedPublishRecord({ redeployed: !!knownProjectId, previousUrl: readPublishedUrlFs(projectDir, 'hanamii'), previousPublishedAt: readPublishedAtFs(projectDir, 'hanamii'), now: new Date() }))
      return withDataLayerNote({
        ok: true,
        projectId,
        deploymentId: ids.deploymentId,
        // 片づけは**動いたと確かめてから**なので、ここではまだ消さない（下の finishHanamiiPublish が
        // READY を確かめたあとに片づける。片づけ切れなかったときだけ、この2つが返り値に残る）
        ...(storagePermissionId ? { storagePermissionId, storageProjectName } : {}),
        ...(storageMarkerNote ? { warnings: [storageMarkerNote] } : {}),
      })
    } catch (e: any) { return withDataLayerNote({ ok: false, message: failureText(e, { checkAt: '📡 公開したもの一覧' }) }) }
    finally { clearPendingFs(projectDir) }
    })()
    // 依頼が通らなかった（token 無し・ZIP 失敗・API 失敗…）／プロジェクトの番号が読めなかったときは、後段へ進まない。
    if (!requested.ok || !requested.projectId) return requested
    // ── 後段: 画面に依らず、新しい版が動いたと確かめるまで進める（古い鍵は READY を確かめてから消す）──
    return finishHanamiiPublish({ projectDir, token: opts.token, requested, redeployed, packedAt, healthCheckEnabled: opts.healthCheck?.enabled === true, progress })
    }, { target: 'hanamii', handler: 'hanamii:publish', secrets: [opts?.token] })
    return locked.busy ? { ok: false, message: projectBusyMessage(locked.running, locked.runningTarget) } : locked.value
  })
  ipcMain.handle('hanamii:status', async (_, projectId: string, token: string) => {
    if (!token) return { ok: false, message: 'HANAMII のトークンが未登録です。「認証情報」で登録してください。' }
    if (!projectId) return { ok: false, message: 'プロジェクトIDがありません' }
    try {
      const r = await new HanamiiClient({ token }).getProject(projectId)
      if (!r.ok) return { ok: false, message: hanamiiFailureMessage('状態の取得', r) }
      const s = extractProjectStatus(r.data)
      return { ok: true, url: s.url, readyState: s.readyState, errorCode: s.errorCode, runtime: s.runtime }
    } catch (e: any) {
      return { ok: false, message: failureText(e, { readOnly: true }) }
    }
  })
  /**
   * この公開先の古い鍵を片づける（2026-08-15）。
   *
   * **動いたと確かめてから呼ぶこと。** デプロイの応答が返っても新しいコンテナは
   * まだ立ち上がっておらず、その間に古い鍵を消すと**動いているアプリが 403 で落ちる**
   * （2026-08-14 に AppRun で実際に起きた）。
   * ほかの公開先（AppRun）の鍵には触れない（名前で分けてある）。
   */
  ipcMain.handle('hanamii:cleanUpKeys', async (_, opts: { projectName: string; keepId: string }) => {
    try {
      if (!opts?.projectName || !opts?.keepId) return { ok: true, deleted: 0 }
      const r = await cleanUpOldKeysFor({ projectName: opts.projectName, target: 'hanamii', keepId: opts.keepId })
      return { ok: true, deleted: r.deleted }
    } catch (e: any) {
      // 片づけに失敗しても公開は成立している
      return { ok: false, deleted: 0, message: failureText(e) }
    }
  })

  ipcMain.handle('hanamii:logs', async (_, token: string, projectId: string, opts?: { limit?: number; since?: string }) => {
    if (!token) return { ok: false, message: 'HANAMII のトークンが未登録です。「認証情報」で登録してください。' }
    if (!projectId) return { ok: false, message: 'プロジェクトIDがありません' }
    try {
      const r = await new HanamiiClient({ token }).getLogs(projectId, opts)
      if (!r.ok) return { ok: false, message: hanamiiFailureMessage('ログの取得', r) }
      return { ok: true, logs: extractLogs(r.data) }
    } catch (e: any) {
      return { ok: false, message: failureText(e, { readOnly: true }) }
    }
  })
  // A-5: env/ヘルスチェックの変更を「再公開（ビルドし直し）」なしで反映する高速経路。
  // 正規の形（dev-plan P2-⑥）: PATCH /env・PUT /health-check は保存のみで、実行中アプリへの反映には
  // POST /restart が必要。envs/healthCheck が渡されたときだけ先に保存してから restart する
  // （renderer の HanamiiPanel が現在のフォーム内容を毎回渡す想定）。restart 自体が no-op のときは
  // HANAMII 側が { noop:true } を返すのでそのまま伝える。
  ipcMain.handle('hanamii:restart', async (_, projectId: string, opts: { token: string; envs?: HanamiiEnv[]; healthCheck?: HanamiiHealthCheck }) => {
    // 保存できた設定の印。restart より前の段で止まっても、保存が済んだ側だけを画面に伝える（手元の写しを HANAMII と食い違わせない）。
    let envsSaved = false
    let healthCheckSaved = false
    const savedFlags = () => ({ ...(envsSaved ? { envsSaved: true } : {}), ...(healthCheckSaved ? { healthCheckSaved: true } : {}) })
    try {
      const token = opts?.token
      if (!token) return { ok: false, message: 'HANAMII のトークンが未登録です。「認証情報」で登録してください。' }
      if (!projectId) return { ok: false, message: 'プロジェクトIDがありません（先に公開してください）' }
      const client = new HanamiiClient({ token })
      const envs = Array.isArray(opts?.envs)
        ? opts.envs.filter(e => e && typeof e.key === 'string' && e.key.trim())
        : undefined
      if (envs && envs.length) {
        const envRes = await client.patchEnv(projectId, envs)
        if (!envRes.ok) return { ok: false, message: hanamiiFailureMessage('環境変数の保存', envRes), detail: dbg(envRes.data) }
        envsSaved = true
      }
      if (opts?.healthCheck) {
        const hcRes = await client.putHealthCheck(projectId, opts.healthCheck)
        if (!hcRes.ok) return { ok: false, message: hanamiiFailureMessage('ヘルスチェック設定の保存', hcRes), detail: dbg(hcRes.data), ...savedFlags() }
        healthCheckSaved = true
      }
      // ここまでで、渡された設定の保存は済んでいる。restart だけが失敗しても、保存した設定は自動では戻らず（いまの版が維持される）、
      // HANAMII には新しい設定が保存されている。画面が手元の写しを HANAMII と食い違わせないよう、保存が済んだ側を返す（savedFlags）。
      const r = await client.restart(projectId)
      if (!r.ok) return { ok: false, message: hanamiiFailureMessage('再起動', r), detail: dbg(r.data), ...savedFlags() }
      // 成功は「反映する変更はない（noop）」か「新しい版が READY と応答が言う」ときだけ。文書が言わない形は成功と言わない。
      const reading = readRestartReply(r.data)
      if (reading === 'unconfirmed') {
        return { ok: true, noop: false, unconfirmed: true, message: '再起動の結果を確認できませんでした。HANAMII の管理画面で状態を確認してください。', detail: dbg(r.data) }
      }
      return { ok: true, noop: reading === 'noop' }
    } catch (e: any) { return { ok: false, message: failureText(e, { checkAt: 'HANAMII の管理画面' }), ...savedFlags() } }
  })
  // HANAMII の破棄（hanamii:teardown）は ipc/hanamiiTeardown.ts（共通の骨 teardownShell の上）。呼び形は (projectDir, { token }, { confirmed, projectId })。
  registerHanamiiTeardownHandler()
  registerHanamiiResumeHandler()

  ipcMain.handle('hanamii:detectEnvKeys', async (_, projectDir: string) => {
    try {
      if (!projectDir) return { ok: false, keys: [] as string[] }
      // 送るのは`public/` の中身なので、キーもそこから探す。
      return { ok: true, keys: detectEnvKeysInProject(resolvePublishRoot(projectDir)) }
    } catch (e: any) { return { ok: false, keys: [] as string[], message: failureText(e, { readOnly: true }) } }
  })
}
