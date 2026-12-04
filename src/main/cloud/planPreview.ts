import * as fs from 'fs'
import { validateSpec, type EnvSpec } from './spec'
import { computePlan, type Plan } from './planner'
import { resolvePushRegistry, type EnvState } from './state'
import { hasRegistryCredentials, loadRegistryCredentials } from './registry-auth'
import { CLOUD_ENV_FILE, cloudFilePath, loadCloudState } from './specStore'
import { failureText } from '../../shared/failureText'

/**
 * 公開の確認に出す「使うコンテナレジストリ」の名前（D-3・2026-12-03）。
 * 公開の本番（imagePublish.ts）と同じ門（hasRegistryCredentials() && loadRegistryCredentials()）を通り、
 * 同じ resolvePushRegistry で決める。**名前だけ**を返し、接続情報の user・password は返さない。
 * 使えない（接続情報が揃っていない・食い違い）ときは null ＝ planner が今までの決め方
 * （記録があれば使用・無ければ用意）に倒す。
 */
export function pushRegistryNameFor(state: EnvState): string | null {
  if (!hasRegistryCredentials()) return null
  const creds = loadRegistryCredentials()
  if (!creds) return null
  const r = resolvePushRegistry(state.meta?.registryName, creds.name)
  return 'use' in r ? r.use : null
}

/**
 * 差分プラン算出（ドライラン・API呼び出し無し）。cloud:plan の本体。
 * env.json と state.json を読んで computePlan する。無ければ空stateとして全create扱い。
 */
export function previewPlan(projectDir: string): { ok: true; plan: Plan } | { ok: false; errors: string[] } {
  try {
    const envFile = cloudFilePath(projectDir, CLOUD_ENV_FILE)
    if (!fs.existsSync(envFile)) {
      return { ok: false, errors: ['env.json がありません（先に環境スペックを作成してください）'] }
    }
    const specResult = validateSpec(JSON.parse(fs.readFileSync(envFile, 'utf-8')))
    if (!specResult.ok) return { ok: false, errors: specResult.errors }
    const spec: EnvSpec = specResult.spec

    // 記録（meta も含む）は loadCloudState で読む。
    const state = loadCloudState(projectDir, spec)

    const plan = computePlan(spec, state, { pushRegistry: pushRegistryNameFor(state) })
    return { ok: true, plan }
  } catch (e: any) {
    return { ok: false, errors: [failureText(e, { readOnly: true })] }
  }
}
