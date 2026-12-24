import { useEffect, useRef, useState } from 'react'
import type { ModelOption } from '../hooks/useModels'
import { modelPickerText, orderModelsForPicker } from '../../shared/modelInfo'
import { priceLine } from '../../shared/usageBudget'

interface Props {
  models: ModelOption[]
  value: string
  onChange: (id: string) => void
  /** ボタンの見た目（既存のセレクタの見た目を踏襲するため呼び出し側から渡す） */
  buttonClassName?: string
  /** メニューを右ぞろえにする（既定は左ぞろえ） */
  align?: 'left' | 'right'
  /** 一覧の先頭に出す既定モデルの id（DEFAULT_MODEL / DEFAULT_CHAT_MODEL）。
   *  一覧に無い id（例: Claudeモデル一覧に さくらの既定idを渡した場合）を渡しても並びは変わらない。 */
  defaultId?: string
}

/**
 * マウスオーバーで出す行（純関数）。説明があればその行、さくらのモデル（sakura）のときだけ単価の行を足す。
 * 説明も単価も無ければ空配列で、呼び出し側は吹き出しを出さない。判断はここ1つを通す（掟10）。
 * 単価の文は設定の欄と同じ priceLine（表に無い id は数字を出さない）。
 */
export function pickerTooltipLines(id: string, sakura: boolean): string[] {
  const lines: string[] = []
  const description = modelPickerText(id).description
  if (description) lines.push(description)
  if (sakura) lines.push(priceLine(id))
  return lines
}

/**
 * 開いている一覧が Esc を受けたとき。一覧を閉じ、イベントはここで止める（窓の Esc まで届かせない）。
 * 新規プロジェクトなど窓の中で使われるので、止めないと一覧の取り消しと窓が一緒に閉じる。
 * 受けたら true。
 */
export function handleModelSelectEscape(e: { key: string; stopPropagation(): void }, close: () => void): boolean {
  if (e.key !== 'Escape') return false
  e.stopPropagation()
  close()
  return true
}

/**
 * モデル選択用の自前ドロップダウン。
 * ネイティブ <select> はブラウザが上下どちらに開くかを自動で決めてしまい「常に下に開く」を
 * 制御できない。そのため下方向（top-full）に固定で開くカスタムUIに置き換えている。
 * 実装は WorkflowBar の公開先メニューと同じハウスパターン（外側mousedown / Escape で閉じる）。
 *
 * 【UX-A2・2026-09-15 Ryosuke さん実機判断】見える文字はモデル名（modelPickerText(id, label).name。
 * label は一覧の ModelOption.label＝Claude 一覧なら claudeMode.ts の名前）、目的の説明はマウスオーバー。ネイティブの title は文字の大きさを変えられないので使わず、
 * 自前のツールチップを2か所に出す（一覧の文字 text-xs より大きい text-sm）:
 *   - ボタンにマウスオーバー → ボタンの直下（ドロップダウンが閉じているときだけ）
 *   - 一覧の各行にマウスオーバー → ドロップダウン枠の最下段（スクロール領域の外。枠内スクロールで切れない）
 */
export default function ModelSelect({ models, value, onChange, buttonClassName, align = 'left', defaultId }: Props) {
  const [open, setOpen] = useState(false)
  const [buttonHover, setButtonHover] = useState(false)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement | null>(null)

  // 【UX-A・判断1】既定モデルを先頭に。
  // defaultId が一覧に無ければ orderModelsForPicker は並びを変えずに返す（Claudeモデル一覧等）。
  const ordered = defaultId
    ? orderModelsForPicker(models.map(m => m.id), defaultId)
        .map(id => models.find(m => m.id === id))
        .filter((m): m is ModelOption => !!m)
    : models

  useEffect(() => {
    if (!open) { setHoverId(null); return }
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

  const side = align === 'right' ? 'right-0' : 'left-0'
  // 見える文字は、一覧が持つ label を modelPickerText へ渡して決める（表示の元は modelPickerText の1つ・掟10）。
  // Claude 頭脳モードの一覧（claudeMode.ts の label／ライブ取得の displayName）は さくらの表に無いので、
  // label を渡さないと「claude-sonnet-5」のような技術 id が見えてしまう（2026-09-15 検分で発覚）。
  const current = models.find(m => m.id === value)
  const currentName = value ? modelPickerText(value, current?.label).name : ''
  // ボタン直下のツールチップ（開いている間はドロップダウンと重なるので出さない）
  const buttonTip = !open && buttonHover && value ? pickerTooltipLines(value, !!current?.sakura) : []
  // 一覧の最下段の説明欄（マウスオーバー中の行の説明。行から外れたら消す）
  const listTip = hoverId ? pickerTooltipLines(hoverId, !!models.find(m => m.id === hoverId)?.sakura) : []

  return (
    <div className="relative min-w-0 shrink" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        onMouseEnter={() => setButtonHover(true)}
        onMouseLeave={() => setButtonHover(false)}
        className={buttonClassName ?? 'flex items-center gap-1 text-xs bg-elevated border border-line rounded-md px-1.5 py-0.5 text-ink hover:border-sakura cursor-pointer transition-colors'}
      >
        <span className="truncate">{currentName}</span>
        <span className="text-ink-muted">▾</span>
      </button>
      {buttonTip.length > 0 && (
        <div className={`absolute ${side} top-full mt-1 z-40 bg-elevated border border-line rounded-md px-2 py-1 shadow-lg text-sm text-ink whitespace-nowrap pointer-events-none`}>{buttonTip.map(l => <div key={l}>{l}</div>)}</div>
      )}
      {open && (
        <div className={`absolute ${side} top-full mt-1 z-30 min-w-full bg-elevated border border-line-soft rounded-lg shadow-lg`}>
          <div className="max-h-[60vh] overflow-y-auto py-1">
            {ordered.map(m => {
              const selected = m.id === value
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => { setOpen(false); onChange(m.id) }}
                  onMouseEnter={() => setHoverId(m.id)}
                  onMouseLeave={() => setHoverId(null)}
                  className={`block w-full text-left px-3 py-1.5 text-xs whitespace-nowrap hover:bg-overlay transition-colors ${selected ? 'text-sakura font-semibold' : 'text-ink-secondary'}`}
                >
                  {selected ? '✓ ' : ''}{modelPickerText(m.id, m.label).name}
                </button>
              )
            })}
          </div>
          {listTip.length > 0 && (
            <div className="border-t border-line-soft px-3 py-1.5 text-sm text-ink whitespace-nowrap">{listTip.map(l => <div key={l}>{l}</div>)}</div>
          )}
        </div>
      )}
    </div>
  )
}
