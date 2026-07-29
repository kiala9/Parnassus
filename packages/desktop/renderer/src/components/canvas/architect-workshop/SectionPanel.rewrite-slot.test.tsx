// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftAppliedEdit } from '@muses/writing-core'
import {
  encodeStoryFrameDocumentV2,
  parseStoryFrameDocumentV2,
  serializeArchitectCodexEntries,
  serializeHookDocument,
  serializeVolumeMapDocument,
  stableContentHash,
} from '@muses/writing-formats'
import type {
  MarkerIssue,
  MarkerIssueStates,
  MarkerResult,
  SectionRevisionChange,
} from '../../../../../shared/ipc-contract'
import type { WorkshopSectionId } from '../../../../../shared/bookbible-draft-content'
import {
  MarkerRevisionProvider,
  useMarkerRevision,
} from './MarkerRevisionContext'
import { CommentOverlayProvider } from './CommentOverlayContext'
import {
  SectionPanel,
  type SectionPanelCustomBodyRenderer,
  type SectionPanelProps,
} from './SectionPanel'
import { SectionDeck, type SectionDeckMeta } from './SectionDeck'
import { useWorkshopRewriteTrace } from './SectionAnnotationEditor'
import type { SectionRewriteTarget } from './useSectionRewrite'
import type { EditableField } from './marker-revision-reducer'
import {
  isStructuredSemanticSection,
  readSemanticTarget,
  type MarkerIssueWithSemantic,
} from './semantic-marker-target'
import { StoryFrameV2Board } from './StoryFrameV2Board'

// ── DOM polyfills needed by CM6 / annotation Range in jsdom ─────────────

const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
const originalRangeGetClientRects = Range.prototype.getClientRects

beforeEach(() => {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  }
  HTMLElement.prototype.scrollIntoView = vi.fn()
  if (typeof Range.prototype.getClientRects !== 'function') {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [],
    })
  }
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.stubGlobal('muses', {
    pipeline: {
      startBookBibleRevisionStream: vi.fn(async () => ({
        sessionId: 'session-1',
        baselineRevision: 'baseline-1',
        issueId: 'story-1',
        status: 'running' as const,
        candidate: '',
        changes: [],
        lastOpIndex: -1,
      })),
      acceptBookBibleRevision: vi.fn(async () => ({
        ok: true as const,
        content: 'Hello cosmos of legends and maps.',
        rebased: false,
        saveSeq: 10,
      })),
      stopBookBibleRevisionStream: vi.fn(async () => undefined),
      readWorkingSidecar: vi.fn(async () => null),
    },
  })
})

afterEach(() => {
  cleanup()
  HTMLElement.prototype.scrollIntoView = originalScrollIntoView
  if (originalRangeGetClientRects) {
    Range.prototype.getClientRects = originalRangeGetClientRects
  } else {
    delete (Range.prototype as { getClientRects?: unknown }).getClientRects
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// ── Fixtures ────────────────────────────────────────────────────────────

const STORY_TEXT = 'Hello world of legends and maps.'
const STORY_FROM = STORY_TEXT.indexOf('world')
const STORY_TO = STORY_FROM + 'world'.length

const storyIssue: MarkerIssue = {
  id: 'story-1',
  dimension: '世界一致性',
  severity: 'warn',
  section: 'storyFrame',
  evidence: 'world',
  description: 'needs a firmer rule',
  suggestion: 'rewrite world rule',
  anchor: { matchQuality: 'exact', charStart: STORY_FROM, charEnd: STORY_TO },
}

const ROLES_RAW = '---ROLE---\nname: 米可\n---CONTENT---\n观察癖与神秘感'
const ROLE_EVIDENCE = '观察癖'
const ROLES_FROM = ROLES_RAW.indexOf(ROLE_EVIDENCE)
const ROLES_TO = ROLES_FROM + ROLE_EVIDENCE.length

const rolesIssue: MarkerIssue = {
  id: 'role-1',
  dimension: '角色区分度',
  severity: 'warn',
  section: 'roles',
  evidence: ROLE_EVIDENCE,
  description: 'needs stronger contrast',
  suggestion: 'rewrite role tags',
  anchor: { matchQuality: 'exact', charStart: ROLES_FROM, charEnd: ROLES_TO },
}

const BOOK_RULES_RAW = 'tone: dark\n\n- 规则正文里的关键句必须更硬。'
const RULES_EVIDENCE = '关键句必须更硬'
const RULES_FROM = BOOK_RULES_RAW.indexOf(RULES_EVIDENCE)
const RULES_TO = RULES_FROM + RULES_EVIDENCE.length

const rulesIssue: MarkerIssue = {
  id: 'rule-1',
  dimension: '规则一致性',
  severity: 'info',
  section: 'bookRules',
  evidence: RULES_EVIDENCE,
  description: 'tighten the rule',
  suggestion: 'harden the rule sentence',
  anchor: { matchQuality: 'exact', charStart: RULES_FROM, charEnd: RULES_TO },
}

const VOLUME_EVIDENCE = '离开港口。'
const VOLUME_RAW = serializeVolumeMapDocument({
  volumes: [
    {
      id: 'V001',
      title: '出发',
      theme: '远航开局。',
      emotionalArc: '试探 → 立约。',
      objective: VOLUME_EVIDENCE,
      keyResults: ['集结船员'],
      bridgePromise: '下一卷进入永夜。',
      irreversibleEvent: '旧港航路关闭。',
    },
  ],
  pacingPrinciples: ['每卷至少一次关系逆转。'],
})

const volumeIssue: MarkerIssueWithSemantic = {
  id: 'vol-1',
  dimension: '长线承载力',
  severity: 'warn',
  section: 'volumeMap',
  evidence: VOLUME_EVIDENCE,
  description: 'volume objective needs punch',
  suggestion: 'rewrite objective',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: VOLUME_EVIDENCE.length },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'volume_map',
    volumeId: 'V001',
    field: 'objective',
  },
  semanticSourceHash: stableContentHash(VOLUME_RAW),
}

const HOOK_EVIDENCE = '钥匙'
const HOOK_RAW = serializeHookDocument([
  {
    id: 'H001',
    description: HOOK_EVIDENCE,
    type: 'mystery',
    status: 'planted',
    startChapter: 1,
    lastAdvancedChapter: 1,
    expectedPayoff: '卷末揭晓',
    payoffTiming: 'mid-arc',
    coreHook: true,
    notes: '',
  },
])

const hookIssue: MarkerIssueWithSemantic = {
  id: 'hook-1',
  dimension: '伏笔回收',
  severity: 'info',
  section: 'pendingHooks',
  evidence: HOOK_EVIDENCE,
  description: 'hook needs recovery note',
  suggestion: 'clarify recovery',
  anchor: {
    matchQuality: 'exact',
    charStart: 0,
    charEnd: HOOK_EVIDENCE.length,
    line: 1,
  },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'pending_hooks',
    recordId: 'H001',
    field: 'description',
  },
  semanticSourceHash: stableContentHash(HOOK_RAW),
}

function markerResultFor(issues: readonly MarkerIssue[]): MarkerResult {
  return {
    issues: [...issues],
    runId: 'run-rewrite-1',
    generatedAt: '2026-06-15T00:00:00.000Z',
    model: 'gpt-5.5',
    provider: 'opencode-go',
    promptRef: 'prompt',
    markerStatus: 'complete',
  }
}

const STRUCTURED_STORY_RAW = encodeStoryFrameDocumentV2({
  schemaVersion: 2,
  cards: [
    {
      id: 'theme_tone',
      theme: '可验证的主题',
      tone: '冷峻',
      emotionalPromise: '承诺',
      protagonistDirection: '前进',
    },
    {
      id: 'conflict_stakes',
      coreConflict: '冲突',
      stakes: '代价',
      protagonistEntryId: 'codex:character:lead',
      opponentEntryIds: ['codex:character:rival-a', 'codex:character:rival-b'],
    },
    { id: 'stage_layers', frontstage: '前台', backstage: '后台' },
    { id: 'ending_objective', finalImage: '终局', objective: '目标' },
  ],
})
const storySemanticRange = parseStoryFrameDocumentV2(STRUCTURED_STORY_RAW).sourceMap.entries.find(
  (entry) => (
    entry.target.section === 'story_frame'
    && entry.target.cardId === 'theme_tone'
    && entry.target.field === 'theme'
  ),
)?.range
if (!storySemanticRange) throw new Error('Expected Story Frame theme source-map range')
const storySemanticIssue: MarkerIssue = {
  ...storyIssue,
  id: 'story-semantic-1',
  evidence: '可验证的主题',
  anchor: {
    matchQuality: 'exact',
    charStart: storySemanticRange.from,
    charEnd: storySemanticRange.to,
    line: storySemanticRange.line,
  },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'story_frame',
    cardId: 'theme_tone',
    field: 'theme',
  },
  semanticSourceHash: stableContentHash(STRUCTURED_STORY_RAW),
}

function revisionFieldFor(issue: MarkerIssue): WorkshopSectionId {
  return issue.section
}

// ── Harness (comment-rail MarkersLoader + MarkerRevisionProvider) ───────

function makeChange(
  issue: MarkerIssue,
  newText: string,
): SectionRevisionChange {
  const oldText = issue.evidence
  const from = issue.anchor.charStart ?? 0
  const to = issue.anchor.charEnd ?? from + oldText.length
  return {
    id: 'change-1',
    from,
    to,
    oldText,
    newText,
  }
}

function makeOperation(
  issue: MarkerIssue,
  newText: string,
  baselineRevision = 'baseline-1',
): DraftAppliedEdit {
  const change = makeChange(issue, newText)
  return {
    beforeRevision: 'rev-a',
    afterRevision: 'rev-b',
    operation: {
      opId: 'op-1',
      toolCallId: 'call-1',
      attemptId: 'attempt-1',
      baselineRevision,
      issueIds: [issue.id],
      summary: 'revise',
      tool: 'replace_range',
      range: { charStart: change.from, charEnd: change.to },
      oldText: change.oldText,
      newText,
    },
    range: {
      baselineRevision,
      charStart: change.from,
      charEnd: change.to,
      lineStart: 1,
      lineEnd: 1,
    },
    stats: { added: newText.length, removed: change.oldText.length },
  }
}

/**
 * Renderer IPC receives the host-projected DraftAppliedEdit after a successful
 * semantic mutation (write_field / insert_list_item / delete_list_item).
 * Production `semantic-edit-tool` projects that into a minimal `replace_range`
 * edit; the model-facing semantic-only tool surface is covered by backend tests.
 */
