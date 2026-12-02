import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// 「🛠 レジストリを自動作成」のボタンは、【公開】→ さくらのAppRun の「共用型」タブにだけある（AppRunPrereqChecklist）。
// イメージを送る所（imagePublish.ts）は共用型と専有型の両方が通るので、断りの文はタブの名前まで言う（2026-12-02。専有型の画面に、無いボタンを押す案内が出ていた）。
const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', p), 'utf-8')

describe('レジストリの認証情報が未登録のときの案内は、どちらのタブからでも辿れる', () => {
  it('★★ imagePublish.ts の断りは、2か所とも「共用型」タブを名乗る', () => {
    const src = read('src/main/cloud/imagePublish.ts')
    expect(src.split('レジストリの認証情報が未登録です。「共用型」タブの「🛠 レジストリを自動作成」を押してください。').length - 1).toBe(2)
    expect(src).not.toContain('未登録です。「🛠 レジストリを自動作成」')
  })

  it('★ ボタンの名前と、タブの名前が、画面の実物と同じ', () => {
    expect(read('src/renderer/components/AppRunPrereqChecklist.tsx')).toContain("'🛠 レジストリを自動作成'")
    expect(read('src/renderer/components/PublishModal.tsx') + read('src/renderer/components/AppRunPanel.tsx') + read('src/renderer/components/AppRunDedicatedPanel.tsx')).toMatch(/共用型/)
    expect(read('src/renderer/components/AppRunDedicatedPanel.tsx')).not.toContain("'🛠 レジストリを自動作成'")
  })
})
