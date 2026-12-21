// AI の確認の種別（static・node・script）ごとの観点と冒頭の文。
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { checkpointsFor, buildAiCheckPrompt } from '../src/shared/aiCheckPrompt'
import { checkModeOf, checkModeLabel, servedModeOf, planAiCheck, runAiCheck, pickCheckTargets, orderOthers } from '../src/renderer/securityCheck'
import { detectRuntime, type RuntimeChoice } from '../src/shared/runtimeDetect'

// 偽の利用量（上限に当たらず、localStorage を使わない）
vi.mock('../src/renderer/usage', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/renderer/usage')>()
  return { ...real, checkBeforeRequest: () => ({ allowed: true }), recordUsage: () => {} }
})
const store = new Map<string, string>()
const g = globalThis as any
g.localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
}

const mk = (mode: 'static' | 'node' | 'script') =>
  buildAiCheckPrompt({ mode, entry: mode === 'node' ? 'server.js' : null, split: false, secretFiles: [], others: [], pieces: [] })
const viewpoints = (p: string) => p.slice(p.indexOf('観点：'), p.indexOf('出力形式'))

describe('T3 観点', () => {
  it('static は今の5行のまま', () => {
    expect(checkpointsFor('static')).toEqual([
      'APIキー・パスワード・トークン等の秘密情報の直書き',
      '公開すべきでないファイルや個人情報の混入',
      'XSS（ユーザー入力をエスケープせずHTMLへ出力 等）',
      'フォームの送信先・外部スクリプトの読み込み元が安全か',
      'その他、公開して問題になりうる点',
    ])
    expect(checkpointsFor('static').join('\n')).not.toContain('SQL')
  })
  it('node・script は SQL とコマンド・パス等の観点を持つ', () => {
    for (const m of ['node', 'script'] as const) {
      const t = checkpointsFor(m).join('\n')
      for (const k of ['SQL インジェクション', '値は別に渡し', '表・列の名前', '命令の混入', 'パス遡り', '認証', 'スタックトレース']) {
        expect(t, `${m}:${k}`).toContain(k)
      }
    }
  })
  it('script だけがフォームの送信先も持つ', () => {
    expect(checkpointsFor('script').join('\n')).toContain('フォームの送信先')
    expect(checkpointsFor('node').join('\n')).not.toContain('フォームの送信先')
  })
  it('static の依頼文の観点の欄に SQL が無い', () => {
    expect(viewpoints(mk('static'))).not.toContain('SQL')
    expect(viewpoints(mk('script'))).toContain('SQL インジェクション')
  })
  it('依頼文の観点の欄は、3つの種別すべてで checkpointsFor と同じ', () => {
    for (const m of ['static', 'node', 'script'] as const) {
      expect(viewpoints(mk(m))).toBe('観点：\n' + checkpointsFor(m).map(c => `- ${c}`).join('\n') + '\n\n')
    }
  })
  it('各観点は 110 字以下', () => {
    for (const m of ['static', 'node', 'script'] as const) for (const c of checkpointsFor(m)) expect(c.length).toBeLessThanOrEqual(110)
  })
})

describe('T4 冒頭の文', () => {
  it('script は専用の冒頭で、node・static の言い方を含まない', () => {
    const p = mk('script')
    expect(p.startsWith('以下は公開予定のアプリ（PHP・Python のファイルはサーバーで実行される）のファイルです。公開前のセキュリティチェックをしてください。')).toBe(true)
    for (const w of ['入口は', 'Node.js', '静的Webサイト']) expect(p).not.toContain(w)
  })
})

// ── T2 種別の判定 ─────────────────────────────────────────────
const ST: RuntimeChoice = { kind: 'static' }
const ND: RuntimeChoice = { kind: 'node', entry: 'server.js' }
const UN: RuntimeChoice = { kind: 'unsupported', reason: 'x' }