function makeProjectedSemanticOperation(
  issue: MarkerIssueWithSemantic,
  newText: string,
  baselineRevision = 'baseline-1',
): DraftAppliedEdit {
  if (
    issue.semanticTargetAvailable !== true
    || !issue.semanticTarget
    || !issue.semanticSourceHash
  ) {
    throw new Error('semantic projection requires available target + source hash')
  }
  const oldText = issue.evidence
  return {
    beforeRevision: 'rev-a',
    afterRevision: 'rev-b',
    operation: {
      opId: 'op-sem-1',
      toolCallId: 'call-sem-1',
      attemptId: 'attempt-1',
      baselineRevision,
      issueIds: [issue.id],
      summary: 'projected semantic mutation',
      tool: 'replace_range',
      range: { charStart: 0, charEnd: oldText.length },
      oldText,
      newText,
    },
    range: {
      baselineRevision,
      charStart: 0,
      charEnd: oldText.length,
      lineStart: 1,
      lineEnd: 1,
    },
    stats: { added: newText.length, removed: oldText.length },
  }
}

function makeSemanticFieldChange(
  issue: MarkerIssue,
  newText: string,
  id: string,
  baseline: string,
): SectionRevisionChange {
  const oldText = issue.evidence
  const from = baseline.indexOf(oldText)
  if (from < 0) {
    throw new Error(`semantic evidence not found in baseline: ${oldText}`)
  }
  return {
    id,
    from,
    to: from + oldText.length,
    oldText,
    newText,
  }
}

function assertSemanticSessionReady(issue: MarkerIssue): MarkerIssueWithSemantic {
  if (!isStructuredSemanticSection(issue.section)) {
    throw new Error(`expected Hook/volume issue, got ${issue.section}`)
  }
  const extended = issue as MarkerIssueWithSemantic
  if (
    extended.semanticTargetAvailable !== true
    || !extended.semanticTarget
    || !extended.semanticSourceHash
  ) {
    throw new Error('Hook/volume session requires semanticTarget + matching source hash')
  }
  return extended
}

function MarkersLoader({
  children,
  issues,
  startStream = false,
  sessionId = 'session-1',
}: {
  children: ReactNode
  issues: readonly MarkerIssue[]
  startStream?: boolean
  sessionId?: string
}) {
  const { dispatch } = useMarkerRevision()
  const loadedRef = useRef(false)
  useEffect(() => {
    if (loadedRef.current) return
    loadedRef.current = true
    const issueStates: MarkerIssueStates = {}
    for (const issue of issues) issueStates[issue.id] = 'open'
    dispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 0,
      revision: 1,
      markerResult: markerResultFor(issues),
      issueStates,
    })
    if (startStream) {
      const first = issues[0]
      if (first) {
        const section = revisionFieldFor(first)
        dispatch({
          type: 'START_AI_REVISE',
          issueId: first.id,
          section,
          sessionId,
          baselineRevision: 'baseline-1',
        })
      }
    }
  }, [dispatch, issues, startStream, sessionId])
  return <>{children}</>
}

type TerminalStatus = 'reviewing' | 'no_change' | 'failed' | 'aborted' | 'conflict'
type LegacyDoneStatus = 'complete' | 'error' | 'aborted' | TerminalStatus

function mapDoneStatus(status: LegacyDoneStatus): TerminalStatus {
  if (status === 'complete') return 'reviewing'
  if (status === 'error') return 'failed'
  return status
}

function StreamDriver({
  baseline,
  children,
}: {
  baseline: string
  children: (api: {
    start: (issue: MarkerIssue, sessionId?: string) => void
    delta: (text: string, sessionId?: string, projectionIssue?: MarkerIssue) => void
    done: (
      status: LegacyDoneStatus,
      sessionId?: string,
      reason?: string,
    ) => void
  }) => ReactNode
}) {
  const { dispatch } = useMarkerRevision()
  const lastIssueRef = useRef<MarkerIssue | null>(null)
  const lastOpIndexRef = useRef(-1)
  const api = {
    start: (issue: MarkerIssue, sessionId = 'session-1') => {
      if (isStructuredSemanticSection(issue.section)) {
        assertSemanticSessionReady(issue)
      }
      lastIssueRef.current = issue
      lastOpIndexRef.current = -1
      const section = revisionFieldFor(issue)
      dispatch({
        type: 'START_AI_REVISE',
        issueId: issue.id,
        section,
        sessionId,
        baselineRevision: 'baseline-1',
      })
    },
    delta: (text: string, sessionId = 'session-1', projectionIssue?: MarkerIssue) => {
      const issue = projectionIssue ?? lastIssueRef.current
      if (!issue) throw new Error('delta before start')
      const opIndex = lastOpIndexRef.current + 1
      lastOpIndexRef.current = opIndex
      if (isStructuredSemanticSection(issue.section)) {
        // Hook/volume sessions still require semantic readiness; the IPC op is
        // the projected replace_range DraftAppliedEdit (not a fabricated write_field).
        const semantic = assertSemanticSessionReady(issue)
        dispatch({
          type: 'AI_REVISE_OPERATION',
          sessionId,
          opIndex,
          operation: makeProjectedSemanticOperation(semantic, text),
          changes: [makeSemanticFieldChange(semantic, text, `change-${opIndex + 1}`, baseline)],
        })
        return
      }
      const change = { ...makeChange(issue, text), id: `change-${opIndex + 1}` }
      dispatch({
        type: 'AI_REVISE_OPERATION',
        sessionId,
        opIndex,
        operation: makeOperation(issue, text),
        changes: [change],
      })
    },
    done: (
      status: LegacyDoneStatus,
      sessionId = 'session-1',
      reason?: string,
    ) => {
      dispatch({
        type: 'AI_REVISE_DONE',
        sessionId,
        status: mapDoneStatus(status),
        ...(reason !== undefined ? { reason } : {}),
      })
    },
  }
  return <>{children(api)}</>
}

function harness(opts: {
  field: WorkshopSectionId
  value: string
  issues: readonly MarkerIssue[]
  startStream?: boolean
  isEditing?: boolean
  onAcceptRevision?: (field: WorkshopSectionId, merged: string, saveSeq: number) => void
  annotationOff?: boolean
}) {
  const issues = opts.issues
  const onAcceptRevision = opts.onAcceptRevision

  function PanelShell() {
    const [editing, setEditing] = useState(opts.isEditing ?? false)
    const [editValue, setEditValue] = useState<string | null>(
      opts.isEditing ? opts.value : null,
    )
    return (
      <SectionPanel
        field={opts.field}
        value={opts.value}
        isActive
        isEditing={editing}
        editValue={editValue}
        onEditChange={(_field, next) => setEditValue(next)}
        onToggleEdit={() => {
          setEditing((prev) => {
            const next = !prev
            setEditValue(next ? opts.value : null)
            return next
          })
        }}
        collapsible={false}
        disabled={false}
        markerIssues={issues}
        markerIssueStates={Object.fromEntries(
          issues.map((issue) => [issue.id, 'open' as const]),
        )}
        bookId="book-1"
        {...(onAcceptRevision ? { onAcceptRevision } : {})}
      />
    )
  }

  function MaybeCloseAnnotation({ children }: { children: ReactNode }) {
    const { state } = useMarkerRevision()
    useEffect(() => {
      if (!opts.annotationOff) return
      // Wait until markers have loaded so annotation auto-opens, then close it.
      if (state.mode !== 'loaded') return
      const btn = document.querySelector<HTMLButtonElement>('.aw-section-annot-btn.is-on')
      btn?.click()
    }, [state.mode])
    return <>{children}</>
  }

  return (
    <MarkerRevisionProvider>
      <MarkersLoader issues={issues} startStream={opts.startStream ?? false}>
        <MaybeCloseAnnotation>
          <PanelShell />
        </MaybeCloseAnnotation>
      </MarkersLoader>
    </MarkerRevisionProvider>
  )
}

function harnessWithDriver(opts: {
  field: Exclude<WorkshopSectionId, 'synopsis'>
  value: string
  issues: readonly MarkerIssue[]
  issueStates?: MarkerIssueStates
  onAcceptRevision?: (field: WorkshopSectionId, merged: string, saveSeq: number) => void
  annotationOff?: boolean
  withCommentOverlay?: boolean
  customBody?: SectionPanelProps['customBody']
  requestIssueId?: string
}) {
  let driver: {
    start: (issue: MarkerIssue, sessionId?: string) => void
    delta: (text: string, sessionId?: string, projectionIssue?: MarkerIssue) => void
    done: (
      status: LegacyDoneStatus,
      sessionId?: string,
      reason?: string,
    ) => void
  } | null = null

  function PanelShell() {
    const [editing, setEditing] = useState(false)
    const [editValue, setEditValue] = useState<string | null>(null)
    const deckRef = useRef<HTMLDivElement | null>(null)
    const marker = useMarkerRevision()
    useEffect(() => {
      if (
        !opts.requestIssueId
        || marker.state.mode !== 'loaded'
        || marker.state.scrollRequest?.issueId === opts.requestIssueId
      ) return
      marker.dispatch({ type: 'SCROLL_TO_ISSUE', issueId: opts.requestIssueId })
    }, [marker, opts.requestIssueId])
    const panel = (
      <SectionPanel
        field={opts.field}
        value={opts.value}
        isActive
        isEditing={editing}
        editValue={editValue}
        onEditChange={(_field, next) => setEditValue(next)}
        onToggleEdit={() => {
          setEditing((prev) => {
            const next = !prev
            setEditValue(next ? opts.value : null)
            return next
          })
        }}
        collapsible={false}
        disabled={false}
        markerIssues={opts.issues}
        markerIssueStates={opts.issueStates ?? Object.fromEntries(
          opts.issues.map((issue) => [issue.id, 'open' as const]),
        )}
        bookId="book-1"
        {...(opts.customBody !== undefined ? { customBody: opts.customBody } : {})}
        {...(opts.onAcceptRevision
          ? { onAcceptRevision: opts.onAcceptRevision }
          : {})}
      />
    )
    if (!opts.withCommentOverlay) return panel
    return (
      <div ref={deckRef} className="aw-deck">
        <CommentOverlayProvider
          activeSection={opts.field}
          scopeKey={`rewrite-slot-${opts.field}`}
          deckRef={deckRef}
        >
          <div className="aw-deck-viewport">
            <div className="aw-section-canvas">{panel}</div>
          </div>
        </CommentOverlayProvider>
      </div>
    )
  }

  const ui = (
    <MarkerRevisionProvider>
      <MarkersLoader issues={opts.issues} startStream={false}>
        <StreamDriver baseline={opts.value}>
          {(api) => {
            driver = api
            return <PanelShell />
          }}
        </StreamDriver>
      </MarkersLoader>
    </MarkerRevisionProvider>
  )

  return {
    ui,
    getDriver: () => {
      if (!driver) throw new Error('stream driver not ready')
      return driver
    },
  }
}

async function waitForRewriteHost(root: ParentNode = document): Promise<HTMLElement> {
  await waitFor(() => {
    expect(root.querySelector('.rx-host')).not.toBeNull()
  })
  return root.querySelector('.rx-host') as HTMLElement
}

async function waitForToolbar(root: ParentNode = document): Promise<HTMLElement> {
  await waitFor(() => {
    expect(root.querySelector('.rx-toolbar')).not.toBeNull()
  })
  return root.querySelector('.rx-toolbar') as HTMLElement
}

