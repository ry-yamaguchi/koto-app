import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  computeDedicatedFormErrors,
  visibleFormErrors,
  type DedicatedFormErrors,
  type DedicatedFormTouched,
} from '../src/renderer/components/AppRunDedicatedPanel'

// 委譲仕様 UX-D・判断7: 専有型 AppRunDedicatedPanel.tsx を初心者向けに畳む。
// 手順2 サービスプリンシパルの手順を「詳しい手順を見る」に畳み、手順5の詳細設定
// （ポート・ノード数）を「詳細設定（ふつうは変えなくてよい）」に畳む。
// F-1（2026-09-16）: 手順5にあった Let's Encrypt メール欄は手順8に一本化して削除したため、
// ここでの「畳む対象」からも外した。
// formError（1本の早期return文字列。初期状態からいきなり出る・欄側の警告と二重に出る）を
// computeDedicatedFormErrors（欄ごとの判定）＋ visibleFormErrors（touched/submitted による
// 表示可否）に分けた。

const VALID_INPUT = {
  clusterName: 'myapp',
  resourceId: '123456789012',
  ports: [{ port: 80, protocol: 'http' as const }, { port: 443, protocol: 'https' as const }],
  zone: 'tk1a',
  selectedWorkerPath: 'cloud/apprun/dedicated/worker/1vcpu_2gb',
  selectedLbPath: 'cloud/apprun/dedicated/lb/1vcpu_2gb_1',
  minNodes: 1,
  maxNodes: 1,
}

describe('computeDedicatedFormErrors: 欄ごとに独立して判定する', () => {
  it('すべて有効なら、エラーは無い', () => {
    expect(computeDedicatedFormErrors(VALID_INPUT)).toEqual({})
  })

  it('クラスタ名が空、または形式違反なら clusterName にエラー', () => {
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, clusterName: '' }).clusterName).toBe('クラスタ名を入力してください')
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, clusterName: '!!!' }).clusterName)
      .toBe('クラスタ名は1〜20文字の英数字・_・- で入力してください')
  })

  it('サービスプリンシパルIDが空なら resourceId にエラー', () => {
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, resourceId: '' }).resourceId)
      .toBe('手順2でサービスプリンシパルIDを入力してください')
  })

  it('ポート0件・範囲外・予約ポートで ports にエラー', () => {
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, ports: [] }).ports).toBe('公開ポートを1つ以上指定してください')
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, ports: [{ port: 0, protocol: 'http' }] }).ports)
      .toBe('ポート番号は1〜65535で指定してください')
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, ports: [{ port: 5950, protocol: 'http' }] }).ports)
      .toContain('は使えません。')
  })

  it('ゾーン未入力で zone にエラー', () => {
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, zone: '  ' }).zone).toBe('ゾーンを入力してください')
  })

  it('プラン未選択で workerPlan / lbPlan にエラー', () => {
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, selectedWorkerPath: null }).workerPlan).toContain('ワーカプランを選んでください')
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, selectedLbPath: null }).lbPlan).toContain('ロードバランサプランを選んでください')
  })

  it('ノード数が範囲外・min>maxで nodes にエラー', () => {
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, minNodes: 0 }).nodes).toContain('ノード数（min）')
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, maxNodes: 11 }).nodes).toContain('ノード数（max）')
    expect(computeDedicatedFormErrors({ ...VALID_INPUT, minNodes: 5, maxNodes: 2 }).nodes).toContain('min ≦ max')
  })

  it('複数の欄が同時に不正なら、それぞれ独立してエラーを持つ（1本の早期returnに戻していない）', () => {
    const errors = computeDedicatedFormErrors({ ...VALID_INPUT, clusterName: '', zone: '' })
    expect(errors.clusterName).toBeTruthy()
    expect(errors.zone).toBeTruthy()
  })
})