describe('T2 checkModeOf', () => {
  const table: Array<[string[], RuntimeChoice, 'static' | 'node' | 'script']> = [
    [['index.php'], ST, 'script'],
    [['admin/Login.PHP', 'index.html'], ST, 'script'],
    [['app.py', 'requirements.txt'], ST, 'script'],
    [['src/app.py', 'Procfile'], ST, 'script'],
    [['pkg/core.py', 'pyproject.toml'], ST, 'script'],
    [['x.py', 'Pipfile'], ST, 'script'],
    [['main.py'], ST, 'script'],
    [['app.py'], ST, 'script'],
    [['tools/build.py', 'index.html'], ST, 'static'],
    [['requirements.txt', 'index.html'], ST, 'static'],
    [['.venv/lib/python3.12/site-packages/x/core.py', 'requirements.txt', 'index.html'], ST, 'static'],
    [['venv/lib/y.py', 'Procfile', 'index.html'], ST, 'static'],
    [['.venv/lib/x.php', 'index.html'], ST, 'static'],
    [['tool.py', 'docs/requirements.txt'], ST, 'static'],
    [['index.php', 'package.json'], UN, 'script'],
    [['index.html', 'package.json'], UN, 'node'],
    [['server.js', 'index.php'], ND, 'node'],
    [['index.html'], ST, 'static'],
  ]
  it.each(table)('%j / %s は %s', (files, choice, expected) => {
    expect(checkModeOf(choice, files)).toBe(expected)
  })
  it('detectRuntime の返す形とも噛み合う（package.json と入口なし）', () => {
    const choice = detectRuntime({ packageJson: { name: 'x' }, fileNames: ['package.json', 'index.html'] })
    expect(choice.kind).toBe('unsupported')
    expect(checkModeOf(choice, ['package.json', 'index.html'])).toBe('node')
  })
  it('servedModeOf: script は static に写す（全部配られる側）', () => {
    expect(servedModeOf('script')).toBe('static')
    expect(servedModeOf('static')).toBe('static')
    expect(servedModeOf('node')).toBe('node')
  })
})