function makeRewriteTarget(opts: {
  streamId: string
  phase: 'streaming' | 'done' | 'error'
  candidate: string
  originalText: string
  terminalStatus?: 'complete' | 'error' | 'aborted' | null
  error?: string
}): SectionRewriteTarget {
  const changes: SectionRevisionChange[] = opts.candidate
    ? [{
        id: 'change-1',
        from: STORY_FROM,
        to: STORY_TO,
        oldText: opts.originalText,
        newText: opts.candidate,
      }]
    : []
  return {
    slot: {
      issueId: 'story-1',
      sessionId: opts.streamId,
      streamId: opts.streamId,
      section: 'storyFrame',
      phase: opts.phase,
      terminalStatus: opts.terminalStatus ?? null,
      changes,
      charCount: opts.candidate.length,
      candidate: opts.candidate,
      view: 'new',
      anchor: {
        matchQuality: 'exact',
        charStart: STORY_FROM,
        charEnd: STORY_TO,
      },
      originalText: opts.originalText,
      anchorResolved: true,
      ...(opts.error !== undefined ? { error: opts.error } : {}),
    },
    onToggleView: vi.fn(),
    onAccept: vi.fn(),
    onRestore: vi.fn(),
    onStop: vi.fn(),
    onRetry: vi.fn(),
  }
}

// ── Cases ───────────────────────────────────────────────────────────────

