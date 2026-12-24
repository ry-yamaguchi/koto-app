import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

// B-1b: 実行状態（考えています…・⏹・入力欄のロック・routedModel）をプロジェクト別にする配線の固定。
// 中身の振る舞い（鍵ごとの独立・通知・resetTurn）は tests/chatTurnRegistry.test.ts で検証済み。
// ここは「その置き場が実際に配線されているか」を useAiChat.ts / ChatPanel.tsx / Sidebar.tsx の
// ソースに対して確かめる（readCode 方式。既存の tests/chatEvents.test.ts 等と同じ流儀）。
//
// ⚠️ コメントを外してから判定する（2026-08-20 に自分の説明コメントにテストが当たって落ちた事故の
// 再発防止。他の readCode テストと同じ流儀）。

const readCode = (rel: string): string =>
  fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter(line => {
      const t = line.trim()
      return !t.startsWith('//') && !t.startsWith('*')
    })
    .join('\n')

describe('useAiChat.ts の配線（B-1b: 実行状態を registry から読む）', () => {
  const src = readCode('src/renderer/hooks/useAiChat.ts')

  it('isLoading/statusNote/routedModel の useState が無い（registry から読む）', () => {
    expect(src).not.toContain('const [isLoading, setIsLoading] = useState')
    expect(src).not.toContain("const [statusNote, setStatusNote] = useState")
    expect(src).not.toContain('const [routedModel, setRoutedModel] = useState')
  })

  it('abortRef が無い（⏹ の登録は registry の updateTurn(key, { abort }) に変わった）', () => {
    expect(src).not.toContain('abortRef')
  })

  it('lastActivityRef が無い（活動通知は registry の updateTurn(key, { lastActivityAt }) に変わった）', () => {
    expect(src).not.toContain('lastActivityRef')
  })

  it('emit / viewOnlyEmit の scalar 分岐は updateTurn(key, … ) / resetTurn(key) を通る', () => {
    for (const name of ['emit', 'viewOnlyEmit'] as const) {
      const start = src.indexOf(`const ${name} = useCallback(`)
      expect(start).toBeGreaterThan(-1)
      const m = /\n {2}\}, \[[^\]]*\]\)/.exec(src.slice(start))
      expect(m).not.toBeNull()
      const block = src.slice(start, start + m!.index + m![0].length)
      expect(block).toContain('const key = turnKey(toolsProjectDir, sessionId)')
      // B-2: 新しいターンが始まったら前回の ⚠️ は役目を終える（attention: null が付く）
      expect(block).toContain("updateTurn(key, { isLoading: true, startedAt: Date.now(), lastActivityAt: Date.now(), attention: null })")
      expect(block).toContain('resetTurn(key)')
      expect(block).toContain("updateTurn(key, { statusNote: ev.value })")
      expect(block).toContain("updateTurn(key, { routedModel: ev.value })")
      expect(block).toContain("updateTurn(key, { attention: ev.value })")
    }
  })

  // ── send() は冒頭で鍵を固定し、以後はその key を使い続ける ────────────────────
  //
  // なぜこれが要るか: send() の中身は非同期（await が並ぶ）。その間に利用者が別の
  // プロジェクトへ切り替えると toolsProjectDir（props）は新しい値に変わる。もし ⏹ の登録・
  // 活動通知のたびに turnKey(toolsProjectDir, sessionId) を**その都度**呼んでいたら、切替後は
  // 新しいプロジェクトの鍵に書いてしまう（turnOpts を送信時に固定するのと同じ理由で壊れる）。
  // 「send() の本体の中で turnKey(toolsProjectDir, sessionId) の呼び出しが1回だけ」であることを
  // 固定する（2回以上あれば、どこかで「その都度」読み直す壊し方に戻っている）。
  it('send() の本体は turnKey(toolsProjectDir, sessionId) を1回だけ呼び、以後は key を使い回す', () => {
    const start = src.indexOf('const send = useCallback(')
    expect(start).toBeGreaterThan(-1)
    // send() の依存配列は複数行（`}, [\n    isLoading, ...`）なので、他の useCallback（1行で
    // 閉じる）と区別できるこの形で終わりを探す。
    const end = src.indexOf('\n  }, [\n', start)
    expect(end).toBeGreaterThan(start)
    const body = src.slice(start, end)
    const occurrences = body.split('turnKey(toolsProjectDir, sessionId)').length - 1
    expect(occurrences).toBe(1)
    expect(body).toContain('const key = turnKey(toolsProjectDir, sessionId)')
    // 固定した key を、⏹ 登録・活動通知・buildPorts の3か所で使い回している
    expect(body).toContain('updateTurn(key, { abort: () => { void window.electronAPI.chatTurn.abort(turnId) } })')
    expect(body).toContain('onActivity: () => { updateTurn(key, { lastActivityAt: Date.now() }) }')
    expect(body).toContain('buildPorts(key)')
  })

  it('sendViaClaude・compactNow も、それぞれ呼び出し時点の鍵を1回だけ作って使い回す', () => {
    // sendViaClaude: 引数の projectDir から作る（send() 側が「送信した瞬間の toolsProjectDir」を渡す）。
    // sessionId はフックの props（改善2）をそのまま使う。
    const svcStart = src.indexOf('const sendViaClaude = useCallback(')
    const svcEnd = src.indexOf('const send = useCallback(', svcStart)
    expect(svcStart).toBeGreaterThan(-1)
    expect(svcEnd).toBeGreaterThan(svcStart)
    const svcBody = src.slice(svcStart, svcEnd)
    expect(svcBody.split('turnKey(projectDir, sessionId)').length - 1).toBe(1)
    expect(svcBody).toContain('updateTurn(key, { lastActivityAt: Date.now() })')
    expect(svcBody).toContain('abort: () => {')

    // compactNow: フックの toolsProjectDir・sessionId から作る
    const cnStart = src.indexOf('const compactNow = useCallback(')
    const cnEnd = src.indexOf('const sendViaClaude = useCallback(', cnStart)
    expect(cnStart).toBeGreaterThan(-1)
    expect(cnEnd).toBeGreaterThan(cnStart)
    const cnBody = src.slice(cnStart, cnEnd)
    expect(cnBody.split('turnKey(toolsProjectDir, sessionId)').length - 1).toBe(1)
    expect(cnBody).toContain('buildPorts(key)')
  })

  it('setRoutedModel は updateTurn(turnKey(toolsProjectDir, sessionId), { routedModel }) の包み', () => {
    expect(src).toContain('const setRoutedModel = useCallback((value: string | null) => {')
    expect(src).toContain('updateTurn(turnKey(toolsProjectDir, sessionId), { routedModel: value })')
  })

  // ── 改善2（2026-08-29）: 鍵の計算はすべて sessionId 対応の turnKey を通る ─────────
  // 仕様書のテスト5。1つでも古い turnKey(toolsProjectDir) / turnKey(projectDir)（sessionId 無し）
  // に戻っていれば、ここで検知する（readCode・出現数で固定）。
  it('viewKey も sessionId 対応の turnKey で作る（「いま見ている」鍵の読み出し）', () => {
    expect(src).toContain('const viewKey = turnKey(toolsProjectDir, sessionId)')
  })

  it('turnKey の呼び出しは、コード全体ですべて sessionId 付き（引数無しの古い形が残っていない）', () => {
    // UseAiChatArgs の JSDoc・コメントの中の言及も含めて、「sessionId 無しの turnKey(...)」が
    // 1つも残っていないことを数で固定する（読み書き両方の配線を1つのアサーションで縛る）。
    const bare = src.match(/turnKey\((toolsProjectDir|projectDir)\)/g) ?? []
    expect(bare).toEqual([])
    // 一方、sessionId 付きの呼び出しは実装中に7か所ある
    // （viewKey・setRoutedModel・emit・viewOnlyEmit・compactNow・sendViaClaude・send）。
    const withSession = src.match(/turnKey\((toolsProjectDir|projectDir), sessionId\)/g) ?? []
    expect(withSession.length).toBe(7)
  })

  it('abort() は「いま見ているプロジェクト」の登録を呼ぶ（getTurn(viewKey).abort?.()）', () => {
    expect(src).toContain('const abort = useCallback(() => { getTurn(viewKey).abort?.() }, [viewKey])')
  })
})

