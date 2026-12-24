// chatTurnImages.ts — chatTurn.ts の画像の節（画像を読めるかの判断・読み取りの要求）を切り出したもの。
//
// ここは emit を呼ばない（掟7）。何を出すか・いつ出すかは chatTurn.ts が決める。
// 画面に出す出来事の元になる値（読めたか・中断か・時間切れか）は戻り値で返す。
import type { StreamTimeoutKind } from './chatTimeouts'
// 型だけを引く（実行時の循環を作らない）。
import type { EngineTurnPorts, ApiMsg } from './chatTurn'

/** 画像を受け取るモデルの決まり（このターンの経路） */
export type ImageReceiver = {
  /** 選択中のモデルが画像を受け取れないとみなすか（画像があるときだけ true になり得る） */
  needsVisionHandoff: boolean
  /** 二段構え（視覚モデルで読み取り→本来のモデルで実行）にするか */
  twoStage: boolean
  /** このターンで実際に使うモデル（routedModel の振り分けはここでは見ない） */
  useModel: string
}

/**
 * 画像があるとき、どのモデルが画像を受け取るかを決める。
 *
 * - twoStageVision 有効時は「視覚モデルで読み取り→本来のモデルで実行」の2段階にする（ツールを使えるようにするため）。
 * - 無効時（従来）は、このターンだけvisionモデルに丸ごと切り替える。
 *
 * ── まず今のモデルで試す（2026-08-19 Ryosuke 提案）────────────────────
 * 名前の一覧（isVisionModel）で決め打ちすると、**一覧に載っていない対応モデルは
 * 永久に二段構え**になり、1回分よけいに時間と費用がかかる。
 * ツール対応と同じで、**未確認は楽観的にそのまま渡し、結果から学習する**。
 * 既知で非対応のときだけ二段構えにする。
 */
export async function imageReceiverOf(
  ports: Pick<EngineTurnPorts, 'vision'>,
  model: string,
  hasImages: boolean,
  twoStageVision: boolean,
): Promise<ImageReceiver> {
  const needsVisionHandoff = hasImages && !(await ports.vision.shouldTryDirect(model))
  const twoStage = needsVisionHandoff && twoStageVision
  const useModel = needsVisionHandoff && !twoStage ? await ports.vision.defaultModel() : model
  return { needsVisionHandoff, twoStage, useModel }
}

// 画像を読み取る係への指示（二段構えの1段目と、ツールを扱えないモデルへ差し替えるときで同じ）
const IMAGE_READER_SYSTEM = 'あなたは画像読み取り係です。添付画像の内容を客観的に詳しく説明してください（画面の構成要素、表示されている文言やエラーメッセージ、状態、気になる点）。修正案や次の行動の提案は書かないでください。'

/** 画像を読むモデルへの依頼（システム文＋依頼文と画像） */
export function imageReadMessagesOf(text: string, images: string[]): ApiMsg[] {
  return [
    { role: 'system', content: IMAGE_READER_SYSTEM },
    {
      role: 'user',
      content: [
        ...(text ? [{ type: 'text', text }] : []),
        ...images.map(url => ({ type: 'image_url', image_url: { url } })),
      ],
    },
  ]
}

/**
 * 画像の読み取りを1回だけ要求する（ツール無し・差分は表示しない）。使用量の記録もここ。
 *
 * 出来事（statusNote・吹き出し）は出さない。呼ぶ側が、要求の前に status を出し、
 * 戻ったら吹き出しを決める。
 *
 * @param onStreamEnd ストリームが終わった直後（使用量を記録する前）に呼ぶ。呼ぶ側が status を戻す所
 */
export async function readImagesOnce(
  ports: Pick<EngineTurnPorts, 'chatStream' | 'notifyActivity' | 'setAbort' | 'usage'>,
  args: { apiKey: string; visionModel: string; text: string; images: string[] },
  onStreamEnd: () => void,
): Promise<{ acc: string; aborted: boolean; timedOut: StreamTimeoutKind | undefined }> {
  const { apiKey, visionModel, text, images } = args
  let acc = ''
  const { usage: u, aborted, timedOut } = await ports.chatStream(
    { apiKey, model: visionModel, messages: imageReadMessagesOf(text, images), maxTokens: 1024, tools: undefined },
    // 差分は表示しない（statusNoteのみ表示のまま）
    (delta) => { ports.notifyActivity(); acc += delta },
    (abortFn) => { ports.setAbort(abortFn) },
    // 画像読み取りは statusNote だけを見せる作りなので、思考は表示しない。
    // 停滞判定のリセットだけ行う（推論モデルが読み取り役のときに「止まった」と誤表示しないため）。
    () => { ports.notifyActivity() },
  )
  onStreamEnd()
  await ports.usage.record(visionModel, u?.prompt_tokens ?? (await ports.usage.estimate(text)), u?.completion_tokens ?? (await ports.usage.estimate(acc)))
  return { acc, aborted: !!aborted, timedOut }
}
