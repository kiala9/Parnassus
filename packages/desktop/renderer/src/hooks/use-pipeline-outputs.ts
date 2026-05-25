import { useEffect, useState } from 'react'

export interface PipelineOutput {
  filename: string
  sizeBytes: number
  mtime: number  // epoch ms
}

/**
 * Returns the list of file artifacts produced by pipeline runs for the given chapter.
 * Returns [] when chapterPath is null OR when backend exposes no per-chapter listing.
 * Per design "no mock" rule: empty array means "no data" — caller decides not to render.
 */
export function usePipelineOutputs(chapterPath: string | null): PipelineOutput[] {
  const [outputs, setOutputs] = useState<PipelineOutput[]>([])

  useEffect(() => {
    if (chapterPath === null) {
      setOutputs([])
      return
    }
    let cancelled = false
    void (async () => {
      // TODO[C4-INTEGRATE]: replace with the IPC method discovered in Step 2 audit.
      // Example shape (if API exists):
      //   const res = await window.muses?.draftStore?.listChapterOutputs?.(chapterPath)
      //   if (!cancelled) setOutputs(res ?? [])
      // If no API found in Step 2, leave this as no-op; outputs stays [].
      if (!cancelled) setOutputs([])
    })()
    return () => {
      cancelled = true
    }
  }, [chapterPath])

  return outputs
}
