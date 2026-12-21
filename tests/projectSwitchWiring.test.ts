import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

// 決定2（プロジェクトを切り替えたら【公開】・💾・🗄・🕘 を閉じる）の配線を固定する。
// 当て先は前後ごと一意に指し、直す前の形を not.toContain で禁じる（掟10）。
// 振る舞いは tests/projectSwitch.test.ts が持つ。

const readCode = (rel: string): string =>
  fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter(line => {
      const t = line.trim()
      return !t.startsWith('//') && !t.startsWith('*')
    })
    .join('\n')

const countOf = (src: string, s: string): number => src.split(s).length - 1

const sliceBetween = (src: string, head: string, tail: string): string => {
  const a = src.indexOf(head)
  expect(a, head).toBeGreaterThanOrEqual(0)
  const b = src.indexOf(tail, a)
  expect(b, tail).toBeGreaterThan(a)
  return src.slice(a, b)
}

describe('App.tsx: 切り替えで画面を閉じる配線', () => {
  const app = readCode('src/renderer/App.tsx')

  it('Y1 changeDir は switchProjectDir を呼ぶ形で1回だけ。直す前の尾が無い', () => {
    expect(countOf(app, 'const changeDir = useCallback((dir: string | null): Promise<boolean> =>\n    switchProjectDir(currentDir, dir, { leave: () => leaveProject(), closeScreens: closeProjectScreens, setDir: setCurrentDir }),\n  [currentDir, leaveProject, closeProjectScreens])')).toBe(1)
    expect(app).not.toContain('    setCurrentDir(dir)\n    return true\n  }, [currentDir, leaveProject])')
  })

  it('Y2 closeProjectScreens は4つの表示を1回ずつ下ろす', () => {
    const body = sliceBetween(app, 'const closeProjectScreens = useCallback(() => {', '}, [])')
    expect(countOf(body, 'setShowPublish(false)')).toBe(1)
    expect(countOf(body, 'setShowGithubSave(false)')).toBe(1)
    expect(countOf(body, 'setShowServer(false)')).toBe(1)
  })

  it('Y9 🕘 履歴も切り替えで閉じる（作者の答え 2026-12-08。中の「戻す」の確認ごと捨てる）', () => {
    const body = sliceBetween(app, 'const closeProjectScreens = useCallback(() => {', '}, [])')
    expect(countOf(body, 'setShowHistory(false)')).toBe(1)
    expect(countOf(app, '    setShowServer(false)\n    setShowHistory(false)\n  }, [])')).toBe(1)
  })

  it('Y3 changeDir を通らない2つの入口も setCurrentDir の前に閉じる', () => {
    expect(countOf(app, 'closeProjectScreens()\n      setCurrentDir(base)')).toBe(1)
    expect(countOf(app, 'closeProjectScreens()\n      setCurrentDir(switchTarget)')).toBe(1)
  })

  it('Y4 ServerFilesModal はプロジェクトごとに別のインスタンス（key）', () => {
    expect(countOf(app, '<ServerFilesModal\n          key={currentDir}\n          open={showServer}')).toBe(1)
  })

  it('Y5 ファイルを開く合図は、いまのプロジェクトの中のパスだけ開く', () => {
    expect(countOf(app, "if (typeof p === 'string' && p && isPathInProject(p, currentDirRef.current)) openFile(p)")).toBe(1)
    expect(app).not.toContain("if (typeof p === 'string' && p) openFile(p)")
    expect(countOf(app, 'const currentDirRef = useRef<string | null>(null)\n  currentDirRef.current = currentDir\n')).toBe(1)
    expect(app).not.toContain('useEffect(() => { currentDirRef.current = currentDir')
  })

  it('Y6 projectMeta は読み終えた時点のプロジェクトのものだけ入り、使う側も dir を比べる', () => {
    expect(countOf(app, 'setProjectMetaOf(prev => acceptProjectMeta(prev, { dir, meta }, currentDirRef.current))')).toBe(1)
    expect(countOf(app, 'const projectMeta = projectMetaFor(projectMetaOf, currentDir)')).toBe(1)
    expect(app).not.toContain('const [projectMeta, setProjectMeta] = useState<ProjectMeta | null>(null)')
    expect(app).not.toContain('setProjectMeta(')
    expect(countOf(app, 'projectMetaOf')).toBe(2)
    expect(countOf(app, 'meta={projectMeta}')).toBe(3)
  })

  it('Y8 【公開】と 💾 は開いているときだけ載る（閉じればアンマウントされ、開き直すと作り直される）', () => {
    expect(countOf(app, '{showGithubSave && currentDir && (\n        <GithubSaveModal\n          projectDir={currentDir}')).toBe(1)
    expect(countOf(app, '{showPublish && currentDir && (\n        <PublishModal projectDir={currentDir}')).toBe(1)
  })

  it('Y8 💾 は載ったときの projectDir の記録から保存先を読む', () => {
    const gh = readCode('src/renderer/components/GithubSaveModal.tsx')
    const body = sliceBetween(gh, 'const tk = await getGithubToken()', '}, [])')
    expect(body).toContain('const m = await readMeta()')
    expect(body).toContain('setRepoFullName(m?.github?.repoFullName ?? null)')
  })
})
