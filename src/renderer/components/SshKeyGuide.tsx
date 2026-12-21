import React from 'react'
import FirstTimeGuide from '../ui/FirstTimeGuide'
import CopyButton from './CopyButton'
import {
  SSH_KEY_GUIDE_TITLE, SSH_KEY_GUIDE_LEAD, SSH_KEY_HELP_URL, SSH_KEY_INSTALL_COMMAND, keyChmodCommandOf,
} from '../../shared/serverEdit'

// 🗄 サーバーのファイルの中の 🔰 SSH鍵の登録手順（折りたたみ）。
export default function SshKeyGuide() {
  return (
    <FirstTimeGuide title={SSH_KEY_GUIDE_TITLE}>
      <p>{SSH_KEY_GUIDE_LEAD}</p>
      <ol className="list-decimal pl-4 space-y-1">
        <li>
          <a href={SSH_KEY_HELP_URL} className="text-sakura hover:underline">SSH公開鍵認証の設定をしたい ↗</a>（さくらのサポートサイト）の手順で、［鍵ペアを生成して登録］を選び、秘密鍵をダウンロードする
        </li>
        <li>
          ターミナルで次のコマンドを実行し、ダウンロードした鍵を ~/.ssh/id_ecdsa に置く
          <pre className="mt-1 font-mono text-[11px] bg-overlay rounded-md px-2 py-1 overflow-x-auto whitespace-pre select-text">{SSH_KEY_INSTALL_COMMAND}</pre>
          <CopyButton text={SSH_KEY_INSTALL_COMMAND} />
        </li>
        <li>「🔌 接続テスト」を押す</li>
      </ol>
    </FirstTimeGuide>
  )
}

/** 鍵の権限が広すぎて使われなかったとき、帯の下に出す chmod のコマンドの行（T10a）。日本語の文は持たない（文は main 側） */
export function SshKeyChmodRow({ keyPath }: { keyPath: string }): JSX.Element | null {
  const cmd = keyChmodCommandOf(keyPath)
  if (!cmd) return null
  return (
    <div className="flex items-center gap-2 rounded-lg bg-overlay border border-line px-3 py-2">
      <code className="flex-1 text-xs text-ink font-mono break-all select-text">{cmd}</code>
      <CopyButton text={cmd} />
    </div>
  )
}