describe('useWorkshopRewriteTrace lifecycle', () => {
  it('11a. empty streaming candidate stays ready past 45ms; first delta reveals (not instant settle)', () => {
    vi.useFakeTimers()
    const streamId = 'stream-empty'
    const base = makeRewriteTarget({
      streamId,
      phase: 'streaming',
      candidate: '',
      originalText: 'world',
    })

    try {
      const { result, rerender } = renderHook(
        ({ target }) => useWorkshopRewriteTrace(target),
        { initialProps: { target: base } },
      )

      expect(result.current).toMatchObject({
        phase: 'covering',
        revealedChars: 0,
        targetChars: 0,
      })

      act(() => {
        vi.advanceTimersByTime(90)
      })
      expect(result.current).toMatchObject({
        phase: 'covering',
        revealedChars: 0,
        targetChars: 0,
      })

      rerender({
        target: makeRewriteTarget({
          streamId,
          phase: 'streaming',
          candidate: 'cosmos',
          originalText: 'world',
        }),
      })

      act(() => {
        vi.advanceTimersByTime(45)
      })

      expect(result.current?.phase).toBe('revealing')
      expect(result.current?.revealedChars).toBeGreaterThan(0)
      expect(result.current?.revealedChars).toBeLessThan('cosmos'.length)
      expect(result.current?.targetChars).toBe('cosmos'.length)
    } finally {
      vi.useRealTimers()
    }
  })

  it('11b. after catch-up settle, later delta re-arms reveal monotonically', () => {
    vi.useFakeTimers()
    const streamId = 'stream-grow'

    try {
      const { result, rerender } = renderHook(
        ({ target }) => useWorkshopRewriteTrace(target),
        {
          initialProps: {
            target: makeRewriteTarget({
              streamId,
              phase: 'streaming',
              candidate: 'ab',
              originalText: 'world',
            }),
          },
        },
      )

      act(() => {
        vi.advanceTimersByTime(45 * 20)
      })
      expect(result.current).toMatchObject({
        phase: 'settled',
        revealedChars: 2,
        targetChars: 2,
      })

      rerender({
        target: makeRewriteTarget({
          streamId,
          phase: 'streaming',
          candidate: 'abcdef',
          originalText: 'world',
        }),
      })

      act(() => {
        vi.advanceTimersByTime(45)
      })

      expect(result.current?.phase).toBe('revealing')
      expect(result.current?.revealedChars).toBeGreaterThanOrEqual(2)
      expect(result.current?.revealedChars).toBeLessThan(6)
      expect(result.current?.targetChars).toBe(6)
    } finally {
      vi.useRealTimers()
    }
  })

  it('11c. done/error/unmount clear the 45ms interval; reduced motion never starts it', () => {
    vi.useFakeTimers()

    try {
      const streamId = 'stream-clear'
      const { rerender, unmount } = renderHook(
        ({ target }) => useWorkshopRewriteTrace(target),
        {
          initialProps: {
            target: makeRewriteTarget({
              streamId,
              phase: 'streaming',
              candidate: 'cosmos',
              originalText: 'world',
            }),
          },
        },
      )
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      rerender({
        target: makeRewriteTarget({
          streamId,
          phase: 'done',
          candidate: 'cosmos',
          originalText: 'world',
          terminalStatus: 'complete',
        }),
      })
      expect(vi.getTimerCount()).toBe(0)

      rerender({
        target: makeRewriteTarget({
          streamId: 'stream-err',
          phase: 'streaming',
          candidate: 'x',
          originalText: 'world',
        }),
      })
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      rerender({
        target: makeRewriteTarget({
          streamId: 'stream-err',
          phase: 'error',
          candidate: 'x',
          originalText: 'world',
          terminalStatus: 'error',
          error: 'boom',
        }),
      })
      expect(vi.getTimerCount()).toBe(0)

      rerender({
        target: makeRewriteTarget({
          streamId: 'stream-unmount',
          phase: 'streaming',
          candidate: 'y',
          originalText: 'world',
        }),
      })
      expect(vi.getTimerCount()).toBeGreaterThan(0)
      unmount()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }

    const matchMedia = vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    vi.stubGlobal('matchMedia', matchMedia)
    vi.useFakeTimers()
    try {
      const before = vi.getTimerCount()
      const { result } = renderHook(() =>
        useWorkshopRewriteTrace(
          makeRewriteTarget({
            streamId: 'stream-reduced',
            phase: 'streaming',
            candidate: 'cosmos',
            originalText: 'world',
          }),
        ),
      )
      expect(vi.getTimerCount()).toBe(before)
      expect(result.current).toMatchObject({
        phase: 'settled',
        revealedChars: 'cosmos'.length,
        targetChars: 'cosmos'.length,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('11d. candidate growth on the same stream does not restart the reveal interval', () => {
    vi.useFakeTimers()
    const setIntervalSpy = vi.spyOn(window, 'setInterval')
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval')
    const streamId = 'stream-stable-timer'

    try {
      const { rerender } = renderHook(
        ({ target }) => useWorkshopRewriteTrace(target),
        {
          initialProps: {
            target: makeRewriteTarget({
              streamId,
              phase: 'streaming',
              candidate: '',
              originalText: 'world',
            }),
          },
        },
      )

      expect(setIntervalSpy.mock.calls.filter(([, ms]) => ms === 45)).toHaveLength(1)

      rerender({
        target: makeRewriteTarget({
          streamId,
          phase: 'streaming',
          candidate: 'co',
          originalText: 'world',
        }),
      })
      rerender({
        target: makeRewriteTarget({
          streamId,
          phase: 'streaming',
          candidate: 'cosmos',
          originalText: 'world',
        }),
      })

      expect(setIntervalSpy.mock.calls.filter(([, ms]) => ms === 45)).toHaveLength(1)
      expect(clearIntervalSpy).not.toHaveBeenCalled()
    } finally {
      setIntervalSpy.mockRestore()
      clearIntervalSpy.mockRestore()
      vi.useRealTimers()
    }
  })

})

describe('SectionPanel rewrite slot renderer', () => {
  it('keeps custom structured bodies inside the rewrite surface and exposes scoped locate context', async () => {
    const customBody: SectionPanelCustomBodyRenderer = (context) => (
      <div data-testid="custom-story-context">
        <output>
          {context.scrollRequest?.issueId ?? 'none'}:{context.scrollIssue?.id ?? 'none'}
        </output>
        <output data-testid="custom-story-display-value">{context.displayValue}</output>
        {context.markerIssue && context.renderMarkerIssueCard
          ? <div data-testid="custom-inline-marker">
              {context.renderMarkerIssueCard(context.markerIssue)}
            </div>
          : null}
      </div>
    )
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STRUCTURED_STORY_RAW,
      issues: [storySemanticIssue],
      customBody,
      requestIssueId: storySemanticIssue.id,
    })
    const { container } = render(ui)

    await waitFor(() => {
      expect(screen.getByTestId('custom-story-context')).toHaveTextContent(
        `${storySemanticIssue.id}:${storySemanticIssue.id}`,
      )
    })
    expect(screen.getByTestId('custom-inline-marker')).toHaveTextContent(
      storySemanticIssue.description,
    )
    expect(screen.getByTestId('custom-story-display-value')).toHaveTextContent(
      '可验证的主题',
    )
    expect(container.querySelector('.aw-comment-overlay')).toBeNull()

    act(() => {
      getDriver().start(storySemanticIssue)
      getDriver().delta('firmer theme')
      getDriver().done('complete')
    })

    const toolbar = await waitForToolbar(container)
    expect(within(toolbar).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '放弃并还原' })).toBeInTheDocument()
    expect(container.querySelector('.aw-section-custom-body')).not.toBeNull()
    expect(container.querySelector('.aw-structured-revise-toolbar')).not.toBeNull()
    await waitFor(() => {
      expect(screen.getByTestId('custom-story-display-value')).toHaveTextContent(
        'firmer theme',
      )
    })

    fireEvent.click(within(toolbar).getByRole('button', { name: '看原文' }))
    await waitFor(() => {
      expect(screen.getByTestId('custom-story-display-value')).toHaveTextContent(
        '可验证的主题',
      )
      expect(screen.getByTestId('custom-story-display-value')).not.toHaveTextContent(
        'firmer theme',
      )
    })

    fireEvent.click(within(toolbar).getByRole('button', { name: '看改文' }))
    await waitFor(() => {
      expect(screen.getByTestId('custom-story-display-value')).toHaveTextContent(
        'firmer theme',
      )
    })
  })

  it('keeps the existing JSX-node customBody API backward compatible', () => {
    const { ui } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [],
      customBody: <div data-testid="legacy-custom-body">legacy body</div>,
    })
    render(ui)

    expect(screen.getByTestId('legacy-custom-body')).toHaveTextContent('legacy body')
  })

  it('1. markdown streaming slot renders one rx-host cover/reveal; streamRegion highlight is gone', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
    })

    const host = await waitFor(() => {
      const el = container.querySelector('.aw-cm-host')
      expect(el).not.toBeNull()
      return el as HTMLElement
    })
    const rx = await waitForRewriteHost(host)
    expect(host.querySelectorAll('.rx-host')).toHaveLength(1)
    expect(rx.querySelector('.rx-bar, .rx-ghost, .rx-trace')).not.toBeNull()
    expect(container.querySelector('.aw-cm-stream-region')).toBeNull()

    const toolbar = await waitForToolbar(container)
    expect(toolbar).toHaveAttribute('aria-label', 'AI 润色')
    expect(within(toolbar).getByText(/显影中/)).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '停止生成' })).toBeInTheDocument()
  })

  it('2. done phase settles candidate text and exposes 接受/还原/重试/看原文', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })

    const toolbar = await waitForToolbar(container)
    expect(within(toolbar).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '放弃并还原' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '重试生成' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '看原文' })).toBeInTheDocument()

    const inlineCard = await waitFor(() => {
      const card = container.querySelector('.aw-marker-card:not(.aw-marker-card-rail)')
      expect(card).not.toBeNull()
      return card as HTMLElement
    })
    expect(
      toolbar.compareDocumentPosition(inlineCard) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    await waitFor(() => {
      const host = container.querySelector('.rx-host')
      expect(host?.textContent).toContain('cosmos')
    })
  })

  it('3. 看原文 shows original; 看改文 restores candidate; verdict controls stay', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })

    const toolbar = await waitForToolbar(container)
    fireEvent.click(within(toolbar).getByRole('button', { name: '看原文' }))

    await waitFor(() => {
      expect(container.querySelector('.rx-host')?.textContent).toContain('world')
      expect(container.querySelector('.rx-host')?.textContent).not.toContain('cosmos')
    })
    expect(within(toolbar).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '放弃并还原' })).toBeInTheDocument()

    fireEvent.click(within(toolbar).getByRole('button', { name: '看改文' }))
    await waitFor(() => {
      expect(container.querySelector('.rx-host')?.textContent).toContain('cosmos')
    })
  })

  it('4-fail-closed. roles card AI 改 is disabled with 该板块改写适配中 note', async () => {
    const { container } = render(
      harness({
        field: 'roles',
        value: ROLES_RAW,
        issues: [rolesIssue],
      }),
    )
    await waitFor(() => {
      expect(container.querySelector('.aw-marker-revision-note')).not.toBeNull()
    })
    expect(container.textContent ?? '').toContain('该板块改写适配中')
    const ai = within(container.querySelector('.aw-marker-card-rail') as HTMLElement)
      .getByRole('button', { name: 'AI 改' })
    expect(ai).toBeDisabled()
  })

  it('4. roles structured surface is fail-closed — no rewrite host even with reducer session', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'roles',
      value: ROLES_RAW,
      issues: [rolesIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(rolesIssue)
      getDriver().delta('洞察力')
    })
    await waitFor(() => {
      expect(container.textContent ?? '').toContain('该板块改写适配中')
    })
    expect(container.querySelector('.rx-host, .aw-rewrite-fallback, .rx-toolbar')).toBeNull()
  })

  it('4-bookRules. bookRules structured surface is fail-closed — no rewrite host', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'bookRules',
      value: BOOK_RULES_RAW,
      issues: [rulesIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(rulesIssue)
      getDriver().delta('关键句必须绝对硬。')
    })
    await waitFor(() => {
      expect(container.textContent ?? '').toContain('该板块改写适配中')
    })
    expect(container.querySelector('.rx-host, .aw-rewrite-fallback, .rx-toolbar')).toBeNull()
  })

  it('4b. volumeMap projects revised body + shared rx — toolbar only, no CM6/raw', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'volumeMap',
      value: VOLUME_RAW,
      issues: [volumeIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(volumeIssue)
      getDriver().delta('驶离港口。')
      getDriver().done('reviewing')
    })
    const toolbar = await waitForToolbar(container)
    expect(within(toolbar).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '放弃并还原' })).toBeInTheDocument()
    expect(container.querySelector('.aw-semantic-rewrite-review')).toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(container.querySelector('.aw-rewrite-fallback')).toBeNull()
    const host = await waitForRewriteHost(container)
    expect(host.closest('[data-semantic-field="objective"]')).not.toBeNull()
    expect(host.textContent ?? '').toContain('驶离港口。')
    expect(host.textContent ?? '').not.toContain('离开港口。')
    expect(container.textContent ?? '').not.toContain('该板块改写适配中')
  })

  it('4c. volumeMap reviewing keeps WYSIWYG candidate when annotation is toggled off', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'volumeMap',
      value: VOLUME_RAW,
      issues: [volumeIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(volumeIssue)
      getDriver().delta('驶离港口。')
      getDriver().done('reviewing')
    })
    const host = await waitForRewriteHost(container)
    expect(host.textContent ?? '').toContain('驶离港口。')
    await waitForToolbar(container)

    const annotationToggle = container.querySelector<HTMLButtonElement>(
      '.aw-section-annot-btn',
    )
    expect(annotationToggle).not.toBeNull()
    // During reviewing the toggle must be locked OR candidate must survive a click.
    if (annotationToggle && !annotationToggle.disabled) {
      await userEvent.click(annotationToggle)
    } else {
      expect(annotationToggle).toBeDisabled()
    }

    await waitFor(() => {
      expect(container.querySelector('.rx-toolbar')).not.toBeNull()
      const still = container.querySelector('.rx-host')
      expect(still?.textContent ?? '').toContain('驶离港口。')
    })
  })

  it('4d. volumeMap keeps a closed rewrite owner without restoring its mark or hover anchor', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'volumeMap',
      value: VOLUME_RAW,
      issues: [volumeIssue],
      issueStates: { [volumeIssue.id]: 'dismissed' },
      withCommentOverlay: true,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(volumeIssue)
      getDriver().delta('驶离港口。')
      getDriver().done('reviewing')
    })

    await waitForToolbar(container)
    const host = await waitForRewriteHost(container)
    expect(host.closest('[data-semantic-field="objective"]')).not.toBeNull()
    expect(host.textContent ?? '').toContain('驶离港口。')
    const objective = host.closest<HTMLElement>('[data-semantic-field="objective"]')!
    expect(objective).not.toHaveClass('aw-volume-mark')
    expect(objective).not.toHaveAttribute('data-comment-issue-ids')
  })

  it('5. unresolved issue anchor uses validated OPERATION; legacy fallback stays removed', async () => {
    const unresolved: MarkerIssue = {
      ...storyIssue,
      anchor: { matchQuality: 'none' },
    }
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [unresolved],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(unresolved)
      // Reviser operations carry their own validated range. The Marker issue
      // anchor is not a second source of truth for the CM6 projection.
      getDriver().delta('mystery', 'session-1', storyIssue)
      getDriver().done('reviewing')
    })

    const host = await waitForRewriteHost(container)
    await waitFor(() => expect(host.textContent).toContain('mystery'))
    expect(container.querySelector('.aw-cm-host .rx-toolbar')).not.toBeNull()
    expect(container.querySelector('.aw-rewrite-fallback')).toBeNull()
  })

  it('6. accept lands onContentAccepted(merged) and unmounts; 还原 restores and unmounts', async () => {
    const onAcceptRevision = vi.fn()
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
      onAcceptRevision,
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })

    const toolbar = await waitForToolbar(container)
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: '接受修改' }))
    })

    await waitFor(() => {
      expect(onAcceptRevision).toHaveBeenCalledTimes(1)
    })
    const merged = onAcceptRevision.mock.calls[0]![1] as string
    expect(merged).toBe(
      STORY_TEXT.slice(0, STORY_FROM) + 'cosmos' + STORY_TEXT.slice(STORY_TO),
    )
    await waitFor(() => {
      expect(container.querySelector('.rx-host')).toBeNull()
      expect(container.querySelector('.rx-toolbar')).toBeNull()
    })

    // Restore path on a fresh stream.
    cleanup()
    const { ui: ui2, getDriver: getDriver2 } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container: c2 } = render(ui2)
    act(() => {
      getDriver2().start(storyIssue, 'stream-2')
      getDriver2().delta('cosmos', 'stream-2')
      getDriver2().done('complete', 'stream-2')
    })
    const toolbar2 = await waitForToolbar(c2)
    await act(async () => {
      fireEvent.click(within(toolbar2).getByRole('button', { name: '放弃并还原' }))
    })
    await waitFor(() => {
      expect(c2.querySelector('.rx-host')).toBeNull()
      expect(c2.querySelector('.rx-toolbar')).toBeNull()
    })
  })

  it('7. read-mode markdown + AI start force-enables annotation; OPERATION hosts CM6 surface', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    render(ui)

    const annotationToggle = await screen.findByRole('button', { name: '关闭批注模式' })
    await userEvent.click(annotationToggle)
    await waitFor(() => {
      expect(document.querySelector('.aw-section-content')).not.toBeNull()
    })
    expect(document.querySelector('.aw-cm-host')).toBeNull()

    const aiBtn = await screen.findByRole('button', { name: 'AI 改' })
    await userEvent.click(aiBtn)

    await waitFor(() => {
      expect(document.querySelector('.aw-cm-host')).not.toBeNull()
    })
    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
    })
    await waitForRewriteHost(document.querySelector('.aw-cm-host') as HTMLElement)
    expect(document.querySelector('.aw-cm-host .rx-toolbar')).not.toBeNull()
  })

  it('8. pendingHooks projects revised body + shared rx toolbar — no CM6/raw editor', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'pendingHooks',
      value: HOOK_RAW,
      issues: [hookIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(hookIssue)
      getDriver().delta('银钥')
      getDriver().done('reviewing')
    })
    const toolbar = await waitForToolbar(container)
    expect(container.querySelectorAll('.rx-toolbar')).toHaveLength(1)
    expect(within(toolbar).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '放弃并还原' })).toBeInTheDocument()
    expect(container.querySelector('.aw-semantic-rewrite-review')).toBeNull()
    expect(container.querySelector('.aw-cm-host, .aw-rewrite-fallback')).toBeNull()
    const host = await waitForRewriteHost(container)
    expect(host.closest('[data-semantic-field="description"]')).not.toBeNull()
    expect(host.textContent ?? '').toContain('银钥')
    expect(host.textContent ?? '').not.toContain(HOOK_EVIDENCE)
    expect(container.textContent ?? '').not.toContain('该板块改写适配中')
  })

  it('8b. pendingHooks keeps the active rewrite owner when persisted state is not open', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function rewriteOwnerRect(this: HTMLElement) {
        if (this.classList.contains('aw-deck')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-deck-viewport')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-section-canvas')) return new DOMRect(20, 80, 620, 480)
        if (this.classList.contains('aw-floating-comment-panel')) {
          return new DOMRect(0, 0, 365, 180)
        }
        if (this.getAttribute('data-semantic-field') === 'description') {
          return new DOMRect(50, 140, 200, 24)
        }
        return new DOMRect(0, 0, 0, 0)
      },
    )
    const { ui, getDriver } = harnessWithDriver({
      field: 'pendingHooks',
      value: HOOK_RAW,
      issues: [hookIssue],
      issueStates: { [hookIssue.id]: 'dismissed' },
      withCommentOverlay: true,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(hookIssue)
      getDriver().delta('银钥')
      getDriver().done('reviewing')
    })

    await waitForToolbar(container)
    const host = await waitForRewriteHost(container)
    expect(host.closest('[data-semantic-field="description"]')).not.toBeNull()
    expect(host.textContent ?? '').toContain('银钥')
    const field = host.closest<HTMLElement>('[data-semantic-field="description"]')!
    expect(field).not.toHaveClass('aw-hook-mark')
    expect(field).not.toHaveAttribute('data-comment-issue-ids')
    Object.defineProperty(field, 'getClientRects', {
      configurable: true,
      value: () => [new DOMRect(50, 140, 200, 24)],
    })
    fireEvent.pointerMove(field, { clientX: 60, clientY: 150 })
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 32))
    })
    expect(document.querySelector('.aw-floating-comment-panel')).toBeNull()
  })

  it('9. aria-live announces phase transitions only; reduced motion settles without ticking reveal', async () => {
    const matchMedia = vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    vi.stubGlobal('matchMedia', matchMedia)

    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
    })

    await waitFor(() => {
      // Prefer the rewrite-owned live region — CM6 also mounts an empty
      // aria-live="polite" announcer that would otherwise win querySelector.
      const live = container.querySelector('.aw-sr-only[aria-live="polite"]')
      expect(live).not.toBeNull()
      expect(live?.textContent).toMatch(/改写/)
      // Candidate deltas must never become live-region text.
      expect(live?.textContent).not.toContain('cosmos')
    })

    // Reduced motion → settled cover (no covering/revealing tick required).
    await waitFor(() => {
      const host = container.querySelector('.rx-host')
      expect(host).not.toBeNull()
      // Settled shows candidate directly (trace view), not a covering bar ghost.
      expect(host?.textContent).toContain('cosmos')
    })

    act(() => {
      getDriver().done('complete')
    })

    await waitFor(() => {
      const live = container.querySelector('.aw-sr-only[aria-live="polite"]')
      expect(live?.textContent).toMatch(/完成|确认/)
      expect(live?.textContent).not.toContain('cosmos')
    })
  })

  it('10. accept projection throw is consumed at toolbar boundary; slot stays open', async () => {
    const sentinel = new Error('projection-sentinel')
    const onAcceptRevision = vi.fn(() => {
      throw sentinel
    })
    const unhandled: unknown[] = []
    const onUnhandled = (event: PromiseRejectionEvent) => {
      unhandled.push(event.reason)
      event.preventDefault()
    }
    window.addEventListener('unhandledrejection', onUnhandled)

    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
      onAcceptRevision,
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })

    const toolbar = await waitForToolbar(container)
    const acceptBtn = within(toolbar).getByRole('button', { name: '接受修改' })

    await act(async () => {
      fireEvent.click(acceptBtn)
    })

    await waitFor(() => {
      expect(onAcceptRevision).toHaveBeenCalledTimes(1)
      expect(vi.mocked(console.warn)).toHaveBeenCalledWith(
        expect.stringMatching(/rewrite|accept|lifecycle|toolbar/i),
        expect.anything(),
      )
    })
    expect(unhandled).toEqual([])
    // Completed slot remains — no AI_REVISE_ACCEPT landed.
    expect(within(toolbar).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    expect(container.querySelector('.rx-host')).not.toBeNull()
    expect(container.querySelector('.rx-toolbar')).not.toBeNull()

    window.removeEventListener('unhandledrejection', onUnhandled)
  })

  it('12a. failed terminal clears rewrite surface; card shows 改写失败; original stays', async () => {
    const unresolved: MarkerIssue = {
      ...storyIssue,
      anchor: { matchQuality: 'none' },
    }
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [unresolved],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(unresolved)
      getDriver().delta('mystery')
      getDriver().done('failed', 'session-1', 'boom')
    })

    await waitFor(() => {
      expect(container.querySelector('.rx-host, .aw-rewrite-fallback')).toBeNull()
      expect(container.querySelector('.aw-marker-revision-status.is-failed')).not.toBeNull()
    })
    expect(container.textContent ?? '').toContain('改写失败')
    expect(container.textContent ?? '').toContain('boom')
    expect(container.textContent ?? '').toContain('Hello world of legends')
    expect(container.textContent ?? '').not.toContain('mystery')
  })

  it('12b. aborted volume terminal clears rewrite surface; original volume content remains', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'volumeMap',
      value: VOLUME_RAW,
      issues: [volumeIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(volumeIssue)
      getDriver().delta('驶离港口。')
      getDriver().done('aborted')
    })

    await waitFor(() => {
      expect(container.querySelector('.aw-semantic-rewrite-review, .aw-rewrite-slot, .rx-host, .rx-toolbar')).toBeNull()
      expect(container.querySelector('.aw-marker-revision-status.is-aborted')).not.toBeNull()
    })
    expect(container.textContent ?? '').toContain('改写已取消')
    expect(container.textContent ?? '').toContain('离开港口')
    expect(container.querySelector('.rx-host, .aw-cm-host .rx-toolbar')).toBeNull()
  })
})

