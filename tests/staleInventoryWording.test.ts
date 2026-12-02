import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { DEDICATED_NOTHING_TO_DELETE_MESSAGE } from '../src/renderer/teardown/targets/dedicated'
import { storageMarkRemovalNote, storageMarkRemovableNote, storageLeftoverBlockText } from '../src/shared/teardownSupport'

// 「💰 費用と上限」へ移した節を、「📡 の『さくら側にあるものと…』で『調べる』」と指す古い言い方が戻らないこと（直す前の言い方を禁じる）。
const read = (f: string) => fs.readFileSync(path.join(__dirname, '..', f), 'utf-8')
const STALE = ['📡 の「さくら側にあるもの', '📡 の『さくら側にあるもの', '📡 の「調べる」', '📡 の『調べる』', '📡 公開したもの一覧の「調べる」']

describe('古い言い方（📡 の「さくら側にあるもの…」の「調べる」）が戻らない', () => {
  const texts: Array<[string, string]> = [
    ['DEDICATED_NOTHING_TO_DELETE_MESSAGE', DEDICATED_NOTHING_TO_DELETE_MESSAGE],
    ['storageMarkRemovalNote', storageMarkRemovalNote(['b'])],
    ['storageMarkRemovableNote', storageMarkRemovableNote(['b'])],
    ['storageLeftoverBlockText（記録を外す回）', storageLeftoverBlockText(['b'], ['b'], true)],
    ['README.md', read('README.md')],
    ['docs/usage-guide.html', read('docs/usage-guide.html')],
    ['targets/dedicated.ts', read('src/renderer/teardown/targets/dedicated.ts')],
    ['shared/teardownSupport.ts', read('src/shared/teardownSupport.ts')],
  ]
  it.each(texts)('%s は、古い言い方を含まない', (_n, text) => {
    for (const old of STALE) expect(text).not.toContain(old)
  })
  it('新しい言い方（💰 費用と上限 の「調べる」）は、実物の文が言う', () => {
    expect(DEDICATED_NOTHING_TO_DELETE_MESSAGE).toContain('「💰 費用と上限」の「↻ 調べる」')
    expect(storageMarkRemovalNote(['b'])).toContain('「💰 費用と上限」の「↻ 調べる」')
  })
})