describe('ChatPanel.tsx の配線（B-1b: 切替時に routedModel をリセットしない）', () => {
  const src = readCode('src/renderer/components/ChatPanel.tsx')

  it('プロジェクト読み込みの effect（projectDir 切替のたび）に setRoutedModel(null) が無い', () => {
    const at = src.indexOf('clientRef.current = null')
    expect(at).toBeGreaterThan(-1)
    const end = src.indexOf('}, [projectDir, applyOpLocally])', at)
    expect(end).toBeGreaterThan(at)
    const block = src.slice(at, end)
    expect(block).not.toContain('setRoutedModel(null)')
  })

  // モデル選択欄からの**手動**切替は、従来どおり割り振りをリセットする
  // （これは「会話が変わったから」ではなく「利用者が別モデルを選んだから」で、意味が異なる。消していない）。
  it('モデル選択欄からの手動切替では、従来どおり setRoutedModel(null) を呼ぶ', () => {
    expect(src).toContain('ai.selectModel(id); if (!claudeActive) setRoutedModel(null)')
    // 直す前の形（上の選択が設定の既定を書き換える）が戻っていない
    expect(src).not.toContain("setDefaultModel(id, 'ide')")
  })
})

describe('Sidebar.tsx の配線（B-1b: ⏳ の印）', () => {
  const src = readCode('src/renderer/components/Sidebar.tsx')

  it('chatTurnRegistry を購読している', () => {
    expect(src).toContain("import { subscribe, getSnapshot, loadingKeys, getTurn } from '../chatTurnRegistry'")
    expect(src).toContain('useSyncExternalStore(subscribe, getSnapshot)')
    expect(src).toContain('const loadingProjects = new Set(loadingKeys())')
  })

  it('現在のプロジェクト名の行に ⏳ を出す条件がある', () => {
    expect(src).toContain('{loadingProjects.has(currentDir) && <span className="flex-none text-[11px]" title="AIが作業中です"><StatusIcon kind="wait" /></span>}')
  })

  it('プロジェクト切替メニューの行（ワークスペース一覧・最近開いた場所）は ⚠️ 優先で ⏳ を出す', () => {
    // B-2 で ⏳ 単独の条件が「⚠️ 優先の三項」に置き換わったため、その末尾（else 側）として数える
    const count = src.split(': loadingProjects.has(p) && <span className="flex-none text-[11px]" title="AIが作業中です"><StatusIcon kind="wait" /></span>}').length - 1
    expect(count).toBe(2) // workspaceProjects.map と recents.map の2か所
  })
})