// ── Task 5: lifecycle + structured-target integration lock ──────────────

function assertNoCardStreamDom(root: ParentNode = document): void {
  expect(root.querySelector('.aw-marker-stream')).toBeNull()
  expect(root.querySelector('[class*="aw-marker-stream"]')).toBeNull()
}

function assertDualCardAiActive(root: ParentNode = document): void {
  const rail = root.querySelector('.aw-marker-card-rail')
  const inline = root.querySelector('.aw-marker-card:not(.aw-marker-card-rail)')
  expect(rail?.getAttribute('data-ai-active')).toBe('true')
  expect(inline?.getAttribute('data-ai-active')).toBe('true')
  // AI-active rail swaps the primary button for the progress row.
  expect(rail?.querySelector('[data-ai-progress="true"]')).not.toBeNull()
  expect(rail?.querySelector('.aw-marker-btn-primary')).toBeNull()
}

function assertSingleRewriteTarget(root: ParentNode = document): HTMLElement {
  const targets = root.querySelectorAll('.rx-host, .aw-rewrite-fallback')
  expect(targets).toHaveLength(1)
  return targets[0] as HTMLElement
}

describe('D2 Task5 rewrite lifecycle integration lock', () => {
  it('T5-1. Rail AI 改 → running AI-active; OPERATION mounts one target; no card candidate', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)

    await waitFor(() => {
      expect(container.querySelector('.aw-marker-card-rail')).not.toBeNull()
    })
    const railAi = container.querySelector(
      '.aw-marker-card-rail .aw-marker-btn-primary',
    ) as HTMLButtonElement
    await userEvent.click(railAi)

    await waitFor(() => assertDualCardAiActive(container))
    // Start alone has no changes yet — rewrite surface waits for OPERATION.
    expect(container.querySelector('.rx-host, .aw-rewrite-fallback')).toBeNull()

    act(() => {
      // Session already running from card start; apply first operation under same session id.
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
    })
    await waitFor(() => {
      assertSingleRewriteTarget(container)
    })
    assertDualCardAiActive(container)
    assertNoCardStreamDom(container)
    expect(container.querySelector('.aw-marker-card')?.textContent ?? '').not.toMatch(/cosmos/)
  })

  it('T5-2. Floating one-click start → AI-active; OPERATION mounts single target', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)

    await waitFor(() => {
      expect(container.querySelector('.aw-marker-card')).not.toBeNull()
    })
    const floating = container.querySelector('.aw-marker-card-floating') as HTMLElement
    await userEvent.click(within(floating).getByRole('button', { name: 'AI 改' }))

    await waitFor(() => {
      expect(
        container.querySelector('.aw-marker-card[data-ai-active="true"], .aw-marker-card-rail[data-ai-active="true"]'),
      ).not.toBeNull()
    })
    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
    })
    await waitFor(() => {
      assertSingleRewriteTarget(container)
    })
    assertNoCardStreamDom(container)
    expect(container.querySelectorAll('.rx-toolbar')).toHaveLength(1)
  })

  it('T5-3. complete slot persists across SectionDeck switch; new runId MARKERS_LOADED clears', async () => {
    const DECK_META: Readonly<Record<EditableField, SectionDeckMeta>> = {
      storyFrame: { label: '世界设定', issueCount: 1, sectionStatus: 'partial' },
      volumeMap: { label: '卷纲', issueCount: 0, sectionStatus: 'complete' },
      roles: { label: '角色', issueCount: 0, sectionStatus: 'complete' },
      bookRules: { label: '规则', issueCount: 0, sectionStatus: 'complete' },
      pendingHooks: { label: '初始伏笔', issueCount: 0, sectionStatus: 'complete' },
    }
    const VIEWER = {
      draftIndex: 0,
      revision: 1,
      characterCount: 32,
      status: 'audited' as const,
      score: 80,
    }

    let driver: {
      start: (issue: MarkerIssue, sessionId?: string) => void
      delta: (text: string, sessionId?: string) => void
      done: (
        status: LegacyDoneStatus,
        sessionId?: string,
        reason?: string,
      ) => void
    } | null = null

    function DeckHarness() {
      const [active, setActive] = useState<EditableField>('storyFrame')
      const { dispatch } = useMarkerRevision()
      return (
        <>
          <button
            type="button"
            data-testid="reload-new-run"
            onClick={() => {
              dispatch({
                type: 'MARKERS_LOADED',
                draftIndex: 0,
                revision: 2,
                markerResult: {
                  ...markerResultFor([storyIssue]),
                  runId: 'run-rewrite-NEW',
                },
                issueStates: { [storyIssue.id]: 'open' },
              })
            }}
          >
            new-run
          </button>
          <SectionDeck
            viewerMeta={VIEWER}
            activeSection={active}
            onSectionChange={setActive}
            sectionMeta={DECK_META}
            renderSection={(field) => (
              <SectionPanel
                field={field}
                value={field === 'storyFrame' ? STORY_TEXT : 'placeholder'}
                isActive={field === active}
                isEditing={false}
                editValue={null}
                onEditChange={() => undefined}
                onToggleEdit={() => undefined}
                collapsible={false}
                disabled={false}
                markerIssues={field === 'storyFrame' ? [storyIssue] : []}
                markerIssueStates={
                  field === 'storyFrame' ? { [storyIssue.id]: 'open' } : {}
                }
                bookId="book-1"
              />
            )}
          />
          <button
            type="button"
            data-testid="go-volume"
            onClick={() => setActive('volumeMap')}
          >
            go-volume
          </button>
          <button
            type="button"
            data-testid="go-story"
            onClick={() => setActive('storyFrame')}
          >
            go-story
          </button>
        </>
      )
    }

    const { container } = render(
      <MarkerRevisionProvider>
        <MarkersLoader issues={[storyIssue]} startStream={false}>
          <StreamDriver baseline={STORY_TEXT}>
            {(api) => {
              driver = api
              return <DeckHarness />
            }}
          </StreamDriver>
        </MarkersLoader>
      </MarkerRevisionProvider>,
    )

    act(() => {
      driver!.start(storyIssue)
      driver!.delta('cosmos')
      driver!.done('complete')
    })
    await waitFor(() => {
      expect(container.querySelector('.rx-host, .aw-rewrite-fallback')).not.toBeNull()
    })

    await userEvent.click(screen.getByTestId('go-volume'))
    await userEvent.click(screen.getByTestId('go-story'))
    await waitFor(() => {
      expect(container.querySelectorAll('.rx-host, .aw-rewrite-fallback').length).toBe(1)
    })

    await userEvent.click(screen.getByTestId('reload-new-run'))
    await waitFor(() => {
      expect(container.querySelector('.rx-host, .aw-rewrite-fallback')).toBeNull()
      expect(
        container.querySelector('.aw-marker-card-rail')?.getAttribute('data-ai-active'),
      ).not.toBe('true')
    })
  })

  it('T5-4. accept success clears surface + AI-active; accept IPC reject keeps slot open', async () => {
    const onAcceptRevision = vi.fn()
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
      onAcceptRevision,
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })
    const toolbar = await waitForToolbar(container)
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: '接受修改' }))
    })
    await waitFor(() => {
      expect(onAcceptRevision).toHaveBeenCalled()
      expect(container.querySelector('.rx-host')).toBeNull()
      expect(container.querySelector('.rx-toolbar')).toBeNull()
    })
    expect(container.querySelector('.aw-marker-card-rail')?.getAttribute('data-ai-active')).not.toBe(
      'true',
    )

    // Reject path on a fresh stream.
    cleanup()
    vi.mocked(window.muses!.pipeline.acceptBookBibleRevision).mockRejectedValueOnce(
      new Error('accept-denied'),
    )
    const onAccept2 = vi.fn()
    const { ui: ui2, getDriver: getDriver2 } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
      onAcceptRevision: onAccept2,
    })
    const { container: c2 } = render(ui2)
    act(() => {
      getDriver2().start(storyIssue, 'stream-rej')
      getDriver2().delta('cosmos', 'stream-rej')
      getDriver2().done('complete', 'stream-rej')
    })
    const tb2 = await waitForToolbar(c2)
    await act(async () => {
      fireEvent.click(within(tb2).getByRole('button', { name: '接受修改' }))
    })
    await waitFor(() => {
      expect(onAccept2).not.toHaveBeenCalled()
      expect(c2.querySelector('.rx-toolbar')).not.toBeNull()
      expect(within(tb2).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    })
  })

  it('T5-5. 还原 clears surface and AI-active projections', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })
    const toolbar = await waitForToolbar(container)
    await waitFor(() => {
      assertDualCardAiActive(container)
    })
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: '放弃并还原' }))
    })
    await waitFor(() => {
      expect(container.querySelector('.rx-host')).toBeNull()
      expect(container.querySelector('.rx-toolbar')).toBeNull()
    })
    expect(container.querySelector('.aw-marker-card-rail')?.getAttribute('data-ai-active')).not.toBe(
      'true',
    )
  })

  it('T5-6. retry clears reviewing preview and starts a fresh sessionId', async () => {
    const start = vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream)
    start.mockResolvedValue({
      sessionId: 'session-retry',
      baselineRevision: 'baseline-1',
      issueId: storyIssue.id,
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })

    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })
    const toolbar = await waitForToolbar(container)
    const callsBefore = start.mock.calls.length
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: '重试生成' }))
    })
    await waitFor(() => {
      expect(start.mock.calls.length).toBeGreaterThan(callsBefore)
      // Fresh session is running but has no OPERATION yet — rewrite surface waits.
      expect(container.querySelector('.rx-host, .aw-rewrite-fallback')).toBeNull()
    })
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        bookId: 'book-1',
        issueId: storyIssue.id,
      }),
    )
    act(() => {
      getDriver().start(storyIssue, 'session-retry')
      getDriver().delta('cosmos-2', 'session-retry')
    })
    await waitFor(() => {
      expect(container.querySelectorAll('.rx-host, .aw-rewrite-fallback')).toHaveLength(1)
    })
  })

  it('T5-7. 看原文/看改文 leaves dual-card data-ai-active / data-selected unchanged', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })
    const toolbar = await waitForToolbar(container)
    await waitFor(() => assertDualCardAiActive(container))

    const rail = container.querySelector('.aw-marker-card-rail')!
    const inline = container.querySelector('.aw-marker-card:not(.aw-marker-card-rail)')!
    const before = {
      railAi: rail.getAttribute('data-ai-active'),
      inlineAi: inline.getAttribute('data-ai-active'),
      railSel: rail.getAttribute('data-selected'),
      inlineSel: inline.getAttribute('data-selected'),
    }

    fireEvent.click(within(toolbar).getByRole('button', { name: '看原文' }))
    await waitFor(() => {
      expect(container.querySelector('.rx-host')?.textContent).toContain('world')
    })
    expect(rail.getAttribute('data-ai-active')).toBe(before.railAi)
    expect(inline.getAttribute('data-ai-active')).toBe(before.inlineAi)
    expect(rail.getAttribute('data-selected')).toBe(before.railSel)
    expect(inline.getAttribute('data-selected')).toBe(before.inlineSel)

    fireEvent.click(within(toolbar).getByRole('button', { name: '看改文' }))
    await waitFor(() => {
      expect(container.querySelector('.rx-host')?.textContent).toContain('cosmos')
    })
    expect(rail.getAttribute('data-ai-active')).toBe(before.railAi)
    expect(inline.getAttribute('data-ai-active')).toBe(before.inlineAi)
  })

  it('T5-8. roles fail-closed — session may run but surface never mounts', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'roles',
      value: ROLES_RAW,
      issues: [rolesIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(rolesIssue)
      getDriver().delta('洞察力')
      getDriver().done('reviewing')
    })
    await waitFor(() => {
      expect(container.textContent ?? '').toContain('该板块改写适配中')
    })
    expect(container.querySelector('.rx-host, .aw-rewrite-fallback, .rx-toolbar')).toBeNull()
  })

  it('T5-8-bookRules. bookRules fail-closed — session may run but surface never mounts', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'bookRules',
      value: BOOK_RULES_RAW,
      issues: [rulesIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(rulesIssue)
      getDriver().delta('关键句必须绝对硬。')
      getDriver().done('reviewing')
    })
    await waitFor(() => {
      expect(container.textContent ?? '').toContain('该板块改写适配中')
    })
    expect(container.querySelector('.rx-host, .aw-rewrite-fallback, .rx-toolbar')).toBeNull()
  })

  it('T5-8b. pendingHooks body projection + toolbar mounts — no CM6/raw editor', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'pendingHooks',
      value: HOOK_RAW,
      issues: [hookIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(hookIssue)
      getDriver().delta('银钥')
      getDriver().done('reviewing')
    })
    await waitForToolbar(container)
    const host = await waitForRewriteHost(container)
    expect(container.querySelectorAll('.rx-toolbar')).toHaveLength(1)
    expect(container.querySelector('.aw-semantic-rewrite-review')).toBeNull()
    expect(container.querySelector('.aw-rewrite-fallback, .aw-cm-host')).toBeNull()
    expect(host.closest('[data-semantic-field="description"]')).not.toBeNull()
    expect(host.textContent ?? '').toContain('银钥')
    expect(container.textContent ?? '').not.toContain('该板块改写适配中')
  })

  it('T5-8c. volumeMap body projection + toolbar — no CM6/raw editor', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'volumeMap',
      value: VOLUME_RAW,
      issues: [volumeIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(volumeIssue)
      getDriver().delta('驶离港口。')
      getDriver().done('reviewing')
    })
    await waitForToolbar(container)
    const host = await waitForRewriteHost(container)
    expect(container.querySelector('.aw-semantic-rewrite-review')).toBeNull()
    expect(container.querySelector('.aw-cm-host, .aw-rewrite-fallback')).toBeNull()
    expect(host.closest('[data-semantic-field="objective"]')).not.toBeNull()
    expect(host.textContent ?? '').toContain('驶离港口。')
    expect(container.textContent ?? '').not.toContain('该板块改写适配中')
  })

  it('T5-9. unresolved issue accepts canonical native result; fallback never returns', async () => {
    const unresolved: MarkerIssue = {
      ...storyIssue,
      anchor: { matchQuality: 'none' },
    }
    const sidecarField = 'FULL_SIDECAR_STORY_FRAME_BODY'
    vi.mocked(window.muses!.pipeline.acceptBookBibleRevision).mockResolvedValueOnce({
      ok: true,
      content: sidecarField,
      rebased: false,
      saveSeq: 42,
    })
    const onAcceptRevision = vi.fn()
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [unresolved],
      onAcceptRevision,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(unresolved)
      getDriver().delta('mystery', 'session-1', storyIssue)
      getDriver().done('complete')
    })
    await waitForRewriteHost(container)
    expect(container.querySelector('.aw-rewrite-fallback')).toBeNull()
    const toolbar = await waitForToolbar(container)
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: '接受修改' }))
    })
    await waitFor(() => {
      expect(onAcceptRevision).toHaveBeenCalledWith('storyFrame', sidecarField, 42)
      expect(container.querySelector('.rx-host, .rx-toolbar')).toBeNull()
    })
  })

  it('T5-10. start IPC reject → card failed status; no rewrite surface', async () => {
    vi.mocked(window.muses!.pipeline.startBookBibleRevisionStream).mockRejectedValueOnce(
      new Error('start-boom'),
    )
    const { container } = render(
      harness({
        field: 'storyFrame',
        value: STORY_TEXT,
        issues: [storyIssue],
      }),
    )
    const railAi = container.querySelector(
      '.aw-marker-card-rail .aw-marker-btn-primary',
    ) as HTMLButtonElement
    await userEvent.click(railAi ?? (await screen.findAllByRole('button', { name: 'AI 改' }))[0]!)
    await waitFor(() => {
      expect(container.querySelector('.aw-marker-revision-status.is-failed')).not.toBeNull()
    })
    expect(container.textContent ?? '').toContain('改写失败')
    expect(container.textContent ?? '').toContain('start-boom')
    expect(container.querySelector('.rx-host, .aw-rewrite-fallback, .rx-toolbar')).toBeNull()
    assertNoCardStreamDom(container)
  })

  it('T5-11. terminal failed clears rewrite slot; card shows 改写失败 (not AI-active)', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('partial')
      getDriver().done('failed', 'session-1', 'boom')
    })
    await waitFor(() => {
      expect(container.querySelector('.rx-toolbar, .rx-host')).toBeNull()
      expect(container.querySelector('.aw-marker-revision-status.is-failed')).not.toBeNull()
    })
    expect(container.textContent ?? '').toContain('改写失败')
    expect(container.querySelector('.aw-marker-card-rail')?.getAttribute('data-ai-active')).not.toBe(
      'true',
    )
  })
})

