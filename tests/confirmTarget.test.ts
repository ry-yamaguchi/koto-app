import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// ── 0.6.41 確認の窓で「何を」を目立たせる（作者の指摘 2026-12-02）──────────────────────────────────
//   ・ConfirmModal が target（種類・名前・補足）を見出しと本文の間に ConfirmTarget で描く。danger は左に赤い線。本文が空なら本文の段落を描かない
//   ・useConfirm と useConfirmChoices（双子）の両方が、渡された target を ConfirmModal へ渡す
//   ・emphasizeNames は『…』を <strong> にするが、画面に出る文字（innerText）は1文字も変えない。対応の取れない文字列はそのまま1つで返す
//   ・破棄・削除の確認は3つの公開先とも target を返し、本文に「プロジェクト: 『」が残らない
// 表示は本物の React で HTML にし、フックは React の useState だけを小さな実装に差し替えて呼ぶ（tests/confirmChoices.test.ts と同じ作り）。

const rt = vi.hoisted(() => ({ slots: [] as unknown[], i: 0, rerender: () => {} }))

vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>()
  return {
    ...real,
    useState: (init: unknown) => {
      const idx = rt.i++
      if (!(idx in rt.slots)) rt.slots[idx] = typeof init === 'function' ? (init as () => unknown)() : init
      const set = (v: unknown) => {
        const next = typeof v === 'function' ? (v as (p: unknown) => unknown)(rt.slots[idx]) : v
        if (Object.is(next, rt.slots[idx])) return
        rt.slots[idx] = next
        rt.rerender()
      }
      return [rt.slots[idx], set]
    },
    useCallback: (fn: unknown) => fn,
  }
})
vi.mock('../src/renderer/ui/modalManager', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/renderer/ui/modalManager')>()
  return { ...real, getModalManager: () => ({ open: () => ({ depth: 0, close() {} }), nextDepth: () => 0, size: () => 0 }) }
})

import ConfirmModal from '../src/renderer/components/ConfirmModal'
import ConfirmTarget from '../src/renderer/components/ConfirmTarget'
import { useConfirm } from '../src/renderer/useConfirm'
import { useConfirmChoices } from '../src/renderer/useConfirmChoices'
import { emphasizeNames, hasBalancedNameBrackets } from '../src/renderer/ui/emphasizeNames'
import { buildTeardownConfirm } from '../src/renderer/teardown/confirm'
import { hanamiiTeardownSpec } from '../src/renderer/teardown/targets/hanamii'
import { sharedTeardownSpec } from '../src/renderer/teardown/targets/shared'
import { dedicatedTeardownSpec } from '../src/renderer/teardown/targets/dedicated'

const html = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(ConfirmModal as any, { open: true, title: '見出し', body: '本文です', onConfirm: () => {}, onCancel: () => {}, ...over }))
/** 文字だけ（タグを外す）。 */
const plain = (h: string) => h.replace(/<[^>]*>/g, '')

