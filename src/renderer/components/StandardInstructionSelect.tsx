// StandardInstructionSelect.tsx — チャット欄の上の「標準指示」の選び（メニュー）。
// 決めるのは resolveStandardInstruction（standardInstructions.ts）だけ。選ぶと、その場の記憶だけを書く
// （IDE はそのプロジェクトの記憶、チャットの画面は画面の記憶。設定の既定は変えない）。
// 外を押したら閉じる・Esc で閉じるは ModelSelect.tsx と同じ形（mousedown の外側判定＋キャプチャ段階の Esc・掟5）。

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { StandardInstructionChoice, StandardInstructionId } from '../../shared/standardInstruction'
import {
  readStandardInstructions, standardInstructionMemoryOf, resolveStandardInstruction,
  rememberChatStandardInstruction, slotNameOf, usableStandardInstructionIds,
  type StandardInstructionScope, type StandardInstructionSettings,
} from '../standardInstructions'
import { rememberProjectInstruction } from '../projectAi'
import { subscribeAiChoice, getAiChoiceVersion } from '../aiChoiceSignal'
import { subscribeStandardInstruction, getStandardInstructionVersion } from '../standardInstructionSignal'
import { requestOpenSettings } from '../settingsRequest'
import { handleModelSelectEscape } from './ModelSelect'

export const STANDARD_INSTRUCTION_NONE_BUTTON = '標準指示なし'
export const STANDARD_INSTRUCTION_NONE_ITEM = '使わない'
export const STANDARD_INSTRUCTION_EDIT_ITEM = '指示を編集…'

interface Props {
  scope: StandardInstructionScope
  /** ボタンの見た目（隣の ModelSelect に合わせるため呼び出し側から渡す） */
  buttonClassName?: string
  /** メニューを右ぞろえにする（既定は左ぞろえ） */
  align?: 'left' | 'right'
}

export type StandardInstructionView = {
  /** 選べるか（本文のある枠があり、IDE ならプロジェクトを開いている）。false なら何も描かない。 */
  visible: boolean
  choice: StandardInstructionChoice
  buttonText: string
  items: Array<{ id: StandardInstructionChoice; name: string }>
}

/** いまの選びと、メニューの項目を決める（純粋な部分。記憶と設定は引数で受ける）。 */
export function standardInstructionView(
  scope: StandardInstructionScope,
  settings: StandardInstructionSettings,
  memory: StandardInstructionChoice | undefined,
): StandardInstructionView {
  const usable: StandardInstructionId[] = usableStandardInstructionIds(settings)
  const hidden = usable.length === 0 || (scope.kind === 'project' && !scope.dir)
  const r = resolveStandardInstruction({ memory, defaultChoice: settings.defaultChoice, slots: settings.slots })
  return {
    visible: !hidden,
    choice: r.choice,
    buttonText: r.name ?? STANDARD_INSTRUCTION_NONE_BUTTON,
    items: [
      { id: 'none', name: STANDARD_INSTRUCTION_NONE_ITEM },
      ...usable.map(id => ({ id: id as StandardInstructionChoice, name: slotNameOf(settings, id) })),
    ],
  }
}

/** 選んだ値を、その場の記憶へ書く。設定の既定は書かない。 */
export function rememberStandardInstructionChoice(scope: StandardInstructionScope, choice: StandardInstructionChoice): boolean {
  return scope.kind === 'chat'
    ? rememberChatStandardInstruction(choice)
    : rememberProjectInstruction(scope.dir, choice)
}

export default function StandardInstructionSelect({ scope, buttonClassName, align = 'left' }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)
  // 記憶・既定（aiChoiceSignal）と、枠の中身（standardInstructionSignal）のどちらが変わっても描き直す。
  useSyncExternalStore(subscribeAiChoice, getAiChoiceVersion, getAiChoiceVersion)
  useSyncExternalStore(subscribeStandardInstruction, getStandardInstructionVersion, getStandardInstructionVersion)

  useEffect(() => {
    if (!open) return
    function onDocClick(e: MouseEvent) {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) { handleModelSelectEscape(e, () => setOpen(false)) }
    document.addEventListener('mousedown', onDocClick)
    // キャプチャ段階で受ける（窓の Esc は document のバブリング段階。先に受けて止める）
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const view = standardInstructionView(scope, readStandardInstructions(), standardInstructionMemoryOf(scope))
  if (!view.visible) return null

  const side = align === 'right' ? 'right-0' : 'left-0'
  // max-w-full: 縦に積んだ段（P-184）では、包みの幅が名前の長さまで伸び、狭いチャット欄からはみ出す。親の幅で止めて、ボタンの中で「…」にする
  return (
    <div className="relative min-w-0 max-w-full shrink" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className={buttonClassName ?? 'flex items-center gap-1 text-xs bg-elevated border border-line rounded-md px-1.5 py-0.5 text-ink hover:border-sakura cursor-pointer transition-colors'}
      >
        <span className="truncate">{view.buttonText}</span>
        <span className="text-ink-muted">▾</span>
      </button>
      {open && (
        <div className={`absolute ${side} top-full mt-1 z-30 min-w-full bg-elevated border border-line-soft rounded-lg shadow-lg`}>
          <div className="max-h-[60vh] overflow-y-auto py-1">
            {view.items.map(item => {
              const selected = item.id === view.choice
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => { setOpen(false); rememberStandardInstructionChoice(scope, item.id) }}
                  className={`block w-full text-left px-3 py-1.5 text-xs whitespace-nowrap hover:bg-overlay transition-colors ${selected ? 'text-sakura font-semibold' : 'text-ink-secondary'}`}
                >
                  {selected ? '✓ ' : ''}{item.name}
                </button>
              )
            })}
          </div>
          <div className="border-t border-line-soft py-1">
            <button
              type="button"
              onClick={() => { setOpen(false); requestOpenSettings('standard-instruction') }}
              className="block w-full text-left px-3 py-1.5 text-xs whitespace-nowrap text-ink-secondary hover:bg-overlay transition-colors"
            >
              {STANDARD_INSTRUCTION_EDIT_ITEM}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
