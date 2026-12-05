// standardInstructionSignal.ts — 標準指示の保存内容が変わったことを知らせる、モジュール内の購読口。
// aiChoiceSignal.ts と同じ形。import を持たない。

let version = 0
const listeners = new Set<() => void>()

export function notifyStandardInstructionChanged(): void {
  version++
  for (const l of [...listeners]) l()
}

export function subscribeStandardInstruction(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getStandardInstructionVersion(): number {
  return version
}
