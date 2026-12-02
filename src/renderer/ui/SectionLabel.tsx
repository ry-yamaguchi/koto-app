// SectionLabel.tsx — 区画の名札（小さな文字と細い線）。
// ファイル一覧の見出し「公開されるもの」「公開されないもの」（Sidebar.tsx）だけが使う。
// 📡 公開したもの一覧・💰 費用と上限の区画の見出しは SectionHeading（大きな太字・線なし）。
export default function SectionLabel({ text, hint, className = '' }: { text: string; hint?: string; className?: string }) {
  return (
    <div className={`flex items-center gap-1.5 ${className}`} title={hint}>
      <span className="text-[11px] text-ink-secondary font-semibold tracking-wide">{text}</span>
      <span className="flex-1 h-px bg-line" />
    </div>
  )
}