// ── B-2: 「見てほしい」合図（⚠️）── 承認待ち・エラー終了を、見ていない会話に知らせる ─────────
// エラーは ChatEvent 経由（useAiChat.ts の emit/viewOnlyEmit → chatTurnRegistry）、
// 承認待ちはダイアログの持ち主 ChatPanel が registry へ直接書く。見ている会話（吹き出し・
// ダイアログ自体が見えている）には出さない、という条件をソースの配線として固定する。
describe('B-2: ⚠️（見てほしい合図）の配線', () => {
  it('chatTurn.ts: runEngineTurn の catch で attention:\'error\' を emit する（finally より前）', () => {
    const src = readCode('src/shared/chatTurn.ts')
    const catchAt = src.indexOf('catch (err: any)')
    const emitAt = src.indexOf("ports.emit({ kind: 'attention', value: 'error' })")
    const finallyAt = src.indexOf('} finally {', catchAt)
    expect(catchAt).toBeGreaterThan(-1)
    expect(emitAt).toBeGreaterThan(catchAt)
    expect(finallyAt).toBeGreaterThan(emitAt)
  })

  it('chatTurn.ts: runCompact には足さない（まとめ失敗はターンのエラーではない）', () => {
    const src = readCode('src/shared/chatTurn.ts')
    const start = src.indexOf('export async function runCompact(')
    const end = src.indexOf('export async function runEngineTurn(')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    expect(src.slice(start, end)).not.toContain("kind: 'attention'")
    // さくらへ頼む部分は chatCompact.ts へ移した。そちらにも足さない・emit も呼ばない（掟7）。
    const compact = readCode('src/shared/chatCompact.ts')
    expect(compact).not.toContain("kind: 'attention'")
    expect(compact).not.toContain('emit(')
    // status の2つの emit は runCompact（chatTurn.ts）が持つ。呼び出しの形ごと固定する。
    const thin = src.slice(start, src.indexOf('/** 自動のまとめが失敗したときの警告の本文'))
    expect(thin).toContain("ports.emit({ kind: 'status', value: 'これまでの内容をまとめています…' })")
    expect(thin).toContain("ports.emit({ kind: 'status', value: '' })")
    expect(thin).toContain('const refused = await compactRefusal(spec, ports)')
    expect(thin.indexOf('compactRefusal(')).toBeLessThan(thin.indexOf("value: 'これまでの内容をまとめています…'"))
    // 直す前の形（頼む部分を chatTurn.ts の中に持つ）を禁じる
    expect(src).not.toContain('await ports.chatOnce(')
  })

  // ── エラーの結末は invoke の返り値でも伝える（追い越し対策）──────────────────
  // main 実行のターンでは、invoke の完了が末尾の出来事（chatTurn:event）を追い越すと preload が
  // 購読を先に外し、catch の 'attention' が失われる（偽サーバ e2e で実際にこちらしか届かなかった。
  // useAiChat の finally が loading:false を重ねるのと同じ競合・同じ作法）。3点の配線を固定する。
  it('chatTurn.ts: runEngineTurn は結末（endedWithError）を返す（catch で true・末尾で false）', () => {
    const src = readCode('src/shared/chatTurn.ts')
    const catchAt = src.indexOf('catch (err: any)')
    const trueAt = src.indexOf('return { endedWithError: true }')
    const finallyAt = src.indexOf('} finally {', catchAt)
    expect(trueAt).toBeGreaterThan(catchAt)
    expect(finallyAt).toBeGreaterThan(trueAt)
    // 正常終了の返し（catch の外・関数末尾）もあること
    expect(src.indexOf('return { endedWithError: false }', finallyAt)).toBeGreaterThan(finallyAt)
  })

  it('turnRunner.ts: chatTurn:start は結末を invoke の返り値に載せる（古い { ok: true } だけの形は無い）', () => {
    const src = readCode('src/main/chat/turnRunner.ts')
    // ports は try の前に作って渡す（想定外の throw の吹き出しを同じ ports.emit から出すため。tests/turnRunnerFailure.test.ts）
    expect(src).toContain('endedWithError = (await runEngineTurn(payload.spec, ports)).endedWithError')
    expect(src).not.toContain('runEngineTurn(payload.spec, buildMainPorts(')
    expect(src).toContain('return { ok: true, endedWithError }')
    expect(src).not.toContain('return { ok: true }')
  })

  it('useAiChat.ts: send は invoke の結果からも ⚠️ を重ねて立てる', () => {
    const src = readCode('src/renderer/hooks/useAiChat.ts')
    expect(src).toContain("if (result?.endedWithError) emit({ kind: 'attention', value: 'error' })")
  })

  it('useAiChat.ts: emit・viewOnlyEmit の両方に attention の分岐がある（ちょうど2回）', () => {
    const src = readCode('src/renderer/hooks/useAiChat.ts')
    const count = src.split("case 'attention': updateTurn(key, { attention: ev.value }); break").length - 1
    expect(count).toBe(2)
  })

  it('useAiChat.ts: loading:true の updateTurn に attention: null が含まれる（ちょうど2回）', () => {
    const src = readCode('src/renderer/hooks/useAiChat.ts')
    const count = src.split('updateTurn(key, { isLoading: true, startedAt: Date.now(), lastActivityAt: Date.now(), attention: null })').length - 1
    expect(count).toBe(2)
  })

  it("useAiChat.ts: viewKey の消し込み effect がある（'error' の印は会話を開いたら消える）", () => {
    const src = readCode('src/renderer/hooks/useAiChat.ts')
    expect(src).toContain("if (getTurn(viewKey).attention === 'error') updateTurn(viewKey, { attention: null })")
  })

  it('useAiChat.ts: showClaudeError の本体に attention の emit がある', () => {
    const src = readCode('src/renderer/hooks/useAiChat.ts')
    const start = src.indexOf('const showClaudeError = (rawMessage: string) => {')
    expect(start).toBeGreaterThan(-1)
    // 次の const 宣言（try {の直前にある try ブロック開始）までを本体とみなす
    const end = src.indexOf('\n    try {', start)
    expect(end).toBeGreaterThan(start)
    const body = src.slice(start, end)
    expect(body).toContain("emit({ kind: 'attention', value: 'error' })")
  })

  // B'-3d-3: 承認（approveToolCall）は main が一元的に持つようになり、ChatPanel には
  // もう判定クロージャが無い。attention の張り/外しは、承認一覧（approval:changed の push）が
  // 変わるたびに同期する1つの effect（dir ごとに走査）へ形が変わった——2つの判定枝それぞれに
  // 張り/外しのペアがあった旧形とは異なり、いまは張り側・外し側それぞれ1箇所ずつ（dirs の
  // 走査がすべての pending dir を1回のループでカバーするため）。
  it("ChatPanel.tsx: 承認一覧の同期 effect で dir ごとに attention: 'approval' / null を張る/外す（B'-3d-3）", () => {
    const src = readCode('src/renderer/components/ChatPanel.tsx')
    const start = src.indexOf('const prevApprovalDirsRef = useRef<Set<string | null>>(new Set())')
    expect(start).toBeGreaterThan(-1)
    const end = src.indexOf('}, [pendingApprovals])', start)
    expect(end).toBeGreaterThan(start)
    const block = src.slice(start, end)
    expect(block).toContain("updateTurn(turnKey(dir), { attention: 'approval' })")
    expect(block).toContain('updateTurn(turnKey(dir), { attention: null })')
    expect(block).toContain('!dirs.has(dir)') // 「一覧から消えた dir だけ外す」判定
    expect(src).toContain("import { turnKey, updateTurn } from '../chatTurnRegistry'")
  })

  // 旧 approveToolCall クロージャ（main 一元化前の判定）が残っていないことも確かめる
  // （掟10: 直す前の形に戻っても素通りしないよう、当て先を明示する）。
  it('ChatPanel.tsx: 旧 approveToolCall クロージャが無い', () => {
    const src = readCode('src/renderer/components/ChatPanel.tsx')
    expect(src).not.toContain('approveToolCall: async (toolName, toolArgs, scope) => {')
  })

  it('Sidebar.tsx: メニュー行の ⚠️ 条件（p !== currentDir && getTurn(p).attention）がちょうど2回', () => {
    const src = readCode('src/renderer/components/Sidebar.tsx')
    expect(src.split('p !== currentDir && getTurn(p).attention').length - 1).toBe(2)
  })

  it('Sidebar.tsx: 現在プロジェクトのヘッダ行の近くに ⚠️ が無い（見ている会話には出さない）', () => {
    const src = readCode('src/renderer/components/Sidebar.tsx')
    const at = src.indexOf('loadingProjects.has(currentDir)')
    expect(at).toBeGreaterThan(-1)
    const around = src.slice(Math.max(0, at - 200), at + 200)
    expect(around).not.toContain('⚠️')
  })

  it('ChatApp.tsx: 履歴一覧の ⚠️ 条件（s.id !== activeId && getTurn(turnKey(null, s.id)).attention）がちょうど1回', () => {
    const src = readCode('src/renderer/components/ChatApp.tsx')
    expect(src.split('s.id !== activeId && getTurn(turnKey(null, s.id)).attention').length - 1).toBe(1)
    expect(src).toContain("import { subscribe, getSnapshot, loadingKeys, turnKey, getTurn } from '../chatTurnRegistry'")
  })
})

