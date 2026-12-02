import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

// 「💰 費用と上限」の窓（CostModal）と、その3つの入口（サイドバー・メニュー「表示」・📡 の窓の下のボタン）の配線を固定する。
// IPC の3点（main・preload.ts・global.d.ts）と、直す前の形を not で禁じる。
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf-8')
const cost = read('src/renderer/components/CostModal.tsx')
const list = read('src/renderer/components/PublishedListModal.tsx')
const sidebar = read('src/renderer/components/Sidebar.tsx')
const app = read('src/renderer/App.tsx')
const main = read('src/main/main.ts')
const preload = read('src/main/preload.ts')
const dts = read('src/renderer/global.d.ts')

describe('CostModal: 新しい窓', () => {
  it('ui/Modal で作る（Esc・Tab の閉じ込めは殻が持つ）。題は「💰 費用と上限」', () => {
    expect(cost).toContain("import Modal from '../ui/Modal'")
    expect(cost).toContain('<Modal')
    expect(cost).toContain('onRequestClose={onClose}')
    expect(cost).toContain('💰 費用と上限</h2>')
    expect(cost).not.toContain('fixed inset-0')
  })
  it('見出し「さくらのクラウド」（SectionHeading）の下に棚卸しのカードを置く。📡 の一覧には無い', () => {
    expect(cost).toContain('<SectionHeading text="さくらのクラウド" />')
    expect(cost).not.toContain('SectionLabel')
    expect(cost).toContain('<PublishedInventoryCard workspace={workspace} />')
    expect(list).not.toContain('PublishedInventoryCard')
  })
  it('今回は棚卸しだけ（Vercel・AI の利用額・請求額は寄せない）', () => {
    const code = cost.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
    expect(code).not.toMatch(/Vercel|Anthropic|請求額|利用額/)
  })
})

describe('入口1: サイドバー', () => {
  it('「📡 公開したものを見る」と「💰 費用と上限を見る」の2つに分けた。直す前の1つの名前は戻さない', () => {
    expect(sidebar).toContain('>📡 公開したものを見る</button>')
    expect(sidebar).toContain('>💰 費用と上限を見る</button>')
    expect(sidebar).toContain('onClick={onOpenCost}')
    expect(sidebar).not.toContain('公開したものと費用を見る')
  })
  it('App は Sidebar へ、相手の窓を閉じて開く openCost・openPublishedList を渡す（素の setShowCost(true) は渡さない）', () => {
    const at = app.indexOf('<Sidebar')
    const block = app.slice(at, app.indexOf('/>', at))
    expect(block).toContain('onOpenCost={openCost}')
    expect(block).toContain('onOpenPublishedList={openPublishedList}')
    expect(block).not.toContain('onOpenCost={() => setShowCost(true)}')
  })
})

describe('入口2: メニュー「表示 → 費用と上限…」（IPC の3点）', () => {
  it('main のメニューは menu:open-cost を送る。公開したもの一覧…の下', () => {
    const a = main.indexOf("label: '公開したもの一覧…'")
    const b = main.indexOf("label: '費用と上限…', click: () => sendToWindow(mainWindow, 'menu:open-cost')")
    expect(a).toBeGreaterThan(-1)
    expect(b).toBeGreaterThan(a)
    expect(b - a).toBeLessThan(200)
  })
  it('preload の onOpenCost は menu:open-cost を購読し、解除関数を返す（onOpenPublished と同じ作法）', () => {
    expect(preload).toContain("onOpenCost: (cb: () => void) => {")
    expect(preload).toContain("ipcRenderer.on('menu:open-cost', handler)")
    expect(preload).toContain("return () => ipcRenderer.removeListener('menu:open-cost', handler)")
  })
  it('global.d.ts に onOpenCost の型がある。App が受けて窓を開く', () => {
    expect(dts).toContain('onOpenCost(cb: () => void): () => void')
    expect(app).toContain('return window.electronAPI.app.onOpenCost(openCost)')
  })
  it('メニューから開くときも、相手の窓を閉じる（macOS のメニューは窓の背後でも押せる。窓が重ならない）', () => {
    expect(app).toContain('const openPublishedList = useCallback(() => { setShowCost(false); setShowPublishedList(true) }, [])')
    expect(app).toContain('const openCost = useCallback(() => { setShowPublishedList(false); setShowCost(true) }, [])')
    expect(app).toContain('return window.electronAPI.app.onOpenPublished(openPublishedList)')
    // 直す前の形（相手を閉じない受け口）は戻さない
    expect(app).not.toContain('onOpenCost(() => setShowCost(true))')
    expect(app).not.toContain('onOpenPublished(() => setShowPublishedList(true))')
  })
})

describe('入口3: 📡 の窓の下のボタン', () => {
  it('窓の下の左の「💰 費用と上限」は、押すと onOpenCost を呼ぶ開く系のボタン。App は一覧を閉じて新しい窓を開く', () => {
    expect(list).toContain('<button onClick={onOpenCost} className={OPEN_BUTTON_CLASS} data-open-cost>💰 費用と上限</button>')
    expect(list).toContain("import { OPEN_BUTTON_CLASS } from '../ui/openButton'")
    // 説明の区画（入口を含んでいた）は無い
    expect(list).not.toContain('text="説明"')
    expect(app).toContain('onOpenCost={openCost}')
    expect(app).toContain('{showCost && (')
  })
  it('💰 の窓の下に「📡 公開したもの一覧」の2つ目の案内は出さない（カードの文と同じことを2回言わない）', () => {
    expect(cost).not.toContain('onOpenPublishedList')
    expect(cost).not.toContain('で見られます')
  })
})

describe('見出し: ファイル一覧は SectionLabel、📡 と 💰 は SectionHeading', () => {
  it('Sidebar の GroupLabel は SectionLabel を使う（形を2か所に持たない）', () => {
    expect(sidebar).toContain('return <SectionLabel text={text} hint={hint} className="px-3 pt-2 pb-0.5" />')
  })
  it('📡 の一覧は見出しを2つ描く（「おしらせ」「記録」。「説明」は無い）。SectionLabel は使わない', () => {
    expect(list).toContain("import SectionHeading from '../ui/SectionHeading'")
    expect(list).not.toContain('SectionLabel')
    expect(list.split('<SectionHeading text="おしらせ" />').length - 1).toBe(1)
    expect(list.split('<SectionHeading text="記録" />').length - 1).toBe(1)
    expect(list).not.toContain('text="説明"')
  })
})

describe('読み込み失敗の赤い帯・README の入れ子', () => {
  it('赤い帯は、見出しを付けず原文（FailureLines）だけを出す（詳細の行は13px）', () => {
    expect(list).toContain('<OutcomeBand tone="red" className="mt-3"><FailureLines text={error} detailClassName={FAILURE_DETAIL_CLASS_LARGE} /></OutcomeBand>')
  })
  it('README: 💰 費用と上限の項目は、📡 の子項目（字下げの行）の後ろにあり、📡 の子にならない', () => {
    const lines = read('README.md').split('\n')
    // 0.6.41: 箇条書きの入れ子をやめ、(11) の中の見出し（####）に分けた。2つは同じ階層の見出しで、💰 は 📡 の後ろにある
    const pub = lines.findIndex(l => l.startsWith('#### 📡 公開したもの一覧'))
    const costAt = lines.findIndex(l => l.startsWith('#### 💰 費用と上限'))
    expect(pub).toBeGreaterThan(-1)
    expect(costAt).toBeGreaterThan(pub)
    expect(lines.slice(pub + 1, costAt).some(l => l.startsWith('#### 🗑 破棄'))).toBe(true)
  })
})
