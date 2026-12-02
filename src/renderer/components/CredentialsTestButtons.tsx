import React from 'react'
import ConnectionTestButton, { UnsavedTestNote, UNSAVED_TEST_NOTE } from './ConnectionTestButton'
import { testedKey } from '../credentialsSaved'
import { cloudCheckItems, CLOUD_CHECK_NOTE, CLOUD_EMPTY_KEY_TEXT } from '../cloudConnectionItems'
import { okSummary, ngSummary } from '../connectionSummary'

// 認証情報の窓の「🔌 接続テスト」ボタン5つ（さくらのAI Engine・GitHub・Claude・HANAMII・Vercel）とさくらのクラウド。CredentialsModal.tsx から切り出した。
// ボタンと結果の描き方（✅ 緑／⚠️ 黄／❌ 赤・コピーつき）は ConnectionTestButton.tsx の1か所だけが持つ。ここは、押したときに動かす関数・
// 空欄のときの文・テストにかけた値・保存済みの値を渡すだけの薄い口（掟10）。
// さくらのクラウドの接続テスト（CloudTestButton）の内訳は、AppRun の手順1と同じ cloudCheckItems を通る。
//
// 接続テストが通っても、入力した値はまだ保存されていない（「保存」を押すまで使えない）ことがある。
// その一言は UnsavedTestNote の1つだけが持つ（置き場所は ConnectionTestButton.tsx。ここからも取り出せる）。

export { UnsavedTestNote, UNSAVED_TEST_NOTE }

export function KeyTestButton({ apiKey, saved }: { apiKey: string; saved: string | null }) {
  return <ConnectionTestButton emptyText={apiKey.trim() ? null : 'キーが空です'} tested={testedKey(apiKey)} saved={saved}
    run={async () => {
      const models = await window.electronAPI.sakura.models(apiKey.trim())
      return { state: 'ok', text: `接続できました（利用可能なモデル: ${models.length}個）` }
    }} />
}

// GitHub のトークン疎通テスト（GET /user）。接続OK時はログイン名を表示する。
export function GithubTestButton({ apiKey, saved }: { apiKey: string; saved: string | null }) {
  return <ConnectionTestButton emptyText={apiKey.trim() ? null : 'トークンが空です'} tested={testedKey(apiKey)} saved={saved}
    run={async () => {
      const r = await window.electronAPI.github.test(apiKey.trim())
      return r.ok
        ? { state: 'ok', text: `接続OK（${r.login ? `ログイン: ${r.login}` : '接続できました'}）` }
        : { state: 'ng', text: r.message ?? '接続に失敗しました' }
    }} />
}

// Claude（Anthropic API）のキー疎通テスト（GET /v1/models）。接続OK時は利用可能なモデル件数を表示する。
export function AnthropicTestButton({ apiKey, saved }: { apiKey: string; saved: string | null }) {
  return <ConnectionTestButton emptyText={apiKey.trim() ? null : 'キーが空です'} tested={testedKey(apiKey)} saved={saved}
    run={async () => {
      const r = await window.electronAPI.claude.test(apiKey.trim())
      return r.ok
        ? { state: 'ok', text: `接続OK（利用可能なモデル: ${r.modelCount ?? 0}個）` }
        : { state: 'ng', text: r.message ?? '接続に失敗しました' }
    }} />
}

// HANAMII トークンの接続テスト（ワークスペース一覧の取得で有効性を確認・読み取りのみ）。
export function HanamiiTestButton({ token, saved }: { token: string; saved: string | null }) {
  return <ConnectionTestButton emptyText={token.trim() ? null : 'トークンが空です'} tested={testedKey(token)} saved={saved}
    run={async () => {
      const r = await window.electronAPI.hanamii.testConnection(token.trim())
      return r.ok ? { state: 'ok', text: '接続OK' } : { state: 'ng', text: r.message ?? '接続に失敗しました' }
    }} />
}

