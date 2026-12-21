// serialQueue.ts — 前の仕事が終わってから次を始める列（純粋）。端末の送信と、サーバーのファイルの取得が使い回す。
// 前が投げても次は走る。cd とコマンドが重ならないようにもする。

export function createSerialQueue(): { run<T>(fn: () => Promise<T>): Promise<T> } {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run<T>(fn: () => Promise<T>): Promise<T> {
      const p = tail.then(fn, fn)
      tail = p.catch(() => undefined)
      return p
    },
  }
}
