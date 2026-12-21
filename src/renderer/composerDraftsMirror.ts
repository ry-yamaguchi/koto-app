import { listDrafts, restoreDrafts, subscribeComposerDrafts, setDraftForgetSink } from './composerDrafts'
import { isIdeKeyUnder, type ComposerDraft, type ComposerDraftMirrorOp } from '../shared/composerDraftShape'

/** 写しを読むのを待つ長さ。過ぎたら空のまま描く（main が応えないときでも画面を出す） */
export const DRAFT_SNAPSHOT_TIMEOUT_MS = 2000

type MirrorApi = {
  apply(ops: readonly ComposerDraftMirrorOp[]): Promise<void>
  snapshot(): Promise<unknown>
}

let primed: Promise<void> | null = null
// テスト用の reset で進む。前の prime の続き（遅れて届いた写し・拒まれた送り）は、世代が違えば何もしない（D124）
let generation = 0
// 前回送った置き場（main の写しが持っているはずのもの）
let lastSent = new Map<string, ComposerDraft>()
let unsubscribe: (() => void) | null = null
// 時間切れのあと、写しが届くまでに送った鍵と捨てた base。遅れて届いた写しで、それを戻さない（D115）
let lateGuard: { keys: Set<string>; bases: string[] } | null = null
// 遅れて届いた写しを戻している間、戻した鍵。その鍵の put だけは写しへ送り返さない（ほかの操作は送る）
let restoring: Set<string> | null = null

/** 前回送った置き場（prev）といまの置き場（now）から、写しへ送る操作を作る（純関数） */
export function draftMirrorOpsBetween(
  prev: ReadonlyMap<string, ComposerDraft>,
  now: ReadonlyArray<readonly [string, ComposerDraft]>,
): ComposerDraftMirrorOp[] {
  const ops: ComposerDraftMirrorOp[] = []
  const seen = new Set<string>()
  for (const [key, draft] of now) {
    seen.add(key)
    const before = prev.get(key)
    if (before === draft) continue
    // 画像の配列が前回と同じもの（文・印だけの書き換え）なら、画像を送らない（打鍵のたびに data URL を写さない）
    if (before && before.images === draft.images) ops.push({ kind: 'text', key, text: draft.text, assetChoice: draft.assetChoice })
    else ops.push({ kind: 'put', key, draft })
  }
  for (const key of prev.keys()) if (!seen.has(key)) ops.push({ kind: 'delete', key })
  return ops
}

// 1つが投げても、ほかは進める（prime を必ず決着させる・D123）
function runQuietly(fn: () => void): void {
  try {
    fn()
  } catch {
    // 捨てる（打ちかけの中身を出さない）
  }
}

function start(api: MirrorApi, gen: number): void {
  lastSent = new Map(listDrafts())
  const send = (ops: ComposerDraftMirrorOp[]): void => {
    if (ops.length === 0 || gen !== generation) return
    // 時間切れのあとに送った鍵と base を控える
    if (lateGuard) {
      for (const op of ops) {
        if (op.kind === 'forgetUnder') lateGuard.bases.push(op.base)
        else lateGuard.keys.add(op.key)
      }
    }
    // 届かなかった操作の鍵は「送った」から外す（次の知らせで丸ごと送り直す・D104）
    const unsent = (): void => {
      if (gen !== generation) return
      for (const op of ops) if (op.kind !== 'forgetUnder') lastSent.delete(op.key)
    }
    try {
      void api.apply(ops).catch(unsent)
    } catch {
      unsent()
    }
  }
  setDraftForgetSink(op => {
    // あとに続く知らせの差分で、同じ鍵の delete を二重に送らない
    if (op.kind === 'delete') lastSent.delete(op.key)
    else for (const k of [...lastSent.keys()]) if (isIdeKeyUnder(k, op.base)) lastSent.delete(k)
    send([op])
  })
  unsubscribe = subscribeComposerDrafts(() => {
    const now = listDrafts()
    const ops = draftMirrorOpsBetween(lastSent, now)
    lastSent = new Map(now)
    send(restoring ? ops.filter(op => !(op.kind === 'put' && restoring!.has(op.key))) : ops)
  })
}

function restoreLate(value: unknown, gen: number): void {
  if (gen !== generation || !lateGuard) return
  const guard = lateGuard
  lateGuard = null
  if (!Array.isArray(value)) return
  const touched = (k: string) => guard.keys.has(k) || guard.bases.some(b => isIdeKeyUnder(k, b))
  const entries = value.filter(e => !(Array.isArray(e) && typeof e[0] === 'string' && touched(e[0])))
  restoring = new Set(entries.flatMap(e => (Array.isArray(e) && typeof e[0] === 'string' ? [e[0]] : [])))
  try {
    restoreDrafts(entries)
  } finally {
    restoring = null
  }
}

async function primeOnce(timeoutMs: number, gen: number): Promise<void> {
  try {
    const api: MirrorApi | undefined = typeof window === 'undefined' ? undefined : window.electronAPI?.composerDrafts
    if (!api) return
    const snap = Promise.resolve().then(() => api.snapshot())
    let timer: ReturnType<typeof setTimeout> | undefined
    // 時計は「どちらが先か」を決めるだけ。購読を始めるのは下の1か所（D124）
    const timedOut = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), timeoutMs) })
    const first = await Promise.race([snap.then(value => ({ value }), () => 'failed' as const), timedOut])
    clearTimeout(timer)
    if (gen !== generation) return
    if (first === 'timeout') {
      // 先に描いて送り始め、遅れて届いた写しは、触れていない・画面に無い鍵だけを戻す（D115）
      lateGuard = { keys: new Set(), bases: [] }
      runQuietly(() => start(api, gen))
      void snap.then(
        value => runQuietly(() => restoreLate(value, gen)),
        // 遅れた写しも読めなければ戻すものは無い（描画と送りは続ける）。前の世代の続きなら何もしない
        () => { if (gen === generation) lateGuard = null },
      )
      return
    }
    if (first !== 'failed') runQuietly(() => { restoreDrafts(first.value) })
    runQuietly(() => start(api, gen))
  } catch {
    // 写しを読めなくても描く（どの道でも決着させる・D123）
  }
}

/** 画面の始まりに1回（main.tsx）。写しを読んで置き場へ戻し、そのあとの変化を写しへ送り始める。どの道でも1回だけ解決し、拒まない */
export function primeComposerDraftsMirror(timeoutMs: number = DRAFT_SNAPSHOT_TIMEOUT_MS): Promise<void> {
  if (!primed) primed = primeOnce(timeoutMs, generation)
  return primed
}

export function resetComposerDraftsMirrorForTest(): void {
  generation++
  unsubscribe?.()
  unsubscribe = null
  setDraftForgetSink(null)
  lastSent = new Map()
  primed = null
  lateGuard = null
  restoring = null
}
