import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import './index.css'
import { clearSilentOpus5Once } from './claudeOpus5Clear'
import { primeComposerDraftsMirror } from './composerDraftsMirror'
import { installWindowDropGuard } from './ui/windowDropGuard'

// 0.6.45 の最初の起動で1回だけ、Koto が黙って書いた Opus 5 を外す（描画より前）
clearSilentOpus5Once({ projects: true })

// 受け口の外に落としたファイルを開かない。描く前・写しを待つ間・全体のエラーの画面でも効くよう、React の外で1回だけ付ける（P-230）
installWindowDropGuard(window)

// 打ちかけの文と添付を、main の写しから戻してから描く（ウィンドウを閉じても再読み込みでも残す・作者の決定 2026-12-08）。
// 戻せなくても描く（primeComposerDraftsMirror は拒まない。2秒で打ち切る。finally で必ず描く）
void primeComposerDraftsMirror().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary scope="app">
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  )
})
