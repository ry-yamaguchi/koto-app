// measureModels の試しで使う偽のサーバと、子プロセスの起こし方。通信は 127.0.0.1 だけ。
// 子プロセスには「127.0.0.1 以外へつながない」仕掛けを先に読ませる（守りを壊す試しでも外へ出さない）。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

export const ROOT = path.resolve(__dirname, '..')
export const FAKE_KEY = 'fake-key-for-measure-0000'

export interface Seen { method: string; url: string; auth: string; agent: string; body: any }
export interface Reply {
  status?: number
  headers?: Record<string, string>
  json?: unknown
  /** SSE の行（'data: …'）。1件ずつ書く */
  sse?: string[]
  /** 最後の2件の前に待つミリ秒 */
  holdMs?: number
  /** 書いたあと接続を切る */
  cut?: boolean
  /** JSON の代わりにそのまま書く文字列（cut なら書いて切る） */
  raw?: string
  /** 返事を返さない */
  hang?: boolean
}

export const data = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`

export function streamReply(o: { content?: string; reasoning?: string; finish?: string; prompt?: number; completion?: number; holdMs?: number; field?: string } = {}): Reply {
  const content = o.content ?? 'こんにちは。'
  return {
    holdMs: o.holdMs ?? 5,
    sse: [
      data({ choices: [{ delta: { role: 'assistant', content: '' } }] }),
      data({ choices: [{ delta: { [o.field ?? 'reasoning']: o.reasoning ?? '考えています' } }] }),
      data({ choices: [{ delta: { content } }] }),
      data({ choices: [{ delta: {}, finish_reason: o.finish ?? 'stop', stop_reason: null }] }),
      data({ choices: [], usage: { prompt_tokens: o.prompt ?? 100, completion_tokens: o.completion ?? 900 } }),
      'data: [DONE]\n\n',
    ],
  }
}

export const jsonReply = (content: string | null, o: { finish?: string; prompt?: number; completion?: number } = {}): Reply => ({
  json: {
    choices: [{ index: 0, message: { role: 'assistant', content, reasoning_content: '考え' }, finish_reason: o.finish ?? 'stop', stop_reason: null }],
    usage: { prompt_tokens: o.prompt ?? 2400, completion_tokens: o.completion ?? 900 },
  },
})

/** 読める長さを超えた 400（実測の文の形）。 */
export const contextError = (model: string, max: number, input = 2417): Reply => ({
  status: 400,
  json: {
    error: {
      message: `'max_tokens' or 'max_completion_tokens' is too large: ${max}. This model's maximum context length is 4096 tokens and your request has ${input} input tokens (${max} > 4096 - ${input}). None`,
      type: 'BadRequestError', param: null, code: 400,
    },
    model,
  },
})

/** 決めたことを6つ含むまとめ。 */
export const SUMMARY_TEXT = '## まとめ\n- 見出しは #7A4E2D\n- 行き方は access.html\n- 一言は「朝いちばんの、まるい香り。」\n- 営業は 7:00〜17:00、火曜定休\n- 自動再生は入れない'

/** ふつうの返事（Phi-4 mini と llm-jp は読める長さで 400）。 */
export function normalReply(body: any): Reply {
  if (body.max_tokens === 16384 && /Phi-4|llm-jp/.test(body.model)) return contextError(body.model, 16384)
  if (!body.stream) return jsonReply(SUMMARY_TEXT)
  // 出力のトークン数は、送った max_tokens を超えない
  return streamReply({ prompt: body.messages.some((m: any) => m.reasoning) ? 1500 : 1200, completion: Math.min(900, body.max_tokens) })
}

