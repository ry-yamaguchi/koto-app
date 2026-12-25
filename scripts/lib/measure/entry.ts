// entry.ts — 測りの台本が使う src の実物を、1つにまとめて再公開する束ねの入口（bodies.mjs が esbuild で束ねる）。
// Koto の送る形を手で写さないために、ここから実物の関数だけを引く。
export { runSakuraStream, runSakuraChat, safeMaxTokens, isContextLimitError } from '../../../src/main/sakura/engine'
export { runGreeting, GREETING_KICKOFF, GREETING_MAX_TOKENS } from '../../../src/renderer/greeting'
export { compactRefusal, compactMessagesOf, compactCall } from '../../../src/shared/chatCompact'
export { runEngineTurn } from '../../../src/shared/chatTurn'
export { executeToolCore } from '../../../src/shared/toolExecCore'
export { planManualCompact, acceptSummary, markOf, SUMMARY_HEADING } from '../../../src/shared/historyCompact'
export { NON_STREAM_TIMEOUT_MS } from '../../../src/shared/chatTimeouts'
export { buildProjectContext, IDE_CONTEXT, ragStatusContext } from '../../../src/renderer/aiContext'
export { nowContext } from '../../../src/shared/chatTime'
export { pickContent } from '../../../src/shared/chatContent'
export { isOutputLimit } from '../../../src/shared/outputLimit'
export { estimateTokens, modelLabel } from '../../../src/shared/modelInfo'
export { PRICING } from '../../../src/shared/usageBudget'
export { shouldSendTools } from '../../../src/shared/modelLearning'

import {
  formatChatError, condenseReasoning, hasTextToolMarkup, stripToolMarkup, unexecutedToolWarning,
  claimsFileChange, unexecutedChangeWarning, stripRepeatedGuidance, isToolArgsComplete, isToolUnsupportedError,
  toolStatusLabel, WRITING_TOOLS, toolsFor, searchStatusContext,
} from '../../../src/shared/aiToolsCore'
import { modelLabel, pickBestModel, isImageUnsupportedError } from '../../../src/shared/modelInfo'
import { extractUrls, wantsWebSearch } from '../../../src/shared/webContextCore'
import { planSend, planCompact, compactPrompt, acceptSummary, compactSource } from '../../../src/shared/historyCompact'

/** main/chat/turnRunner.ts の h と同じ並び。 */
export const helpers = {
  formatChatError, condenseReasoning, hasTextToolMarkup, stripToolMarkup, unexecutedToolWarning,
  claimsFileChange, unexecutedChangeWarning, stripRepeatedGuidance, isToolArgsComplete, isToolUnsupportedError,
  isImageUnsupportedError, toolStatusLabel, modelLabel, pickBestModel, writingTools: WRITING_TOOLS,
  extractUrls, wantsWebSearch, toolsFor, planSend, planCompact, compactPrompt, acceptSummary, compactSource,
  searchStatusContext,
}