// ── 改善2（2026-08-29）: 単独チャット（ChatApp）に稼働中のシグナル ─────────────────
// 仕様書のテスト6。B-1b でプロジェクト別になった仕組み（chatTurnRegistry.ts）を、
// セッションを持たない ChatApp（単独チャット）にも同じ形で適用したことを固定する。
describe('ChatApp.tsx の配線（改善2: セッション別の実行状態・⏳ の印）', () => {
  const src = readCode('src/renderer/components/ChatApp.tsx')

  it('useAiChat へ sessionId: activeId を渡している', () => {
    expect(src).toContain('sessionId: activeId,')
  })

  it('chatTurnRegistry を購読している（Sidebar.tsx と同じ作法）', () => {
    expect(src).toContain("import { subscribe, getSnapshot, loadingKeys, turnKey, getTurn } from '../chatTurnRegistry'")
    expect(src).toContain('useSyncExternalStore(subscribe, getSnapshot)')
    expect(src).toContain('const loadingSessionKeys = new Set(loadingKeys())')
  })

  it('履歴一覧（セッション一覧）の各行は ⚠️ 優先で ⏳ を出し、鍵は turnKey(null, s.id)', () => {
    // B-2 で ⏳ 単独の条件が「⚠️ 優先の三項」に置き換わったため、その末尾（else 側）として数える
    expect(src).toContain(': loadingSessionKeys.has(turnKey(null, s.id)) && <span className="flex-none text-[11px]" title="AIが作業中です"><StatusIcon kind="wait" /></span>}')
  })
})

