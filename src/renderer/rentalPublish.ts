// rentalPublish.ts — さくらのレンタルサーバ公開（rsync）の「送り終えた合図」と、コマンドの組み立て。
//
// ── なぜこうするか（M1）────────────────────────────────────────────────────
// 以前の publishRental は、rsync を走らせる**前**に「公開済み」の記録（publish.lastPublishedAt・
// publish.url・publish.targets['sakura-rental']）を書いていた。コマンドは利用者のターミナル
// （xterm＋pty）へ打ち込むだけで、結果を待てない。SSH のパスワードもそこで打つので、main で
// 走らせる作りにもできない。rsync が失敗しても、ステータスバー・ワークフローバー・
// 📡 公開したもの一覧が「公開済み」と出ていた。
//
// そこで、コマンドの最後に `&& printf '\033]7739;koto-rental-done;<合言葉>\007'` を足す。
// cd・rsync（www と app）・echo のどれかが失敗すれば、この合図は出ない。TerminalPanel が
// この OSC を受けたとき（handleKotoOsc）に初めて記録を書く。
// ・合言葉は押すたびの使い捨て（32桁の16進）。ほかの出力を合図と取り違えない。
// ・打ち込む行そのものには生の ESC・BEL を入れない。シェルが打った行をエコーしても合図にならず、
//   printf が出力したときだけ ESC になる。
// ・失敗の合図も出す。コマンドの末尾は `… && echo … && <done> || <fail>`（`a && b || c`）なので、cd・rsync・echo の
//   どれかが失敗すれば `koto-rental-failed;<合言葉>` が出る。`$?` は使わない（利用者の $SHELL が fish のとき行ごと構文エラーになる）。
//   done の printf 自体が失敗して fail も出たときは、done の時点で待ちが消えているので failed は無視される（この順序に依る）。
//   Ctrl+C で止めたときは、止まった所によって失敗の合図が出るか、何も出ない（窓は待ったまま）。どちらでもよい。
// ・窓（PublishModal）は `watch` で合図を購読し、done のあとだけ「サイトを開く」を出し、failed ではフォームへ戻す。
// ・記録に入れる時刻は、押した時刻（終わった時刻にしない）。公開中に変えたファイルを
//   「公開後の変更」と言えるようにするため。

import { quotePathForShell } from '../shared/shellQuote'
import { rsyncExcludeArgs } from '../shared/publishExclude'
import { rentalPublishPatch, mergeProjectMeta } from './projectMeta'

/** 独自の OSC の識別番号。xterm の `parser.registerOscHandler(KOTO_OSC, …)` で受ける。 */
export const KOTO_OSC = 7739

const DONE_NAME = 'koto-rental-done'
const FAIL_NAME = 'koto-rental-failed'
const DONE_RE = /^koto-rental-done;([0-9a-f]{32})$/
const FAIL_RE = /^koto-rental-failed;([0-9a-f]{32})$/

export type RentalSignal = 'done' | 'failed'
/** 合言葉 → 購読。待ちの Map と一緒に出入りする。 */
const watchers = new Map<string, (r: RentalSignal) => void>()

function tell(token: string, r: RentalSignal): void {
  const cb = watchers.get(token)
  if (!cb) return
  watchers.delete(token) // 1回きり
  try { cb(r) } catch (e) { console.warn('[rentalPublish] 購読の呼び出しに失敗しました', e) }
}

interface Pending { projectDir: string; account: string; host: string; publishedAt: string }
const pendings = new Map<string, Pending>()

function newToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
}

/**
 * 合言葉を作って待ちに登録し、コマンドの最後に足すシェルの断片と、commit・cancel を返す。
 * 登録の時点では、同じ projectDir の古い待ちを消さない（断られた回が、走っている前の公開の記録を消さないため）。
 * commit()＝送れた回に呼ぶ。同じ projectDir のほかの待ちを消す（後から押した公開だけが記録できる）。
 * cancel()＝送れなかった回に呼ぶ。この合言葉だけを消す。
 */
export function armRentalPublishDone(p: { projectDir: string; account: string; host: string; publishedAt: string }): {
  snippet: string; failSnippet: string
  commit: () => void; cancel: () => void
  watch: (cb: (r: RentalSignal) => void) => () => void
} {
  const token = newToken()
  pendings.set(token, { projectDir: p.projectDir, account: p.account, host: p.host, publishedAt: p.publishedAt })
  return {
    snippet: `printf '\\033]${KOTO_OSC};${DONE_NAME};${token}\\007'`,
    failSnippet: `printf '\\033]${KOTO_OSC};${FAIL_NAME};${token}\\007'`,
    commit: () => {
      if (!pendings.has(token)) return
      for (const [k, v] of pendings) if (k !== token && v.projectDir === p.projectDir) { pendings.delete(k); watchers.delete(k) }
    },
    cancel: () => { pendings.delete(token); watchers.delete(token) },
    watch: (cb) => {
      watchers.set(token, cb)
      return () => { if (watchers.get(token) === cb) watchers.delete(token) }
    },
  }
}

