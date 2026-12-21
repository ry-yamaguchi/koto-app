import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  PUBLISH_CLOSE_WARNING, PUBLISH_QUIT_STOPS, PUBLISH_STOP_NOTE_MAIN_RECORD, PUBLISH_CLOSE_CONFIRM_LABEL,
} from '../src/renderer/activity'

// 窓を閉じるときの警告（公開・作成・破棄の全部で**1つの文**）の配線と中身を固定する。
//
// ── いつ出るか・何が起きるか（2026-09-29 に原本 src/main/main.ts で確かめ直した）──────────
// 出るのは main.ts の `mainWindow.on('close')`＝**Koto の窓を閉じようとしたとき**で、
// いま beginActivity が走っているとき。公開ダイアログの ×・外側のクリックでは出ない。
// 公開・作成・破棄の本体は main の1 invoke で完走し、**記録も main が書く**ので、窓を閉じても処理は続く
// （macOS は窓を閉じてもアプリは終了しない）。失うのは結果の表示。Koto 自体を終了すると途中で止まる。
// 以前の警告文は「公開の記録も Koto に残りません」と言っていたが、**記録は main が書く**ので事実と違った
// （専有型の⑧だけが正しい文を持っていた）。文を分けると片方だけ古くなるので、1つにまとめた。
//
// ソースを読んで「呼び出しの形そのもの」を固定する（tests/unusedWiring.test.ts と同じ流儀。
// 掟10: 「どこかに書いてある」だけでは直し忘れを捕まえられない。呼び出しごと見る）。

const ROOT = path.join(__dirname, '..')
const raw = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf-8')
// コメントでの言及だけを拾って誤検知しないよう、コメント行を除く。
const stripped = (rel: string) => raw(rel).split('\n').filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n')

describe('公開3パネル: beginActivity に PUBLISH_CLOSE_WARNING を渡している', () => {
  const panels = [
    'src/renderer/components/AppRunPanel.tsx',
    'src/renderer/components/HanamiiPanel.tsx',
    'src/renderer/components/VercelPanel.tsx',
  ]

  for (const rel of panels) {
    it(`${rel}: 新形（closeWarning あり）を含み、旧形（closeWarning 無し）は含まない`, () => {
      const src = stripped(rel)
      expect(src).toContain("beginActivity('公開処理', { closeWarning: PUBLISH_CLOSE_WARNING })")
      expect(src).not.toContain("beginActivity('公開処理')")
    })
  }
})

describe('closeGuard.ts: close ダイアログの文言差し替え（#14）', () => {
  it('buttons/detail が closeBlockingConfirm/closeBlockingDetail を優先し、旧形の detail 組み立てには戻っていない', () => {
    const src = stripped('src/main/closeGuard.ts')
    const main = stripped('src/main/main.ts')
    expect(src).toContain('buttons: [input.closeBlockingConfirm || CLOSE_BUSY_CONFIRM_FALLBACK, CLOSE_CANCEL_LABEL],')
    expect(src).toContain("export const CLOSE_BUSY_CONFIRM_FALLBACK = '中断してウィンドウを閉じる'")
    // 2026-10-08 検分 H の双子: closeWarning を渡さない処理のフォールバックのボタン名も、実際の動き（ウィンドウが閉じるだけ・Koto は終了しない）どおり。
    // 旧い名前「中断して終了」は、アプリが終了するように読めた
    expect(src).not.toContain("'中断して終了'")
    expect(main).not.toContain("'中断して終了'")
    expect(src).toContain('detail: input.closeBlockingDetail || ')
    expect(src).not.toContain('detail: `${input.closeBlockingLabel')
    expect(main).not.toContain('detail: `${closeBlockingLabel')
  })
})

