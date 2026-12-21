// CreationAiField.tsx — 新規作成の「このあとチャットで作業するAI」の欄（使う AI のボタンとモデルの選び）。
// NewProjectModal から切り出した節（振る舞いは変えない）。状態は useCreationAi が持つ。

import { DEFAULT_MODEL } from '../usage'
import ModelSelect from './ModelSelect'
import type { CreationAiFieldProps } from '../hooks/useCreationAi'

export default function CreationAiField(field: CreationAiFieldProps & { busy: boolean }) {
  const { apiKey, claudeKey, brain, busy } = field
  return (
    <div>
      <label className="text-xs font-semibold text-ink-secondary">このあとチャットで作業するAI</label>
      {apiKey && claudeKey ? (
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <button
            onClick={() => field.chooseBrain('sakura')}
            disabled={busy}
            className={`px-3 py-2 rounded-lg text-xs font-medium border text-left transition-colors disabled:opacity-50 ${
              brain === 'sakura'
                ? 'sakura-gradient text-white border-transparent'
                : 'bg-surface text-ink-secondary border-line hover:text-ink hover:border-sakura'
            }`}
          >
            さくらのAI Engine
          </button>
          <button
            onClick={() => field.chooseBrain('claude')}
            disabled={busy}
            className={`px-3 py-2 rounded-lg text-xs font-medium border text-left transition-colors disabled:opacity-50 ${
              brain === 'claude'
                ? 'sakura-gradient text-white border-transparent'
                : 'bg-surface text-ink-secondary border-line hover:text-ink hover:border-sakura'
            }`}
          >
            Claude
          </button>
        </div>
      ) : (
        <p className="mt-1.5 text-xs text-ink-secondary">
          {brain === 'claude' ? 'Claude' : 'さくらのAI Engine'}
        </p>
      )}
      <div className="mt-1.5 flex items-center gap-1.5">
        <span className="text-[11px] text-ink-muted">モデル:</span>
        <ModelSelect
          models={field.models}
          value={field.value}
          onChange={field.onChange}
          defaultId={brain === 'claude' ? undefined : DEFAULT_MODEL}
        />
      </div>
    </div>
  )
}
