// StandardInstructionSettings.tsx — 設定の窓の「標準指示」の節。3つの枠（名前・本文）と、既定の選び。
// 保存・決め方は renderer/standardInstructions.ts、上限・字数は shared/standardInstruction.ts、
// 秘密の形の判定は shared/secretShapes.ts を呼ぶだけ（同じ判断をここで作り直さない・掟10）。
// 書いたらすぐ保存する。保存の知らせ（standardInstructionSignal）を購読して表示を合わせる。

import { useSyncExternalStore } from 'react'
import {
  STANDARD_INSTRUCTION_IDS, STANDARD_INSTRUCTION_NAME_MAX, STANDARD_INSTRUCTION_BODY_MAX,
  charCount, isStandardInstructionChoice,
  type StandardInstructionId,
} from '../../shared/standardInstruction'
import ClampedField from './ClampedField'
import { findSecretShapes } from '../../shared/secretShapes'
import { defaultShownOf,
  readStandardInstructions, writeStandardInstructionSlot, writeDefaultStandardInstruction,
  slotNameOf, usableStandardInstructionIds,
} from '../standardInstructions'
import { subscribeStandardInstruction, getStandardInstructionVersion } from '../standardInstructionSignal'

export const STANDARD_INSTRUCTION_HEADING = '標準指示'
export const STANDARD_INSTRUCTION_LEAD = '会話のたびに AI へ添える指示です。添えた分の料金がかかります。'
export const STANDARD_INSTRUCTION_SECRET_WARNING = 'キーやパスワードのような文字列が入っています。選ぶと、会話のたびに AI へ送られます。'
export const STANDARD_INSTRUCTION_DEFAULT_LABEL = '既定の標準指示'
export const STANDARD_INSTRUCTION_NONE_LABEL = '使わない'

/** 「残り N字」。字数は文字の数（絵文字も1字）。上限を超えていれば 0。 */
export function remainingCharsText(body: string): string {
  return `残り ${Math.max(0, STANDARD_INSTRUCTION_BODY_MAX - charCount(body))}字`
}

/** 本文に秘密の形があるか。 */
export function hasSecretShape(body: string): boolean {
  return body !== '' && findSecretShapes(body).length > 0
}

const inputClass = 'w-full bg-elevated border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink placeholder-ink-muted outline-none focus:border-sakura transition-colors'

export default function StandardInstructionSettings() {
  // 書き込み・別の画面からの変更があったら読み直す（値は描画の中で同期に読む）。
  useSyncExternalStore(subscribeStandardInstruction, getStandardInstructionVersion, getStandardInstructionVersion)
  const settings = readStandardInstructions()
  const usable = usableStandardInstructionIds(settings)
  // 既定が、本文を消した枠を指していても、選びの表示は「使わない」にする（決め方は resolveStandardInstruction と同じ）。
  const defaultShown = defaultShownOf(settings)

  return (
    <div className="bg-surface border border-line rounded-xl p-4">
      <div className="text-xs font-semibold text-ink-secondary mb-1">{STANDARD_INSTRUCTION_HEADING}</div>
      <p className="mb-3 text-[11px] text-ink-muted leading-relaxed">{STANDARD_INSTRUCTION_LEAD}</p>
      <div className="space-y-3">
        {STANDARD_INSTRUCTION_IDS.map((id: StandardInstructionId, i) => {
          const slot = settings.slots[i]
          return (
            <div key={id}>
              <ClampedField
                as="input"
                saved={slot.name}
                max={STANDARD_INSTRUCTION_NAME_MAX}
                onSave={v => { writeStandardInstructionSlot(id, { name: v }) }}
                placeholder={`指示${i + 1}`}
                aria-label={`指示${i + 1}の名前`}
                className={inputClass}
              />
              <ClampedField
                as="textarea"
                saved={slot.body}
                max={STANDARD_INSTRUCTION_BODY_MAX}
                onSave={v => { writeStandardInstructionSlot(id, { body: v }) }}
                rows={4}
                aria-label={`指示${i + 1}の本文`}
                className={`mt-1.5 resize-y ${inputClass}`}
              />
              <div className="mt-0.5 text-[11px] text-ink-muted text-right">{remainingCharsText(slot.body)}</div>
              {hasSecretShape(slot.body) && (
                <p className="mt-0.5 text-[11px] text-brand-yellow leading-relaxed">{STANDARD_INSTRUCTION_SECRET_WARNING}</p>
              )}
            </div>
          )
        })}
      </div>
      <label className="mt-3 block text-xs font-semibold text-ink-secondary">{STANDARD_INSTRUCTION_DEFAULT_LABEL}</label>
      <select
        value={defaultShown}
        onChange={e => { if (isStandardInstructionChoice(e.target.value)) writeDefaultStandardInstruction(e.target.value) }}
        className="mt-1.5 w-full bg-elevated border border-line rounded-xl px-3 py-2 text-sm text-ink outline-none focus:border-sakura cursor-pointer transition-colors"
      >
        <option value="none">{STANDARD_INSTRUCTION_NONE_LABEL}</option>
        {usable.map(id => (
          <option key={id} value={id}>{slotNameOf(settings, id)}</option>
        ))}
      </select>
    </div>
  )
}
