// dedicatedRegistryFacts.ts — 専有型の削除が言う「残るコンテナレジストリ」の事実を、state.json から読む。**読むだけ**（外へ要求を出さない・何も書かない）。
//
// 確認（apprunDedicated:registryFacts）と結果（apprunDedicated:teardown）が、**同じこの1つの読み口**を通る（2つの読み手が食い違わない）。
// env.json が無くても読める（state.json の meta だけを見る）。読めないものは分からない側に倒す（投げない）:
//   ・ファイルが無い・壊れている・名前が無い → name: null（文は何も言わない）
//   ・借りたか作ったかの印（meta.registryAdopted）は registryOriginOf の1つで読む（分からなければ 'unknown'）
//   ・ほかのプロジェクトの利用は otherProjectsUsingRegistry。親フォルダの一覧を読めなければ users: null（「いない」とは言わない）
//   ・sharedApps … このプロジェクトの共用型のアプリ（resources の apprun-app）が記録にあるか
import * as fs from 'fs'
import { CLOUD_STATE_FILE, cloudFilePath } from './specStore'
import { otherProjectsUsingRegistry } from './registryUsers'
import { registryOriginOf } from '../../shared/cloudCost'
import { NO_REGISTRY_FACTS, type DedicatedRegistryFacts } from '../../shared/dedicatedRegistryNote'

export function readDedicatedRegistryFactsFs(projectDir: unknown): DedicatedRegistryFacts {
  if (typeof projectDir !== 'string' || !projectDir) return { ...NO_REGISTRY_FACTS }
  let st: { meta?: { registryName?: unknown; registryAdopted?: unknown }; resources?: unknown } | null
  try { st = JSON.parse(fs.readFileSync(cloudFilePath(projectDir, CLOUD_STATE_FILE), 'utf-8')) } catch { return { ...NO_REGISTRY_FACTS } }
  const name = st?.meta?.registryName
  if (typeof name !== 'string' || name === '') return { ...NO_REGISTRY_FACTS }
  const sharedApps = Array.isArray(st?.resources) && st!.resources.some(r => (r as { kind?: unknown } | null)?.kind === 'apprun-app')
  let users: string[] | null
  try { users = otherProjectsUsingRegistry(projectDir, name) } catch { users = null }
  return { name, origin: registryOriginOf(st?.meta?.registryAdopted), users, sharedApps }
}