// ── G-1（2026-09-16）: 詳細設定で 80/http・443/https を消せてしまい、消えていても何も
// 言わずに「クラスタを作成する」が通っていた穴の修理。専有型は必ず Let's Encrypt を使う作り
// なので、80/http が無ければ証明書は永久に出ず、443/https が無ければアプリを載せる先が無い。
// どちらも欠けたクラスタは使えないのに、月額およそ2万2千円の固定費だけがかかる——
// だから「警告」ではなく作成そのものを止める（errors.ports を立てる）。
describe('computeDedicatedFormErrors: 必須ポート（80/http・443/https）が欠けていればクラスタの作成を止める（G-1）', () => {
  it('★ 80/http を消すとクラスタを作れない（errors.ports が立つ）', () => {
    const errors = computeDedicatedFormErrors({ ...VALID_INPUT, ports: [{ port: 443, protocol: 'https' }] })
    expect(errors.ports).toBeTruthy()
  })

  it('80/http が無いときのエラー文に「80」と「詳細設定」が含まれる（次の一手が書かれている）', () => {
    const msg = computeDedicatedFormErrors({ ...VALID_INPUT, ports: [{ port: 443, protocol: 'https' }] }).ports
    expect(msg).toContain('80')
    expect(msg).toContain('詳細設定')
  })

  it('443/https を消すとクラスタを作れない。エラー文に「443」と「詳細設定」が含まれる', () => {
    const msg = computeDedicatedFormErrors({ ...VALID_INPUT, ports: [{ port: 80, protocol: 'http' }] }).ports
    expect(msg).toBeTruthy()
    expect(msg).toContain('443')
    expect(msg).toContain('詳細設定')
  })

  it('両方消すと、80と443の両方を名指しする（「不正な設定です」で終わらせない）', () => {
    const msg = computeDedicatedFormErrors({ ...VALID_INPUT, ports: [{ port: 8080, protocol: 'http' }] }).ports
    expect(msg).toContain('80')
    expect(msg).toContain('443')
    expect(msg).not.toBe('不正な設定です')
  })

  it('★ 80/https は 80/http の代わりにならない（プロトコルまで見る）', () => {
    const msg = computeDedicatedFormErrors({
      ...VALID_INPUT,
      ports: [{ port: 80, protocol: 'https' }, { port: 443, protocol: 'https' }],
    }).ports
    expect(msg).toContain('80')
  })

  it('既定値（80/http と 443/https）ではエラーにならない', () => {
    expect(computeDedicatedFormErrors(VALID_INPUT).ports).toBeUndefined()
  })

  it('余分なポートがあっても、必要な2つが揃っていればエラーにならない', () => {
    const errors = computeDedicatedFormErrors({
      ...VALID_INPUT,
      ports: [...VALID_INPUT.ports, { port: 8080, protocol: 'http' as const }],
    })
    expect(errors.ports).toBeUndefined()
  })
})

describe('visibleFormErrors: 初期状態→空／触った後→その項目だけ／送信後→全部', () => {
  const errors: DedicatedFormErrors = { clusterName: 'クラスタ名を入力してください', zone: 'ゾーンを入力してください' }

  it('初期状態（touched が空・submitted===false）では、何も出さない', () => {
    expect(visibleFormErrors(errors, {}, false)).toEqual({})
  })

  it('触った欄があれば、その欄の分だけ出す（他の未入力欄はまだ黙っている）', () => {
    const touched: DedicatedFormTouched = { clusterName: true }
    expect(visibleFormErrors(errors, touched, false)).toEqual({ clusterName: 'クラスタ名を入力してください' })
  })

  it('「作成」を押した後（submitted）は、触っていない欄も含めて全部出す', () => {
    expect(visibleFormErrors(errors, {}, true)).toEqual(errors)
  })

  it('送信後は、触った欄が一部でも全部を返す（touched の内容に関係ない）', () => {
    const touched: DedicatedFormTouched = { clusterName: true }
    expect(visibleFormErrors(errors, touched, true)).toEqual(errors)
  })

  it('エラーが無ければ、touched/submitted に関係なく空', () => {
    expect(visibleFormErrors({}, { clusterName: true }, true)).toEqual({})
  })
})

// ── 配線（ソースを読んで固定）──────────────────────────────────────────
// electron に依存するため import できず、ソースを読んで確かめる
// （tests/apprunDedicatedWiring.test.ts と同じ流儀）。
const panel = readFileSync(join(__dirname, '..', 'src/renderer/components/AppRunDedicatedPanel.tsx'), 'utf-8')
// 2026-10-07: 手順2の節（入力欄・(A)/(B)・説明）は巨大ファイルの決まりで ServicePrincipalSection.tsx へ切り出した。
// 手順2の畳み方はそちらを読んで固定する（toContain は持ち主の spSection 1つへ。not.toContain は戻りうる両方 spAll へ）。
const spSection = readFileSync(join(__dirname, '..', 'src/renderer/components/ServicePrincipalSection.tsx'), 'utf-8')
const spAll = panel + '\n' + spSection

