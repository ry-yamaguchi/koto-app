// cloud:scaffoldEnv の本体（「公開の設定を作成」）。ipc/cloud.ts は登録の1行だけ持つ。
// 既にある env.json は壊さず、壊れていれば同意済みの保存場所の記録だけ引き継いで作り直す（P-159）。
import fs from 'node:fs'
import path from 'node:path'
import { validateSpec, defaultSpec, type EnvSpec } from './spec'
import { CLOUD_ENV_FILE, cloudFilePath, loadCloudSpec } from './specStore'
import { keepStorageFromDisk } from '../../shared/objectStorage'
import { failureText } from '../../shared/failureText'

export function scaffoldEnv(projectDir: string, name: string): { ok: true; spec: EnvSpec } | { ok: false; errors: string[] } {
  try {
    if (typeof name !== 'string') return { ok: false, errors: ['名前が不正です'] }
    const hasDockerfile =
      path.isAbsolute(projectDir) && fs.existsSync(path.join(projectDir, 'Dockerfile'))
    // **既にある env.json は壊さない（P-159）。** 「💾 データの保存」（storage:prepare）は、公開の設定が無くても
    // 同意済みの保存場所つきの env.json を作る。そのあと案内どおり「公開の設定を作成」を押すと、既定で
    // 丸ごと上書きして同意済みの記録が消えた（バケットは残って月額が続き、公開しても鍵が渡らない）。
    // 読めるものがあるなら、それを読み直して返す。**同意済みの保存場所の記録はディスクの値を正とする。**
    let disk: EnvSpec | null = null
    let diskBroken: unknown = null
    try { disk = loadCloudSpec(projectDir) } catch {
      // 壊れた env.json は作り直す（今までどおり）。ただし同意済みの保存場所の記録だけは、読める範囲で拾って残す。
      try { diskBroken = JSON.parse(fs.readFileSync(cloudFilePath(projectDir, CLOUD_ENV_FILE), 'utf-8')) } catch { diskBroken = null }
    }
    if (disk) return { ok: true, spec: disk }
    const spec = defaultSpec({ name, hasDockerfile })
    // 念のため自前の既定スペックも検証してから保存する。
    const result = validateSpec(spec)
    if (!result.ok) return { ok: false, errors: result.errors }
    if (diskBroken && typeof diskBroken === 'object') {
      // 拾えるのは配列のときだけ。手で壊した形（objectStorage が配列でない等）で例外にして、作り直せなくしない。
      try {
        const kept = validateSpec(keepStorageFromDisk(result.spec, diskBroken as any))
        if (kept.ok) result.spec = kept.spec // 拾った記録が検証に通らないときは、既定のまま（壊れた記録を書かない）
      } catch { /* 拾えなければ既定のまま作り直す（今までどおり） */ }
    }
    const file = cloudFilePath(projectDir, CLOUD_ENV_FILE)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(result.spec, null, 2) + '\n', 'utf-8')
    return { ok: true, spec: result.spec }
  } catch (e: any) {
    return { ok: false, errors: [failureText(e)] }
  }
}
