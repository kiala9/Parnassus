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
        // chokidar v4: ignored entries are matchers, not globs. Use RegExp.
        // Spec invariant: bookbible-drafts/ is AW's territory; tmp/bak are atomic-write
        // artifacts. Also exclude sessions/ + ui-state.json + archive/ + llm-prompts*/
        // since scanBook does not read them — watching them only causes wasted rescans
        // on every chat message / tab switch / archive write.
        /bookbible-drafts/,
        /[/\\]sessions[/\\]/,
        /ui-state\.json$/,
        /[/\\]archive[/\\]/,
        /[/\\]llm-prompts(-pre-chapter)?[/\\]/,
        /\.tmp$/,
        /\.bak$/,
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
    watcher.on('error', (err) => {
      console.warn('[book-watcher] chokidar:', err)
      // Don't throw — let manual refresh be the user's escape hatch.
    })
  }

  async detach(): Promise<void> {
    if (!this.active) return
    const a = this.active
    this.active = null
    if (a.timer) clearTimeout(a.timer)
    await a.watcher.close()
  }
}
