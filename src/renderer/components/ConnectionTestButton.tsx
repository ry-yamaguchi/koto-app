import React, { useState } from 'react'
import { cleanRemoteError } from '../remoteError'
import ErrorBand from './ErrorBand'
import CopyButton from './CopyButton'
import ConnectionChecklist, { type ConnectionCheckItem } from './ConnectionChecklist'

// 認証情報の窓の「🔌 接続テスト」の共通の部品。ボタンと結果の描き方（✅ 緑／⚠️ 黄／❌ 赤・コピーつき）は、ここの1か所だけが持つ（掟10）。
// 各ボタン（CredentialsTestButtons.tsx の KeyTestButton など）は、押したときに動かす関数・空欄のときの文・
// テストにかけた値・保存済みの値だけを渡す薄い口。失敗（❌）と注意（⚠️）の文は、どれも ErrorBand（select-text＋📋 コピー）で描く。

export const UNSAVED_TEST_NOTE = '「保存」を押すと使えます。'

/** 接続テストが通ったとき、結果の隣に出す一言。**テストにかけた値**が保存されている値と違うときだけ。
 *  窓全体の未保存ではなく、そのカード（項目）の値で決める。保存すると保存済みの値が更新され、消える。 */
export function UnsavedTestNote({ tested, saved }: { tested: string | null; saved: string | null }) {
  if (tested === null || tested === saved) return null
  return <span className="text-[11px] text-brand-yellow select-text">{UNSAVED_TEST_NOTE}</span>
}

/** 押したときに動かす関数の返り値。ok の text は ✅ つきの完成した文。warn・ng の text は ✅ ⚠️ ❌ の無い文（部品が付ける）。 */
export type TestOutcome = {
  state: 'ok' | 'warn' | 'ng'
  text: string
  /** さくらのクラウド: 内訳（ConnectionChecklist で出す） */
  items?: ConnectionCheckItem[]
  /** ng で text が空のとき（内訳だけの失敗）に、黄色で出す要約（⚠️ つきの完成した文） */
  fallback?: string
}

export default function ConnectionTestButton({ run, emptyText, tested, saved, checklistNote }: {
  /** 押したときに動かす（入力の trim・IPC の呼び出しは呼ぶ側）。投げたら cleanRemoteError で文にする */
  run: () => Promise<TestOutcome>
  /** 入力が空のときの文（空でなければ null）。空のとき run は呼ばない */
  emptyText: string | null
  /** いまの入力の testedKey。押した瞬間の値を覚え、保存済みの値と比べる */
  tested: string
  saved: string | null
  /** 内訳を出す欄（さくらのクラウド）の断り。渡すと内訳の枠つきの並びで描く */
  checklistNote?: string
}) {
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<TestOutcome | null>(null)
  // テストにかけた値（メモリの中だけ）。保存済みの値と比べて一言を出すかを決める。
  const [testedValue, setTestedValue] = useState<string | null>(null)
  const press = async () => {
    if (emptyText) { setResult({ state: 'ng', text: emptyText }); return }
    setTesting(true); setResult(null); setTestedValue(tested)
    try {
      setResult(await run())
    } catch (e: any) {
      setResult({ state: 'ng', text: cleanRemoteError(e) })
    }
    setTesting(false)
  }
  const shown = testing ? null : result
  const row = (
    <div className="flex items-center gap-2">
      <button onClick={press} disabled={testing}
        className="flex-none whitespace-nowrap text-[11px] text-sakura border border-sakura/50 rounded-md px-2 py-1 hover:bg-overlay disabled:opacity-50">
        {testing ? '接続中…' : '🔌 接続テスト'}
      </button>
      {shown?.state === 'ok' && <span className="text-[11px] text-brand-green select-text">{shown.text}</span>}
      {shown?.state === 'ok' && <CopyButton text={shown.text} className="flex-none text-[11px] text-sakura hover:underline" />}
      {shown?.state === 'ok' && <UnsavedTestNote tested={testedValue} saved={saved} />}
      {shown?.state === 'warn' && <ErrorBand tone="warn" text={shown.text} />}
      {shown?.state === 'ng' && (shown.text || !shown.fallback) && <ErrorBand tone="text" text={shown.text} />}
      {shown?.state === 'ng' && !shown.text && shown.fallback && <span className="text-[11px] text-brand-yellow select-text">{shown.fallback}</span>}
    </div>
  )
  if (checklistNote === undefined) return row
  return (
    <div className="space-y-1.5">
      {row}
      {shown?.items && <ConnectionChecklist items={shown.items} note={checklistNote} />}
    </div>
  )
}
