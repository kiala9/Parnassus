import { randomUUID } from 'node:crypto'
import type { AgentDispatchRequest } from '@muses/writing-core'
import type { RouteQuery, ResolvedRoute } from '@muses/writing-contracts'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
import type {
  BookSummary,
  IpcRequest,
  IpcResponse,
  MarkerIssue,
  MarkerResult,
  RendererEvents,
} from '../../shared/ipc-contract'

type MarkerBroadcast = <TName extends keyof RendererEvents>(
  win: null,
  channel: TName,
  payload: RendererEvents[TName],
) => void

interface MarkerCurrentBook {
  readonly summary: BookSummary
  readonly pipeline: {
    readonly router: { resolve(query: RouteQuery): ResolvedRoute }
    dispatchStandalone(req: AgentDispatchRequest): Promise<unknown>
  }
}

export interface BookBibleMarkerDeps {
  readonly requireActiveBook: (bookId: string) => MarkerCurrentBook
  readonly broadcast: MarkerBroadcast
}

const PROMPT_REF = 'marker-agent-v1'

export async function handleRunBookBibleMarker(
  input: IpcRequest['pipeline:run-bookbible-marker'],
  deps: BookBibleMarkerDeps,
): Promise<IpcResponse['pipeline:run-bookbible-marker']> {
  const current = deps.requireActiveBook(input.bookId)
  const draft = bookBibleDraftStore.read(current.summary.path, input.draftIndex)
  if (!draft) throw new Error(`Draft ${input.draftIndex} not found`)
  const revision = draft.revisions?.find((candidate) => candidate.version === input.revision)
  if (!revision) throw new Error(`Revision ${input.revision} not found`)
  if (!revision.auditReport) {
    throw new Error(`Revision ${input.revision} has no auditReport`)
  }

  const route = current.pipeline.router.resolve({ agent: 'marker' })
  const baseResult = {
    runId: randomUUID(),
    generatedAt: new Date().toISOString(),
    model: route.model,
    provider: route.provider,
    promptRef: PROMPT_REF,
  }

  try {
    const output = await current.pipeline.dispatchStandalone({
      agent: 'marker',
      stage: 'idle',
      input: {
        dimensions: revision.auditReport.dimensions.map((dimension) => ({
          name: dimension.name,
          feedback: dimension.feedback,
        })),
        sections: revision.content,
      },
    })
    const issues = parseMarkerIssues(output)
    const markerResult: MarkerResult = {
      ...baseResult,
      issues,
      markerStatus: 'complete',
    }
    bookBibleDraftStore.updateRevisionMarkerResult(
      current.summary.path,
      input.draftIndex,
      input.revision,
      markerResult,
    )
    broadcastMarkerUpdated(deps.broadcast, input, issues.length, 'complete')
    return { issueCount: issues.length, markerStatus: 'complete' }
  } catch (error) {
    const markerResult: MarkerResult = {
      ...baseResult,
      issues: [],
      markerStatus: 'failed',
      error: error instanceof Error ? error.message : String(error),
    }
    bookBibleDraftStore.updateRevisionMarkerResult(
      current.summary.path,
      input.draftIndex,
      input.revision,
      markerResult,
    )
    broadcastMarkerUpdated(deps.broadcast, input, 0, 'failed')
    return { issueCount: 0, markerStatus: 'failed' }
  }
}

export function triggerBookBibleMarker(
  input: IpcRequest['pipeline:run-bookbible-marker'],
  deps: BookBibleMarkerDeps,
): void {
  void handleRunBookBibleMarker(input, deps).catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    console.warn('Marker agent failed (non-blocking):', message)
  })
}

function broadcastMarkerUpdated(
  broadcast: MarkerBroadcast,
  input: IpcRequest['pipeline:run-bookbible-marker'],
  issueCount: number,
  status: MarkerResult['markerStatus'],
): void {
  broadcast(null, 'event:bookbible-marker-updated', {
    bookId: input.bookId,
    draftIndex: input.draftIndex,
    revision: input.revision,
    issueCount,
    status,
  })
}

function parseMarkerIssues(output: unknown): MarkerIssue[] {
  if (!Array.isArray(output)) {
    throw new Error('MarkerAgent returned non-array output')
  }
  return output.filter(isMarkerIssue)
}

function isMarkerIssue(value: unknown): value is MarkerIssue {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  const anchor = candidate.anchor
  return typeof candidate.id === 'string'
    && typeof candidate.dimension === 'string'
    && (candidate.severity === 'block' || candidate.severity === 'warn' || candidate.severity === 'info')
    && (candidate.section === 'storyFrame'
      || candidate.section === 'volumeMap'
      || candidate.section === 'roles'
      || candidate.section === 'bookRules'
      || candidate.section === 'pendingHooks')
    && typeof candidate.evidence === 'string'
    && typeof candidate.description === 'string'
    && typeof candidate.suggestion === 'string'
    && typeof anchor === 'object'
    && anchor !== null
}
