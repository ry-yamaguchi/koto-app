import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf-8')

describe('レンタルサーバ公開の結線（M1）', () => {
  it('publishRental: armRentalPublishDone( → buildRentalPublishCommand( → startPublish(cmd, root, armed) の順', () => {
    const s = read('src/renderer/components/PublishModal.tsx')
    const i = s.indexOf('const publishRental')
    expect(i).toBeGreaterThan(0)
    const body = s.slice(i, i + 3000)
    expect(body).toContain('const root = await resolvePublishRoot(projectDir)')
    const a = body.indexOf('armRentalPublishDone(')
    const b = body.indexOf('buildRentalPublishCommand(')
    const c = body.indexOf('startPublish(cmd, root, armed)')
    expect(a).toBeGreaterThan(0)
    expect(b).toBeGreaterThan(a)
    expect(c).toBeGreaterThan(b)
    // 解決した根と、arm が返した断片をそのまま渡す（呼び出しの形ごと見る。根を projectDir に戻すと public/ の外まで ~/www へ上がる）
    expect(body).toContain('const armed = armRentalPublishDone({ projectDir, account, host, publishedAt })')
    expect(body).toContain('const doneSnippet = armed.snippet')
    expect(body).toContain('if (cmd === null) { armed.cancel(); setError(RENTAL_PUBLISH_UNSAFE_PATH); return }')
    expect(body).not.toContain('setError(UNSAFE_PATH_TEXT)')
    expect(body).toContain('const cmd = buildRentalPublishCommand({ root, projectDir, account, host, withApp: hasPublic && hasApp, doneSnippet })')
    expect(body).not.toContain('root: projectDir')
    // 送る前に書くのは送り先だけ
    expect(body).toContain('await saveMeta(rentalDestinationPatch({ account, host }))')
  })

  it('TerminalPanel が合図を受けて handleKotoOsc に渡す', () => {
    const s = read('src/renderer/components/TerminalPanel.tsx')
    // 受けた data をそのまま渡す（呼び出しの形ごと見る。xterm は node のテストで動かせないので、ここが唯一の網）
    expect(s).toContain('term.parser.registerOscHandler(KOTO_OSC, data => { void handleKotoOsc(data); return true })')
  })

  it('コマンドの最後は && で合図をつなぐ（途中の失敗で合図が出ない）', () => {
    expect(read('src/renderer/rentalPublish.ts')).toContain("echo '==> 公開完了: https://${host}/' && ${doneSnippet}")
  })
})

describe('送れた回だけ commit・それ以外は cancel（C2）', () => {
  it('startPublish は sent で commit、それ以外で cancel し、exited・busy・その他の文を出し分ける', () => {
    const s = read('src/renderer/components/PublishModal.tsx')
    expect(s).toContain("if (o === 'sent') { armed?.commit(); return }")
    expect(s).toContain('armed?.cancel()')
    expect(s).toContain("setError(o === 'busy' ? RENTAL_PUBLISH_BUSY : o === 'exited' ? RENTAL_PUBLISH_EXITED : RENTAL_PUBLISH_NOT_RUN)")
  })
})

describe('導入パネルは送れたときだけ閉じる（C1）', () => {
  it('brew install・Homebrew の両方で、結果を待ち、切り替え後の結果は捨て、sent のときだけ閉じる', () => {
    const s = read('src/renderer/components/WorkflowBar.tsx')
    expect(s.split("if (runSeqRef.current !== run) return\n                  if (outcome === 'sent') setMissingRuntime(null)").length - 1).toBe(2)
    expect(s).not.toContain("void onRunCmd('")
  })
})
