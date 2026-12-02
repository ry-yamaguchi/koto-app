// 描いた HTML（renderToStaticMarkup）から、画面に見える文を、出る順に並べる（破棄の結果の「組み立て」を突き合わせる試験の道具）。
// 段落・一覧の項目・ボタン・リンクを1行にする。**閉じている詳細（hidden の span）は、画面に見えないので数えない**（原文が残ることは、呼ぶ側が別に見る）。
export function screenLines(html: string): string[] {
  return html
    .replace(/<span hidden="" data-failure-detail="true">[\s\S]*?<\/span><\/span>/g, '')
    .replace(/<button[^>]*data-failure-detail-toggle[^>]*>/g, '\u0000')
    .replace(/<\/(?:p|li|button|a|summary)>/g, '\u0000')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .split('\u0000').map(l => l.trim()).filter(l => l !== '')
}