// ── 承認待ちの列（B-1b の並列解禁に伴う守り）─────────────────────────────
// 並列で2つのターンが同時に承認を求めると、単一スロットでは2件目が1件目の resolve を
// 握りつぶし、1件目のターンが永遠にハングする。列であることをソースで固定する。
// v0.4.0 実機確認（Ryosuke 指摘）で「ダイアログは持ち場に留める」へ変更（掟11: 環境の独立）:
// エントリは dir を持ち、表示は「いま見ているプロジェクトの分だけ」。答えたらそのエントリを外す。
// B'-3d-3: 承認待ちの持ち主が main（chat/approvalStore.ts）へ移り、ChatPanel は
// approval:list（取りこぼし回収）／approval:changed（push）を映すだけの純UIになった。
// 以前は ChatPanel 自身が Promise の resolve を抱えて列を出し入れしていたが、いまは
// main から届く「いま承認待ちのもの全部」の一覧で**丸ごと**置き換える（learningMirror.ts と
// 同じ push-replace の作法）。
describe('ChatPanel: 承認待ちの列は main からの push を映すだけ（表示は持ち場のぶんだけ）', () => {
  it('pendingApprovals（配列）を使い、単一スロットの setPendingApproval( が残っていない', () => {
    const src = readCode('src/renderer/components/ChatPanel.tsx')
    expect(src).toContain('const [pendingApprovals, setPendingApprovals] = useState<Array<{ id: string; dir: string | null; label: string }>>([])')
    expect(src).not.toContain('setPendingApproval(')
  })

  it('approval:list（マウント時の取りこぼし回収）と approval:changed（push）の両方が一覧を丸ごと置き換える', () => {
    const src = readCode('src/renderer/components/ChatPanel.tsx')
    // toContain だと片方が消えても片方だけで通ってしまうので、それぞれの呼び先ごと数で固定する
    // （掟10: 当て先が他の行に出ないか）。
    expect(src).toContain('window.electronAPI.approval.list().then(list => { if (alive) setPendingApprovals(list) })')
    expect(src).toContain('const off = window.electronAPI.approval.onChanged(list => setPendingApprovals(list))')
  })

  it('回答は id 指定（answerApproval）。main 側が知らない id・二重回答を無視するので、ここでは列を自分で書き換えない', () => {
    const src = readCode('src/renderer/components/ChatPanel.tsx')
    expect(src).toContain('const answerApproval = useCallback((id: string, approved: boolean) => {')
    expect(src).toContain('void window.electronAPI.approval.answer(id, approved)')
  })

  it('表示は「いま見ているプロジェクトの分だけ」（先頭を無条件に出す古い形は無い）', () => {
    const src = readCode('src/renderer/components/ChatPanel.tsx')
    expect(src).toContain('const pendingApproval = pendingApprovals.find(a => a.dir === projectDir) ?? null')
    expect(src).not.toContain('pendingApprovals[0]')
    expect(src).not.toContain('prev.slice(1)')
  })
})