// ── V2 codexEntries SectionPanel wiring (lock / toolbar / accept) ────────

const CODEX_RAW = serializeArchitectCodexEntries([
  {
    id: 'codex:character:shen',
    name: '沈白',
    kind: 'character',
    data: {
      role: 'protagonist',
      knownInfo: ['已知'],
      unknownInfo: [],
      behavioralConstraints: [],
      motivation: { surface: '表层', hidden: '里层' },
      weaknesses: [],
      blindSpots: [],
      quirkAllowlist: [],
      signatureTics: [],
      voice: {
        forbiddenWords: [],
        catchphrases: [],
        sentenceLength: 'medium',
        formalityLevel: 3,
      },
      growthArc: {
        initialFlaw: 'flaw',
        currentStage: 'stage',
        milestoneChapters: [],
      },
    },
  },
])

const codexNameStart = CODEX_RAW.indexOf('"沈白"')
const codexIssue: MarkerIssue = {
  id: 'codex-1',
  section: 'codexEntries',
  dimension: '角色',
  severity: 'warn',
  evidence: '沈白',
  description: 'name too terse',
  suggestion: 'use fuller name',
  anchor: {
    matchQuality: 'exact',
    line: 1,
    charStart: codexNameStart,
    charEnd: codexNameStart + '"沈白"'.length,
  },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'codex_entries',
    entryId: 'codex:character:shen',
    kind: 'character',
    field: 'name',
  },
  semanticSourceHash: stableContentHash(CODEX_RAW),
}

