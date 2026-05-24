import { ipcMain, BrowserWindow } from 'electron'
import type { SubagentClient } from '@muses/writing-contracts'
import type {
  IpcRequest,
  IpcResponse,
  RendererEvents,
} from '../../shared/ipc-contract'
import type {
  ChatMessage,
  Session,
  SessionEvent,
  SessionRef,
} from '../../shared/session'
import type { SessionStore } from '../sessions/session-store'
import {
  lookupSystemPrompt,
  pickAgentName,
} from '../sessions/system-prompts'

// Type-only interfaces matching the shapes we need from existing stores.
interface BookManagerLike {
  getCurrent(): { summary: { path: string; bookId: string } } | null
}
interface ProviderLike {
  defaultModel: string
  temperature: number
}
interface ProviderStoreLike {
  getActive(): ProviderLike | null
}
interface PipelineHostLike {
  buildSubagentClient(bus?: unknown): SubagentClient
}

export interface SessionHandlersDeps {
  store: SessionStore
  bookManager: BookManagerLike
  providerStore: ProviderStoreLike
  pipelineHost: PipelineHostLike
  /**
   * Bound reference to bookManager.create. Optional because only adoptToBook
   * needs it; basic-channel handlers don't. Production passes
   * `bookManager.create.bind(bookManager)`; tests can omit when not adopting.
   */
  bookManagerCreate?: (input: IpcRequest['book:create']) => Promise<{
    path: string
    bookId: string
    bookTitle: string
  }>
  /**
   * Side-channel for tests; in prod this is a webContents broadcast wrapper.
   */
  broadcast: <K extends keyof RendererEvents>(
    channel: K,
    payload: RendererEvents[K],
  ) => void
}

export class SessionHandlers {
  constructor(private readonly deps: SessionHandlersDeps) {}

  async listScratch(): Promise<SessionRef[]> {
    return this.deps.store.listScratch()
  }

  async listByBook(input: IpcRequest['session:list-by-book']): Promise<SessionRef[]> {
    const current = this.deps.bookManager.getCurrent()
    if (!current || current.summary.bookId !== input.bookId) {
      throw new Error(`No active book matching ${input.bookId}`)
    }
    return this.deps.store.listByBook({
      bookRoot: current.summary.path,
      bookId: input.bookId,
    })
  }

  async createScratch(input: IpcRequest['session:create-scratch']): Promise<SessionRef> {
    const ref = this.deps.store.createScratch({ ...(input.title ? { title: input.title } : {}) })
    this.deps.broadcast('event:session-created', { ref })
    return ref
  }

  async createInBook(input: IpcRequest['session:create-in-book']): Promise<SessionRef> {
    const current = this.deps.bookManager.getCurrent()
    if (!current || current.summary.bookId !== input.bookId) {
      throw new Error(`No active book matching ${input.bookId}`)
    }
    const ref = this.deps.store.createInBook({
      bookRoot: current.summary.path,
      bookId: input.bookId,
      ...(input.title ? { title: input.title } : {}),
    })
    this.deps.broadcast('event:session-created', { ref })
    return ref
  }

  async read(input: IpcRequest['session:read']): Promise<Session> {
    const session = this.readEither(input.id)
    if (!session) throw new Error(`Session not found: ${input.id}`)
    return session
  }

  async appendMessage(
    input: IpcRequest['session:append-message'],
  ): Promise<IpcResponse['session:append-message']> {
    const session = this.readEither(input.sessionId)
    if (!session) throw new Error(`Session not found: ${input.sessionId}`)
    const provider = this.deps.providerStore.getActive()
    if (!provider) throw new Error('No active provider configured')
    const subagent = this.deps.pipelineHost.buildSubagentClient()
    const startedAt = Date.now()
    const spawnResult = await subagent.spawn({
      agent: pickAgentName(session),
      stage: 'chat',
      bookId: session.bookId ?? 'scratch',
      systemMessage: lookupSystemPrompt(session.systemPromptKey),
      userMessage: input.text,
      route: {
        matched: false,
        provider: 'openai-like',
        model: provider.defaultModel,
        temperature: provider.temperature,
      },
    })
    const latencyMs = Date.now() - startedAt
    const { userMsg, assistantMsg } = this.deps.store.appendMessages(
      this.appendLocFor(session, {
        userText: input.text,
        assistantText: spawnResult.content,
        ...(spawnResult.tokens ? { assistantTokens: spawnResult.tokens } : {}),
        llmCallDetail: {
          model: provider.defaultModel,
          latencyMs,
          ...(spawnResult.tokens ? { tokens: spawnResult.tokens } : {}),
        },
      }),
    )
    const updated = this.readEither(session.id)!
    this.deps.broadcast('event:session-updated', { id: session.id, ref: this.toRef(updated) })
    return { userMsg, assistantMsg }
  }

  async rename(input: IpcRequest['session:rename']): Promise<SessionRef> {
    const session = this.readEither(input.id)
    if (!session) throw new Error(`Session not found: ${input.id}`)
    const renamed = this.deps.store.rename(this.renameLocFor(session, input.title))
    this.deps.broadcast('event:session-updated', { id: session.id, ref: renamed })
    return renamed
  }

  async delete(input: IpcRequest['session:delete']): Promise<void> {
    const session = this.readEither(input.id)
    if (!session) return
    this.deps.store.delete(this.deleteLocFor(session))
    this.deps.broadcast('event:session-deleted', {
      id: session.id,
      scope: session.scope,
      bookId: session.bookId,
    })
  }

