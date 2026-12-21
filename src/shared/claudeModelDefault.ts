// claudeModelDefault.ts — Claude の組み込みの既定のモデル（設定にもプロジェクトにもモデルが無いときに使う）。
// renderer（claudeMode.ts）と main（claude/agent.ts）はここから取る。値は 2026-12-07 の作者の決定（Opus 5.5）。
export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5'