// Vercel トークンの接続テスト（読み取りのみ）。teamId は任意。
// **2段階**で見る: (1)トークンが有効か（/v2/user）(2)公開する範囲が見えているか（デプロイ一覧）。
// (2)が通らないときは緑の ✅ にしない（2026-08-22 Ryosuke 指摘。範囲の無いトークンでも
// (1)は 200 を返すため、「接続OK」と出したのに公開で落ちる形になっていた）。
export function VercelTestButton({ token, teamId, saved }: { token: string; teamId: string; saved: string | null }) {
  return <ConnectionTestButton emptyText={token.trim() ? null : 'トークンが空です'} tested={testedKey(token, teamId)} saved={saved}
    run={async () => {
      const r = await window.electronAPI.vercel.testConnection(token.trim(), teamId.trim() || undefined)
      if (!r.ok) return { state: 'ng', text: r.message ?? '接続に失敗しました' }
      return r.warn ? { state: 'warn', text: r.message ?? '' } : { state: 'ok', text: `${r.message || '接続OK'}` }
    }} />
}

// さくらのクラウドの接続テスト（AppRun 参照・コンテナレジストリ・請求・オブジェクトストレージの4点を GET で確かめる）。
// 入力中の値を、押した瞬間に main へ引数で渡す（main には保存しない・掟4 方式B）。
export function CloudTestButton({ token, secret, saved }: { token: string; secret: string; saved: string | null }) {
  return <ConnectionTestButton emptyText={token.trim() && secret.trim() ? null : CLOUD_EMPTY_KEY_TEXT}
    tested={testedKey(token, secret)} saved={saved} checklistNote={CLOUD_CHECK_NOTE}
    run={async () => {
      const r = await window.electronAPI.cloud.testConnection({ token: token.trim(), secret: secret.trim() })
      const items = r.checks ? cloudCheckItems(r.checks) : undefined
      return r.ok
        ? { state: 'ok', text: okSummary(items), items }
        : { state: 'ng', text: r.message ?? '', fallback: ngSummary(items), items }
    }} />
}

// Tavily のキーの接続テスト（利用状況の読み取り。検索は呼ばない）。
export function TavilyTestButton({ apiKey, saved }: { apiKey: string; saved: string | null }) {
  return <ConnectionTestButton emptyText={apiKey.trim() ? null : 'キーが空です'} tested={testedKey(apiKey)} saved={saved}
    run={async () => {
      const r = await window.electronAPI.web.testTavily(apiKey.trim())
      return r.ok ? { state: 'ok', text: `${r.message || '接続OK'}` } : { state: 'ng', text: r.message ?? '接続に失敗しました' }
    }} />
}

/** Brave のボタンの下に、押す前から出す断り。 */
export const BRAVE_TEST_NOTE = '検索を1回使います（Brave のクレジットから引かれます）。'

// Brave Search のキーの接続テスト。キーだけを確かめる口が無いので、検索を1回行う。
export function BraveTestButton({ apiKey, saved }: { apiKey: string; saved: string | null }) {
  return (
    <div className="space-y-1">
      <ConnectionTestButton emptyText={apiKey.trim() ? null : 'キーが空です'} tested={testedKey(apiKey)} saved={saved}
        run={async () => {
          const r = await window.electronAPI.web.testBrave(apiKey.trim())
          return r.ok ? { state: 'ok', text: `${r.message || '接続OK'}` } : { state: 'ng', text: r.message ?? '接続に失敗しました' }
        }} />
      <p className="text-[11px] text-ink-muted">{BRAVE_TEST_NOTE}</p>
    </div>
  )
}

// コンテナレジストリの接続テスト（保存済みの値で GET だけ）。値は保存済みなので、テストにかけた値と保存済みの値は同じ。
export function RegistryTestButton({ name, user, password }: { name: string; user: string; password: string }) {
  const key = testedKey(name, user, password)
  return <ConnectionTestButton emptyText={null} tested={key} saved={key}
    run={async () => {
      const r = await window.electronAPI.registry.testLogin(name, user, password)
      if (!r.ok) return { state: 'ng', text: r.message }
      return r.warn ? { state: 'warn', text: r.message } : { state: 'ok', text: `${r.message}` }
    }} />
}
