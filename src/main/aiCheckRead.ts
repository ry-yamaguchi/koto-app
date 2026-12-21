// aiCheckRead.ts — 「AI の確認」が、公開されるファイルの中身を読む口。
// プロジェクトの中だけを読む（リンクで外を指していても読まない）。大きさ → 先頭の NUL → 全体の順に見る（Koto の点検と同じ関数）。
import { readScanFileInsideDirFs, type ScanFileRead } from './readInsideDirFs'
import { AI_CHECK_READ_LIMIT_BYTES } from '../shared/aiCheckLimits'
import { PUBLISH_SCAN_SNIFF_BYTES } from '../shared/publishScanLimits'

export function readForAiCheckFs(root: string, rel: string): ScanFileRead {
  return readScanFileInsideDirFs(root, rel, AI_CHECK_READ_LIMIT_BYTES, PUBLISH_SCAN_SNIFF_BYTES)
}