/**
 * OSC の中身（識別番号のあと。`koto-rental-done;<合言葉>`）を受ける。
 * 待ちにある合言葉のときだけ、1回きり記録を書いて true。それ以外は何もしないで false。
 */
export async function handleKotoOsc(
  data: string,
  io?: { merge?: (projectDir: string, patch: Record<string, unknown>) => Promise<unknown>; notify?: () => void },
): Promise<boolean> {
  const f = FAIL_RE.exec(data)
  if (f) {
    if (!pendings.has(f[1])) return false
    pendings.delete(f[1]) // 記録は書かない・'sakura-meta-changed' も投げない
    tell(f[1], 'failed')
    return true
  }
  const m = DONE_RE.exec(data)
  if (!m) return false
  const p = pendings.get(m[1])
  if (!p) return false
  pendings.delete(m[1]) // 先に消す（1回きり）
  const merge = io?.merge ?? mergeProjectMeta
  const notify = io?.notify ?? (() => {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('sakura-meta-changed'))
  })
  try {
    await merge(p.projectDir, rentalPublishPatch({ account: p.account, host: p.host, publishedAt: p.publishedAt }))
  } catch (e) {
    console.warn('[rentalPublish] 公開の記録を書けませんでした', e)
    tell(m[1], 'done') // 送り終えたこと自体は事実
    return false
  }
  notify()
  tell(m[1], 'done')
  return true
}

/** テスト用: 待ちを空にする。 */
export function clearRentalPendingForTest(): void { pendings.clear(); watchers.clear() }
/** テスト用: いま購読が何件あるか。 */
export function rentalWatcherCountForTest(): number { return watchers.size }

/** さくらのレンタルサーバへ送るコマンド（ターミナルへ打ち込む1行）を組み立てる。パスに使えない文字があれば null。 */
export function buildRentalPublishCommand(a: {
  root: string; projectDir: string; account: string; host: string; withApp: boolean; doneSnippet: string; failSnippet: string
}): string | null {
  const { root, projectDir, account, host, withApp, doneSnippet, failSnippet } = a
  const dest = `${account}@${host}`
  const qRoot = quotePathForShell(root)
  const qApp = quotePathForShell(`${projectDir}/app/`)
  if (qRoot === null || qApp === null) return null
  let cmd = `cd ${qRoot}`
  // **公開の根（root）の中身が、そのまま公開Webルート（~/www）へ行く。**
  //
  // ⚠️ 2026-09-23 検分で見つけた2つの穴を、ここで同時に塞いでいる。
  //   (1) `public/` がある構成は `--exclude='.DS_Store'` しか付けておらず、
  //      一元定義（shared/publishExclude.ts）を通っていなかった。今回の実機の
  //      `public/.koto-data/`（利用者が入力した予定・連絡先）が ~/www へ丸ごと上がり、
  //      `https://<アカウント>.sakura.ne.jp/.koto-data/…` として誰でも読める状態になる。
  //   (2) その行の同期元が `public/` のままだった。root は `public/` があればその中を指すので、
  //      `cd <project>/public && rsync public/` ＝ 存在しない `public/public/` を指していた
  //      （根を public/ へ寄せた 2026-08-20 の変更の取りこぼし）。
  // 根そのものを送るのだから、**どちらの構成でも `./` でよい**。
  // 除外は手で並べ直さないこと（経路ごとに書き写して4回穴が空いている・掟10）。
  cmd += ` && rsync -avz${rsyncExcludeArgs(['deploy.sh'])} ./ "${dest}:/home/${account}/www/"`
  // app/ は**公開Webルートの外**（~/app）。config.php など「秘密だが動くのに要るもの」を
  // 置く場所なので、公開用の除外（.env や Dockerfile まで外す）はあえて掛けない。
  // 根の外（プロジェクト直下）にあるので、根からの相対ではなく絶対パスで指す。
  if (withApp) {
    cmd += ` && rsync -avz --exclude='config.sample.php' --exclude='.DS_Store' ${qApp} "${dest}:/home/${account}/app/"`
  }
  cmd += ` && echo '==> 公開完了: https://${host}/' && ${doneSnippet} || ${failSnippet}`
  return cmd
}
