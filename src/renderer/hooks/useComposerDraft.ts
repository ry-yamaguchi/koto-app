import { useSyncExternalStore } from 'react'
import { getDraft, subscribeComposerDrafts, type ComposerDraft } from '../composerDrafts'

/** その鍵の下書きを、描画の中で読む（切り替えた最初の描画から、切り替えた先の分が出る） */
export function useComposerDraft(key: string): ComposerDraft {
  return useSyncExternalStore(subscribeComposerDrafts, () => getDraft(key))
}
