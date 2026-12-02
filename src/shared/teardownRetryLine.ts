// 破棄が止まったときの「再度破棄してください。」の行（押し直しの案内）。main が文に足し、画面が、別の所が同じ案内を言う回に限って描かない。
//
// 📡 公開したもの一覧は、保存場所が残った失敗の回に、一覧の下で「保存場所が消えませんでした。再度「🗑 破棄」を押してください。」（storageRetryHint）と言う。
// 本文の「再度破棄してください。」の行も出すと、押し直しの案内が同じ画面に2回出る。そこで、storageRetryHint を出す回だけ、この行を**描かない**
// （詳細の行・ほかの行は残す。コピーする文は、今までどおり全部入れる）。storageRetryHint を出さない入口（【公開】・プロジェクトの削除・上のカード）は、今までどおり描く。

/** 押し直しの案内。同じ文が 📡・📦・プロジェクトの削除に出て、ボタンの名前は入口ごとに違うので、名前を言わない。 */
export const RETRY_TEARDOWN = '再度破棄してください。'

/**
 * 画面に描く本文（純関数）。`retryHintShown` が真（storageRetryHint を同じ画面に出す回）のとき、「再度破棄してください。」だけの**行**を外す。
 * 文の途中にある同じ語句・詳細の行（「詳細: …」）・ほかの行には触れない。偽のときは、文をそのまま返す。
 */
export function messageWithoutRetryLine(message: string, retryHintShown: boolean): string {
  if (!retryHintShown) return message
  return message.split('\n').filter(line => line !== RETRY_TEARDOWN).join('\n')
}