const codexCustomBody: SectionPanelCustomBodyRenderer = () => (
  <div data-testid="codex-stub-body">Codex body stub</div>
)

describe('SectionPanel codexEntries reviser wiring', () => {
  it('locks edit controls while codexEntries AI revise is running', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'codexEntries',
      value: CODEX_RAW,
      issues: [codexIssue],
      customBody: codexCustomBody,
    })
    const { container } = render(ui)
    const editBtn = () =>
      container.querySelector<HTMLButtonElement>('.aw-section-edit-btn')
        ?? screen.queryByRole('button', { name: /编辑/ })
    expect(editBtn()?.disabled).not.toBe(true)
    act(() => {
      getDriver().start(codexIssue)
    })
    await waitFor(() => {
      expect(editBtn()?.disabled).toBe(true)
    })
  })

  it('mounts reviewing toolbar for codexEntries like hook/volume', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'codexEntries',
      value: CODEX_RAW,
      issues: [codexIssue],
      customBody: codexCustomBody,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(codexIssue)
      getDriver().delta('沈砚', 'session-1', codexIssue)
      getDriver().done('reviewing')
    })
    const toolbar = await waitFor(() => {
      const el = container.querySelector('.rx-toolbar')
      if (!el) throw new Error('missing toolbar')
      return el as HTMLElement
    })
    expect(within(toolbar).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '放弃并还原' })).toBeInTheDocument()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(container.querySelector('.aw-section-custom-body')).toHaveClass(
      'aw-section-custom-body-with-revise',
    )
  })

  it('accept routes codexEntries content to onAcceptRevision with section id', async () => {
    const acceptedJson = CODEX_RAW.replace('沈白', '沈砚')
    const acceptFn = window.muses!.pipeline.acceptBookBibleRevision as ReturnType<typeof vi.fn>
    acceptFn.mockResolvedValueOnce({
      ok: true as const,
      content: acceptedJson,
      rebased: false,
      saveSeq: 99,
    })
    const onAcceptRevision = vi.fn()
    const { ui, getDriver } = harnessWithDriver({
      field: 'codexEntries',
      value: CODEX_RAW,
      issues: [codexIssue],
      customBody: codexCustomBody,
      onAcceptRevision,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(codexIssue)
      getDriver().delta('沈砚', 'session-1', codexIssue)
      getDriver().done('reviewing')
    })
    const toolbar = await waitFor(() => {
      const el = container.querySelector('.rx-toolbar')
      if (!el) throw new Error('missing toolbar')
      return el as HTMLElement
    })
    await userEvent.click(within(toolbar).getByRole('button', { name: '接受修改' }))
    await waitFor(() => {
      expect(onAcceptRevision).toHaveBeenCalledTimes(1)
    })
    expect(onAcceptRevision.mock.calls[0]![0]).toBe('codexEntries')
    expect(onAcceptRevision.mock.calls[0]![1]).toBe(acceptedJson)
    expect(onAcceptRevision.mock.calls[0]![2]).toBe(99)
  })

  it('freezes raw-repair textarea under revisionLocked (same change surface as form)', async () => {
    const onRepairChange = vi.fn()
    const repairBody: SectionPanelCustomBodyRenderer = (context) => (
      <div
        data-testid="codex-raw-repair"
        data-revision-locked={context.revisionLocked ? 'true' : 'false'}
      >
        <textarea
          className="aw-structured-raw-editor"
          aria-label="修复 Codex 原始 JSON"
          defaultValue={CODEX_RAW}
          readOnly={context.revisionLocked}
          disabled={context.revisionLocked}
          onChange={(event) => {
            if (context.revisionLocked) return
            onRepairChange(event.currentTarget.value)
          }}
        />
      </div>
    )
    const { ui, getDriver } = harnessWithDriver({
      field: 'codexEntries',
      value: CODEX_RAW,
      issues: [codexIssue],
      customBody: repairBody,
    })
    const { container } = render(ui)
    const textarea = await waitFor(() => {
      const el = container.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="修复 Codex 原始 JSON"]',
      )
      if (!el) throw new Error('missing raw-repair textarea')
      return el
    })
    expect(textarea.disabled).toBe(false)
    expect(
      container.querySelector('[data-testid="codex-raw-repair"]')
        ?.getAttribute('data-revision-locked'),
    ).toBe('false')

    act(() => {
      getDriver().start(codexIssue)
    })

    await waitFor(() => {
      const locked = container.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="修复 Codex 原始 JSON"]',
      )
      expect(locked?.disabled).toBe(true)
      expect(locked?.readOnly).toBe(true)
      expect(
        container.querySelector('[data-testid="codex-raw-repair"]')
          ?.getAttribute('data-revision-locked'),
      ).toBe('true')
    })

    fireEvent.change(textarea, { target: { value: '[]' } })
    expect(onRepairChange).not.toHaveBeenCalled()
  })

  it('propagates revisionLocked into Codex panel so fieldset freezes while editing', async () => {
    const { ArchitectCodexDraftPanel, parseArchitectCodexEntries } = await import(
      './ArchitectCodexDraftPanel.js'
    )
    const parsed = parseArchitectCodexEntries(
      JSON.parse(CODEX_RAW) as unknown,
    )
    if (!parsed.ok) throw new Error(parsed.error)
    const onChange = vi.fn()
    const liveCustomBody: SectionPanelCustomBodyRenderer = (context) => (
      <ArchitectCodexDraftPanel
        entries={parsed.entries}
        selectedId="codex:character:shen"
        readOnly={context.revisionLocked}
        onSelect={() => undefined}
        onChange={onChange}
      />
    )
    const { ui, getDriver } = harnessWithDriver({
      field: 'codexEntries',
      value: CODEX_RAW,
      issues: [codexIssue],
      customBody: liveCustomBody,
    })
    const { container } = render(ui)

    // Editing-mode: panel fieldset enabled before revision.
    const fieldsetBefore = await waitFor(() => {
      const el = container.querySelector<HTMLFieldSetElement>(
        '[data-testid="acd-detail-fieldset"]',
      )
      if (!el) throw new Error('missing codex fieldset')
      return el
    })
    expect(fieldsetBefore.disabled).toBe(false)

    act(() => {
      getDriver().start(codexIssue)
    })

    await waitFor(() => {
      const fieldset = container.querySelector<HTMLFieldSetElement>(
        '[data-testid="acd-detail-fieldset"]',
      )
      expect(fieldset?.disabled).toBe(true)
    })

    // Native change attempt must not reach onChange while revision-locked.
    const nameInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="名称"], input[name="name"], .acd-detail-fieldset input',
    )
    if (nameInput && !nameInput.disabled) {
      fireEvent.change(nameInput, { target: { value: '偷改' } })
    }
    expect(onChange).not.toHaveBeenCalled()

    act(() => {
      getDriver().delta('沈砚', 'session-1', codexIssue)
      getDriver().done('reviewing')
    })
    // Still locked during reviewing.
    await waitFor(() => {
      expect(
        container.querySelector<HTMLFieldSetElement>(
          '[data-testid="acd-detail-fieldset"]',
        )?.disabled,
      ).toBe(true)
    })
  })
})

