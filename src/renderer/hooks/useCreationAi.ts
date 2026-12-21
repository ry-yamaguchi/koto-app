// useCreationAi.ts — 新規作成の「このあとチャットで作業するAI」（使う AI＋モデルの欄）の状態。
// NewProjectModal から切り出した節。欄に出す値と作成で使う値は、どちらも projectAi.ts の creationAiNow が決める。
// 欄を変えたときだけ picked が入る（localStorage には書かない）。使う AI だけ、次回の初期値として覚える。

import { useState, useEffect, useRef, useSyncExternalStore } from 'react'
import { useModels } from './useModels'
import { useClaudeModels } from './useClaudeModels'
import { getAnthropicToken } from '../components/CredentialsModal'
import { isClaudeModeEnabled } from '../claudeMode'
import { defaultCreationBrain, type CreationBrain } from '../newProjectAgent'
import { creationAiNow } from '../projectAi'
import { subscribeAiChoice, getAiChoiceVersion } from '../aiChoiceSignal'

const NEWPROJECT_AGENT_KEY = 'sakura_newproject_agent'

export type CreationAiFieldProps = {
  apiKey: string
  claudeKey: string
  brain: CreationBrain
  chooseBrain: (b: CreationBrain) => void
  models: { id: string; label: string }[]
  value: string
  onChange: (id: string) => void
}

export function useCreationAi(apiKey: string): {
  claudeKey: string
  brain: CreationBrain | null
  pickedClaude: string | null
  pickedSakura: string | null
  /** brain が null のときは null（欄を出さない） */
  field: CreationAiFieldProps | null
} {
  const [claudeKey, setClaudeKey] = useState('')
  const sakuraModels = useModels(apiKey)
  const claudeModels = useClaudeModels(claudeKey)
  // 設定の既定が変わったら描き直す（useProjectAiChoice.ts と同じ形）
  useSyncExternalStore(subscribeAiChoice, getAiChoiceVersion, getAiChoiceVersion)

  // brain: 両方/片方のキーの有無から初期値を決める（defaultCreationBrain）。Claudeキーの取得は非同期
  // なので、まずさくらキーだけで暫定判定し（同期・ちらつき防止）、取得後に一度だけ確定させる。
  const [brain, setBrain] = useState<CreationBrain | null>(() =>
    defaultCreationBrain({
      hasSakuraKey: !!apiKey,
      hasClaudeKey: false,
      claudeModeOn: isClaudeModeEnabled(),
      saved: localStorage.getItem(NEWPROJECT_AGENT_KEY),
    })
  )
  const brainInitRef = useRef(false)
  const [pickedClaude, setPickedClaude] = useState<string | null>(null)
  const [pickedSakura, setPickedSakura] = useState<string | null>(null)

  // Claudeキーを読み込み、担当AIの初期値を確定させる（初回のみ。以降はユーザーの選択を尊重する）。
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const key = await getAnthropicToken()
      if (cancelled) return
      setClaudeKey(key ?? '')
      if (!brainInitRef.current) {
        brainInitRef.current = true
        setBrain(defaultCreationBrain({
          hasSakuraKey: !!apiKey,
          hasClaudeKey: !!key,
          claudeModeOn: isClaudeModeEnabled(),
          saved: localStorage.getItem(NEWPROJECT_AGENT_KEY),
        }))
      }
    })()
    return () => { cancelled = true }
  }, [apiKey])

  // 担当AIの選択を変更する（使う AI は次回の初期値として localStorage に覚える。モデルは覚えない）。
  const chooseBrain = (b: CreationBrain) => {
    setBrain(b)
    localStorage.setItem(NEWPROJECT_AGENT_KEY, b)
  }

  const ai = creationAiNow({ brain, pickedClaude, pickedSakura })
  const value = brain === 'claude' ? ai.claudeModelId : ai.sakuraModelId

  const field: CreationAiFieldProps | null = brain
    ? {
        apiKey,
        claudeKey,
        brain,
        chooseBrain,
        models: brain === 'claude' ? claudeModels : sakuraModels,
        value,
        onChange: (id: string) => { brain === 'claude' ? setPickedClaude(id) : setPickedSakura(id) },
      }
    : null

  return { claudeKey, brain, pickedClaude, pickedSakura, field }
}