describe('手順2: サービスプリンシパルの手順を「詳しい手順を見る」の <details> に畳む', () => {
  it('既定で見えるのは入力欄と1行の説明だけ。(A)/(B)は <details> の中', () => {
    // 手順2の節は ServicePrincipalSection.tsx のコンポーネント本体。その <section> から終わりまでを見る
    const sectionAt = spSection.indexOf('<section className="rounded-xl border border-line bg-surface p-4 space-y-3">')
    expect(sectionAt).toBeGreaterThan(0)
    const block = spSection.slice(sectionAt)
    // パネルは、手順1の節のあと・手順3の節の前に、その節を置いている（番号の並びを崩していない）
    const placeAt = panel.indexOf('<ServicePrincipalSection sp={sp}')
    expect(placeAt).toBeGreaterThan(panel.indexOf('<AccessKeySection'))
    expect(placeAt).toBeLessThan(panel.indexOf('{/* 手順3 使えるプランと制限'))

    const labelAt = block.indexOf('サービスプリンシパルのリソースID（12桁）')
    const detailsAt = block.indexOf('<details')
    // 直前の説明コメントにも「詳しい手順を見る」の語が出るため、<details> より後の
    // 出現（実際の <summary> 要素）を探す。
    const summaryAt = block.indexOf('詳しい手順を見る', detailsAt)
    const stepAAt = block.indexOf('(A) サービスプリンシパルを作る', summaryAt)
    const stepBAt = block.indexOf('(B) そのサービスプリンシパルにロールを付ける', stepAAt)

    expect(labelAt).toBeGreaterThan(-1)
    expect(detailsAt).toBeGreaterThan(labelAt) // 入力欄が <details> より先（常時表示）
    expect(summaryAt).toBeGreaterThan(detailsAt)
    expect(stepAAt).toBeGreaterThan(summaryAt) // (A)/(B)は <details> の中
    expect(stepBAt).toBeGreaterThan(stepAAt)

    // 既定で見える1行の説明。
    expect(block).toContain('コントロールパネルで作成します。使い回せます。')
  })

  it('既存の内容（コントロールパネルのリンク・ロール欄のコピーボタン・存在確認できない旨）は残っている', () => {
    expect(spSection).toContain('href={CONTROL_PANEL_URL}')
    expect(spSection).toContain('<CopyButton text={ROLE_TEXT}')
    // 2026-12-01: 「確認できるのは形式だけ」の注は外した（間違った ID は手順5の作成で止まり、何も作られない）。
    expect(spSection).not.toContain('確認できるのは形式（12桁の数字）だけです')
    expect(spSection).not.toContain('存在するかどうかはここでは確認できません')
    expect(spAll).not.toContain('実在するかどうかはここでは確認できません') // 0.6.21（作者の決定 2026-10-01）: 「実在確認」は「存在確認」に揃えた。直す前の言い方は戻さない
  })
})

