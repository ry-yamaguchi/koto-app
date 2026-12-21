import React from 'react'
import ErrorBand from './ErrorBand'
import {
  SERVER_EDIT_DIR,
  ORIGIN_UNKNOWN_LABEL,
  REVEAL_BUTTON_LABEL,
  LIST_ORIGIN_UNKNOWN_NOTE,
  type FetchedFile,
} from '../../shared/serverEdit'

interface Props {
  files: FetchedFile[]
  fetchedError: string
  onRefresh: () => void
  onUpload: (f: FetchedFile) => void
  onReveal: (localPath: string) => void
}

// 「サーバーへアップロード」の節（取得済みファイル一覧）。取得元の分かる行だけ［アップロード］を出す。
// 取得元不明の行は、手元の場所を Finder で開くボタンだけを出す（送り先を決められないため）。
export default function ServerEditUploadSection({ files, fetchedError, onRefresh, onUpload, onReveal }: Props) {
  const hasUnknown = files.some(f => !f.remotePath)
  return (
    <div className="rounded-xl border border-line bg-surface p-3 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-ink">サーバーへアップロード</p>
        <button
          onClick={onRefresh}
          className="flex-none text-xs text-ink-secondary border border-line rounded-md px-2 py-1 hover:border-sakura"
        >↻ 更新</button>
      </div>
      <p className="text-[11px] text-ink-muted leading-relaxed">
        取得したファイル（{SERVER_EDIT_DIR}/ 配下）を、取得した場所へ戻します。
      </p>
      {fetchedError ? (
        <ErrorBand text={fetchedError} />
      ) : files.length === 0 ? (
        <p className="text-sm text-ink-muted py-2">取得済みのファイルはありません。「取得して編集」で取得してください。</p>
      ) : (
        <>
          <ul className="divide-y divide-line max-h-44 overflow-y-auto">
            {files.map(f => (
              <li key={f.rel} className="flex items-center gap-2 py-1.5">
                <span className="flex-none">📝</span>
                {f.remotePath ? (
                  <>
                    <span className="flex-1 text-sm text-ink truncate font-mono" title={f.rel}>~/{f.rel}</span>
                    <button
                      onClick={() => onUpload(f)}
                      className="flex-none text-xs font-medium text-sakura hover:underline"
                    >アップロード</button>
                  </>
                ) : (
                  <>
                    <span className="flex-1 text-sm text-ink truncate font-mono" title={f.rel}>{SERVER_EDIT_DIR}/{f.rel}</span>
                    <span className="flex-none text-xs text-ink-muted">{ORIGIN_UNKNOWN_LABEL}</span>
                    <button
                      onClick={() => onReveal(f.localPath)}
                      className="flex-none text-xs font-medium text-sakura hover:underline"
                    >{REVEAL_BUTTON_LABEL}</button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {hasUnknown && <p className="text-[11px] text-ink-muted leading-relaxed">{LIST_ORIGIN_UNKNOWN_NOTE}</p>}
        </>
      )}
    </div>
  )
}
