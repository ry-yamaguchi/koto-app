// standardInstructions.ts — 標準指示の保存（localStorage）・決め方・送る瞬間の読み。
// 決めるのは resolveStandardInstruction だけ（記憶 → 設定の既定 → 「使わない」）。
// window・IPC には触れない。localStorage は全部 try/catch。

import {
  STANDARD_INSTRUCTION_IDS, STANDARD_INSTRUCTION_NAME_MAX, STANDARD_INSTRUCTION_BODY_MAX,
  clampChars, isStandardInstructionChoice,
  type StandardInstructionId, type StandardInstructionChoice,
} from '../shared/standardInstruction'
import { notifyStandardInstructionChanged } from './standardInstructionSignal'
import { readProjectAi } from './projectAi'

export const STANDARD_INSTRUCTIONS_KEY = 'koto_standard_instructions'
export const STANDARD_INSTRUCTION_CHAT_KEY = 'koto_standard_instruction_chat'

export type StandardInstructionSlot = { name: string; body: string }
export type StandardInstructionSettings = {
  slots: [StandardInstructionSlot, StandardInstructionSlot, StandardInstructionSlot]
  defaultChoice: StandardInstructionChoice
}
export type StandardInstructionScope = { kind: 'project'; dir: string | null } | { kind: 'chat' }

function emptySettings(): StandardInstructionSettings {
  return {
    slots: [{ name: '', body: '' }, { name: '', body: '' }, { name: '', body: '' }],
    defaultChoice: 'none',
  }
}

function slotFrom(v: unknown): StandardInstructionSlot {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return {
    name: typeof o.name === 'string' ? clampChars(o.name, STANDARD_INSTRUCTION_NAME_MAX) : '',
    body: typeof o.body === 'string' ? clampChars(o.body, STANDARD_INSTRUCTION_BODY_MAX) : '',
  }
}

export function readStandardInstructions(): StandardInstructionSettings {
  let raw: string | null = null
  try { raw = localStorage.getItem(STANDARD_INSTRUCTIONS_KEY) } catch { return emptySettings() }
  if (!raw) return emptySettings()
  try {
    const p = JSON.parse(raw) as Record<string, unknown> | null
    if (!p || typeof p !== 'object' || p.v !== 1) return emptySettings()
    if (!Array.isArray(p.slots) || p.slots.length !== 3) return emptySettings()
    const slots = p.slots.map(slotFrom) as StandardInstructionSettings['slots']
    return { slots, defaultChoice: isStandardInstructionChoice(p.defaultChoice) ? p.defaultChoice : 'none' }
  } catch {
    return emptySettings()
  }
}

function writeSettings(s: StandardInstructionSettings): boolean {
  try {
    localStorage.setItem(STANDARD_INSTRUCTIONS_KEY, JSON.stringify({ v: 1, slots: s.slots, defaultChoice: s.defaultChoice }))
    return true
  } catch {
    return false
  }
}

/** 枠の名前・本文を書く。名前は20字・本文は2,000字で切る（本文は利用者が打った形のまま・整えない）。 */
export function writeStandardInstructionSlot(id: StandardInstructionId, patch: Partial<StandardInstructionSlot>): boolean {
  const idx = STANDARD_INSTRUCTION_IDS.indexOf(id)
  if (idx < 0) return false
  const cur = readStandardInstructions()
  const slot = { ...cur.slots[idx] }
  if (typeof patch.name === 'string') slot.name = clampChars(patch.name, STANDARD_INSTRUCTION_NAME_MAX)
  if (typeof patch.body === 'string') slot.body = clampChars(patch.body, STANDARD_INSTRUCTION_BODY_MAX)
  const slots = [...cur.slots] as StandardInstructionSettings['slots']
  slots[idx] = slot
  // 記録の既定は書き換えない。本文が空の間、その枠は選べず「使わない」として扱われ（読む側と defaultShownOf）、
  // 本文を書き直せば既定に戻る。
  const ok = writeSettings({ ...cur, slots })
  if (ok) notifyStandardInstructionChanged()
  return ok
}