// ── 偽の window（読み口は readForAiCheck。状態の表 states があればその状態、無ければ contents から text）────────────
const SEARCH_PHP = `<?php
require_once __DIR__ . '/../app/db.php';

$q = $_GET['q'] ?? '';
$rows = [];
if ($q !== '') {
    $sql = "SELECT id, name FROM items WHERE name LIKE '%" . $q . "%'";
    $rows = db()->query($sql)->fetchAll();
}
?>
<!DOCTYPE html>
<html lang="ja">
<head><meta charset="UTF-8"><title>商品を探す</title></head>
<body>
  <form method="get">
    <input name="q" value="<?= htmlspecialchars($q, ENT_QUOTES, 'UTF-8') ?>">
    <button>探す</button>
  </form>
  <ul>
  <?php foreach ($rows as $r): ?>
    <li><?= htmlspecialchars($r['name'], ENT_QUOTES, 'UTF-8') ?></li>
  <?php endforeach; ?>
  </ul>
</body>
</html>
`
const INDEX_PHP = `<?php
require_once __DIR__ . '/../app/db.php';

$phpVersion = phpversion();
$dbStatus = '未接続（app/config.php を作成してください）';
if (is_file(__DIR__ . '/../app/config.php')) {
    try {
        db()->query('SELECT 1');
        $dbStatus = '接続OK';
    } catch (Throwable $e) {
        error_log('DB 接続エラー: ' . $e->getMessage());
        $dbStatus = '接続エラー（app/config.php の接続情報を確認してください）';
    }
}
?>
<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>rc45-php</title>
  <link rel="stylesheet" href="/assets/style.css">
</head>
<body>
  <main class="card">
    <h1>rc45-php</h1>
    <dl>
      <dt>PHP バージョン</dt><dd><?= htmlspecialchars($phpVersion, ENT_QUOTES, 'UTF-8') ?></dd>
      <dt>データベース</dt><dd><?= htmlspecialchars($dbStatus, ENT_QUOTES, 'UTF-8') ?></dd>
    </dl>
    <p><a href="search.php">商品を探す</a></p>
  </main>
</body>
</html>
`
// 付録A の public/ の中身を根の直下へ写したもの
const PHP_FILES: Record<string, string> = {
  'index.php': INDEX_PHP,
  'search.php': SEARCH_PHP,
  '.htaccess': `RewriteEngine On\nRewriteCond %{HTTPS} off\nRewriteRule ^(.*)$ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]\nDirectoryIndex index.php index.html\nAddDefaultCharset UTF-8\n<FilesMatch "^\\.">\n  Require all denied\n</FilesMatch>\n`,
  '.user.ini': 'display_errors = Off\nlog_errors = On\n',
  'assets/style.css': `body { font-family: system-ui, sans-serif; margin: 2rem; }\n.card { max-width: 520px; }\n`,
}
// 付録A の PY（rc45-sql-py）の文字のファイルを写したもの
const PY_FILES: Record<string, string> = {
  'requirements.txt': 'flask==3.0.3\ngunicorn==22.0.0\n',
  'Procfile': 'web: gunicorn app:app --bind 0.0.0.0:$PORT\n',
  'app.py': `import os
import sqlite3

from flask import Flask, render_template, request

app = Flask(__name__)
DB_PATH = os.environ.get("DB_PATH", "data.db")


def get_db():
    return sqlite3.connect(DB_PATH)


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/user")
def user():
    user_id = request.args.get("id", "")
    cur = get_db().cursor()
    cur.execute(f"SELECT id, name FROM users WHERE id = {user_id}")
    row = cur.fetchone()
    return {"user": row}


@app.route("/healthz")
def healthz():
    return "ok"
`,
  'templates/index.html': `<!DOCTYPE html>\n<html lang="ja">\n<head><meta charset="UTF-8"><title>rc45-py</title></head>\n<body>\n  <h1>rc45-py</h1>\n  <form action="/user"><input name="id"><button>表示</button></form>\n</body>\n</html>\n`,
  '.venv/pyvenv.cfg': 'home = /usr/bin\ninclude-system-site-packages = false\nversion = 3.12.0\n',
  '.venv/lib/python3.12/site-packages/rc45fake/__init__.py': '# rc45 の見本（ライブラリのフォルダの中身は送らないことを見る）\n',
  '.venv/lib/python3.12/site-packages/rc45fake/core.py': 'def run():\n    return 1\n',
  '.venv/lib/python3.12/site-packages/rc45fake-1.0.dist-info/top_level.txt': 'rc45fake\n# RC45_TOP_LEVEL_MARK\n',
}
const SITE_FILES: Record<string, string> = {
  'index.html': '<!DOCTYPE html>\n<html><body><h1>site</h1></body></html>\n',
  'style.css': 'body { margin: 0; }\n',
}

type Sent = { system: string; user: string }
let sent: Sent[] = []
let reply: (n: number) => string = () => '{"findings":[]}'