describe('ConfirmModal: target を見出しと本文の間に描く', () => {
  const target = { label: 'プロジェクト', name: 'お店の紹介サイト 🍣', note: '/Users/x/お店の紹介サイト' }

  it('★★★ target があれば data-confirm-target の枠に、種類・名前（大きく・太く）・補足が出る。位置は見出しと本文の間', () => {
    const h = html({ target })
    expect(h).toContain('data-confirm-target')
    expect(h).toContain('>プロジェクト</p>')
    expect(h).toContain('text-lg font-bold text-ink leading-snug break-words select-text">お店の紹介サイト 🍣</p>')
    expect(h).toContain('font-mono text-[10px] text-ink-muted break-all select-text">/Users/x/お店の紹介サイト</p>')
    expect(h.indexOf('見出し')).toBeLessThan(h.indexOf('data-confirm-target'))
    expect(h.indexOf('data-confirm-target')).toBeLessThan(h.indexOf('本文です'))
  })

  it('★★ target が無ければ枠は出ない（今までの確認と同じ）。danger の確認だけ、枠の左に太い赤い線', () => {
    expect(html()).not.toContain('data-confirm-target')
    expect(html({ target, danger: false })).not.toContain('border-l-brand-red')
    expect(html({ target, danger: true })).toContain('border-l-4 border-l-brand-red')
  })

  it('★★ 補足（note）が無ければ、補足の行を描かない。長い名前は切らずに折り返す（truncate を使わない）', () => {
    const h = html({ target: { label: 'ファイル', name: 'a'.repeat(200) } })
    expect(h).not.toContain('font-mono')
    expect(h).toContain('break-words')
    expect(h).not.toContain('truncate')
  })

  it('★★ 本文が空文字なら、本文の段落も aria-describedby も描かない（名前だけの確認）', () => {
    const h = html({ target, body: '' })
    expect(h).toContain('data-confirm-target')
    expect(h).not.toContain('id="confirm-modal-body"')
    expect(h).not.toContain('aria-describedby')
    expect(html({ target })).toContain('aria-describedby="confirm-modal-body"')
  })

  it('★★ 本文・チェック欄の label・note・help の『…』は <strong> で描き、括弧と文字は変えない', () => {
    const h = html({
      body: '『A店』を削除します。',
      choices: [{ id: 'c', label: '『レジストリ』も削除する', defaultChecked: true, note: '『借り物』です', help: { checked: '『消す』と止まります', unchecked: '' } }],
    })
    expect(h).toContain('<strong class="font-semibold text-ink">『A店』</strong>を削除します。')
    expect(h).toContain('<strong class="font-semibold text-ink">『レジストリ』</strong>も削除する')
    expect(h).toContain('<strong class="font-semibold text-ink">『借り物』</strong>です')
    expect(h).toContain('<strong class="font-semibold text-ink">『消す』</strong>と止まります')
  })

  it('ConfirmTarget 単体: 長い名前・空白・絵文字をそのまま出す', () => {
    const h = renderToStaticMarkup(createElement(ConfirmTarget, { label: '会話', name: '  すし 🍣  ' }))
    expect(plain(h)).toBe('会話  すし 🍣  ')
  })
})

describe('emphasizeNames: 文字は変えず、『…』だけを強くする', () => {
  const textOfNodes = (nodes: unknown[]) => plain(renderToStaticMarkup(createElement('div', null, ...(nodes as any[]))))

  it.each([
    ['名前なし'], ['『A』だけ'], ['前『A』中『B』後'], ['『』空'], ['『A店』『B店』'], ['改行\n『A』\nあり'], [''],
  ])('★★★ 描いた文字が元の文字列と1文字も違わない: %j', (s) => {
    expect(textOfNodes(emphasizeNames(s))).toBe(s.replace(/&/g, '&amp;'))
  })

  it('対になった『…』の数だけ strong が出る', () => {
    const nodes = emphasizeNames('前『A』中『B』後')
    expect(nodes.filter(n => typeof n !== 'string')).toHaveLength(2)
    expect(nodes.filter(n => typeof n === 'string')).toEqual(['前', '中', '後'])
  })

  it.each([['『閉じていない'], ['閉じだけ』'], ['『入れ子『A』』'], ['』『逆順']])('★★ 対応が取れない文字列（%j）は、そのまま1つで返す', (s) => {
    expect(hasBalancedNameBrackets(s)).toBe(false)
    expect(emphasizeNames(s)).toEqual([s])
  })

  it('括弧が無い文字列も、そのまま1つで返す', () => {
    expect(emphasizeNames('ただの文')).toEqual(['ただの文'])
  })
})