export function writeDefaultStandardInstruction(choice: StandardInstructionChoice): boolean {
  if (!isStandardInstructionChoice(choice)) return false
  const cur = readStandardInstructions()
  const ok = writeSettings({ ...cur, defaultChoice: choice })
  if (ok) notifyStandardInstructionChanged()
  return ok
}

export function slotNameOf(settings: StandardInstructionSettings, id: StandardInstructionId): string {
  const idx = STANDARD_INSTRUCTION_IDS.indexOf(id)
  const name = settings.slots[idx].name.trim()
  return name !== '' ? name : `指示${idx + 1}`
}

/** 設定の画面の既定の選びに出す値。本文が空の枠を指す既定は「使わない」と見せる（記録は変えない）。 */
export function defaultShownOf(settings: StandardInstructionSettings): StandardInstructionChoice {
  const usable = usableStandardInstructionIds(settings)
  return settings.defaultChoice !== 'none' && usable.includes(settings.defaultChoice) ? settings.defaultChoice : 'none'
}

/** 本文のある枠（選べる枠）。 */
export function usableStandardInstructionIds(settings: StandardInstructionSettings): StandardInstructionId[] {
  return STANDARD_INSTRUCTION_IDS.filter((_, i) => settings.slots[i].body.trim() !== '')
}

export function readChatStandardInstruction(): StandardInstructionChoice | undefined {
  try {
    const v = localStorage.getItem(STANDARD_INSTRUCTION_CHAT_KEY)
    return isStandardInstructionChoice(v) ? v : undefined
  } catch {
    return undefined
  }
}

export function rememberChatStandardInstruction(choice: StandardInstructionChoice): boolean {
  if (!isStandardInstructionChoice(choice)) return false
  try {
    localStorage.setItem(STANDARD_INSTRUCTION_CHAT_KEY, choice)
  } catch {
    return false
  }
  notifyStandardInstructionChanged()
  return true
}

/** 使う指示を決める唯一の場所。記憶 → 既定 → 'none'。選んだ枠の本文が空なら 'none'。 */
export function resolveStandardInstruction(i: {
  memory?: StandardInstructionChoice
  defaultChoice: StandardInstructionChoice
  slots: StandardInstructionSettings['slots']
}): { choice: StandardInstructionChoice; body: string | null; name: string | null } {
  const choice: StandardInstructionChoice = i.memory ?? i.defaultChoice ?? 'none'
  if (choice === 'none') return { choice: 'none', body: null, name: null }
  const idx = STANDARD_INSTRUCTION_IDS.indexOf(choice)
  const slot = idx >= 0 ? i.slots[idx] : undefined
  if (!slot || slot.body.trim() === '') return { choice: 'none', body: null, name: null }
  return { choice, body: slot.body, name: slotNameOf({ slots: i.slots, defaultChoice: i.defaultChoice }, choice) }
}

/** 場所ごとの選びの記憶。チャットの画面は画面の記憶、IDE はそのプロジェクトの記憶（dir が無ければ無し）。 */
export function standardInstructionMemoryOf(scope: StandardInstructionScope): StandardInstructionChoice | undefined {
  if (scope.kind === 'chat') return readChatStandardInstruction()
  return scope.dir ? readProjectAi(scope.dir).instruction : undefined
}

/** 送る瞬間（同期）に、いまの決めを読む。send() の冒頭で1回だけ呼んで固定する。
 *  IDE でプロジェクトを開いていないときは、設定の既定も見ずに「使わない」（選びの場所が無く、見えないまま料金がかかるのを避ける）。 */
export function standardInstructionNow(scope: StandardInstructionScope): ReturnType<typeof resolveStandardInstruction> {
  if (scope.kind === 'project' && !scope.dir) return { choice: 'none', body: null, name: null }
  const settings = readStandardInstructions()
  const memory = standardInstructionMemoryOf(scope)
  return resolveStandardInstruction({ memory, defaultChoice: settings.defaultChoice, slots: settings.slots })
}
