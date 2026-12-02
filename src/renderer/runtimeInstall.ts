// runtimeInstall.ts — 試すときに足りない道具（PHP・Node.js・Python）を入れる確認の文（WorkflowBar）。1か所。
// どちらの確認も、Mac に何かを入れるので、「何を・どこから・何が起きるか」を落とさない（取得して実行する・パスワードを求められることがある）。

export type RuntimeKind = 'php' | 'node' | 'python3'
export const RUNTIME_LABEL: Record<RuntimeKind, string> = { php: 'PHP', node: 'Node.js', python3: 'Python' }

interface InstallConfirm { title: string; body: string; confirmLabel: string; danger: false }

/** Homebrew で道具を入れる確認。本文にその道具の名前（PHP など）を入れる。 */
export function toolInstallConfirm(runtime: RuntimeKind): InstallConfirm {
  return {
    title: 'ツールをインストールします',
    body: `Homebrew で ${RUNTIME_LABEL[runtime]} をインストールします。`,
    confirmLabel: 'インストールする',
    danger: false,
  }
}

/** Homebrew 自体を入れる確認。GitHub から取得したスクリプトを実行すること・パスワードを求められることを言う。 */
export const HOMEBREW_INSTALL_CONFIRM: InstallConfirm = {
  title: 'Homebrew をインストールします',
  body: 'GitHub から取得したスクリプトを実行し、Mac に Homebrew をインストールします。パスワードを求められることがあります。',
  confirmLabel: 'インストールする',
  danger: false,
}