describe('SectionPanel rewrite toolbar placement', () => {
  const storyBoardCustomBody: SectionPanelCustomBodyRenderer = (context) => {
    const doc = parseStoryFrameDocumentV2(context.displayValue).document
    const issue = context.markerIssue
    const target = issue ? readSemanticTarget(issue) : null
    return (
      <StoryFrameV2Board
        document={doc}
        readOnly
        markerPresentation={
          issue && target && target.section === 'story_frame' && context.renderMarkerIssueCard
            ? {
                target,
                issueId: issue.id,
                card: context.renderMarkerIssueCard(issue),
                evidence: issue.evidence,
                severity: issue.severity,
              }
            : null
        }
      />
    )
  }

  async function waitForToolbarHost(container: ParentNode): Promise<HTMLElement> {
    return await waitFor(() => {
      const el = container.querySelector<HTMLElement>('.aw-rx-toolbar-host')
      if (!el) throw new Error('missing rewrite toolbar host')
      return el
    })
  }

  it('closes the Story Frame hover card when AI revise hands presentation to the rail', async () => {
    const rect = (x: number, y: number, width: number, height: number) =>
      new DOMRect(x, y, width, height)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains('aw-deck')) return rect(0, 0, 960, 720)
        if (this.classList.contains('aw-deck-viewport')) return rect(0, 72, 960, 648)
        if (this.classList.contains('aw-section-canvas')) return rect(24, 88, 700, 600)
        if (this.classList.contains('aw-floating-comment-panel')) {
          return rect(64, 160, 320, 180)
        }
        if (this.dataset?.testid === 'sf-field-theme_tone-theme') {
          return rect(48, 128, 420, 84)
        }
        if (this.tagName === 'MARK') return rect(64, 156, 120, 20)
        if (this.classList.contains('aw-comment-rail')) return rect(736, 88, 200, 600)
        if (this.classList.contains('aw-marker-card-rail')) return rect(748, 120, 176, 180)
        return rect(0, 0, 0, 0)
      },
    )
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(
      function (this: Element) {
        const bounds = this.getBoundingClientRect()
        return (bounds.width > 0 && bounds.height > 0
          ? [bounds]
          : []) as unknown as DOMRectList
      },
    )
    vi.mocked(
      window.muses!.pipeline.startBookBibleRevisionStream,
    ).mockResolvedValueOnce({
      sessionId: 'session-story-hover-handoff',
      baselineRevision: 'baseline-story-hover-handoff',
      issueId: storySemanticIssue.id,
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })
    const { ui } = harnessWithDriver({
      field: 'storyFrame',
      value: STRUCTURED_STORY_RAW,
      issues: [storySemanticIssue],
      customBody: storyBoardCustomBody,
      withCommentOverlay: true,
    })
    const { container } = render(ui)
    const field = await screen.findByTestId('sf-field-theme_tone-theme')

    fireEvent.pointerEnter(field, { clientY: 164 })
    const hoverCard = await waitFor(() => {
      const panel = container.querySelector<HTMLElement>('.aw-floating-comment-panel')
      if (!panel) throw new Error('missing Story Frame hover card')
      return panel
    })
    const aiRevise = within(hoverCard).getByRole('button', { name: 'AI 改' })
    expect(aiRevise).not.toBeDisabled()
    await userEvent.click(aiRevise)
    await userEvent.click(
      within(hoverCard).getByRole('button', { name: '开始改写' }),
    )

    await waitFor(() => {
      expect(
        window.muses!.pipeline.startBookBibleRevisionStream,
      ).toHaveBeenCalledTimes(1)
      expect(
        container.querySelector('.aw-comment-rail[data-open="true"]'),
      ).not.toBeNull()
    })
    expect(container.querySelector('.aw-floating-comment-panel')).toBeNull()
    expect(
      container.querySelector(
        `.aw-marker-card-rail[data-issue-id="${storySemanticIssue.id}"]`,
      ),
    ).not.toBeNull()
  })

  it('storyFrame: anchors the toolbar to the semantic field after revision replaces the evidence', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains('aw-section-annotation')) return new DOMRect(20, 80, 620, 800)
        if (this.tagName === 'MARK') return new DOMRect(60, 150, 80, 20)
        if (this.dataset?.testid === 'sf-field-theme_tone-theme') return new DOMRect(40, 120, 400, 80)
        return new DOMRect(0, 0, 0, 0)
      },
    )
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STRUCTURED_STORY_RAW,
      issues: [storySemanticIssue],
      customBody: storyBoardCustomBody,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(storySemanticIssue)
      getDriver().delta('可证伪的主题')
    })
    const host = await waitForToolbarHost(container)
    expect(host).toHaveClass('aw-rx-toolbar-anchored')
    expect(host).toHaveAttribute('data-rewrite-placement', 'anchored')
    expect(host).toHaveAttribute('data-anchored', 'true')
    expect(host).toHaveAttribute('data-anchor-side', 'below')
    // 改文已替换原 evidence，锚回退到语义字段：
    // top = field.bottom(200) - wrapper.top(80) + gap(8)；
    // left = field.left(40) - wrapper.left(20)。
    expect(host.style.top).toBe('128px')
    expect(host.style.left).toBe('20px')
    // rx 胶囊本体仍在宿主内渲染
    expect(host.querySelector('.rx-toolbar')).not.toBeNull()
  })

  it('pendingHooks: anchors the toolbar next to the hook semantic field', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains('aw-section-annotation')) return new DOMRect(20, 80, 620, 800)
        if (this.dataset?.semanticField === 'description') return new DOMRect(40, 140, 200, 24)
        return new DOMRect(0, 0, 0, 0)
      },
    )
    const { ui, getDriver } = harnessWithDriver({
      field: 'pendingHooks',
      value: HOOK_RAW,
      issues: [hookIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(hookIssue)
      getDriver().delta('铜钥匙')
    })
    const host = await waitForToolbarHost(container)
    expect(host).toHaveClass('aw-rx-toolbar-anchored')
    expect(host).toHaveAttribute('data-anchored', 'true')
    expect(host).toHaveAttribute('data-anchor-side', 'below')
    // 锚 = [data-hook-id="H001"] [data-semantic-field="description"]：140+24-80+8=92；40-20=20
    expect(host.style.top).toBe('92px')
    expect(host.style.left).toBe('20px')
  })

  it('volumeMap: renders the toolbar as a sticky top overlay', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'volumeMap',
      value: VOLUME_RAW,
      issues: [volumeIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(volumeIssue)
      getDriver().delta('更燃的长线目标')
    })
    const host = await waitForToolbarHost(container)
    expect(host).toHaveClass('aw-rx-toolbar-overlay')
    expect(host).not.toHaveClass('aw-rx-toolbar-anchored')
    expect(host).toHaveAttribute('data-rewrite-placement', 'overlay')
    expect(host).toHaveAttribute('data-anchored', 'false')
  })

  it('codexEntries: renders the toolbar as a sticky top overlay', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'codexEntries',
      value: CODEX_RAW,
      issues: [codexIssue],
      customBody: codexCustomBody,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(codexIssue)
      getDriver().delta('沈砚', 'session-1', codexIssue)
    })
    const host = await waitForToolbarHost(container)
    expect(host).toHaveClass('aw-rx-toolbar-overlay')
    expect(host).toHaveAttribute('data-rewrite-placement', 'overlay')
    expect(host).toHaveAttribute('data-anchored', 'false')
  })

  it('falls back to overlay when the anchor element is gone from the body', async () => {
    // 语义 issue 有效，但 custom body 里没有对应字段元素 → 锚丢失 → overlay
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STRUCTURED_STORY_RAW,
      issues: [storySemanticIssue],
      customBody: () => <div data-testid="stub-body">no story board here</div>,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(storySemanticIssue)
      getDriver().delta('可证伪的主题')
    })
    const host = await waitForToolbarHost(container)
    expect(host).toHaveClass('aw-rx-toolbar-overlay')
    expect(host).toHaveAttribute('data-rewrite-placement', 'overlay')
    expect(host).toHaveAttribute('data-anchored', 'false')
  })

  it('keeps the toolbar present and clickable through streaming → done → accept', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains('aw-section-annotation')) return new DOMRect(20, 80, 620, 800)
        if (this.tagName === 'MARK') return new DOMRect(60, 150, 80, 20)
        if (this.dataset?.testid === 'sf-field-theme_tone-theme') return new DOMRect(40, 120, 400, 80)
        return new DOMRect(0, 0, 0, 0)
      },
    )
    const acceptFn = window.muses!.pipeline.acceptBookBibleRevision as ReturnType<typeof vi.fn>
    acceptFn.mockResolvedValueOnce({
      ok: true as const,
      content: STRUCTURED_STORY_RAW,
      rebased: false,
      saveSeq: 11,
    })
    const onAcceptRevision = vi.fn()
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STRUCTURED_STORY_RAW,
      issues: [storySemanticIssue],
      customBody: storyBoardCustomBody,
      onAcceptRevision,
    })
    const { container } = render(ui)

    // streaming（有 changes 流入）：toolbar 出现且为锚定式
    act(() => {
      getDriver().start(storySemanticIssue)
      getDriver().delta('可证伪的主题')
    })
    let host = await waitForToolbarHost(container)
    expect(host).toHaveAttribute('data-anchored', 'true')
    expect(host.querySelector('.rx-toolbar')).not.toBeNull()

    // done → reviewing：toolbar 仍在，接受按钮可点
    act(() => {
      getDriver().done('reviewing')
    })
    host = await waitForToolbarHost(container)
    const acceptBtn = within(host).getByRole('button', { name: '接受修改' })
    fireEvent.click(acceptBtn)
    await waitFor(() => expect(acceptFn).toHaveBeenCalled())
  })

  it('storyFrame: anchors a declined (no_change) toolbar like an active one', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains('aw-section-annotation')) return new DOMRect(20, 80, 620, 800)
        if (this.tagName === 'MARK') return new DOMRect(60, 150, 80, 20)
        if (this.dataset?.testid === 'sf-field-theme_tone-theme') return new DOMRect(40, 120, 400, 80)
        return new DOMRect(0, 0, 0, 0)
      },
    )
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STRUCTURED_STORY_RAW,
      issues: [storySemanticIssue],
      customBody: storyBoardCustomBody,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(storySemanticIssue)
      getDriver().done('no_change', 'session-1', '原文已足够，无需改动')
    })
    const host = await waitForToolbarHost(container)
    expect(host).toHaveClass('aw-rx-toolbar-anchored')
    expect(host).toHaveAttribute('data-rewrite-placement', 'anchored')
    expect(host).toHaveAttribute('data-anchored', 'true')
    expect(host.style.top).toBe('98px')
    expect(host.style.left).toBe('40px')
    expect(host.querySelector('.rx-toolbar')).not.toBeNull()
  })

  it('pendingHooks: anchors a declined (no_change) toolbar next to the hook field', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains('aw-section-annotation')) return new DOMRect(20, 80, 620, 800)
        if (this.dataset?.semanticField === 'description') return new DOMRect(40, 140, 200, 24)
        return new DOMRect(0, 0, 0, 0)
      },
    )
    const { ui, getDriver } = harnessWithDriver({
      field: 'pendingHooks',
      value: HOOK_RAW,
      issues: [hookIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(hookIssue)
      getDriver().done('no_change', 'session-1', '无需修改')
    })
    const host = await waitForToolbarHost(container)
    expect(host).toHaveClass('aw-rx-toolbar-anchored')
    expect(host).toHaveAttribute('data-anchored', 'true')
    expect(host.style.top).toBe('92px')
    expect(host.style.left).toBe('20px')
  })

  it('volumeMap: declined (no_change) toolbar stays a sticky top overlay', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'volumeMap',
      value: VOLUME_RAW,
      issues: [volumeIssue],
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(volumeIssue)
      getDriver().done('no_change', 'session-1', '无需修改')
    })
    const host = await waitForToolbarHost(container)
    expect(host).toHaveClass('aw-rx-toolbar-overlay')
    expect(host).toHaveAttribute('data-rewrite-placement', 'overlay')
    expect(host).toHaveAttribute('data-anchored', 'false')
  })

  it('codexEntries: declined (no_change) toolbar stays a sticky top overlay', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'codexEntries',
      value: CODEX_RAW,
      issues: [codexIssue],
      customBody: codexCustomBody,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(codexIssue)
      getDriver().done('no_change', 'session-1', '无需修改')
    })
    const host = await waitForToolbarHost(container)
    expect(host).toHaveClass('aw-rx-toolbar-overlay')
    expect(host).toHaveAttribute('data-rewrite-placement', 'overlay')
    expect(host).toHaveAttribute('data-anchored', 'false')
  })

  it('storyFrame declined: falls back to overlay when the marker anchor is gone', async () => {
    // 拒改后内容未变但 marker 高亮被清（body 里没有语义字段元素）→ 锚丢失 → overlay
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STRUCTURED_STORY_RAW,
      issues: [storySemanticIssue],
      customBody: () => <div data-testid="stub-body">no story board here</div>,
    })
    const { container } = render(ui)
    act(() => {
      getDriver().start(storySemanticIssue)
      getDriver().done('no_change', 'session-1', '无需修改')
    })
    const host = await waitForToolbarHost(container)
    expect(host).toHaveClass('aw-rx-toolbar-overlay')
    expect(host).toHaveAttribute('data-rewrite-placement', 'overlay')
    expect(host).toHaveAttribute('data-anchored', 'false')
  })

  it('overlay host keeps no full-width scrim behind the self-sufficient rx capsule', async () => {
    const { readFileSync } = await import('node:fs')
    const { dirname, join } = await import('node:path')
    const { fileURLToPath } = await import('node:url')
    const cssText = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        '..', '..', '..', 'styles', 'p1-additions.css',
      ),
      'utf8',
    )
    // rx 胶囊自带底 + 阴影，宿主不再垫通栏长方形
    expect(cssText).toMatch(
      /\.aw-rx-toolbar-overlay\s*\{[^}]*background:\s*transparent/s,
    )
    expect(cssText).not.toMatch(
      /\.aw-rx-toolbar-overlay\s*\{[^}]*background:\s*color-mix/s,
    )
  })
})