// ── 新規プロジェクト依頼の写しの消費（2026-08-28 実機で発覚した再送バグの再発防止）────
// 依頼の出どころは2つ（①イベント経由の ref ②モジュール退避）。①で送れたときに②が残ると、
// ChatPanel の再マウント（モード切替）で同じ依頼が再送される。②は必ず消費することを固定する。
describe('ChatPanel: 新規プロジェクト依頼のモジュール退避を必ず消費する', () => {
  it('consume が takeNewProjectRequest を無条件に呼んでいる（ref 優先の三項の前に）', () => {
    const src = readCode('src/renderer/components/ChatPanel.tsx')
    const at = src.indexOf('const fromStash = takeNewProjectRequest(projectDir)')
    expect(at).toBeGreaterThan(-1)
    // fromStash の取得が、ref を使う三項より前にあること（＝①で送る場合でも②が消費される）
    const ternary = src.indexOf('? pendingNewProjectRef.current.prompt', at)
    expect(ternary).toBeGreaterThan(at)
  })
})

// ── kickoff は作業フォルダの解決を待つ（2026-08-29 実機で発覚したバグ⑤の再発防止）────
// aiRoot の解決（public/ か直下か）は非同期で、kickoff の自動送信がそれより先に走ると
// ターン全体の writeRoot がプロジェクト直下になり、成果物が全部「公開されないもの」側へ入る。
describe('ChatPanel: kickoff は aiRoot の解決を待ってから送る', () => {
  const src = readCode('src/renderer/components/ChatPanel.tsx')

  it('consume の冒頭（退避の消費より前）に aiRoot のガードがある', () => {
    const start = src.indexOf('const consume = () => {')
    expect(start).toBeGreaterThan(-1)
    const guard = src.indexOf('if (aiRoot?.dir !== projectDir) return', start)
    const stash = src.indexOf('const fromStash = takeNewProjectRequest(projectDir)', start)
    expect(guard).toBeGreaterThan(start)
    expect(stash).toBeGreaterThan(-1)
    // ガードが退避の消費より前にあること（後だと、送らないのに写しだけ消費して依頼が失われる）
    expect(guard).toBeLessThan(stash)
  })

  it('consume の effect は aiRoot の変化で再評価される（deps に aiRoot がある）', () => {
    expect(src).toContain('}, [apiKey, claudeActive, projectDir, chat, aiRoot])')
    // 直す前の形（aiRoot 無しの deps）が残っていないこと
    expect(src).not.toContain('}, [apiKey, claudeActive, projectDir, chat])')
  })
})

