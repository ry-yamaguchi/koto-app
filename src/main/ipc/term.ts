// ターミナルの IPC（term:*）。node-pty の Map（terminals）はモジュール内に保持する。
// deps: getMainWindow（pty の data/exit をメインウィンドウへ送るために使用）。
import { ipcMain } from 'electron'
import * as fs from 'fs'
import * as pty from 'node-pty'
import type { IpcDeps } from './types'
import { sendToWindow } from '../windowSend'
import { awaitLoginPath } from '../loginPath'
import { shellIsForeground } from '../termForeground'
import { ptyEnvOf } from '../termEnv'

export function registerTermHandlers(deps: IpcDeps) {
  // Terminal IPC
  const terminals = new Map<number, pty.IPty>()
  let termId = 0

  ipcMain.handle('term:create', async (_, cwd?: string) => {
    // D-18 C: PATH がまだ決まっていなければ、決まるまで待つ（決まっていれば 0 コスト）。
    // pty へ渡す env は process.env の写しなので、**起動した瞬間の PATH で固まる**。
    await awaitLoginPath()
    const id = ++termId
    const shell = process.env.SHELL || '/bin/zsh'
    // プロジェクトフォルダが指定されていればそこで起動（無ければホーム）
    const startDir = cwd && fs.existsSync(cwd) ? cwd : process.env.HOME
    // ログインシェルとして起動する（-l）。Homebrew の PATH 設定（eval "$(brew shellenv)"）は
    // ~/.zprofile に書かれるのが標準で、これはログインシェルでしか読まれない。-l が無いと
    // 「node/npm を入れているのにターミナルから見つからない」が起きる（2026-07-30 ユーザー報告）。
    // main の PATH 自体も起動時に補正済み（src/main/loginPath.ts）。両方あるとより確実。
    const term = pty.spawn(shell, ['-l'], {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: startDir,
      env: ptyEnvOf(process.env)
    })
    terminals.set(id, term)
    term.onData(data => {
      // ウィンドウが閉じられた後もPTYは出力を続ける。破棄済みへ送ると main が落ちる（windowSend.ts）
      sendToWindow(deps.getMainWindow(), `term:data:${id}`, data)
    })
    term.onExit(() => {
      terminals.delete(id)
      sendToWindow(deps.getMainWindow(), `term:exit:${id}`)
    })
    return id
  })

  ipcMain.handle('term:write', (_, id: number, data: string) => {
    terminals.get(id)?.write(data)
  })

  // シェル自身が前面にいるか（入力を待っているか）。別のコマンドが動いていれば false、確かめられなければ null。
  ipcMain.handle('term:shellIdle', (_, id: number) => {
    const t = terminals.get(id)
    return t ? shellIsForeground(t.pid) : null
  })

  ipcMain.handle('term:resize', (_, id: number, cols: number, rows: number) => {
    terminals.get(id)?.resize(cols, rows)
  })

  ipcMain.handle('term:destroy', (_, id: number) => {
    terminals.get(id)?.kill()
    terminals.delete(id)
  })
}
