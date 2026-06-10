import { FsDraftStore, type DraftStore } from '@muses/writing-core'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract.js'

function assertSafeAttemptId(attemptId: string): void {
  if (
    attemptId.length === 0 ||
    attemptId.includes('/') ||
    attemptId.includes('\\') ||
    attemptId.includes('..') ||
    attemptId.includes(':')
  ) {
    throw new Error(`drafts:read-attempt: unsafe attemptId "${attemptId}"`)
  }
}

function assertChapter(chapter: number): void {
  if (!Number.isInteger(chapter) || chapter <= 0) {
    throw new Error(`drafts:read-attempt: invalid chapter ${chapter}`)
  }
}

export function handleDraftsReadAttempt(
  rootDir: string,
  activeBookId: string,
  input: IpcRequest['drafts:read-attempt'],
  store: DraftStore = new FsDraftStore({ rootDir }),
): IpcResponse['drafts:read-attempt'] {
  if (input.bookId !== activeBookId) {
    throw new Error(`drafts:read-attempt: no active book matching ${input.bookId}`)
  }
  assertChapter(input.chapter)
  assertSafeAttemptId(input.attemptId)
  const pinned = store.readAttempt(input.chapter, input.attemptId)
  return {
    attemptId: pinned.attemptId,
    revision: pinned.revision,
    text: pinned.text,
  }
}