// ── ChatApp はモード切替でアンマウントしない（2026-08-29 実機で発覚したバグ⑥の応急処置）──
// 単独チャットの会話はまだ ChatApp の React state が持ち主（B'-3c の対象外）。IDE モードへの
// 切替でアンマウントすると、走っているターンの返事の行き先と保存の effect が消えて返事が失われる。
// 本修理（持ち主を main へ移す）は B'-3e。それまでこの「隠す化」を固定する。
describe('App.tsx の配線: ChatApp はモード切替で隠すだけ（アンマウントしない）', () => {
  const src = readCode('src/renderer/App.tsx')

  it('ChatApp は hidden 切替の div の中に常時マウントされている', () => {
    const wrap = src.indexOf("<div className={mode === 'chat' ? 'h-full fade-in bg-base' : 'hidden'}>")
    const app = src.indexOf('<ChatApp ')
    expect(wrap).toBeGreaterThan(-1)
    expect(app).toBeGreaterThan(wrap)
    // ChatApp の描画は1箇所だけ（複製すると state が割れる）
    expect(src.split('<ChatApp ').length - 1).toBe(1)
  })

  it('直す前の形（三項でどちらか一方だけを描画）が残っていない', () => {
    expect(src).not.toContain("mode === 'chat' ? (")
  })

  it('IDE 側は従来どおり条件マウント（mode === \'ide\' && で始まる）', () => {
    // ChatApp の div の直後に IDE 側の条件がある（両方 hidden 化したわけではないことの固定）
    const app = src.indexOf('<ChatApp ')
    const ide = src.indexOf("{mode === 'ide' && (", app)
    expect(ide).toBeGreaterThan(app)
  })
})

