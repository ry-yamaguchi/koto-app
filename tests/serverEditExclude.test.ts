import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  isPublished, publishExcludedDirNames, excludedDirNames, rsyncExcludeArgs, zipExcludePatterns,
  dockerignoreLines, missingDockerignoreLines, kotoIgnoreLines,
} from '../src/shared/publishExclude'
import { SERVER_EDIT_DIR } from '../src/shared/serverEdit'
import { isProtectedWritePath } from '../src/shared/protectedPaths'
import { isRecordName } from '../src/shared/trashGuard'
import { githubSaveFilesFs } from '../src/main/github/saveFiles'
import { buildRentalPublishCommand } from '../src/renderer/rentalPublish'

const ROOT = path.join(__dirname, '..')
const exSrc = fs.readFileSync(path.join(ROOT, 'src/shared/publishExclude.ts'), 'utf-8')

let proj = ''
beforeEach(() => { proj = fs.mkdtempSync(path.join(os.tmpdir(), 'koto-se-excl-')) })
afterEach(() => { fs.rmSync(proj, { recursive: true, force: true }) })

describe('.server-edit は公開・保存・ignore から外れる', () => {
  it('名前の正は SERVER_EDIT_DIR', () => {
    expect(SERVER_EDIT_DIR).toBe('.server-edit')
  })
  it('5つの関数と、そこから効く関数が .server-edit を除く', () => {
    expect(isPublished('.server-edit', true)).toBe(false)
    expect(publishExcludedDirNames().has('.server-edit')).toBe(true)
    expect(excludedDirNames().has('.server-edit')).toBe(true)
    expect(rsyncExcludeArgs()).toContain(" --exclude='.server-edit'")
    expect(zipExcludePatterns()).toContain('.server-edit/*')
    expect(dockerignoreLines()).toContain('.server-edit')
    expect(missingDockerignoreLines('node_modules\n')).toContain('.server-edit')
    expect(missingDockerignoreLines(dockerignoreLines().join('\n'))).not.toContain('.server-edit')
    expect(kotoIgnoreLines()).toContain('.server-edit/')
  })
  it('GitHub保存の一覧に .server-edit の中身が入らない', () => {
    fs.writeFileSync(path.join(proj, 'index.html'), 'x')
    fs.mkdirSync(path.join(proj, '.server-edit/www'), { recursive: true })
    fs.writeFileSync(path.join(proj, '.server-edit/www/a.php'), '<?php')
    const r = githubSaveFilesFs(proj)
    expect(r.included).toContain('index.html')
    expect(r.included.some(p => p.startsWith('.server-edit/'))).toBe(false)
  })
  it('レンタルサーバへ送るコマンドが .server-edit を除く', () => {
    const cmd = buildRentalPublishCommand({
      root: proj, projectDir: proj, account: 'user1', host: 'example.sakura.ne.jp',
      withApp: false, doneSnippet: 'true', failSnippet: 'false',
    }) as string
    expect(cmd).toContain("--exclude='.server-edit'")
  })
})

describe('.server-edit は守りに入れない（AI と利用者が直す・捨てる）', () => {
  it('書き込みもゴミ箱も止めない', () => {
    expect(isProtectedWritePath('.server-edit/www/index.html')).toBe(false)
    expect(isRecordName('.server-edit')).toBe(false)
  })
})

describe('除外は KOTO_EXCLUDED_DIRS の1か所から', () => {
  const bodyOf = (name: string): string => {
    const start = exSrc.indexOf(`export function ${name}(`)
    expect(start).toBeGreaterThan(-1)
    const end = exSrc.indexOf('\n}\n', start)
    expect(end).toBeGreaterThan(start)
    return exSrc.slice(start, end)
  }
  for (const name of ['excludedDirNames', 'rsyncExcludeArgs', 'zipExcludePatterns', 'dockerignoreLines', 'kotoIgnoreLines']) {
    it(`${name} の本体は KOTO_EXCLUDED_DIRS だけを使う`, () => {
      const body = bodyOf(name)
      expect(body).toContain('KOTO_EXCLUDED_DIRS')
      expect(body).not.toContain('KOTO_INTERNAL_DIRS')
    })
  }
})