export async function startFake(handler: (body: any, n: number, seen: Seen) => Reply = (b) => normalReply(b)) {
  const seen: Seen[] = []
  const server = http.createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (d) => parts.push(d))
    req.on('end', () => {
      const raw = Buffer.concat(parts).toString('utf-8')
      const one: Seen = { method: req.method ?? '', url: req.url ?? '', auth: String(req.headers.authorization ?? ''), agent: String(req.headers['user-agent'] ?? ''), body: raw ? JSON.parse(raw) : null }
      if (one.method === 'HEAD') { res.writeHead(404); res.end(); return }
      seen.push(one)
      const r = handler(one.body, seen.length, one)
      if (r.hang) return
      if (r.raw !== undefined) {
        res.writeHead(r.status ?? 200, { 'Content-Type': 'application/json', ...r.headers })
        if (r.cut) res.write(r.raw, () => res.destroy())
        else res.end(r.raw)
      } else if (r.sse) {
        res.writeHead(r.status ?? 200, { 'Content-Type': 'text/event-stream', ...r.headers })
        const head = r.sse.slice(0, -3)
        const tail = r.sse.slice(-3)
        res.write(head.join(''))
        setTimeout(() => {
          if (r.cut) { res.write(tail[0], () => res.destroy()); return }
          res.end(tail.join(''))
        }, r.holdMs ?? 0)
      } else {
        res.writeHead(r.status ?? 200, { 'Content-Type': 'application/json', ...r.headers })
        res.end(JSON.stringify(r.json ?? {}))
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as { port: number }).port
  return {
    seen, port, base: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()) }),
  }
}

const made: string[] = []
export const tmpDir = () => {
  made.push(fs.mkdtempSync(path.join(os.tmpdir(), 'koto-measure-t-')))
  return made[made.length - 1]
}
/** 試しで作った一時フォルダを消す。 */
export const removeTmpDirs = () => { for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true }) }

/** 子プロセスに渡す環境（親の環境は渡さない）。 */
export function childEnv(dir: string, extra: Record<string, string> = {}): Record<string, string> {
  const block = path.join(dir, 'local-only.cjs')
  fs.writeFileSync(block, [
    "const net = require('net')",
    'const connect = net.Socket.prototype.connect',
    'net.Socket.prototype.connect = function (...a) {',
    '  const o = Array.isArray(a[0]) ? a[0][0] : a[0]',
    "  const host = typeof o === 'object' && o ? o.host : a[1]",
    "  if (typeof o === 'object' && o && o.path) return connect.apply(this, a)",
    "  if (host !== '127.0.0.1') throw new Error('外への接続は止めました')",
    '  return connect.apply(this, a)',
    '}',
    '',
  ].join('\n'))
  return {
    PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: dir,
    TMPDIR: os.tmpdir(),
    NODE_OPTIONS: `--require=${block}`,
    MEASURE_GAP_MS: '0',
    ...extra,
  }
}

export function runChild(cmd: string, args: string[], env: Record<string, string>, input = ''): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    let out = ''
    const child = spawn(cmd, args, { env, cwd: os.tmpdir(), timeout: 60_000 }) // 機械が忙しくても切らない
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { out += d })
    child.on('error', (e) => resolve({ code: null, out: `${out}${e}` })) // 起こせなければ、時間切れまで待たずに落とす
    child.on('close', (code) => resolve({ code, out }))
    child.stdin.end(input)
  })
}

export const MJS = path.join(ROOT, 'scripts', 'measure-models.mjs')
export const SH = path.join(ROOT, 'scripts', 'measure-models.sh')
/** sh を流す試しは zsh が要る。CI（Linux）には無いので、it.skipIf(!HAS_ZSH) で飛ばす。 */
export const HAS_ZSH = fs.existsSync('/bin/zsh')

/** 本体を起こす。 */
export function runMeasure(args: string[], opts: { base?: string; out?: string; key?: string | null; env?: Record<string, string> } = {}) {
  const dir = tmpDir()
  const env: Record<string, string> = { ...opts.env }
  if (opts.base !== undefined) env.MEASURE_BASE = opts.base
  if (opts.out) env.MEASURE_OUT = opts.out
  if (opts.key !== null) env.SAKURA_API_KEY = opts.key ?? FAKE_KEY
  return runChild(process.execPath, [MJS, ...args], childEnv(dir, env))
}

/** 出力先の中の1つの結果を読む。 */
export function readRun(out: string) {
  const [name] = fs.readdirSync(out)
  const dir = path.join(out, name)
  const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf-8')
  return {
    name, dir, read,
    records: read('records.jsonl').trim().split('\n').map((l) => JSON.parse(l)),
    meta: JSON.parse(read('meta.json')),
  }
}
