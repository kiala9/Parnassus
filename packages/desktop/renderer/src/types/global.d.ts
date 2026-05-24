import type {
  AuditGateSummary,
  BookSummary,
  ChapterTagLite,
  FileEntry,
  IpcRequest,
  IpcResponse,
  LogLine,
  PipelineStatus,
  ProviderProfile,
  ProviderTestResult,
  RendererEvents,
  Theme,
} from '../../../shared/ipc-contract'
import type { Session, SessionRef, UiState } from '../../../shared/session'
import type { MusesEvent } from '@muses/writing-contracts'

export {}

declare global {
  interface Window {
    muses: {
      window: {
        minimize: () => void
        maximize: () => void
        close: () => void
        isMaximized: () => Promise<boolean>
        onMaximizedChange: (cb: (maximized: boolean) => void) => () => void
      }
      pipeline: {
        status: () => Promise<PipelineStatus>
        beginChapterFullRun: (
          input: IpcRequest['pipeline:begin-chapter-full-run'],
        ) => Promise<{ runId: string }>
        resolveReviseGate: (
          input: IpcRequest['pipeline:resolve-revise-gate'],
        ) => Promise<void>
        abort: () => Promise<void>
      }
      provider: {
        list: () => Promise<ProviderProfile[]>
        add: (profile: ProviderProfile) => Promise<ProviderProfile>
        remove: (id: string) => Promise<void>
        setActive: (id: string) => Promise<void>
        test: (id: string) => Promise<ProviderTestResult>
      }
      book: {
        listRecent: () => Promise<BookSummary[]>
        open: (path: string) => Promise<BookSummary>
        create: (input: IpcRequest['book:create']) => Promise<BookSummary>
        getCurrent: () => Promise<BookSummary | null>
        close: () => Promise<void>
      }
      session: {
        listScratch: () => Promise<SessionRef[]>
        listByBook: (bookId: string) => Promise<SessionRef[]>
        createScratch: (title?: string) => Promise<SessionRef>
        createInBook: (bookId: string, title?: string) => Promise<SessionRef>
        read: (id: string) => Promise<Session>
        appendMessage: (sessionId: string, text: string) => Promise<IpcResponse['session:append-message']>
        rewindTo: (sessionId: string, messageId: string) => Promise<IpcResponse['session:rewind-to']>
        regenerateLast: (sessionId: string) => Promise<IpcResponse['session:regenerate-last']>
        editAndResend: (
          sessionId: string,
          messageId: string,
          newContent: string,
        ) => Promise<IpcResponse['session:edit-and-resend']>
        setActiveVersion: (
          sessionId: string,
          versionGroupId: string,
          versionIndex: number,
        ) => Promise<SessionRef>
        rename: (id: string, title: string) => Promise<SessionRef>
        delete: (id: string) => Promise<void>
        adoptToBook: (sessionId: string, bookCreate: IpcRequest['book:create']) => Promise<IpcResponse['session:adopt-to-book']>
        togglePin: (id: string) => Promise<SessionRef>
      }
      uiState: {
        read: (scope: IpcRequest['ui-state:read']['scope']) => Promise<UiState>
        write: (scope: IpcRequest['ui-state:write']['scope'], state: UiState) => Promise<void>
      }
      fs: {
        listFiles: (dir: string) => Promise<FileEntry[]>
        readChapter: (chapter: number) => Promise<string>
      }
      settings: {
        getTheme: () => Promise<Theme>
        setTheme: (theme: Theme) => Promise<void>
      }
      dialog: {
        pickFolder: () => Promise<{ path: string | null }>
      }
      shell: {
        openExternal: (url: string) => Promise<void>
      }
      events: {
        onMusesEvent: (cb: (event: MusesEvent) => void) => () => void
        onLog: (cb: (line: LogLine) => void) => () => void
        onPipelinePhase: (
          cb: (p: RendererEvents['event:pipeline-phase']) => void,
        ) => () => void
        onGateAutoApproved: (
          cb: (p: RendererEvents['event:gate-auto-approved']) => void,
        ) => () => void
        onReviseGatePending: (
          cb: (p: RendererEvents['event:revise-gate-pending']) => void,
        ) => () => void
        onRunError: (
          cb: (p: RendererEvents['event:run-error']) => void,
        ) => () => void
        onRunCompleted: (
          cb: (p: RendererEvents['event:run-completed']) => void,
        ) => () => void
        onChapterSaved: (
          cb: (p: RendererEvents['event:chapter-saved']) => void,
        ) => () => void
        onSessionCreated: (
          cb: (p: RendererEvents['event:session-created']) => void,
        ) => () => void
        onSessionUpdated: (
          cb: (p: RendererEvents['event:session-updated']) => void,
        ) => () => void
        onSessionDeleted: (
          cb: (p: RendererEvents['event:session-deleted']) => void,
        ) => () => void
        onBookChanged: (cb: () => void) => () => void
        onProviderChanged: (cb: () => void) => () => void
      }
    }
  }
  // re-export for direct import as needed in TSX
  type MusesAuditGateSummary = AuditGateSummary
  type MusesChapterTagLite = ChapterTagLite
}
