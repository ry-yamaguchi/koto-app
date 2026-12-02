// SectionHeading.tsx — 📡 公開したもの一覧と 💰 費用と上限の、区画の見出し（「おしらせ」「記録」「さくらのクラウド」）。
// 大きめの太字だけ。線は付けない（0.6.41・作者 2026-12-01「文字が小さい／縦に線があり、デザイン的におかしい」）。
// ファイル一覧の見出し（Sidebar の SectionLabel）とは別の部品。
export default function SectionHeading({ text, className = '' }: { text: string; className?: string }) {
  return <h3 className={`text-lg font-bold text-ink leading-normal ${className}`}>{text}</h3>
}
