import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import PublishedListRow from '../src/renderer/components/PublishedListRow'

// 記録（.sakuraide.json）の URL をリンクにする6か所は、http・https のときだけリンクにする（P-230・D320）。
// 判断は src/shared/webUrl.ts の webHrefOf の1か所。リンクにしないときも URL の文字は出す。
//   HR1 一覧の行の描き  HR2 公開状況のソース  HR3 画面の href の全部  HR4 6か所の形

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf-8')
const codeOnly = (src: string) => src.split('\n').filter(l => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*')).join('\n')
const count = (hay: string, needle: string) => hay.split(needle).length - 1
// ブロックコメント（/* … */）を外す。コメントに入れて残した行を数えないため（HR4 だけ。HR3 は文字列の中の /* を拾うので当てない）
const noBlock = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '')
// 行まるごと一致の数（字下げも含めて比べる）
const lineCount = (s: string, line: string) => s.split('\n').filter(l => l === line).length
const COMP = 'src/renderer/components/'

const entry = { dir: '/tmp/p/blog', projectName: 'blog', target: 'sakura-apprun', label: 'x', publishedAt: '2026-11-29T02:02:00.000Z', url: 'https://blog.example', dateUnknown: false } as any
const rowHtml = (url: string) => renderToStaticMarkup(createElement(PublishedListRow, {
  entry: { ...entry, url }, teardownButton: createElement('button', null, 'TRASH'), below: null, rowBusy: false, forgetTitle: 'T', onOpenProject: () => {}, onForget: () => {},
}))

describe('HR1 PublishedListRow は http・https のときだけ「サイトを開く」をリンクにする', () => {
  it('https の行は正規化した href のリンクと「サイトを開く ↗」が出る', () => {
    const html = rowHtml('https://a.example')
    expect(html).toContain('<a href="https://a.example/"')
    expect(html).toContain('サイトを開く ↗')
  })
  for (const url of ['file:///tmp/p/x.html', 'javascript:alert(1)']) {
    it(`${url} の行はリンクにならず、URL の文字は出る`, () => {
      const html = rowHtml(url)
      expect(html).not.toContain('href="file:')
      expect(html).not.toContain('href="javascript:')
      expect(html).not.toContain('サイトを開く ↗')
      expect(html).toContain('select-text">' + url.replace(/&/g, '&amp;') + '</span>')
    })
  }
})

describe('HR2 PublishModal の 📡 公開状況', () => {
  const src = codeOnly(read(COMP + 'PublishModal.tsx'))
  it('http・https のときだけリンク・それ以外は文字だけ（直す前の形は無い）', () => {
    expect(count(src, '? <a href={webHrefOf(row.url)} className="text-sakura hover:underline break-all">{row.url}</a>')).toBe(1)
    expect(count(src, ': <span className="break-all select-text">{row.url}</span>}')).toBe(1)
    expect(src).not.toContain('<a href={row.url}')
  })
})

