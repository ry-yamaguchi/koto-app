import React, { useState } from 'react'
import { splitFailureDetail, FAILURE_DETAIL_LABEL } from '../../shared/failureDetail'
import { stripMarks } from '../../shared/markText'

// 失敗の文と、文のあとの小さな「詳細を表示」ボタン（押すと「詳細: <原文>」の行が開く。2026-12-01 作者決定）を描く（分け方は shared/failureDetail.ts の1か所）。
// 親の要素（<p>・<span>・赤い帯）の中にそのまま置ける断片を返す。文の側は親の見た目（色・改行の扱い）を引き継ぐ。
// 詳細の行は select-text で、文と一緒に選んでコピーできる。

export const FAILURE_DETAIL_CLASS = 'block mt-0.5 text-[10px] leading-snug opacity-80 break-all select-text'

/** 📡 の「おしらせ」の中の詳細の行（13px）。FAILURE_DETAIL_CLASS の文字の大きさだけを替えたもの。 */
export const FAILURE_DETAIL_CLASS_LARGE = 'block indent-0 mt-0.5 text-[13px] leading-snug opacity-80 break-all select-text'

export default function FailureLines({ text, detailClassName, renderText, children }: {
  text: string
  /** 詳細の行の見た目を置き場所に合わせて変えるとき（省略時は小さく薄い1行） */
  detailClassName?: string
  /** 文の側の描き方（太字の記法を解くときなど）。省略時は文字のまま */
  renderText?: (main: string) => React.ReactNode
  /** 文のあと・「詳細を表示」の前に続ける操作（例: 認証情報を開く） */
  children?: React.ReactNode
}) {
  // 文の側は頭の印（⚠️ ✅ など）を外してから描く（詳細の行＝原文には触らない）。renderText に渡す文も外したもの。
  const { text: rawMain, detail } = splitFailureDetail(text)
  const main = stripMarks(rawMain)
  // 開いた状態は持ち越さない（text が変わったら閉じた状態へ戻す）
  const [open, setOpen] = useState(false)
  const [seenText, setSeenText] = useState(text)
  if (seenText !== text) {
    setSeenText(text)
    setOpen(false)
  }
  const body = renderText ? renderText(main) : main
  if (!detail) return <>{body}{children}</>
  return (
    <>
      {body}
      {children}
      <button
        type="button"
        data-failure-detail-toggle
        aria-expanded={open}
        onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
        className="ml-1 font-normal underline underline-offset-2 opacity-80 hover:opacity-100"
      >{open ? '詳細を隠す' : '詳細を表示'}</button>
      {/* 外側の span に display の class を付けない（hidden 属性を効かせる）。原文は閉じていても DOM に残す */}
      <span hidden={!open} data-failure-detail><span className={detailClassName ?? FAILURE_DETAIL_CLASS}>{FAILURE_DETAIL_LABEL}{detail}</span></span>
    </>
  )
}