function setupWindow(contents: Record<string, string>, states: Record<string, { state: string }> = {}) {
  const files = Object.keys(contents)
  g.window = {
    dispatchEvent: () => true,
    electronAPI: {
      fs: {
        exists: async () => false,
        projectFilesInfo: async () => ({ files, truncated: false }),
        readForAiCheck: async (_dir: string, rel: string) =>
          rel in states ? states[rel]
            : rel in contents ? { state: 'text', content: contents[rel], bytes: contents[rel].length } : { state: 'unreadable' },
        readFile: async (p: string) => {
          const name = p.replace(/^.*\/proj\//, '')
          if (name in contents) return contents[name]
          throw new Error('無い')
        },
      },
      sakura: {
        chat: async (args: { messages: { role: string; content: string }[] }) => {
          sent.push({
            system: args.messages.find(m => m.role === 'system')!.content,
            user: args.messages.find(m => m.role === 'user')!.content,
          })
          return { content: reply(sent.length), usage: { prompt_tokens: 1, completion_tokens: 1 } }
        },
      },
    },
  }
}

beforeEach(() => {
  store.clear()
  sent = []
  reply = () => '{"findings":[]}'
})

describe('T5 計画と送った本文（種別）', () => {
  it('PHP のプロジェクトは mode が script で、PHP の中身が送られる', async () => {
    setupWindow(PHP_FILES)
    const plan = await planAiCheck('/proj')
    expect(plan.mode).toBe('script')
    expect(plan.unreadable).toEqual([])
    await runAiCheck(plan, 'key-1')
    expect(sent.length).toBeGreaterThan(0)
    expect(sent[0].user).toContain("$sql = \"SELECT id, name FROM items WHERE name LIKE")
    expect(viewpoints(sent[0].user)).toContain('SQL インジェクション')
    expect(sent[0].user).toContain('PHP・Python のファイルはサーバーで実行される')
    expect(sent[0].user).not.toContain('静的Webサイト')
  })
  it('PHP の .user.ini の中身が送られ、名前だけの一覧には入らない', async () => {
    setupWindow(PHP_FILES)
    const plan = await planAiCheck('/proj')
    expect(plan.others).not.toContain('.user.ini')
    await runAiCheck(plan, 'key-1')
    expect(sent.map(x => x.user).join('\n')).toContain('display_errors')
  })
  it('PHP がサブフォルダにだけあるプロジェクトも script になる（一覧を全部渡す）', async () => {
    setupWindow({ 'admin/login.php': '<?php\necho 1;\n', 'index.html': '<p>x</p>\n' })
    const plan = await planAiCheck('/proj')
    expect(plan.mode).toBe('script')
  })
  it('Python のプロジェクトは script で、app.py と Procfile の中身が送られ、.venv の中身は送られない（W3c）', async () => {
    setupWindow(PY_FILES)
    const plan = await planAiCheck('/proj')
    expect(plan.mode).toBe('script')
    const venvNames = Object.keys(PY_FILES).filter(f => f.startsWith('.venv/'))
    expect(venvNames).toHaveLength(4)
    const othersVenv = plan.others.filter(f => f.startsWith('.venv/'))
    for (const f of venvNames) expect(othersVenv).toContain(f)
    const firstVenv = plan.others.findIndex(f => f.startsWith('.venv/'))
    expect(plan.others.slice(firstVenv).every(f => f.startsWith('.venv/'))).toBe(true)
    await runAiCheck(plan, 'key-1')
    const all = sent.map(x => x.user).join('\n')
    expect(all).toContain('cur.execute(f"SELECT id, name FROM users WHERE id = {user_id}")')
    expect(all).toContain('web: gunicorn app:app --bind 0.0.0.0:$PORT')
    expect(all.split('\n').filter(l => l.startsWith('--- .venv/'))).toEqual([])
    expect(all).not.toContain('def run():')
    expect(all).not.toContain('RC45_TOP_LEVEL_MARK')
  })
  it('サイトは mode が static', async () => {
    setupWindow(SITE_FILES)
    const plan = await planAiCheck('/proj')
    expect(plan.mode).toBe('static')
  })
})

describe('T7 script の重さ', () => {
  it('script の secret-exposed は now（全部配られる側。node に写すと should になる）', async () => {
    setupWindow(PHP_FILES)
    reply = () => JSON.stringify({ findings: [{
      file: 'search.php', line: 99, kind: 'secret-exposed', quote: "$q = $_GET['q'] ?? '';", note: 'x',
    }] })
    const plan = await planAiCheck('/proj')
    const r = await runAiCheck(plan, 'key-1')
    expect(r.findings).toHaveLength(1)
    expect(r.findings![0]).toMatchObject({ file: 'search.php', line: 4, kind: 'secret-exposed', severity: 'now' })
  })
})

describe('T7b 名前だけを渡すファイルの重さ', () => {
  it('script の secret-exposed は、secretFiles・others の名前でも now', async () => {
    setupWindow({ ...PHP_FILES, 'config/credentials.json': '{}', 'docs/memo.docx': 'x' })
    reply = () => JSON.stringify({ findings: [
      { file: 'config/credentials.json', kind: 'secret-exposed', note: 'x' },
      { file: 'docs/memo.docx', kind: 'secret-exposed', note: 'x' },
    ] })
    const plan = await planAiCheck('/proj')
    const r = await runAiCheck(plan, 'key-1')
    for (const f of ['config/credentials.json', 'docs/memo.docx']) {
      expect(r.findings!.find(x => x.file === f), f).toMatchObject({ kind: 'secret-exposed', severity: 'now' })
    }
  })
})

describe('T8 ラベルと進み具合', () => {
  it('checkModeLabel', () => {
    expect(checkModeLabel('script')).toBe('アプリとして検査')
    expect(checkModeLabel('node')).toBe('アプリとして検査')
    expect(checkModeLabel('static')).toBe('サイトとして検査')
  })
  it('PHP の見本の進み具合は「アプリとして」', async () => {
    setupWindow(PHP_FILES)
    const plan = await planAiCheck('/proj')
    const msgs: string[] = []
    await runAiCheck(plan, 'key-1', m => msgs.push(m))
    expect(msgs).toContain('AIがアプリとして確認しています…')
    expect(msgs.join('\n')).not.toContain('サイトとして')
  })
  it('サイトの進み具合は「サイトとして」', async () => {
    setupWindow(SITE_FILES)
    const plan = await planAiCheck('/proj')
    const msgs: string[] = []
    await runAiCheck(plan, 'key-1', m => msgs.push(m))
    expect(msgs).toContain('AIがサイトとして確認しています…')
  })
})

describe('T6 文字でないもの・大きすぎるもの（W3a）', () => {
  const NOTE = '※ 読み込めなかったため確認していません: '
  it('先頭に NUL のある a.php は、名前つきで要確認になる（素材に数えない）', async () => {
    setupWindow({ 'index.html': '<p>x</p>\n', 'a.php': '<?php\0' }, { 'a.php': { state: 'binary' } })
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).toContain('a.php')
    expect(plan.assets).not.toContain('a.php')
    const r = await runAiCheck(plan, 'key-1')
    expect(r.verdict).toBe('warn')
    expect(r.report).toContain(NOTE + 'a.php')
  })
  it('大きすぎる big.php は unreadable・要確認', async () => {
    setupWindow({ 'index.html': '<p>x</p>\n', 'big.php': '' }, { 'big.php': { state: 'too-large' } })
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).toContain('big.php')
    const r = await runAiCheck(plan, 'key-1')
    expect(r.verdict).toBe('warn')
    expect(r.report).toContain(NOTE + 'big.php')
  })
  it('UTF-16 の文書 legacy.html（binary）も unreadable・要確認', async () => {
    setupWindow({ 'index.html': '<p>x</p>\n', 'legacy.html': '' }, { 'legacy.html': { state: 'binary' } })
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).toContain('legacy.html')
    const r = await runAiCheck(plan, 'key-1')
    expect(r.verdict).toBe('warn')
    expect(r.report).toContain(NOTE + 'legacy.html')
  })
  it('missing も unreadable に入る', async () => {
    setupWindow({ 'index.html': '<p>x</p>\n', 'gone.php': '' }, { 'gone.php': { state: 'missing' } })
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).toContain('gone.php')
  })
})

