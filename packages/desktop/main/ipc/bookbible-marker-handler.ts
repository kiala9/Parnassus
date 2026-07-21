import { randomUUID } from 'node:crypto'
import type { AgentDispatchRequest } from '@muses/writing-core'
import type {
  BookBibleFormatSourceMap,
  RouteQuery,
  ResolvedRoute,
} from '@muses/writing-contracts'
import {
  resolveBookBibleSemanticTarget,
  stableContentHash,
} from '@muses/writing-formats'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
import {
  projectArchitectBookRulesFromCodex,
  projectArchitectRolesFromCodex,
} from '@muses/writing-agents'
import {
  isFoundationV2Content,
  readWorkshopSection,
} from '../../shared/bookbible-draft-content.js'
import { filterActionableMarkerIssues } from '../../shared/actionable-marker-issues.js'
import type {
  BookSummary,
  DraftRevision,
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
          score: dimension.score,
          feedback: dimension.feedback,
        })),
        sections: projectMarkerSections(revision.content),
      },
    })
    const issues = filterActionableMarkerIssues(
      enrichMarkerIssuesWithSemanticTargets(
        parseMarkerIssues(output).map((issue) => (
          isFoundationV2Content(revision.content)
          && (issue.section === 'roles' || issue.section === 'bookRules')
            ? {
                ...issue,
                section: 'codexEntries' as const,
                semanticTargetAvailable: false,
              }
            : issue
        )),
        revision,
      ),
    )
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
  return output as MarkerIssue[]
}

/**
 * Attach unique BookBibleSemanticTarget for Hook/volume issues via formatReport
 * source maps (Task 6). Non-unique / missing → semanticTargetAvailable=false
 * (caller must filter those out of the actionable rail — do not invent targets).
 */
export function enrichMarkerIssuesWithSemanticTargets(
  issues: readonly MarkerIssue[],
  revision: DraftRevision,
): MarkerIssue[] {
  return issues.map((issue) => {
    const semanticSection = issue.section === 'pendingHooks' || issue.section === 'volumeMap'
      ? issue.section
      : issue.section === 'storyFrame' && isFoundationV2Content(revision.content)
        ? 'storyFrame'
        : null
    if (semanticSection === null) return issue
    const sectionText = readWorkshopSection(revision.content, semanticSection)
    const sectionReport = semanticSection === 'pendingHooks'
      ? revision.formatReport?.pendingHooks
      : semanticSection === 'volumeMap'
        ? revision.formatReport?.volumeMap
        : revision.formatReport?.storyFrame
    const rawKnownMap = sectionReport?.sourceMap as BookBibleFormatSourceMap | undefined
    // Empty entry maps whose contentHash still matches sectionText cause
    // resolveBookBibleSemanticTarget to skip re-parse and fail as no_source_map.
    // Treat them as absent so structural sectionText can rebuild the map
    // (Workshop/store fixtures and resultFromError empty maps share this shape).
    const knownMap = rawKnownMap && rawKnownMap.entries.length > 0
      ? rawKnownMap
      : undefined
    const resolved = resolveBookBibleSemanticTarget({
      section: semanticSection,
      sectionText,
      anchor: issue.anchor,
      ...(knownMap ? { knownMap } : {}),
    })
    if (resolved.available && resolved.target) {
      // Provenance: hash of the exact section text that was resolved against
      // (not the knownMap hash, which may be stale when re-parse was used).
      return {
        ...issue,
        semanticTarget: resolved.target,
        semanticTargetAvailable: true,
        semanticSourceHash: stableContentHash(sectionText),
      }
    }
    return {
      ...issue,
      semanticTargetAvailable: false,
    }
  })
}

function projectMarkerSections(content: DraftRevision['content']): Record<string, string> {
  if (isFoundationV2Content(content)) {
    return {
      storyFrame: content.story_frame,
      volumeMap: content.volume_map,
      roles: projectArchitectRolesFromCodex(content.codex_entries),
      bookRules: projectArchitectBookRulesFromCodex(content.codex_entries),
      pendingHooks: content.pending_hooks,
    }
  }
  return {
    storyFrame: content.storyFrame,
    volumeMap: content.volumeMap,
    roles: content.roles,
    bookRules: content.bookRules,
    pendingHooks: content.pendingHooks,
  }
}