describe('手順5: 詳細設定（ポート・ノード数）を <details> に畳む', () => {
  it('既定で見えるのはクラスタ名・ゾーン・ワーカプラン・ロードバランサプラン・構成図・作成ボタン', () => {
    const at = panel.indexOf('{/* 手順5 クラスタを作る */}')
    expect(at).toBeGreaterThan(0)
    // 手順5の節の終わり＝手順6の節の要素の手前（0.6.22 3B-6a。以前の '{/* 手順6 作ったものを壊す' はパネルに無く -1 になり、slice(at, -1) で
    // 手順5の外まで検査していた。空振りを防ぐため、終わりが見つかり、手順5の節より後にあることを先に確かめる）。
    const end = panel.indexOf('<DedicatedTeardownSection')
    expect(end, '手順6の節の要素が見つからない（手順5の節の終わりを決められない）').toBeGreaterThan(at)
    const block = panel.slice(at, end)

    const clusterNameAt = block.indexOf('クラスタ名（1〜20文字')
    const detailsAt = block.indexOf('<details')
    // 直前の説明コメントにも「詳細設定」「ゾーン・ワーカプラン・ロードバランサプラン」等の
    // 語が出るため、<details> より後の出現（実際のJSX）だけを見る。
    const summaryAt = block.indexOf('詳細設定（ふつうは変えなくてよい）', detailsAt)
    const portAt = block.indexOf('<label className="text-[11px] font-medium text-ink-secondary">公開ポート</label>', summaryAt)
    const nodesAt = block.indexOf('ノード数 min', summaryAt)
    const detailsCloseAt = block.indexOf('</details>', nodesAt)
    const zoneAt = block.indexOf('>ゾーン<', detailsCloseAt)
    const workerAt = block.indexOf('ワーカプラン', zoneAt)
    const lbAt = block.indexOf('ロードバランサプラン', workerAt)
    const diagramAt = block.indexOf('{diagram.lines.join')
    const buttonAt = block.indexOf("'クラスタを作成する'}</button>")

    expect(clusterNameAt).toBeGreaterThan(-1)
    expect(detailsAt).toBeGreaterThan(clusterNameAt)
    expect(summaryAt).toBeGreaterThan(detailsAt)
    // ポート・ノード数は <details> の中（summary より後）にある。
    expect(portAt).toBeGreaterThan(summaryAt)
    expect(nodesAt).toBeGreaterThan(summaryAt)
    // ゾーン・ワーカプラン・ロードバランサプラン・構成図・作成ボタンは、それらより後（常時表示側）にある。
    expect(zoneAt).toBeGreaterThan(nodesAt)
    expect(workerAt).toBeGreaterThan(zoneAt)
    expect(lbAt).toBeGreaterThan(workerAt)
    expect(diagramAt).toBeGreaterThan(lbAt)
    expect(buttonAt).toBeGreaterThan(diagramAt)

    // 折りたたみの見出し直下の「既定は…」の1文は、入力欄にその値が入っているので外した（2026-12-01）。
    expect(block).not.toContain('既定は、ポートが 80/443、ノード数が最小1・最大1です。')
  })

  // F-1（2026-09-16）: 手順5の Let's Encrypt メール欄は削除した（手順8に一本化）。
  it('手順5に Let\'s Encrypt メール欄は無い（手順8に一本化。F-1）', () => {
    expect(panel).not.toContain('Let&apos;s Encrypt 用メール')
  })

  it('ポート・ノード数の入力欄は1か所ずつだけ（旧: ワーカプラン欄の下にも重複していた）', () => {
    expect((panel.match(/<label className="text-\[11px\] font-medium text-ink-secondary">公開ポート<\/label>/g) ?? []).length).toBe(1)
    expect((panel.match(/ノード数 min/g) ?? []).length).toBe(1)
  })

  // G-1-c（2026-09-16）: 公開ポートの一覧のすぐ下に、80/443 を消してはいけない理由を1行添える。
  it('★ 公開ポートの一覧の下に、80/443 を消してはいけない理由が1行ある（G-1-c）', () => {
    const portAt = panel.indexOf('<label className="text-[11px] font-medium text-ink-secondary">公開ポート</label>')
    const nodesAt = panel.indexOf('ノード数 min', portAt)
    const noteAt = panel.indexOf('80 と 443 は公開に必要です。', portAt)
    expect(portAt).toBeGreaterThan(-1)
    // ポート一覧の下（+ ポートを追加 ボタンより後）・ノード数欄より前にある。
    expect(noteAt).toBeGreaterThan(portAt)
    expect(noteAt).toBeLessThan(nodesAt)
  })
})

describe('手順4 formErrorの二重表示: ワーカ/ロードバランサプランの警告は欄側だけに出し、全体側からは外す', () => {
  it('generalErrors の描画は workerPlan / lbPlan を除外している', () => {
    const at = panel.indexOf('generalErrors.map(')
    expect(at).toBeGreaterThan(0)
    const defAt = panel.indexOf('const generalErrors =')
    expect(defAt).toBeGreaterThan(0)
    const defEnd = panel.indexOf('\n  const touch =', defAt)
    const defBlock = panel.slice(defAt, defEnd)
    expect(defBlock).toContain("k !== 'workerPlan' && k !== 'lbPlan'")
  })
})

describe('パネル冒頭の注意文（UX-C で一本化したもの）は残っている', () => {
  it('alwaysOnChargeText（常時課金の1文）が引き続き冒頭にある', () => {
    const at = panel.indexOf('📦 さくらのAppRun 専有型')
    expect(at).toBeGreaterThan(0)
    // UX-E（判断8）: 手順1は AccessKeySection.tsx に一元化され、'手順1 APIキー' という
    // 文字列は（コメントを除けば）panel.tsx の JSX には直接出てこなくなった。
    // <AccessKeySection の出現位置を境界にする。
    const end = panel.indexOf('<AccessKeySection', at)
    expect(end).toBeGreaterThan(at)
    const block = panel.slice(at, end)
    // D-13 K: 文言（「常時課金です…」）は純関数 alwaysOnChargeText の側にある（画面は描くだけ）。
    expect(block).toContain('{alwaysOnChargeText({ workerPlans, lbPlans })}')
  })
})
