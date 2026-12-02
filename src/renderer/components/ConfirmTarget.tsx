// ConfirmTarget.tsx — 確認の窓で「何を」対象にするのかを、見出しと本文の間に大きく見せる枠（0.6.41）。
// 名前は本文の『…』より目立たせる（作者の指摘 2026-12-02）。長い名前・絵文字・空白を含む名前でも切らずに折り返す。

export interface ConfirmTargetProps {
  /** 種類（例: 'プロジェクト'）。 */
  label: string
  /** 対象の名前。 */
  name: string
  /** 補足（例: フルパス）。 */
  note?: string
  /** 赤い確認（左に太い赤い線）。 */
  danger?: boolean
}

export default function ConfirmTarget({ label, name, note, danger = false }: ConfirmTargetProps) {
  return (
    <div
      data-confirm-target
      className={`rounded-lg border border-line bg-overlay px-3 py-2 ${danger ? 'border-l-4 border-l-brand-red' : ''}`}
    >
      <p className="text-[11px] text-ink-muted">{label}</p>
      <p className="text-lg font-bold text-ink leading-snug break-words select-text">{name}</p>
      {note && <p className="font-mono text-[10px] text-ink-muted break-all select-text">{note}</p>}
    </div>
  )
}