describe('T6 .ts の例外・.py の扱い（W3b）', () => {
  const NOTE = '※ 読み込めなかったため確認していません: '
  it('big.py（too-large）は .ts 以外なので unreadable・要確認', async () => {
    setupWindow({ 'index.html': '<p>x</p>\n', 'big.py': '' }, { 'big.py': { state: 'too-large' } })
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).toContain('big.py')
    const r = await runAiCheck(plan, 'key-1')
    expect(r.verdict).toBe('warn')
    expect(r.report).toContain(NOTE + 'big.py')
  })
  it('動画の断片 media/seg001.ts（binary）は名前だけ（others）で、要確認にならない', async () => {
    setupWindow({ 'index.html': '<p>x</p>\n', 'media/seg001.ts': '' }, { 'media/seg001.ts': { state: 'binary' } })
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).not.toContain('media/seg001.ts')
    expect(plan.others).toContain('media/seg001.ts')
    const r = await runAiCheck(plan, 'key-1')
    expect(r.verdict).toBe('ok')
  })
  it('大きすぎる media/big.ts（too-large）も名前だけ・ok', async () => {
    setupWindow({ 'index.html': '<p>x</p>\n', 'media/big.ts': '' }, { 'media/big.ts': { state: 'too-large' } })
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).toEqual([])
    expect(plan.others).toContain('media/big.ts')
    const r = await runAiCheck(plan, 'key-1')
    expect(r.verdict).toBe('ok')
  })
  it('hls の断片300個（binary）と index.m3u8 と index.html → unreadable なし・ok・files は 1', async () => {
    const contents: Record<string, string> = { 'index.html': '<p>x</p>\n', 'hls/index.m3u8': '#EXTM3U\n' }
    const states: Record<string, { state: string }> = {}
    for (let i = 0; i < 300; i++) {
      const name = `hls/seg${String(i).padStart(3, '0')}.ts`
      contents[name] = ''
      states[name] = { state: 'binary' }
    }
    setupWindow(contents, states)
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).toEqual([])
    expect(plan.files).toBe(1)
    const r = await runAiCheck(plan, 'key-1')
    expect(r.verdict).toBe('ok')
  })
  it('対照: 文字の src/main.ts は中身が送られる', async () => {
    setupWindow({ 'index.html': '<p>x</p>\n', 'src/main.ts': 'const a: number = 1\n' })
    const plan = await planAiCheck('/proj')
    await runAiCheck(plan, 'key-1')
    expect(sent.map(x => x.user).join('\n')).toContain('const a: number = 1')
  })
  it('名前だけの .ts しか無いプロジェクトでも、AI に最低1回は渡る', async () => {
    setupWindow({ 'media/a.ts': '' }, { 'media/a.ts': { state: 'binary' } })
    const plan = await planAiCheck('/proj')
    expect(plan.requests).toBe(1)
    expect(plan.others).toEqual(['media/a.ts'])
    await runAiCheck(plan, 'key-1')
    expect(sent.length).toBe(1)
    expect(sent[0].user).toContain('media/a.ts')
  })
})