describe('useConfirm と useConfirmChoices（双子）: どちらも target を ConfirmModal へ渡す', () => {
  const TARGET = { label: 'プロジェクト', name: 'shop-site' }

  it('★★★ useConfirmChoices.confirm / confirmWithChoices の両方が target を渡す。次の確認に前の target を残さない', async () => {
    rt.slots = []
    let latest!: ReturnType<typeof useConfirmChoices>
    const render = () => { rt.i = 0; latest = useConfirmChoices() }
    rt.rerender = render
    render()
    const props = () => (latest.element as any).props
    expect(props().target).toBeUndefined()
    const a = latest.confirm({ title: 't', body: 'b', target: TARGET })
    expect(props().target).toEqual(TARGET)
    props().onCancel()
    await a
    const b = latest.confirmWithChoices({ title: 't', body: 'b', target: TARGET, choices: [{ id: 'x', label: 'x', defaultChecked: false }] })
    expect(props().target).toEqual(TARGET)
    props().onCancel()
    await b
    const c = latest.confirm({ title: 't', body: 'b' })
    expect(props().target).toBeUndefined()
    props().onCancel()
    await c
  })

  it('★★★ useConfirm.confirm も target を渡す', async () => {
    rt.slots = []
    let latest!: ReturnType<typeof useConfirm>
    const render = () => { rt.i = 0; latest = useConfirm() }
    rt.rerender = render
    render()
    const modalProps = () => (latest.element as any).props.children[0].props
    expect(modalProps().target).toBeUndefined()
    const p = latest.confirm({ title: 't', body: 'b', target: TARGET })
    expect(modalProps().target).toEqual(TARGET)
    modalProps().onConfirm()
    expect(await p).toBe(true)
  })
})

describe('破棄・削除の確認: 3つの公開先とも target を返し、本文に「プロジェクト: 『」が残らない', () => {
  const base = { projectName: 'お店の紹介サイト', placements: [], placementsUnreadable: false, placementsUnreadableCause: null, otherTargets: [], otherTargetsUnreadable: false, waitNote: null }
  const cases = [
    ['HANAMII', hanamiiTeardownSpec, { projectId: 'p1', name: 'app', tokenId: null, storageLeftoverBuckets: null }],
    ['共用型', sharedTeardownSpec, { appNames: ['myapp'], registryName: null, registryOrigin: 'owned', registryUsers: [], placements: [], stateOnlyBuckets: [], keyRecorded: true }],
    ['専有型', dedicatedTeardownSpec, { applicationID: 'a1', applicationName: 'myapp', clusterID: 'c1' }],
  ] as const

  it.each(cases)('★★★ %s: target は { label: プロジェクト, name: フォルダ名 }。本文は名前の行から始めず、「次を…します:」は箇条書き', (_n, spec, record) => {
    const c = buildTeardownConfirm(spec as any, { ...base, record } as any)
    expect(c.target).toEqual({ label: 'プロジェクト', name: 'お店の紹介サイト' })
    expect(c.body).not.toContain('プロジェクト: 『')
    expect(c.body).not.toContain('お店の紹介サイト')
    expect(c.body).toMatch(/次を(破棄|削除)します:\n・/)
    expect(c.body).not.toMatch(/次を(破棄|削除)します: /)
  })

  it('★★ 名前の無い回の文「（名前が記録にありません）」は1行のまま', () => {
    const c = buildTeardownConfirm({ ...dedicatedTeardownSpec, targets: () => [] } as any, { ...base, record: { clusterID: 'c1' } } as any)
    expect(c.body).toContain('次を削除します: （名前が記録にありません）')
  })
})

// ── 呼び出し口の配線（源の文字で固定する。DOM を持たないため）──────────────────────────────────────
import * as fs from 'fs'
import * as path from 'path'
const src = (rel: string) => fs.readFileSync(path.join(__dirname, '..', 'src/renderer', rel), 'utf8')