describe('HR3 href を足したら、記録・API・定数のどれかを決めてこの一覧に書く（記録から来るものは webHrefOf を通す）', () => {
  const root = join(__dirname, '..', 'src/renderer')
  const walk = (d: string): string[] => readdirSync(d).sort().flatMap(n => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : []
  })
  const found: string[] = []
  for (const f of walk(root).sort((a, b) => (relative(root, a) < relative(root, b) ? -1 : 1))) {
    const src = codeOnly(readFileSync(f, 'utf-8'))
    const re = /href\s*=\s*\{/g
    let m: RegExpExecArray | null
    while ((m = re.exec(src))) {
      const start = m.index + m[0].length - 1
      let depth = 0
      let k = start
      for (; k < src.length; k++) {
        if (src[k] === '{') depth++
        else if (src[k] === '}') { depth--; if (depth === 0) break }
      }
      found.push(relative(root, f) + ': ' + src.slice(start + 1, k))
      re.lastIndex = k
    }
  }
  it('31 か所（記録から来る6か所は webHrefOf・API の応答から来る6か所と定数は今のまま）', () => {
    expect(found).toEqual([
    'components/AppRunDedicatedPanel.tsx: OFFICIAL_PRICE_URL',
    'components/AppRunDedicatedPanel.tsx: OFFICIAL_PRICE_URL',
    'components/AppRunDedicatedPanel.tsx: CONTROL_PANEL_URL',
    `components/AppRunPanel.tsx: getTargetProfile('sakura-apprun').serviceUrl`,
    'components/AppRunPanel.tsx: opResult.logUrl',
    'components/AppRunPanel.tsx: appUrl',
    'components/AppRunPanel.tsx: appUrl',
    `components/AppRunPanel.tsx: getTargetProfile('sakura-apprun').serviceUrl`,
    'components/CredentialsModal.tsx: def.helpUrl',
    'components/GithubSaveModal.tsx: `https://github.com/${repoFullName}`',
    `components/HanamiiPanel.tsx: getTargetProfile('hanamii').serviceUrl`,
    'components/HanamiiPanel.tsx: status.url',
    'components/HanamiiPanel.tsx: res.url',
    'components/NewProjectModal.tsx: serviceUrl',
    'components/PublishModal.tsx: webHrefOf(siteUrl)',
    'components/PublishModal.tsx: rentalServiceUrl',
    'components/PublishModal.tsx: webHrefOf(r.url)',
    'components/PublishModal.tsx: webHrefOf(row.url)',
    'components/PublishModal.tsx: PUBLISH_TARGET_CONSOLE[row.target]',
    'components/PublishedListModal.tsx: PUBLISH_TARGET_CONSOLE[g.target]',
    'components/PublishedListRow.tsx: webHrefOf(e.url)',
    'components/ServicePrincipalPicker.tsx: SERVICE_PRINCIPALS_URL',
    'components/ServicePrincipalSection.tsx: CONTROL_PANEL_URL',
    'components/SshKeyGuide.tsx: SSH_KEY_HELP_URL',
    'components/StatusBar.tsx: webHrefOf(url)',
    `components/VercelPanel.tsx: getTargetProfile('vercel').serviceUrl`,
    'components/VercelPanel.tsx: res.url',
    'components/WorkflowBar.tsx: webHrefOf(publishUrl)',
    'components/WorkflowBar.tsx: runtimeDownloadUrl[missingRuntime.runtime]',
    'components/teardown/TeardownResultView.tsx: storageConsoleUrl',
    'components/teardown/TeardownResultView.tsx: serviceConsoleUrl',
    ])
  })
})

describe('HR4 記録の URL の6か所の形', () => {
  // [ファイル, 行まるごとの一致で1回ずつ見る行（字下げを含む）, webHrefOf の総数（import 1回と条件・href だけ）]
  const shapes: Array<[string, string[], number]> = [
    ['StatusBar.tsx', [
      '          {webHrefOf(url) ? (',
      '            <a href={webHrefOf(url)} className="text-brand-green hover:underline font-medium" title={title || url}>',
    ], 3],
    ['WorkflowBar.tsx', [
      '        {isPublished && webHrefOf(publishUrl) && (',
      '            href={webHrefOf(publishUrl)}',
    ], 3],
    ['PublishModal.tsx', [
      '                    webHrefOf(siteUrl) && (',
      '                        href={webHrefOf(siteUrl)}',
      '      {r?.url && webHrefOf(r.url) && (',
      '        <a href={webHrefOf(r.url)} className="text-xs text-sakura hover:underline break-all">{r.url}</a>',
      '                  {webHrefOf(row.url)',
      '                    ? <a href={webHrefOf(row.url)} className="text-sakura hover:underline break-all">{row.url}</a>',
      '                    : <span className="break-all select-text">{row.url}</span>}',
    ], 7],
    ['PublishedListRow.tsx', [
      '        {e.url && webHrefOf(e.url) && <a href={webHrefOf(e.url)} className={OPEN_BUTTON_CLASS} title={e.url}>サイトを開く ↗</a>}',
    ], 3],
  ]
  for (const [file, lines, total] of shapes) {
    const src = codeOnly(noBlock(read(COMP + file)))
    it(`${file}: 条件と href が webHrefOf を通る・import は1回・startsWith('http') は無い・画面の中で作り直さない`, () => {
      for (const l of lines) expect(lineCount(src, l), l).toBe(1)
      expect(count(src, "import { webHrefOf } from '../../shared/webUrl'")).toBe(1)
      expect(count(src, "startsWith('http')")).toBe(0)
      expect(count(src, 'webHrefOf'), 'webHrefOf は import と条件・href だけ（画面の中で作り直さない）').toBe(total)
    })
  }
  it('WorkflowBar.tsx に hasHttpUrl が無い', () => {
    expect(count(codeOnly(read(COMP + 'WorkflowBar.tsx')), 'hasHttpUrl')).toBe(0)
  })
})