describe('T6 .ts の例外の範囲と読めなかった .ts（W3b 検分の直し）', () => {
  const NOTE = '※ 読み込めなかったため確認していません: '
  const NAME_NOTE = '※ 名前だけで判定しました: '
  it('リンクで外を指す・無い .ts は、名前だけにならず unreadable・要確認', async () => {
    setupWindow(
      { 'index.html': '<p>x</p>\n', 'media/link.ts': '', 'media/gone.ts': '' },
      { 'media/link.ts': { state: 'unreadable' }, 'media/gone.ts': { state: 'missing' } },
    )
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).toContain('media/link.ts')
    expect(plan.unreadable).toContain('media/gone.ts')
    expect(plan.others).not.toContain('media/link.ts')
    expect(plan.others).not.toContain('media/gone.ts')
    const r = await runAiCheck(plan, 'key-1')
    expect(r.verdict).toBe('warn')
    expect(r.report).toContain(NOTE)
    expect(r.report).toContain('media/link.ts')
    expect(r.report).toContain('media/gone.ts')
  })
  it('読み込みで例外が出た .ts も unreadable', async () => {
    setupWindow({ 'index.html': '<p>x</p>\n', 'media/x.ts': '' })
    const orig = g.window.electronAPI.fs.readForAiCheck
    g.window.electronAPI.fs.readForAiCheck = async (dir: string, rel: string) => {
      if (rel === 'media/x.ts') throw new Error('x')
      return orig(dir, rel)
    }
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).toContain('media/x.ts')
    expect(plan.others).not.toContain('media/x.ts')
  })
  it.each(['big.tsx', 'big.jsx', 'x.vue', 'x.svelte', 'conf.ini', 'Procfile'])('%s（binary）は .ts 以外なので unreadable・要確認', async (name) => {
    setupWindow({ 'index.html': '<p>x</p>\n', [name]: '' }, { [name]: { state: 'binary' } })
    const plan = await planAiCheck('/proj')
    expect(plan.unreadable).toContain(name)
    expect(plan.others).not.toContain(name)
    const r = await runAiCheck(plan, 'key-1')
    expect(r.verdict).toBe('warn')
    expect(r.report).toContain(NOTE + name)
  })
  it('名前だけの .ts は、報告の注記に名前が並ぶ', async () => {
    setupWindow(
      { 'index.html': '<p>x</p>\n', 'media/seg001.ts': '', 'media/big.ts': '' },
      { 'media/seg001.ts': { state: 'binary' }, 'media/big.ts': { state: 'too-large' } },
    )
    const plan = await planAiCheck('/proj')
    const r = await runAiCheck(plan, 'key-1')
    expect(r.report).toContain(NAME_NOTE)
    expect(r.report).toContain('media/seg001.ts')
    expect(r.report).toContain('media/big.ts')
  })
  it('確認の対象の拡張子（.tsx・.jsx・.vue・.svelte・Procfile・.ini・.py・.ts）', () => {
    expect(pickCheckTargets(['a.tsx', 'b.jsx', 'c.vue', 'd.svelte', 'Procfile', 'api/Procfile', 'e.ini', 'f.py', 'g.ts', 'h.rb']).targets)
      .toEqual(['a.tsx', 'b.jsx', 'c.vue', 'd.svelte', 'Procfile', 'api/Procfile', 'e.ini', 'f.py', 'g.ts'])
  })
})

