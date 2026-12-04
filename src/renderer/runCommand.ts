// 【試す】でターミナルへ打つコマンドの組み立て（純粋）。パスは quotePathForShell の1か所で囲む。
// 使えない文字（制御文字など）が入っていれば null（実行しない）。
import { quotePathForShell } from '../shared/shellQuote'
import { PUBLISH_DIR } from '../shared/publishRoot'
import type { RunPlan } from './runPlan'

export function buildRunCommand(plan: RunPlan, root: string): string | null {
  const q = quotePathForShell(root)
  if (q === null) return null
  const cd = `cd ${q}`
  switch (plan.kind) {
    case 'node-server':
      return plan.needsInstall ? `${cd} && npm install && node server.js` : `${cd} && node server.js`
    case 'python': {
      const e = quotePathForShell(plan.entry)
      return e === null ? null : `${cd} && python3 ${e}`
    }
    case 'npm-start':
      return plan.needsInstall ? `${cd} && npm install && npm start` : `${cd} && npm start`
    case 'php': {
      if (plan.docroot !== 'publish') return `${cd} && php -S 127.0.0.1:8000`
      const d = quotePathForShell(PUBLISH_DIR)
      return d === null ? null : `${cd} && php -S 127.0.0.1:8000 -t ${d}`
    }
    default:
      return null
  }
}
