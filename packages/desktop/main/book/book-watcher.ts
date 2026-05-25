import chokidar, { type FSWatcher } from 'chokidar'
import { join, relative } from 'node:path'
import type { RendererEvents } from '../../shared/ipc-contract'

export type SendFn = <K extends keyof RendererEvents>(
  channel: K,
  payload: RendererEvents[K],
) => void

interface BookWatcherOptions {
  /** Debounce window for coalescing bursts of fs events. Default 250ms. */
  debounceMs?: number
}

interface ActiveAttachment {
  bookId: string
  bookRoot: string
  watcher: FSWatcher
  send: SendFn
  pendingPaths: Set<string>
  timer: NodeJS.Timeout | null
}

/**
 * Wraps a single chokidar watcher over <bookRoot>/.swarm/**. Designed for the
 * Parnassus singleton book pattern — only one book is "open" at a time, so the
 * watcher is a singleton too.
 *
 * Lifecycle: `attach(bookId, bookRoot, send)` starts watching; `detach()`
 * closes the watcher. Calling `attach` twice in a row implicitly detaches the
 * previous instance first (defensive race-handling).
 */
export class BookWatcher {
  private readonly debounceMs: number
  private active: ActiveAttachment | null = null

  constructor(opts: BookWatcherOptions = {}) {
    this.debounceMs = opts.debounceMs ?? 250
  }

  attach(bookId: string, bookRoot: string, send: SendFn): void {
    // Defensive: if a prior attachment exists, tear it down synchronously
    // before starting a new one.
    if (this.active) {
      // Fire-and-forget close; detach() returns a promise but we don't await
      // here. The current chokidar instance has its emit handler unbound below
      // so even late events would not call back into us.
      void this.active.watcher.close().catch(() => undefined)
      if (this.active.timer) clearTimeout(this.active.timer)
      this.active = null
    }
    const swarmGlob = join(bookRoot, '.swarm')
    const watcher = chokidar.watch(swarmGlob, {
      ignored: [
        // NOTE: do NOT add /(^|[/\\])\../ here — the watch root itself starts
        // with a dot (`.swarm`), so a dot-segment regex matches the root and
        // chokidar emits zero events. `.swarm/` is system-managed; no user
        // dot-files expected inside, so dropping this filter is harmless.
        '**/bookbible-drafts/**',          // AW owns its own UI
        '**/*.tmp',
        '**/*.bak',
      ],
      ignoreInitial: true,
      depth: 4,
      awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 },
    })
    const attachment: ActiveAttachment = {
      bookId,
      bookRoot,
      watcher,
      send,
      pendingPaths: new Set(),
      timer: null,
    }
    this.active = attachment

    const onChange = (changedAbs: string): void => {
      if (this.active !== attachment) return  // raced after detach
      const rel = relative(bookRoot, changedAbs).replace(/\\/g, '/')
      attachment.pendingPaths.add(rel)
      if (attachment.timer) return
      attachment.timer = setTimeout(() => {
        if (this.active !== attachment) return
        const paths = [...attachment.pendingPaths]
        attachment.pendingPaths.clear()
        attachment.timer = null
        attachment.send('event:book-files-changed', {
          bookId: attachment.bookId,
          paths,
        })
      }, this.debounceMs)
    }

    watcher.on('add', onChange)
    watcher.on('change', onChange)
    watcher.on('unlink', onChange)
  }

  async detach(): Promise<void> {
    if (!this.active) return
    const a = this.active
    this.active = null
    if (a.timer) clearTimeout(a.timer)
    await a.watcher.close()
  }
}
