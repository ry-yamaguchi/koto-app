// ssh・scp の失敗を、初心者向けの日本語の文にする（さくらのレンタルサーバの 🗄 サーバーのファイル）。
// 要約した文の下に stderr の原文を「詳細: …」で添える（問い合わせで原因を見分けるため）。
import { withFailureDetail } from '../shared/failureText'
import { sshNetworkFailureText } from './sshFailure'
import {
  SSH_AUTH_FAILED_TEXT,
  SSH_KEY_PERMISSION_CMD_TEXT,
  SSH_KEY_PERMISSION_TEXT,
  keyChmodCommandOf,
} from '../shared/serverEdit'

export interface SshTextOpts {
  timedOut?: boolean
  readOnly?: boolean
  checkAt?: string
  /** 呼ぶ側が帯の下に、鍵の権限を直すコマンドの行を出す（remote:test・remote:list だけ） */
  keyCommandShown?: boolean
}

/** 鍵の権限の失敗の stderr から鍵のパスを取る（Load key の行だけ）。取れない・コマンドにできないパスは null。 */
export function sshKeyPathOf(stderr: string): string | null {
  const m = /Load key "([^"\n]+)": bad permissions/.exec(stderr || '')
  if (!m) return null
  return keyChmodCommandOf(m[1]) ? m[1] : null
}

/** `@` だけの飾りの行を落とす（詳細は 240 字で切られ、飾りだけで約 180 字になって鍵のパスが欠けるため）。 */
function withoutSshBanner(stderr: string): string {
  return (stderr || '').split('\n').filter(l => !/^\s*@+\s*$/.test(l)).join('\n')
}

/** 接続・認証の失敗の文。当たらなければ null。順を入れ替えない（鍵の権限の失敗にも Permission denied (publickey…) が続く）。 */
export function sshConnectFailureText(stderr: string, opts: SshTextOpts = {}): string | null {
  const s = (stderr || '').toLowerCase()
  if (s.includes('unprotected private key file') || s.includes('bad permissions')) {
    const text = opts.keyCommandShown && sshKeyPathOf(stderr) ? SSH_KEY_PERMISSION_CMD_TEXT : SSH_KEY_PERMISSION_TEXT
    return withFailureDetail(text, withoutSshBanner(stderr))
  }
  if (/permission denied \([a-z0-9,@.-]+\)/.test(s)) {
    return withFailureDetail(SSH_AUTH_FAILED_TEXT, stderr)
  }
  if (s.includes('host key verification') || s.includes('remote host identification')) {
    return withFailureDetail('サーバーの鍵情報の確認でエラーになりました。known_hosts の設定を確認してください。', stderr)
  }
  if (s.includes('could not resolve') || s.includes('name or service not known') || s.includes('nodename nor servname')) {
    return withFailureDetail('ホスト名を解決できませんでした。ホスト名（例: example.sakura.ne.jp）を確認してください。', stderr)
  }
  if (s.includes('connection timed out') || s.includes('operation timed out') || s.includes('connection refused')) {
    return withFailureDetail('サーバーに接続できませんでした（タイムアウト/接続拒否）。ネットワークやSSHの有効化を確認してください。', stderr)
  }
  return null
}

/** 接続の失敗、または回線断・時間切れの共通の文。ファイルが無いなどは null。 */
export function sshTransportFailureText(stderr: string, opts: SshTextOpts = {}): string | null {
  return sshConnectFailureText(stderr, opts) ?? sshNetworkFailureText(stderr, opts)
}

/** ssh/scp の stderr を日本語の文にする。見分けられなければ原文の先頭 300 字。 */
export function friendlySshError(stderr: string, opts: SshTextOpts = {}): string {
  const connect = sshConnectFailureText(stderr, opts)
  if (connect) return connect
  const s = (stderr || '').toLowerCase()
  if (s.includes('no such file') || s.includes('not found')) {
    return withFailureDetail('指定したファイルまたはフォルダが見つかりませんでした。', stderr)
  }
  const network = sshNetworkFailureText(stderr, opts)
  if (network) return network
  return (stderr || '').trim().slice(0, 300) || '操作に失敗しました。'
}