describe('activity.ts: PUBLISH_CLOSE_WARNING の文言（事実と合っている）', () => {
  it('★ 「公開の記録も Koto に残りません」とは言わない（記録は main が書く・直す前の嘘を禁じる）', () => {
    expect(PUBLISH_CLOSE_WARNING.detail).not.toContain('公開の記録も Koto に残りません')
    expect(PUBLISH_CLOSE_WARNING.detail).not.toContain('記録も Koto に残りません')
    expect(raw('src/renderer/activity.ts')).not.toContain("'公開処理が進行中です。公開そのものは裏で最後まで進みますが、いま閉じると結果の表示が失われ、公開の記録も Koto に残りません。よろしいですか？'")
  })

  it('★ 本文は、開き直すと結果が出ること・Koto を終了すると止まること、の2つだけを言う（「閉じても続く」はボタン名が言う）', () => {
    const d = PUBLISH_CLOSE_WARNING.detail
    // 2026-10-09 画面の文を短くする（T023）: 「Koto の」「バックグラウンドで」「Koto が」は外した（ウィンドウを閉じる話だと分かる）。
    expect(d).not.toContain('バックグラウンド')
    // 0.6.21: 「窓」「裏で」は「ウィンドウ」に揃えた。直す前の言い方は戻さない
    expect(d).not.toContain('窓')
    expect(d).not.toContain('裏で')
    // 「処理が進行中です。」は、ダイアログの見出し側が言うので detail では繰り返さない（T023）
    expect(d).not.toContain('処理が進行中です。')
    // 2026-09-30 検分: 結果は main の処理の記録（projectOps）が持つので、窓を開き直して公開の画面を開けば出る。
    // 以前の「結果（成功か失敗か）は画面に出なくなります」は事実と逆になった
    expect(d).toContain('公開の画面を開くと、進み具合と結果が出ます')
    expect(d).not.toContain('画面に出なくなります')
    // 課金の歯止め: 終了すると記録が残らないことがある＝⑥で破棄できなくなりうる、という一文を落とさない
    expect(d).toContain('Koto を終了すると処理は途中で止まり、作られたものが記録に残らないことがあります')
    // 2026-10-15 作者決定: 「よろしいですか？」は付けない（ボタン〔ウィンドウを閉じる／キャンセル〕が答える）
    expect(d).not.toContain('よろしいですか')
    // 本文は、この2文だけ（足したら、ボタン名や見出しとの言い直しが紛れていないかをここで見直す）
    expect(d).toBe(`公開の画面を開くと、進み具合と結果が出ます。${PUBLISH_QUIT_STOPS}`)
  })

  it('★ 「終了すると止まる」の一文は、窓を閉じる警告と⑧の画面の一文で同じ定義（PUBLISH_QUIT_STOPS）から引く', () => {
    expect(PUBLISH_CLOSE_WARNING.detail).toContain(PUBLISH_QUIT_STOPS)
    expect(PUBLISH_STOP_NOTE_MAIN_RECORD).toContain(PUBLISH_QUIT_STOPS)
  })

  // 2026-10-15 作者決定（CLAUDE.md 掟5の2）: 確認ダイアログのボタン名が言っていることを、本文で言い直さない。
  // ボタン名は「ウィンドウを閉じる（処理は続きます）」。本文が「ウィンドウを閉じても、処理は最後まで進み」と言うと同じことを2回言う。
  it('★★★ 本文は、ボタン名の言い直しをしない（「処理は続きます」「ウィンドウを閉じても」を含まない）。課金の歯止めの一文（PUBLISH_QUIT_STOPS）は含む', () => {
    const d = PUBLISH_CLOSE_WARNING.detail
    expect(d).toContain(PUBLISH_QUIT_STOPS)
    expect(d).not.toContain('処理は続きます')
    expect(d).not.toContain('ウィンドウを閉じても')
    expect(d).not.toContain('最後まで進み')
    // ボタン名のほうが言う（本文から外した分を、ボタン名が失っていないこと）
    expect(PUBLISH_CLOSE_WARNING.confirmLabel).toContain('処理は続きます')
  })

  // 2026-10-08 検分 H: 確認ボタンの名前は、押したときの実際の動きどおり。以前の「閉じて終了」は、押せば Koto が終了して処理も止まるように読めたが、
  // main の close ハンドラがするのは `mainWindow.close()` だけ（アプリは終了せず、処理は裏で続く）。
  it('★★★ 確認ボタンは「ウィンドウを閉じる（処理は続きます）」。旧い名前「閉じて終了」には戻らない', () => {
    expect(PUBLISH_CLOSE_WARNING.confirmLabel).toBe('ウィンドウを閉じる（処理は続きます）')
    expect(PUBLISH_CLOSE_WARNING.confirmLabel).toBe(PUBLISH_CLOSE_CONFIRM_LABEL)
    expect(PUBLISH_CLOSE_WARNING.confirmLabel).not.toContain('閉じて終了')
    expect(PUBLISH_CLOSE_WARNING.confirmLabel).not.toContain('終了')
    expect(PUBLISH_CLOSE_WARNING.confirmLabel).not.toContain('窓') // 0.6.21: 窓 → ウィンドウ
    expect(stripped('src/renderer/activity.ts')).not.toContain("'閉じて終了'")
  })

  it('★★ ボタンの名前は「閉じても処理は続く」を言い、Koto 自体を終了すると止まる、は本文が別に言う（食い違わない分担）', () => {
    expect(PUBLISH_CLOSE_WARNING.confirmLabel).toContain('ウィンドウを閉じる')
    expect(PUBLISH_CLOSE_WARNING.confirmLabel).toContain('処理は続きます')
    expect(PUBLISH_CLOSE_WARNING.detail).toContain(PUBLISH_QUIT_STOPS)
  })

  it('★★ ボタンが約束する動き（ウィンドウだけ閉じる・Koto は終了しない）を closeGuard の処理中の確認が実際にしている: 確認のあとに終了を呼ばない（振る舞いは CG23）', () => {
    const guard = stripped('src/main/closeGuard.ts')
    const main = stripped('src/main/main.ts')
    const from = guard.indexOf("if (decision.kind === 'busy') {")
    const to = guard.indexOf('return\n          }', from)
    expect(from).toBeGreaterThan(0)
    expect(to).toBeGreaterThan(from)
    const block = guard.slice(from, to)
    // 確認に応じたあとにすることは、次の close の1回だけ確認を飛ばして、そのウィンドウを閉じ直すだけ
    expect(block).toContain('busyAck = true')
    expect(block).toContain('deps.closeWindow()')
    expect(block).not.toContain('deps.quit(')
    expect(block).not.toContain('app.quit(')
    expect(raw('src/main/main.ts')).not.toContain('forceQuit')
    // macOS は最後のウィンドウを閉じてもアプリを終了しない（処理が続く前提）
    expect(main).toContain("app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })")
  })

  it('⑧の画面の一文は、画面を閉じても進み、開き直すと結果が出ることを言う（専有型だけの案内）', () => {
    expect(PUBLISH_STOP_NOTE_MAIN_RECORD).toContain('画面を閉じても公開は進み、開き直すと結果が出ます')
    // 開き直すと結果が出る（以前の「見られなくなるのは結果…の表示だけです」は、事実と逆になった・2026-09-30 検分）
    // 2026-10-09 画面の文を短くする（T024）: 結果の中身の例（アプリが応答したか・ロードバランサの IP）は外した。
    expect(PUBLISH_STOP_NOTE_MAIN_RECORD).not.toContain('アプリが応答したか')
    expect(PUBLISH_STOP_NOTE_MAIN_RECORD).not.toContain('見られなくなる')
  })
})