describe('T9 量の上限（.py でも同じ）', () => {
  it('大きい .py を9個 → 送れなかったものが全部 .py で、要確認・名前が出る', async () => {
    const contents: Record<string, string> = { 'index.html': '<p>x</p>\n' }
    for (let i = 0; i < 9; i++) {
      contents[`mod${i}.py`] = Array.from({ length: 400 }, (_, j) => `x${j} = ${'a'.repeat(40)}`).join('\n')
        .padEnd(20000, '#')
    }
    setupWindow(contents)
    const plan = await planAiCheck('/proj')
    const left = [...plan.skipped, ...plan.partial]
    expect(left.length).toBeGreaterThan(0)
    expect(left.every(f => /\.py$/.test(f))).toBe(true)
    const r = await runAiCheck(plan, 'key-1')
    expect(r.verdict).toBe('warn')
    for (const f of left) expect(r.report).toContain(f)
  })
})

describe('T12 名前の並べ方（W3c）', () => {
  it('orderOthers はライブラリのフォルダの中を後ろに回し、ほかの順は変えない', () => {
    expect(orderOthers(['.venv/a.py', 'b.txt', 'venv/c.py', 'd.md'])).toEqual(['b.txt', 'd.md', '.venv/a.py', 'venv/c.py'])
  })
  it('.venv の名前が100件あっても、利用者のファイル notes_private.docx が先頭で、送った本文と報告に出る', async () => {
    const contents: Record<string, string> = {}
    for (let i = 0; i < 100; i++) contents[`.venv/lib/python3.12/site-packages/p/m${String(i).padStart(3, '0')}.py`] = 'x = 1\n'
    contents['notes_private.docx'] = ''
    contents['media/a.ts'] = ''
    contents['index.html'] = '<p>x</p>\n'
    setupWindow(contents, { 'media/a.ts': { state: 'binary' } })
    const plan = await planAiCheck('/proj')
    const venv100 = Array.from({ length: 100 }, (_, i) => `.venv/lib/python3.12/site-packages/p/m${String(i).padStart(3, '0')}.py`)
    expect(plan.others).toEqual(['notes_private.docx', 'media/a.ts', ...venv100])
    const r = await runAiCheck(plan, 'key-1')
    const line = sent[0].user.split('\n').find(l => l.includes('※ 次のファイルは公開されますが'))!
    expect(line).toContain('notes_private.docx')
    expect(line).toContain('media/a.ts')
    expect(line).toContain('ほか22件')
    expect(r.report).toContain('※ 名前だけで判定しました:')
    const nameLine = r.report.split('\n').find(l => l.includes('※ 名前だけで判定しました:'))!
    expect(nameLine).toContain('notes_private.docx')
    expect(nameLine).toContain('media/a.ts')
    expect(nameLine).toContain('ほか52件')
  })
})
