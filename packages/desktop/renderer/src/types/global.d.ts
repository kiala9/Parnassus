import type {
  AuditGateSummary,
  BookSummary,
  ChatMessage,
  ChapterTagLite,
  FileEntry,
  LogLine,
  PipelineStatus,
  ProviderProfile,
  ProviderTestResult,
  RendererEvents,
  Theme,
  IpcRequest,
} from '../../../shared/ipc-contract'
import type { MusesEvent } from '@muses/writing-contracts'

export {}

declare global {
  interface Window {
    muses: {
      window: {
        minimize: () => void
        maximize: () => void
        close: () => void
      }
      chat: {
        send: (sessionId: string, text: string) => Promise<ChatMessage>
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
      }
    }
  }
  // re-export for direct import as needed in TSX
  type MusesAuditGateSummary = AuditGateSummary
  type MusesChapterTagLite = ChapterTagLite
}
