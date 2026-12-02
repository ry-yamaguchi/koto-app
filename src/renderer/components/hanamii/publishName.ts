// publishName.ts — HANAMII の【公開】の「公開名」の決め方と、記録（.sakuraide.json）へ書く name の決め方。
//
// 公開名は HANAMII のプロジェクトを**作るときだけ**効く。公開し直し（既存の projectId への redeploy）では、
// HANAMII 側の名前は変わらない。なのに画面が「開き直すと空の欄」からフォルダ名を作って記録の name へ書くと、
// 記録の名前が HANAMII に無い名前に書き換わる（📡 の破棄の確認が、HANAMII に無い名前で言う・P-154）。
//
// 決まり:
//   ・記録に projectId があるとき（公開し直し）: 欄は記録の name を出し、編集できない。記録に name が無ければ空のまま。
//   ・記録に projectId が無いとき（最初の公開・破棄のあとの作り直し）: 編集できる。空ならフォルダ名を使う。
//   ・記録の name を書くのは、**新しい projectId を作った回だけ**。公開し直し・失敗の回は、記録の name に触らない。
//   ・「新しい projectId か」は、公開を頼む前に**ディスクの記録**から読んだ projectId と比べて決める（画面の写しは古いことがある・掟10）。

// HANAMII のプロジェクト名は英数字とハイフンのみ。プロジェクト名を安全な形に整える。
export function safeName(s: string): string {
  return s.replace(/[^A-Za-z0-9-]/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'app'
}

/** 公開前にディスクの記録から読む、HANAMII の projectId と name（読めなければ両方 null）。 */
export async function readRecordedHanamii(projectDir: string): Promise<{ projectId: string | null; name: string | null }> {
  try {
    const m = JSON.parse(await window.electronAPI.fs.readFile(`${projectDir}/.sakuraide.json`))
    const h = m?.publish?.hanamii
    return {
      projectId: typeof h?.projectId === 'string' && h.projectId ? h.projectId : null,
      name: typeof h?.name === 'string' && h.name ? h.name : null,
    }
  } catch {
    return { projectId: null, name: null }
  }
}

/** 公開名の欄に出す値と、編集できるか。公開し直しでは記録の name を出して固定する（無ければ空のまま・名前を作らない）。 */
export function nameFieldOf(a: { projectId: string | null; recordedName: string | null; typed: string }): { value: string; editable: boolean } {
  if (a.projectId) return { value: a.recordedName ?? '', editable: false }
  return { value: a.typed, editable: true }
}

/**
 * main へ渡す公開名。公開し直しでは HANAMII 側の名前は変わらないので、記録の name（無ければ欄・フォルダ名）を渡す。
 * 最初の公開では、入力（衝突の代替名を含む）があればそれを、無ければフォルダ名を使う。
 */
export function sendNameOf(a: { projectId: string | null; recordedName: string | null; typed: string; override?: string; projName: string }): string {
  if (a.projectId && a.recordedName) return safeName(a.recordedName)
  return safeName((a.override ?? a.typed).trim() || a.projName)
}

/** この公開で新しい projectId が作られたか（公開前にディスクから読んだ projectId、無ければ画面の写しと比べる）。 */
export function createdNewProject(a: { resultProjectId: string | null | undefined; diskProjectId: string | null; stateProjectId: string | null }): boolean {
  if (!a.resultProjectId) return false
  return a.resultProjectId !== (a.diskProjectId ?? a.stateProjectId)
}

/** 公開のあとに記録へ渡す publish.hanamii の差分。name は新しい projectId を作った回だけ入れる（差分なので、入れなければ記録のまま）。 */
export function publishRecordPatch<T extends Record<string, unknown>>(rest: T, a: { created: boolean; name: string }): T & { name?: string } {
  return a.created ? { ...rest, name: a.name } : rest
}
