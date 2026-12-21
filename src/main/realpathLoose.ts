// realpathLoose.ts — まだ無いパスでも、途中のリンクを解いた絶対パスを返す。
// 存在する一番近い祖先を realpath で解き、残りを足す。realpath の関数は引数で受ける
// （既定は JS 版。ディスク上の綴りで比べたいときは fs.realpathSync.native を渡す）。

import * as fs from 'fs'
import * as path from 'path'

export function realpathLoose(abs: string, realpath: (p: string) => string = fs.realpathSync): string {
  let current = abs
  const rest: string[] = []
  for (;;) {
    try {
      const real = realpath(current)
      return rest.length > 0 ? path.join(real, ...rest.reverse()) : real
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return abs
      rest.push(path.basename(current))
      current = parent
    }
  }
}
