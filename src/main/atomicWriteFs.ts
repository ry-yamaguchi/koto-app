// atomicWriteFs.ts — mkdir -p してから .tmp に書き、rename する（クラッシュ時の破損防止）。
// チャットの保存・学習の保存・サーバーのファイルの記録が使い回す（main 専用・fs に依存する）。

import * as fs from 'fs'
import * as path from 'path'

export function atomicWriteFileSync(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  fs.writeFileSync(tmp, content, 'utf-8')
  fs.renameSync(tmp, filePath)
}