  async adoptToBook(
    input: IpcRequest['session:adopt-to-book'],
  ): Promise<IpcResponse['session:adopt-to-book']> {
    if (!this.deps.bookManagerCreate) {
      throw new Error('adoptToBook requires bookManagerCreate dep (wire it in main/index.ts)')
    }
    const scratch = this.deps.store.read({ id: input.sessionId, scope: 'scratch' })
    if (!scratch) throw new Error(`Scratch session not found: ${input.sessionId}`)
    // 1) Create the book (failure here is fully recoverable: scratch unchanged)
    const book = await this.deps.bookManagerCreate(input.bookCreate)
    // 2) Move the scratch file to <bookRoot>/.swarm/sessions/<id>.json
    try {
      this.deps.store.moveScratchToBook({
        id: input.sessionId,
        bookRoot: book.path,
        bookId: book.bookId,
      })
    } catch (err) {
      // "Adopted but retained" mode: book created, scratch retained, log + rethrow
      console.error(
        '[session:adopt-to-book] book created but scratch move failed:',
        err,
      )
      throw new Error(
        `Book created (${book.bookId}) but scratch session move failed; both files retained for manual recovery`,
      )
    }
    // 3) Broadcast deletion of scratch ref + creation of new book ref
    this.deps.broadcast('event:session-deleted', {
      id: input.sessionId,
      scope: 'scratch',
      bookId: null,
    })
    const newRef = this.deps.store
      .listByBook({ bookRoot: book.path, bookId: book.bookId })
      .find((r) => r.id === input.sessionId)
    if (newRef) {
      this.deps.broadcast('event:session-created', { ref: newRef })
    }
    return {
      book: {
        path: book.path,
        bookId: book.bookId,
        bookTitle: book.bookTitle,
      } as never,
      sessionId: input.sessionId,
    }
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  /** Try scratch first, then current book. */
  private readEither(id: string): Session | null {
    const scratch = this.deps.store.read({ id, scope: 'scratch' })
    if (scratch) return scratch
    const current = this.deps.bookManager.getCurrent()
    if (!current) return null
    return this.deps.store.read({ id, scope: 'book', bookRoot: current.summary.path })
  }

  private appendLocFor(
    session: Session,
    rest: {
      userText: string
      assistantText: string
      assistantTokens?: { prompt: number; completion: number }
      llmCallDetail?: SessionEvent['detail']
    },
  ): Parameters<SessionStore['appendMessages']>[0] {
    if (session.scope === 'scratch') {
      return { id: session.id, scope: 'scratch', ...rest }
    }
    const current = this.deps.bookManager.getCurrent()
    if (!current) throw new Error('Book scope requires active book')
    return { id: session.id, scope: 'book', bookRoot: current.summary.path, ...rest }
  }

  private renameLocFor(session: Session, title: string): Parameters<SessionStore['rename']>[0] {
    if (session.scope === 'scratch') {
      return { id: session.id, scope: 'scratch', title }
    }
    const current = this.deps.bookManager.getCurrent()
    if (!current) throw new Error('Book scope requires active book')
    return { id: session.id, scope: 'book', title, bookRoot: current.summary.path }
  }

  private deleteLocFor(session: Session): Parameters<SessionStore['delete']>[0] {
    if (session.scope === 'scratch') {
      return { id: session.id, scope: 'scratch' }
    }
    const current = this.deps.bookManager.getCurrent()
    if (!current) throw new Error('Book scope requires active book')
    return { id: session.id, scope: 'book', bookRoot: current.summary.path }
  }

  private toRef(session: Session): SessionRef {
    return {
      id: session.id,
      title: session.title,
      scope: session.scope,
      bookId: session.bookId,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
    }
  }
}

/**
 * Wire the production handler instance into Electron ipcMain.
 * Called from main/index.ts inside app.whenReady().
 */
export function wireSessionHandlers(deps: SessionHandlersDeps): void {
  const h = new SessionHandlers(deps)
  ipcMain.handle('session:list-scratch', () => h.listScratch())
  ipcMain.handle('session:list-by-book', (_e, input: IpcRequest['session:list-by-book']) =>
    h.listByBook(input),
  )
  ipcMain.handle('session:create-scratch', (_e, input: IpcRequest['session:create-scratch']) =>
    h.createScratch(input),
  )
  ipcMain.handle('session:create-in-book', (_e, input: IpcRequest['session:create-in-book']) =>
    h.createInBook(input),
  )
  ipcMain.handle('session:read', (_e, input: IpcRequest['session:read']) => h.read(input))
  ipcMain.handle('session:append-message', (_e, input: IpcRequest['session:append-message']) =>
    h.appendMessage(input),
  )
  ipcMain.handle('session:rename', (_e, input: IpcRequest['session:rename']) => h.rename(input))
  ipcMain.handle('session:delete', (_e, input: IpcRequest['session:delete']) => h.delete(input))
  ipcMain.handle('session:adopt-to-book', (_e, input: IpcRequest['session:adopt-to-book']) =>
    h.adoptToBook(input),
  )
}

/**
 * Production helper to broadcast events to all renderer windows.
 * Used by wireSessionHandlers' deps when called from main/index.ts.
 */
export function makeBroadcast(): SessionHandlersDeps['broadcast'] {
  return (channel, payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(channel as string, payload)
    }
  }
}
