// 保存場所を作る2つの口（storage:prepare・storage:createBucket）の失敗の文に渡す設定。言う・言わないの判断は failureText の1か所。

/** 保存場所を作る操作の進み具合。before＝読むだけの段（サイトの選び・利用開始の確かめ）／create＝書き込みの段（サイトの利用開始 POST・作る PUT）／started＝利用開始の POST が済んだあと（作る PUT の段）／after＝作ったあと。 */
export type BucketStage = 'before' | 'create' | 'started' | 'after'

/**
 * 失敗の文の設定。
 * - before: 書き込みの要求はまだ1本も出ていない。つながらなかった・切れた・時間切れの3種の失敗にだけ「保存場所を作る前に止まりました」と言い添える（TLS の失敗などには付けない。判断は failureText の sentenceOf）（この操作が作る要求を出していないことだけを言う。同じ名前の保存場所が既にあるかは言わない。相乗りの回は言わない）。
 * - create: 利用開始の POST・作る PUT は、届いたかを失敗の種類から言い切れない（転送を辿った回の最初の要求は届いている）。「作る前に止まりました」と言い添えず、断りを残す。
 * - started: 利用開始の POST は済んでいる（月額の始まり）。作る PUT がつながらずに落ちても「まだ済んでいない」とは言えないので、断りを残す（priorWrite）。
 * - after: 作る PUT が済んだあと（一覧の確かめ）。つながる前の失敗（時間切れ・ENOTFOUND）でも「済んだか」の断りを残す（requestNotSent を渡さない・priorWrite）。
 * 相乗り（piggyback）＝利用者が既にある保存場所を選んだ回。もともとあるので「作る前に止まりました」と言うと取り違える。
 */
export function bucketNotMadeOpts(stage: BucketStage, o: { piggyback?: boolean } = {}): { notMade?: string; requestNotSent?: boolean; priorWrite?: boolean } {
  if (stage === 'after' || stage === 'started') return { priorWrite: true }
  if (stage === 'create') return {}
  return { requestNotSent: true, ...(o.piggyback ? {} : { notMade: '保存場所を作る前に止まりました' }) }
}
