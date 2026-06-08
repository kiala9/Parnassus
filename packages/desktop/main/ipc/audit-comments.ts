import { ipcMain } from 'electron'
import { auditIssueFingerprint } from '@muses/writing-core'
import type { AuditReport } from '@muses/writing-contracts'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'
import { deriveChapterAudit } from './audit-derive'
import { readResolvedFingerprints, setResolvedFingerprint } from './audit-resolved'

type IpcMainLike = Pick<typeof ipcMain, 'handle'>

export interface AuditCommentHandlerDependencies {
  readonly resolveBookRoot: (bookId: string) => string | null
  readonly nowIso?: () => string
}

function resolvedIdsFor(report: AuditReport, chapter: number, resolvedFps: Set<string>): string[] {
  return report.issues
    .filter((issue) => resolvedFps.has(auditIssueFingerprint(issue, chapter)))
    .map((issue) => issue.id)
}

function readCurrentAudit(
  deps: AuditCommentHandlerDependencies,
  bookId: string,
  chapter: number,
): { bookRoot: string; report: AuditReport } | null {
  const bookRoot = deps.resolveBookRoot(bookId)
  if (!bookRoot) return null
  const derived = deriveChapterAudit(bookRoot, chapter)
  if (!derived) return null
  return { bookRoot, report: derived.report }
}

export function handleAuditReadChapter(
  deps: AuditCommentHandlerDependencies,
  input: IpcRequest['audit:read-chapter'],
): IpcResponse['audit:read-chapter'] {
  const current = readCurrentAudit(deps, input.bookId, input.chapter)
  if (!current) return { report: null, resolvedIds: [] }
  return {
    report: current.report,
    resolvedIds: resolvedIdsFor(
      current.report,
      input.chapter,
      readResolvedFingerprints(current.bookRoot, input.chapter),
    ),
  }
}

export function handleAuditResolveIssue(
  deps: AuditCommentHandlerDependencies,
  input: IpcRequest['audit:resolve-issue'],
): IpcResponse['audit:resolve-issue'] {
  const current = readCurrentAudit(deps, input.bookId, input.chapter)
  if (!current) return { resolvedIds: [] }

  const issue = current.report.issues.find((candidate) => candidate.id === input.issueId)
  if (issue) {
    setResolvedFingerprint(
      current.bookRoot,
      input.chapter,
      auditIssueFingerprint(issue, input.chapter),
      input.resolved,
      deps.nowIso?.() ?? new Date().toISOString(),
    )
  }

  return {
    resolvedIds: resolvedIdsFor(
      current.report,
      input.chapter,
      readResolvedFingerprints(current.bookRoot, input.chapter),
    ),
  }
}

export function registerAuditCommentHandlers(
  handlerIpcMain: IpcMainLike = ipcMain,
  deps: AuditCommentHandlerDependencies,
): void {
  handlerIpcMain.handle(
    'audit:read-chapter',
    async (_event, input: IpcRequest['audit:read-chapter']): Promise<IpcResponse['audit:read-chapter']> =>
      handleAuditReadChapter(deps, input),
  )
  handlerIpcMain.handle(
    'audit:resolve-issue',
    async (_event, input: IpcRequest['audit:resolve-issue']): Promise<IpcResponse['audit:resolve-issue']> =>
      handleAuditResolveIssue(deps, input),
  )
}
