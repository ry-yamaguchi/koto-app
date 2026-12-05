import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// P-182: プロジェクトを切り替える前に始まった【試す】の非同期の処理が、切り替えのあとに前のプロジェクトの吹き出しを開かない。
// 世代は既にある runSeqRef（プロジェクトの切り替えの effect で増える）。ソースを読む配線のテスト。
const src = readFileSync(join(__dirname, '..', 'src/renderer/components/WorkflowBar.tsx'), 'utf8')
const ensure = src.slice(src.indexOf('async function ensureRuntimeThenRun'), src.indexOf('// 試す: ファイルの実体から'))
const handle = src.slice(src.indexOf('async function handleRun()'), src.indexOf('// 公開先メニュー表示中'))

describe('【試す】の吹き出しは、プロジェクトが替わったあとに開かない', () => {
  it('切り替えの effect が runSeqRef を増やす', () => {
    expect(src).toContain('useEffect(() => { setServerRunning(false); setRunPending(false); runSeqRef.current++ }, [projectDir])')
  })
  it('ensureRuntimeThenRun: 押したときの世代（handleRun の seq）を受け取り、brew の確認のあと・導入パネルを開く前に比べる', () => {
    // ここで控え直すと、handleRun の await（ensureLayer・planRun）の間の切り替えを見逃す（検分の指摘・2026-12-04）
    expect(ensure).toContain("async function ensureRuntimeThenRun(runtime: 'php' | 'node' | 'python3', cmd: string, openUrl: string | undefined, seq: number)")
    expect(ensure).not.toContain('const seq = runSeqRef.current')
    expect(ensure).toContain("const brew = await api.shell.which('brew')\n      if (runSeqRef.current !== seq) return\n      measureHintLeft()\n      setMissingRuntime(")
  })
  it('handleRun: 頭で世代を控え、openUnsafeHint・openHint は世代が同じときだけ', () => {
    expect(handle).toContain('const seq = runSeqRef.current')
    expect(handle).toContain('if (cmd === null) { if (runSeqRef.current === seq) openUnsafeHint(); return }')
    expect(handle).toContain("case 'none':\n          if (runSeqRef.current === seq) openHint()")
    expect(handle).not.toContain('          openHint()\n')
    expect(handle).not.toContain('{ openUnsafeHint(); return }')
  })
  it('handleRun: ensureRuntimeThenRun の4つの呼び出しは、どれも頭で控えた seq を渡す', () => {
    const calls = handle.match(/ensureRuntimeThenRun\([^)]*\)/g) ?? []
    expect(calls).toHaveLength(4)
    for (const c of calls) expect(c).toMatch(/, seq\)$/)
  })
})
