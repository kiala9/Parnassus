import type { RendererEvents } from '../../../shared/ipc-contract'

export const RENDERER_RUN_PURGED_EVENT = 'parnassus:run-purged'

export type RendererRunPurgedPayload = RendererEvents['event:run-purged']

export function emitRendererRunPurged(payload: RendererRunPurgedPayload): void {
  window.dispatchEvent(
    new CustomEvent<RendererRunPurgedPayload>(RENDERER_RUN_PURGED_EVENT, {
      detail: payload,
    }),
  )
}

export function onRendererRunPurged(
  cb: (payload: RendererRunPurgedPayload) => void,
): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<RendererRunPurgedPayload>).detail
    if (!detail || typeof detail.runId !== 'string') return
    cb(detail)
  }
  window.addEventListener(RENDERER_RUN_PURGED_EVENT, listener)
  return () => window.removeEventListener(RENDERER_RUN_PURGED_EVENT, listener)
}