describe('ほかの確認にも target が付く（0.6.41）', () => {
  it.each([
    ['components/ChatApp.tsx', "title: '会話を削除します', body, target: { label: '会話', name: target.title }"],
    ['components/ChatPanel.tsx', "title: '会話をすべて削除します', body, ...(projectDir ? { target: { label: 'プロジェクト', name: projectNameOf(projectDir) } } : {})"],
    ['components/CredentialsModal.tsx', "title: '鍵を消去します', body, ...(e.label.trim() !== '' ? { target: { label: 'さくらのVPS', name: e.label } } : {})"],
    ['components/PublishedListModal.tsx', "target: { label: PUBLISH_TARGET_LABEL[e.target], name: e.projectName }"],
    ['components/AppRunDedicatedPanel.tsx', "title: '専有型クラスタを作成します', body: confirmMessage, target: { label: 'プロジェクト'"],
    ['components/AppRunDedicatedPanel.tsx', "title: '専有型にアプリを公開します', body: confirmMessage, target: { label: 'プロジェクト'"],
    ['components/RollbackSection.tsx', "target: { label: 'プロジェクト', name: projectNameOf(projectDir) }"],
    ['components/EditorPanel.tsx', "title: '未保存の変更があります', body, target: { label: 'ファイル', name: file.name }"],
    ['components/EditorPanel.tsx', "title: RELOAD_CONFIRM.title, body, target: { label: 'ファイル', name: file.name }"],
    ['fileEntryOps.ts', "target: { label: entry.isDir === true ? 'フォルダ' : entry.isDir === false ? 'ファイル' : '項目', name: entry.name }"],
  ])('★★ %s は確認に target を付ける', (rel, snippet) => {
    expect(src(rel)).toContain(snippet)
  })

  it('★★★ VPS の鍵を消す確認の target は名前（e.label）だけ。鍵・キーの値（e.values）を渡さない', () => {
    const s = src('components/CredentialsModal.tsx')
    const at = s.indexOf("title: '鍵を消去します'")
    const line = s.slice(at, s.indexOf('\n', at))
    expect(line).not.toMatch(/values|privateKey|publicKey|apiKey|secret|token/)
  })

  it('★★ 一覧から削除する確認の本文は、名前を重ねない（名前は target が言う）', () => {
    const s = src('components/PublishedListModal.tsx')
    expect(s).toContain("runForgetPublishRecord('記録を消去します。公開されたものは消えません。'")
    expect(s).not.toContain('」の記録を消去します')
  })

  it('★★ 会話の削除の本文は題を含まない（chatDeleteGuard）', async () => {
    const { deleteConfirmBody } = await import('../src/renderer/chatDeleteGuard')
    for (const k of ['unreadable', 'messages', 'copies'] as const) expect(deleteConfirmBody(k)).not.toContain('「')
  })

  it('★ ファイルを移す確認の本文は空（名前は target）。フォルダかどうかで種類が変わる', async () => {
    const { deleteFileEntry } = await import('../src/renderer/fileEntryOps')
    const asked: any[] = []
    const deps = { trashCheck: async () => ({ ok: true }), trash: async () => {}, confirm: async (o: any) => { asked.push(o); return false }, openProjectDelete: () => {}, notify: () => {}, announceDeleted: () => {} }
    await deleteFileEntry({ name: 'img', path: '/p/img', isDir: true }, deps as any)
    await deleteFileEntry({ name: 'a.html', path: '/p/a.html', isDir: false }, deps as any)
    await deleteFileEntry({ name: 'x', path: '/p/x' }, deps as any)
    expect(asked.map(o => o.target)).toEqual([{ label: 'フォルダ', name: 'img' }, { label: 'ファイル', name: 'a.html' }, { label: '項目', name: 'x' }])
    expect(asked.every(o => o.body === '')).toBe(true)
  })

  it('★★ ファイルを移す確認の見出しは、target の種類と食い違わない（フォルダ → フォルダを…／ファイル → ファイルを…／不明 → 種類を言わない）', async () => {
    const { deleteFileEntry } = await import('../src/renderer/fileEntryOps')
    const asked: any[] = []
    const deps = { trashCheck: async () => ({ ok: true }), trash: async () => {}, confirm: async (o: any) => { asked.push(o); return false }, openProjectDelete: () => {}, notify: () => {}, announceDeleted: () => {} }
    await deleteFileEntry({ name: 'img', path: '/p/img', isDir: true }, deps as any)
    await deleteFileEntry({ name: 'a.html', path: '/p/a.html', isDir: false }, deps as any)
    await deleteFileEntry({ name: 'x', path: '/p/x' }, deps as any)
    expect(asked.map(o => [o.title, o.target.label])).toEqual([
      ['フォルダをゴミ箱へ移します', 'フォルダ'], ['ファイルをゴミ箱へ移します', 'ファイル'], ['ゴミ箱へ移します', '項目'],
    ])
  })

  it('★★ 未保存で閉じる確認の本文は空（名前は target、問いはボタン「保存せずに閉じる」が言う）', () => {
    const s = src('components/EditorPanel.tsx')
    const at = s.indexOf('await runCloseUnsaved(')
    expect(s.slice(at, at + 400)).toMatch(/file\.path,\n\s*\/\/[^\n]*\n\s*'',/)
    expect(s).not.toContain("'保存せずに閉じますか？'")
  })
})

