// 標準指示を AI へ添える口の網（docs/instructions-plan.md の3）。
// withStandardInstruction・standardInstructionBlock を使う src のファイルは、useAiChat.ts と agent.ts だけ。
// まとめ（compact）・公開前の確認・あいさつ・main の sakura.ts を直接呼ぶ口には入れない。
import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as ts from 'typescript'

const ROOT = path.join(__dirname, '..')
const SRC = path.join(ROOT, 'src')
const DEFINITION = 'src/shared/standardInstruction.ts'

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p)
  }
  return out
}

/** 名前を、import 以外の場所（呼び出し・参照・別名・再エクスポート）で使っているか。コメントと文字列は数えない。 */
function usesIdentifier(file: string, names: string[]): string[] {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const hit: string[] = []
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n)) return
    if (ts.isIdentifier(n) && names.includes(n.text)) hit.push(n.text)
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return hit
}

const NAMES = ['withStandardInstruction', 'standardInstructionBlock']

describe('標準指示を添える口は2つだけ', () => {
  it('呼ぶファイルは useAiChat.ts と agent.ts だけ（一覧と完全一致）', () => {
    const users = walk(SRC)
      .map(f => path.relative(ROOT, f))
      .filter(rel => rel !== DEFINITION)
      .filter(rel => usesIdentifier(path.join(ROOT, rel), NAMES).length > 0)
      .sort()
    expect(users).toEqual(['src/main/claude/agent.ts', 'src/renderer/hooks/useAiChat.ts'])
  })

  it('スキャナ自体: 呼び出し・別名は拾い、import・コメント・文字列は数えない', () => {
    const tmp = path.join(require('os').tmpdir(), `si-places-${process.pid}.ts`)
    fs.writeFileSync(tmp, [
      "import { withStandardInstruction } from './x'",
      '// withStandardInstruction(a, b)',
      "const s = 'standardInstructionBlock(x)'",
    ].join('\n'))
    expect(usesIdentifier(tmp, NAMES)).toEqual([])
    fs.writeFileSync(tmp, "import { standardInstructionBlock as f } from './x'\nconst g = withStandardInstruction\nexport { withStandardInstruction }\n")
    expect(usesIdentifier(tmp, NAMES)).toEqual(['withStandardInstruction', 'withStandardInstruction'])
    fs.unlinkSync(tmp)
  })

  it('useAiChat.ts: main へ渡る buildSystemPrompt の1か所だけで包む（呼び出しの形ごと固定）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/renderer/hooks/useAiChat.ts'), 'utf8')
    const call = 'buildSystemPrompt: async () => withStandardInstruction(await ports.buildSystemPrompt(), instructionAtSend),\n'
    expect(src.split(call).length - 1).toBe(1)
    expect(src.split('withStandardInstruction(').length - 1).toBe(1)
    // 回の途中で読み直さない: 読むのは send の冒頭の1か所だけ（aiChoiceInputsNow の隣）
    expect(src.split('standardInstructionNow(').length - 1).toBe(1)
    expect(src).toContain('const aiAtSend = aiChoiceInputsNow(toolsProjectDir)\n')
    expect(src).toContain("const instructionAtSend = standardInstructionNow(standardInstructionScope === 'chat' ? { kind: 'chat' } : { kind: 'project', dir: toolsProjectDir }).body ?? ''")
  })

  it('入れない口は標準指示を知らない（まとめ・公開前の確認・あいさつ・sakura.ts）', () => {
    for (const rel of ['src/shared/chatTurn.ts', 'src/shared/chatCompact.ts', 'src/renderer/securityCheck.ts', 'src/renderer/greeting.ts', 'src/main/ipc/sakura.ts', 'src/renderer/components/KnowledgeModal.tsx', 'src/shared/aiCheckPrompt.ts', 'src/main/ipc/rag.ts', 'src/main/claude/tools.ts', 'src/shared/historyCompact.ts', 'src/renderer/aiContext.ts']) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8')
      expect(src, rel).not.toMatch(/StandardInstruction|standardInstruction/)
    }
  })

  it('agent.ts: params.standardInstruction は systemPromptAppend の append の1か所だけ（ほかの引数で別の口へ渡さない）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/main/claude/agent.ts'), 'utf8')
    expect(src.split('params.standardInstruction').length - 1).toBe(1)
    expect(src.split('append: systemPromptAppend(params.standardInstruction, !!ideTools.delegationGuidance),').length - 1).toBe(1)
  })

  it('決めの口・記憶の口を使う src のファイルは一覧と完全一致', () => {
    const only = (names: string[], exclude: string[]) => walk(SRC)
      .map(f => path.relative(ROOT, f))
      .filter(rel => !exclude.includes(rel))
      .filter(rel => usesIdentifier(path.join(ROOT, rel), names).length > 0)
      .sort()
    expect(only(['standardInstructionNow'], ['src/renderer/standardInstructions.ts'])).toEqual(['src/renderer/hooks/useAiChat.ts'])
    const RENDERER_DEF = 'src/renderer/standardInstructions.ts'
    expect(only(['readStandardInstructions'], [RENDERER_DEF])).toEqual([
      'src/renderer/components/StandardInstructionSelect.tsx',
      'src/renderer/components/StandardInstructionSettings.tsx',
    ])
    expect(only(['resolveStandardInstruction'], [RENDERER_DEF])).toEqual([
      'src/renderer/components/StandardInstructionSelect.tsx',
    ])
    expect(only(['standardInstructionMemoryOf'], [RENDERER_DEF])).toEqual([
      'src/renderer/components/StandardInstructionSelect.tsx',
    ])
    expect(only(['STANDARD_INSTRUCTIONS_KEY', 'STANDARD_INSTRUCTION_CHAT_KEY'], [RENDERER_DEF])).toEqual([])
  })
})
