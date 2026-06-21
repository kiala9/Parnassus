import type { WebContents } from 'electron'
import type { OutlineDocument } from '@muses/writing-contracts'

export type PipelineOutlineBridge = {
  load(bookId: string): Promise<OutlineDocument>
  getLoadedDoc(bookId: string): OutlineDocument | undefined
  persistBridgeUpdate(bookId: string, doc: OutlineDocument, sender?: WebContents): Promise<void>
}

export async function loadOutlineBridgeDocument(
  bridge: PipelineOutlineBridge | undefined,
  bookId: string,
  context: string,
): Promise<OutlineDocument | undefined> {
  if (!bridge) return undefined
  try {
    return bridge.getLoadedDoc(bookId) ?? await bridge.load(bookId)
  } catch (error) {
    console.warn('[pipeline] outline bridge load failed:', { bookId, context, error })
    return undefined
  }
}