describe('「何も消さない」確認（保存場所は残ります）も target を返す', () => {
  it('★★★ 保存場所が全部 keep・消す対象なし → 見出しは「保存場所は残ります」・target は { プロジェクト, 名前 }', () => {
    const base = { projectName: 'お店の紹介サイト', placementsUnreadable: false, placementsUnreadableCause: null, otherTargets: [], otherTargetsUnreadable: false, waitNote: null }
    const c = buildTeardownConfirm({ ...dedicatedTeardownSpec, targets: () => [] } as any, { ...base, placements: [{ bucket: 'b', prefix: 'p', keep: true }], record: { clusterID: 'c1' } } as any)
    expect(c.title).toBe('保存場所は残ります')
    expect(c.target).toEqual({ label: 'プロジェクト', name: 'お店の紹介サイト' })
  })
})

describe('プロジェクト名の取り出しは1つ（projectNameOf）', () => {
  it('★★ 末尾の / があっても空にならず、窓の大きな名前と確認の target が一致する', async () => {
    const { projectNameOf } = await import('../src/renderer/teardown/facts')
    expect(projectNameOf('/Users/x/ws/my-site/')).toBe('my-site')
    expect(projectNameOf('/Users/x/ws/my-site')).toBe('my-site')
    for (const rel of ['components/ProjectDeleteDialog.tsx', 'components/ChatPanel.tsx', 'components/RollbackSection.tsx', 'components/AppRunDedicatedPanel.tsx']) {
      expect(src(rel)).toContain('projectNameOf(projectDir)')
      expect(src(rel)).not.toMatch(/name=\{projectDir\.split|name: projectDir\.split/)
    }
  })
})

describe('ProjectDeleteDialog の赤い箱の文は、すべて emphasizeNames で包む（仕様6）', () => {
  it('★★★ 文を出す各 {…} が emphasizeNames( の中にあり、包まない行が無い', () => {
    const s = src('components/ProjectDeleteDialog.tsx')
    expect(s.match(/emphasizeNames\(/g)).toHaveLength(9)
    for (const expr of ['projectDeleteBlockNote(plan.block)', 'PUBLISH_RECORD_UNCONFIRMED_NOTE', 'twinnedNote(x)', 'keptNote', 'x.note', 'leftoverLine', 'leftoverNote', 'dedicatedKeptNote']) {
      expect(s).toContain(`emphasizeNames(${expr})`)
      expect(s).not.toContain(`{${expr}}`)
    }
    expect(s).toContain('emphasizeNames(teardownOnDelete')
  })
})
