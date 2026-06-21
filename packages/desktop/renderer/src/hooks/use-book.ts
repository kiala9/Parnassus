import { useCallback, useEffect, useState } from 'react'
import type {
  BookSummary,
  IpcRequest,
} from '../../../shared/ipc-contract'
import { runWorkshopDirtyGuard } from '../components/canvas/outline-workshop/workshop-dirty-registry'

export function useBook() {
  const [current, setCurrent] = useState<BookSummary | null>(null)
  const [recent, setRecent] = useState<BookSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [cur, rec] = await Promise.all([
        window.muses?.book.getCurrent() ?? Promise.resolve(null),
        window.muses?.book.listRecent() ?? Promise.resolve([]),
      ])
      setCurrent(cur ?? null)
      setRecent(rec ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    // Subscribe to main-side broadcast so every useBook instance (App,
    // BookPickerModal, NewBookWizard, CanvasUtilityBar, BeginChapterButton,
    // CanvasView, WorkspacesSection, AdoptToBookModal) refreshes on any book
    // mutation — not just when the caller manually invokes refresh().
    const off = window.muses?.events.onBookChanged(() => {
      void refresh()
    })
    // P2-8 hotfix: when a BookBible draft is finalized, the current book's
    // hasBookBible flips false→true; CanvasView keys ArchitectWorkshop on
    // hasBookBible, so without this refresh the workshop never unmounts and
    // the chat canvas never appears. The set-bookbible-final main handler
    // emits a dedicated event because it lives in pipeline-handlers, not
    // book-manager — book:changed isn't fired for this transition.
    const offBibleFinal = window.muses?.events.onBookBibleFinalSet(() => {
      void refresh()
    })
    // P3-2 hotfix B6: when a chapter run completes the main-side pipeline
    // advances `currentChapter`, but event:book-changed is not emitted from
    // pipeline-handlers (it lives outside book-manager). Without refreshing
    // here, useBook returns the stale BookSummary captured at open time,
    // and BeginChapterButton/CanvasUtilityBar keep showing the previous
    // chapter number. chapter-saved is fine as a single trigger since
    // run-completed always follows it; subscribe to both for resilience.
    const offRunCompleted = window.muses?.events.onRunCompleted(() => {
      void refresh()
    })
    const offChapterSaved = window.muses?.events.onChapterSaved(() => {
      void refresh()
    })
    return () => {
      off?.()
      offBibleFinal?.()
      offRunCompleted?.()
      offChapterSaved?.()
    }
  }, [refresh])

  const open = useCallback(
    async (path: string) => {
      // P8-1 guardrail #21: prompt before tearing down a Workshop with
      // unsaved beat edits. The Workshop mounts inside WorkshopScreen,
      // which CanvasView re-keys on bookId — switching books unmounts
      // the reducer and would silently lose the buffers without this
      // guard. Returns false only on explicit user decline.
      if (!(await runWorkshopDirtyGuard())) return null
      const summary = await window.muses?.book.open(path)
      if (summary) setCurrent(summary)
      await refresh()
      return summary
    },
    [refresh],
  )

  const create = useCallback(
    async (input: IpcRequest['book:create']) => {
      if (!(await runWorkshopDirtyGuard())) return null
      const summary = await window.muses?.book.create(input)
      if (summary) setCurrent(summary)
      await refresh()
      return summary
    },
    [refresh],
  )

  const close = useCallback(async (beforeClose?: () => Promise<void> | void): Promise<boolean> => {
    // Returns false when the Workshop dirty guard is declined (the book
    // is NOT closed). Returns true after a successful close. Callers that
    // switch view / pre-write uiState must check the result to avoid
    // bouncing the user out of a view they refused to leave. (bela #2 r2)
    //
    // The optional beforeClose callback runs AFTER the guard passes but
    // BEFORE book.close()/setCurrent(null)/refresh() — so callers can
    // pre-write target-scope uiState before the scope changes (bela r3:
    // otherwise useTabs reads stale scratch uiState on the scope flip and
    // the clicked session is lost).
    if (!(await runWorkshopDirtyGuard())) return false
    if (beforeClose) await beforeClose()
    await window.muses?.book.close()
    setCurrent(null)
    await refresh()
    return true
  }, [refresh])

  const pickFolder = useCallback(async (): Promise<string | null> => {
    const result = await window.muses?.dialog.pickFolder()
    return result?.path ?? null
  }, [])

  return { current, recent, loading, error, refresh, open, create, close, pickFolder }
}
