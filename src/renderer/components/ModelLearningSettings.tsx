import React, { useState } from 'react'
import { learnedRefusals, type LearnedRefusal } from '../../shared/modelLearning'
import { modelPickerText } from '../../shared/modelInfo'
import { getLearningMirror } from '../learningMirror'
import { forgetToolSupport } from '../toolSupport'
import { forgetVisionSupport } from '../visionSupport'

export const MODEL_LEARNING_TITLE = 'モデルの対応の記録'
export const MODEL_LEARNING_NOTE = '会話の途中で確認した結果です。記録を消去すると、次に使うときに確認し直します。'
export const MODEL_LEARNING_ERASE = '記録を消去'

/** 1行の文。 */
export function learnedRefusalText(row: LearnedRefusal): string {
  const d = new Date(row.at)
  const what = row.kind === 'tool' ? 'ツールを使えない' : '画像を読めない'
  return `${modelPickerText(row.model).name}: ${what}（${d.getMonth() + 1}月${d.getDate()}日）`
}

/** その行の記録だけを消す。名前を省くと全部消えるので、空の名前では呼ばない。 */
export function eraseLearnedRefusal(row: LearnedRefusal): void {
  if (!row.model) return
  if (row.kind === 'tool') forgetToolSupport(row.model)
  else forgetVisionSupport(row.model)
}

// 設定の「チャットで使うモデル」の下。覚えた「使えない」を見て、1件ずつ消す。
export default function ModelLearningSettings() {
  // 記録は、描くたびに写しから読む（覚えた写しを持たない）
  const [, bump] = useState(0)
  const { toolSupport, visionSupport } = getLearningMirror()
  const rows = learnedRefusals(toolSupport, visionSupport, Date.now())
  if (rows.length === 0) return null
  return (
    <div className="bg-surface border border-line rounded-xl p-4">
      <div className="text-xs font-semibold text-ink-secondary mb-2">{MODEL_LEARNING_TITLE}</div>
      <ul className="space-y-1.5">
        {rows.map(row => (
          <li key={`${row.kind}:${row.model}`} className="flex items-center justify-between gap-2">
            <span className="text-sm text-ink min-w-0 break-words">{learnedRefusalText(row)}</span>
            <button
              onClick={() => { eraseLearnedRefusal(row); bump(n => n + 1) }}
              className="flex-none text-[11px] border border-line rounded-md px-2 py-0.5 text-ink-secondary hover:border-sakura hover:text-sakura"
            >{MODEL_LEARNING_ERASE}</button>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[11px] text-ink-muted leading-relaxed">{MODEL_LEARNING_NOTE}</p>
    </div>
  )
}
