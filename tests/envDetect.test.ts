import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { detectEnvKeysInProject } from '../src/main/envDetect'
import { STORAGE_ENV, storageEnvVars } from '../src/shared/objectStorage'

describe('detectEnvKeysInProject', () => {
  let dir: string

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envdetect-'))

    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'src', 'app.js'),
      [
        "const key = process.env.API_KEY",
        "const db = process.env['DATABASE_URL']",
        "const port = process.env.PORT",
        "const refresh = process.env[`REFRESH_TOKEN`]",
        '',
      ].join('\n'),
    )

    fs.writeFileSync(
      path.join(dir, 'server.py'),
      [
        "secret_key = os.getenv('SECRET_KEY')",
        "debug = os.environ['DEBUG']",
        "redis_url = os.environ.get(\"REDIS_URL\")",
        '',
      ].join('\n'),
    )

    fs.writeFileSync(
      path.join(dir, 'index.php'),
      "<?php $s = getenv('STRIPE_KEY'); $h = $_ENV['MAIL_HOST']; ?>",
    )

    fs.writeFileSync(
      path.join(dir, '.env.example'),
      [
        'FOO=1',
        'export BAR=baz',
        'ADMIN_PASSWORD=',
        '# comment',
        '',
      ].join('\n'),
    )

    fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'node_modules', 'lib.js'),
      'const x = process.env.SHOULD_NOT_APPEAR',
    )

    fs.writeFileSync(
      path.join(dir, '.hanamii-static.js'),
      'const x = process.env.ALSO_EXCLUDED',
    )
  })

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('detects env keys across languages/formats while excluding PORT, node_modules, and .hanamii-static.js', () => {
    const result = detectEnvKeysInProject(dir)
    expect(result).toEqual(
      [
        'ADMIN_PASSWORD',
        'API_KEY',
        'BAR',
        'DATABASE_URL',
        'DEBUG',
        'FOO',
        'MAIL_HOST',
        'REDIS_URL',
        'REFRESH_TOKEN',
        'SECRET_KEY',
        'STRIPE_KEY',
      ].sort(),
    )
  })

  it('returns an empty array for a nonexistent directory', () => {
    const missing = path.join(dir, 'does-not-exist-' + Math.random().toString(36).slice(2))
    expect(detectEnvKeysInProject(missing)).toEqual([])
  })

  describe('Koto が自分で渡す環境変数', () => {
    let proj: string
    const cjsText = fs.readFileSync(path.join(__dirname, '..', 'templates', 'koto-data.cjs'), 'utf8')

    beforeAll(() => {
      proj = fs.mkdtempSync(path.join(os.tmpdir(), 'envdetect-koto-'))
      fs.writeFileSync(path.join(proj, 'koto-data.cjs'), cjsText)
      fs.writeFileSync(
        path.join(proj, 'server.js'),
        "const { list } = require('./koto-data.cjs')\nconst c = process.env.CRASH\nconst b = process.env.KOTO_STORAGE_BUCKET\n",
      )
    })
    afterAll(() => {
      fs.rmSync(proj, { recursive: true, force: true })
    })

    it('候補は利用者のコードが読む CRASH だけで、KOTO_STORAGE_* は出ない', () => {
      expect(detectEnvKeysInProject(proj)).toEqual(['CRASH'])
    })

    it('koto-data.cjs・koto-data.js は名前で読み先から外れる（書き換えたものも・読んでいる名前が1つでも出ない）', () => {
      const only = fs.mkdtempSync(path.join(os.tmpdir(), 'envdetect-koto2-'))
      try {
        fs.writeFileSync(path.join(only, 'koto-data.cjs'), cjsText + '\nprocess.env.ONLY_IN_KOTO_FILE\n')
        fs.writeFileSync(path.join(only, 'koto-data.js'), 'process.env.ONLY_IN_KOTO_JS\n')
        expect(detectEnvKeysInProject(only)).toEqual([])
      } finally {
        fs.rmSync(only, { recursive: true, force: true })
      }
    })

    it('外す名前は、Koto が環境変数を組み立てる側と同じ定義から来る（6件すべて）', () => {
      const names = Object.values(STORAGE_ENV)
      const built = storageEnvVars({ bucket: 'b', prefix: 'p', s3Endpoint: 'e', region: 'r', accessKey: 'a' }).map(v => v.name)
      for (const n of [...built, STORAGE_ENV.secretKey]) expect(names).toContain(n)
      const d = fs.mkdtempSync(path.join(os.tmpdir(), 'envdetect-koto3-'))
      try {
        fs.writeFileSync(path.join(d, 'a.js'), names.map(n => `process.env.${n}`).join('\n') + '\nprocess.env.CRASH\n')
        expect(detectEnvKeysInProject(d)).toEqual(['CRASH'])
      } finally {
        fs.rmSync(d, { recursive: true, force: true })
      }
    })
  })
})