// 警告文は**1つだけ**。専有型の⑧だけ別の定義（PUBLISH_CLOSE_WARNING_MAIN_RECORD）を持つ形はやめた。
describe('警告文は1つだけ: closeWarning を渡す呼び出しは、すべて PUBLISH_CLOSE_WARNING', () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name)
      if (ent.isDirectory()) walk(p, out)
      else if (/\.(ts|tsx)$/.test(ent.name)) out.push(p)
    }
    return out
  }
  const RENDERER = path.join(ROOT, 'src/renderer')
  const files = walk(RENDERER).filter(f => !f.endsWith('activity.ts'))
  const code = (f: string) => fs.readFileSync(f, 'utf-8').split('\n')
    .filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n')

  it('★ closeWarning の渡し先は、書き下した6か所（共用型・HANAMII・Vercel・専有型の作成/公開・3つの公開先で共通の破棄の流れ）だけで、どれも PUBLISH_CLOSE_WARNING', () => {
    const hits: string[] = []
    for (const f of files) {
      for (const m of code(f).matchAll(/closeWarning:\s*([A-Za-z_]+)/g)) {
        hits.push(`${path.relative(ROOT, f)} -> ${m[1]}`)
      }
    }
    // 破棄（削除）は、3つの公開先とも、手順6も 📡 の 🗑 も teardown/flow.ts の runTeardownFlow が警告つきで活動レジストリへ載せる（専有型は 0.6.22 段階3B-7 で、専有型だけの流れを消してここへ寄せた）。
    expect(hits.sort()).toEqual([
      'src/renderer/components/AppRunDedicatedPanel.tsx -> PUBLISH_CLOSE_WARNING',
      'src/renderer/components/AppRunDedicatedPanel.tsx -> PUBLISH_CLOSE_WARNING',
      'src/renderer/components/AppRunPanel.tsx -> PUBLISH_CLOSE_WARNING',
      'src/renderer/components/HanamiiPanel.tsx -> PUBLISH_CLOSE_WARNING',
      'src/renderer/components/VercelPanel.tsx -> PUBLISH_CLOSE_WARNING',
      'src/renderer/teardown/flow.ts -> PUBLISH_CLOSE_WARNING',
    ])
  })

  it('★ 別の警告文（PUBLISH_CLOSE_WARNING_MAIN_RECORD）が src のどこにも残っていない（コメント以外）', () => {
    for (const f of walk(RENDERER)) {
      expect(code(f), path.relative(ROOT, f)).not.toContain('PUBLISH_CLOSE_WARNING_MAIN_RECORD')
    }
  })

  it('専有型: 作成・公開は画面から、削除は共通の流れ（runTeardownFlow）から、beginActivity に PUBLISH_CLOSE_WARNING を渡す', () => {
    const src = stripped('src/renderer/components/AppRunDedicatedPanel.tsx')
    expect(src).toContain("beginActivity('専有型クラスタの作成', { closeWarning: PUBLISH_CLOSE_WARNING })")
    expect(src).toContain("beginActivity('専有型アプリの公開', { closeWarning: PUBLISH_CLOSE_WARNING })")
    // 削除: 画面は beginActivity を流れへ渡すだけ。警告の文は流れが付ける（手順6と 📡 で同じ1か所）。
    expect(src).not.toContain("beginActivity('専有型クラスタの削除'")
    // 名前（専有型クラスタの削除）は専有型の仕様書の言葉、警告の付け方は共通の流れの1か所。
    const spec = stripped('src/renderer/teardown/targets/dedicated.ts')
    expect(spec).toContain("activityLabel: '専有型クラスタの削除'")
    const flow = stripped('src/renderer/teardown/flow.ts')
    // 名前は仕様書の activityLabelOf（保存場所だけを消す回の言い換え）→ 無ければ words.activityLabel。警告の付け方は1か所のまま。
    expect(flow).toContain('deps.beginActivity(activityLabel, { closeWarning: PUBLISH_CLOSE_WARNING })')
    expect(flow).toContain('(teardownConfirmDestroysNothing(spec, facts) || (markRemoval !== null && markRemoval.length > 0)) ? NOTHING_DESTROYED_ACTIVITY_LABEL : (spec.activityLabelOf?.(facts.record, facts.placements) ?? spec.words.activityLabel)')
    expect(flow).not.toContain('deps.beginActivity(spec.activityLabelOf')
    expect(flow).not.toContain('deps.beginActivity(spec.words.activityLabel, { closeWarning: PUBLISH_CLOSE_WARNING })')
    // ⑧の画面の一文も同じ定義から引く（2か所で別々に書かない・掟10）
    expect(src).toContain('export const PUBLISH_STOP_NOTE = PUBLISH_STOP_NOTE_MAIN_RECORD')
  })
})

describe('本当に中断される処理（NewProjectModal / VpsPanel）は closeWarning を使っていない', () => {
  it('NewProjectModal.tsx', () => {
    const src = stripped('src/renderer/components/NewProjectModal.tsx')
    expect(src).not.toContain('closeWarning')
  })

  it('VpsPanel.tsx', () => {
    const src = stripped('src/renderer/components/VpsPanel.tsx')
    expect(src).not.toContain('closeWarning')
  })
})
