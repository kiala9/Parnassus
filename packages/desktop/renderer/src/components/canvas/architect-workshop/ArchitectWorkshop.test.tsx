// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { useEffect, useState } from 'react'
import type { ReactNode, WheelEvent as ReactWheelEvent } from 'react'
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import {
  encodeStoryFrameDocumentV2,
  parseArchitectCodexEntries,
  parseStoryFrameDocumentV2,
  serializeArchitectCodexEntries,
  serializeHookDocument,
  serializeVolumeMapDocument,
  stableContentHash,
} from '@muses/writing-formats'
import type { StoryFrameDocumentV2 } from '@muses/writing-contracts'
import type {
  BookBibleDraftIndex,
  BookBibleDraftContent,
  BookBibleDraftContentV1,
  BookBibleDraftEditableContent,
  BookBibleDraftEditableContentV1,
  BookBibleDraftEditableContentV2,
  BookBibleDraftWithDiff,
  EditableField,
  IpcRequest,
  IpcResponse,
  MarkerIssue,
  MarkerResult,
  WorkshopSectionId,
} from '../../../../../shared/ipc-contract'
import {
  WorkshopAuditTabProvider,
  useWorkshopAuditTab,
} from '../../../hooks/useWorkshopAuditTab'
import { RightSidebarProvider } from '../../../hooks/use-right-sidebar'
import { getBookBibleClientSessionId } from '../../../hooks/use-draft-autosave'
import {
  ArchitectWorkshop,
  synopsisPromptBlocksSectionToggle,
} from './ArchitectWorkshop'
import { MarkerRevisionProvider, useMarkerRevision } from './MarkerRevisionContext'
import { runWorkshopDirtyGuard } from '../outline-workshop/workshop-dirty-registry'

import { SectionDeck, type SectionDeckMeta } from './SectionDeck'
import { SectionPanel } from './SectionPanel'
import type { MarkerIssueWithSemantic } from './semantic-marker-target'

// BASELINE FIX (R5-3): DraftStrip delayed FLIP centerCardInStrip calls strip.scrollTo.
const originalRangeGetClientRects = Range.prototype.getClientRects
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollTo', {
    value: () => {},
    writable: true,
    configurable: true,
  })
  if (typeof Range.prototype.getClientRects !== 'function') {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [],
    })
  }
})
afterAll(() => {
  delete (Element.prototype as { scrollTo?: unknown }).scrollTo
  if (originalRangeGetClientRects) {
    Range.prototype.getClientRects = originalRangeGetClientRects
  } else {
    delete (Range.prototype as { getClientRects?: unknown }).getClientRects
  }
})

let auditProbe: ReturnType<typeof useWorkshopAuditTab>
const revealSpy = vi.fn()
const canvasWheelProbe = vi.fn()
function AuditHost() {
  auditProbe = useWorkshopAuditTab()
  // Production-faithful lifecycle: host exists ONLY while the audit tab does.
  if (!auditProbe.tab) return null
  return <div data-testid="audit-host" ref={auditProbe.registerHost} />
}
function Harness({
  showWorkshop = true,
  onCanvasWheel,
}: {
  showWorkshop?: boolean
  /** React-tree wheel probe above ArchitectWorkshop (portal events bubble here). */
  onCanvasWheel?: (event: ReactWheelEvent<HTMLDivElement>) => void
}) {
  return (
    <RightSidebarProvider>
      <WorkshopAuditTabProvider onReveal={revealSpy}>
        <AuditHost />
        {showWorkshop && (
          <div
            data-testid="canvas-wheel-probe"
            onWheel={onCanvasWheel ?? canvasWheelProbe}
          >
            <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />
          </div>
        )}
      </WorkshopAuditTabProvider>
    </RightSidebarProvider>
  )
}
function renderWorkshop(props?: { onCanvasWheel?: (event: ReactWheelEvent<HTMLDivElement>) => void }) {
  return render(<Harness {...(props?.onCanvasWheel ? { onCanvasWheel: props.onCanvasWheel } : {})} />)
}

/** Provider wrap for pre-existing ArchitectWorkshop renders (post-portal suite green). */
function withAuditProviders(node: ReactNode) {
  return (
    <RightSidebarProvider>
      <WorkshopAuditTabProvider>
        {node}
      </WorkshopAuditTabProvider>
    </RightSidebarProvider>
  )
}

function requireSectionSlide(
  container: HTMLElement,
  section: WorkshopSectionId,
): HTMLElement {
  const slide = container.querySelector<HTMLElement>(
    `.aw-section-slide[data-section="${section}"]`,
  )
  if (!slide) throw new Error(`Missing ${section} section slide`)
  return slide
}

function requireActiveSectionToolbar(container: HTMLElement): HTMLElement {
  const toolbar = container.querySelector<HTMLElement>(
    '.aw-section-toolbar-host .aw-section-toolbar',
  )
  if (!toolbar) throw new Error('Missing active section toolbar')
  return toolbar
}

function getFocusWindowSaveButton(container: HTMLElement): HTMLButtonElement {
  return within(container).getByRole('button', {
    name: '保存当前编辑为新版本',
  })
}

/** Drive the inline naming row (window.prompt is dead in Electron renderers). */
async function commitFocusWindowSave(
  container: HTMLElement,
  label: string,
): Promise<void> {
  await userEvent.click(getFocusWindowSaveButton(container))
  const input = within(container).getByRole('textbox', { name: '版本名称' })
  await userEvent.clear(input)
  await userEvent.type(input, label)
  await userEvent.click(
    within(container).getByRole('button', { name: '确认保存新版本' }),
  )
}

function getV2SectionModeButton(
  container: HTMLElement,
  _section: 'storyFrame' | 'codexEntries',
  mode: '查看' | '编辑',
): HTMLButtonElement {
  return within(requireActiveSectionToolbar(container)).getByRole('button', {
    name: mode,
  })
}

function getSynopsisEditButton(container: HTMLElement): HTMLButtonElement {
  const workshop = container.closest<HTMLElement>('.aw-workshop') ?? container
  fireEvent.click(within(workshop).getByRole('tab', { name: 'Story Frame' }))
  return within(requireActiveSectionToolbar(workshop)).getByRole('button', { name: '编辑' })
}

async function replaceCodeEditorText(editor: HTMLElement, text: string): Promise<void> {
  await userEvent.click(editor)
  await userEvent.keyboard('{Control>}a{/Control}')
  await userEvent.keyboard(text)
}

const originalMuses = window.muses

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null
  readonly rootMargin = ''
  readonly thresholds: ReadonlyArray<number> = []

  disconnect(): void {}
  observe(): void {}
  takeRecords(): IntersectionObserverEntry[] { return [] }
  unobserve(): void {}
}

function editableContent(storyFrame: string): BookBibleDraftEditableContentV1 {
  return {
    storyFrame,
    volumeMap: 'Volume map',
    roles: 'Roles',
    bookRules: 'Rules',
    pendingHooks: 'Hooks',
  }
}

function requireV1EditableContent(
  content: BookBibleDraftContent,
): BookBibleDraftEditableContentV1 {
  if ('schemaVersion' in content && content.schemaVersion === 2) {
    throw new Error('Expected a V1 foundation fixture')
  }
  const { rawResponse: _rawResponse, ...editable } = content as BookBibleDraftContentV1
  return editable
}

const V2_STORY_DOCUMENT: StoryFrameDocumentV2 = {
  schemaVersion: 2,
  cards: [
    {
      id: 'theme_tone',
      theme: '成长',
      tone: '冷峻',
      emotionalPromise: '破局',
      protagonistDirection: '从逃避到直面',
    },
    {
      id: 'conflict_stakes',
      coreConflict: '灭门案',
      stakes: '身家性命',
      protagonistEntryId: 'codex:character:shen',
      opponentEntryIds: ['codex:character:wang', 'codex:character:li'],
    },
    { id: 'stage_layers', frontstage: '江湖', backstage: '朝堂' },
    {
      id: 'ending_objective',
      finalImage: '雪落空庭',
      objective: '真相公开且主角活着',
    },
  ],
}

function v2EditableContent(): BookBibleDraftEditableContentV2 {
  return {
    schemaVersion: 2,
    story_frame: encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT),
    volume_map: NAV_VOLUME_RAW,
    codex_entries: [],
    pending_hooks: NAV_HOOKS_RAW,
  }
}

function makeV2Draft(): BookBibleDraftWithDiff {
  const content = v2EditableContent()
  return {
    index: 1,
    status: 'audited',
    createdAt: '2026-06-15T00:00:00.000Z',
    activeRevision: 2,
    revisions: [{
      version: 2,
      label: 'V2 初稿',
      content,
      createdAt: '2026-06-15T00:00:00.000Z',
      source: 'architect',
      auditReport: makeAudit(85),
    }],
    architectOutput: content,
    auditReport: makeAudit(85),
  }
}

function makeV3SynopsisCandidates(
  boundSynopsisVersion?: number,
  draftIndex = 1,
  draftRevision = 2,
) {
  const candidate = (id: 'A' | 'B' | 'C', index: number) => {
    const ref = `ref:${index}`
    return {
      id,
      directionTitle: ({ A: '危机逼近', B: '代价反噬', C: '名字先现' } as const)[id],
      text: `AI 候选 ${id}。${'主角追查旧案并承担失去记忆的代价，线索却把追杀引向更深的权力争夺。'.repeat(3)}`,
      focusOrder: [ref],
      coverage: {
        titleExplanation: { quote: `书名证据 ${id}`, itemRefs: [ref] },
        crisis: { quote: `危机证据 ${id}`, itemRefs: [ref] },
        cheatMechanism: { quote: `能力证据 ${id}`, itemRefs: [ref] },
        hook: { quote: `钩子证据 ${id}`, itemRefs: [ref] },
      },
    }
  }
  return {
    schemaVersion: 3 as const,
    worksetBinding: {
      compilerVersion: 'synopsis-workset@3.0.0',
      sourceRevisionRefs: [
        'book:book-1:metadata:sha256:test',
        `draft:${draftIndex}:revision:${draftRevision}`,
        ...(boundSynopsisVersion === undefined
          ? []
          : [`synopsis:book-1:version:${boundSynopsisVersion}`]),
      ],
      worksetDigest: `sha256:v3:${boundSynopsisVersion ?? 0}`,
    },
    candidates: [candidate('A', 0), candidate('B', 1), candidate('C', 2)] as [
      ReturnType<typeof candidate>,
      ReturnType<typeof candidate>,
      ReturnType<typeof candidate>,
    ],
  }
}

function makeV3SynopsisWorkset(
  candidateSet = makeV3SynopsisCandidates(),
) {
  return {
    compilerVersion: candidateSet.worksetBinding.compilerVersion,
    sourceRevisionRefs: [...candidateSet.worksetBinding.sourceRevisionRefs],
    worksetDigest: candidateSet.worksetBinding.worksetDigest,
    items: [0, 1, 2].map((index) => ({
      ref: `ref:${index}`,
      kind: 'story-frame' as const,
      source: 'story-frame' as const,
      label: `Story Frame: ${['theme_tone', 'conflict_stakes', 'stage_layers'][index]}`,
      text: `公开依据 ${index + 1}`,
      visibility: 'public' as const,
      coverageBases: [
        'titleExplanation' as const,
        'crisis' as const,
        'cheatMechanism' as const,
        'hook' as const,
      ],
      provenance: {
        sourceRevisionRef: candidateSet.worksetBinding.sourceRevisionRefs.at(-1)!,
        path: `story_frame.cards[${index}]`,
      },
    })),
  }
}

function makeV3SynopsisGenerationView(
  candidateSet = makeV3SynopsisCandidates(),
) {
  return {
    candidateSet,
    workset: makeV3SynopsisWorkset(candidateSet),
  }
}

const INVALID_CODEX_ORIGINAL_SOURCE = JSON.stringify([
  {
    id: 'codex:hook:hidden-door',
    kind: 'hook',
    name: '暗门',
    data: { description: '尚未开启', startChapter: 0 },
  },
], null, 2)

const VALID_REPAIRED_CODEX_SOURCE = JSON.stringify([
  {
    id: 'codex:glossary:term-a',
    kind: 'glossary',
    name: '术语甲',
    data: { fields: { definition: '严格修复后的解释' } },
  },
], null, 2)

function makeFormatSection(
  section: 'story_frame' | 'volume_map' | 'codex_entries' | 'pending_hooks',
  source: string,
  status: 'valid' | 'invalid' = 'valid',
) {
  const hash = stableContentHash(source)
  return {
    section,
    status,
    ...(status === 'invalid'
      ? { originalSource: source }
      : {
          document: section === 'codex_entries' || section === 'pending_hooks' ? [] : {},
          canonical: source,
        }),
    diagnostics: status === 'invalid'
      ? [{ code: 'codex.kind', message: 'hook 不允许出现在 codex_entries' }]
      : [],
    sourceMap: { contentHash: hash, entries: [] },
    operations: [],
    beforeHash: hash,
    afterHash: hash,
  }
}

function makeCodexRepairDraft(): BookBibleDraftWithDiff {
  const draft = makeV2Draft()
  const content = v2EditableContent()
  const formatReport = {
    status: 'invalid',
    storyFrame: makeFormatSection('story_frame', content.story_frame),
    volumeMap: makeFormatSection('volume_map', content.volume_map),
    codexEntries: makeFormatSection(
      'codex_entries',
      INVALID_CODEX_ORIGINAL_SOURCE,
      'invalid',
    ),
    pendingHooks: makeFormatSection('pending_hooks', content.pending_hooks),
  } as never
  const activeRevision = draft.revisions?.[0]
  if (!activeRevision) throw new Error('Expected V2 revision fixture')
  return {
    ...draft,
    revisions: [
      {
        ...activeRevision,
        version: 1,
        label: 'V2 历史稿',
      },
      {
        ...activeRevision,
        version: 2,
        label: 'V2 待修复稿',
        formatReport,
      },
    ],
    architectOutput: {
      ...content,
      codex_entries: [],
    },
  }
}

const storyFrameNavigationIssue: MarkerIssue = {
  id: 'story-frame-navigation-target',
  dimension: '核心冲突',
  severity: 'warn',
  section: 'storyFrame',
  evidence: '成长',
  description: 'Story Frame 主题字段定位',
  suggestion: '聚焦主题字段',
  anchor: { matchQuality: 'none' },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'story_frame',
    cardId: 'theme_tone',
    field: 'theme',
  },
  semanticSourceHash: stableContentHash(encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT)),
}

function makeV2DraftWithStoryMarker(): BookBibleDraftWithDiff {
  const draft = makeV2Draft()
  const revisions = draft.revisions
  if (!revisions) throw new Error('Expected V2 revision fixture')
  const markerResult: MarkerResult = {
    issues: [storyFrameNavigationIssue],
    runId: 'story-frame-navigation-run',
    generatedAt: '2026-06-15T00:02:00.000Z',
    model: 'gpt-5.5',
    provider: 'test',
    promptRef: 'test-prompt',
    markerStatus: 'complete',
  }
  return {
    ...draft,
    revisions: revisions.map((revision) => ({
      ...revision,
      markerResult,
    })),
    revisionStates: {
      2: { markerIssueStates: { [storyFrameNavigationIssue.id]: 'open' } },
    },
  }
}

const CODEX_NAV_ENTRIES = [
  {
    id: 'codex:character:shen',
    name: '沈白',
    kind: 'character' as const,
    description: '外冷内热的仵作',
    data: {
      role: 'protagonist' as const,
      knownInfo: ['已知'],
      unknownInfo: [] as string[],
      behavioralConstraints: [] as string[],
      motivation: { surface: '表层', hidden: '里层' },
      weaknesses: [] as string[],
      blindSpots: [] as string[],
      quirkAllowlist: [] as string[],
      signatureTics: [] as string[],
      voice: {
        forbiddenWords: [] as string[],
        catchphrases: [] as string[],
        sentenceLength: 'medium' as const,
        formalityLevel: 3 as const,
      },
      growthArc: {
        initialFlaw: 'flaw',
        currentStage: 'stage',
        milestoneChapters: [] as number[],
      },
    },
  },
]
const CODEX_NAV_RAW = serializeArchitectCodexEntries(CODEX_NAV_ENTRIES)
/** Unrelated preceding entry — shifts hash + description char offsets without rewriting the marker. */
const CODEX_DRIFT_ENTRIES = [
  {
    id: 'codex:character:li',
    name: '李寒',
    kind: 'character' as const,
    description: '无关前序角色',
    data: {
      role: 'ally' as const,
      knownInfo: [] as string[],
      unknownInfo: [] as string[],
      behavioralConstraints: [] as string[],
      motivation: { surface: '表层', hidden: '里层' },
      weaknesses: [] as string[],
      blindSpots: [] as string[],
      quirkAllowlist: [] as string[],
      signatureTics: [] as string[],
      voice: {
        forbiddenWords: [] as string[],
        catchphrases: [] as string[],
        sentenceLength: 'medium' as const,
        formalityLevel: 3 as const,
      },
      growthArc: {
        initialFlaw: 'flaw',
        currentStage: 'stage',
        milestoneChapters: [] as number[],
      },
    },
  },
  ...CODEX_NAV_ENTRIES,
]
const CODEX_DRIFT_RAW = serializeArchitectCodexEntries(CODEX_DRIFT_ENTRIES)
/** Same entryId+field; description value changed so evidence/trusted remint must fail. */
const CODEX_VALUE_DRIFT_ENTRIES = [
  {
    ...CODEX_NAV_ENTRIES[0]!,
    description: '改写后的新描述',
  },
]
const CODEX_VALUE_DRIFT_RAW = serializeArchitectCodexEntries(CODEX_VALUE_DRIFT_ENTRIES)
function codexNavFieldRange(field: 'name' | 'data.role' | 'description') {
  const range = parseArchitectCodexEntries(CODEX_NAV_RAW).sourceMap.entries.find(
    (entry) => (
      entry.target.section === 'codex_entries'
      && entry.target.entryId === 'codex:character:shen'
      && entry.target.kind === 'character'
      && entry.target.field === field
    ),
  )?.range
  if (!range) {
    throw new Error(`expected codex ${field} source-map entry for navigation fixture`)
  }
  return range
}
const CODEX_NAV_NAME_RANGE = codexNavFieldRange('name')
const CODEX_NAV_ROLE_RANGE = codexNavFieldRange('data.role')
const CODEX_NAV_DESCRIPTION_RANGE = codexNavFieldRange('description')

const codexNavigationIssue: MarkerIssue = {
  id: 'codex-navigation-target',
  dimension: '核心冲突',
  severity: 'warn',
  section: 'codexEntries',
  evidence: '沈白',
  description: 'Codex 角色名称字段定位',
  suggestion: '聚焦角色名',
  anchor: {
    matchQuality: 'exact',
    line: CODEX_NAV_NAME_RANGE.line,
    charStart: CODEX_NAV_NAME_RANGE.from,
    charEnd: CODEX_NAV_NAME_RANGE.to,
  },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'codex_entries',
    entryId: 'codex:character:shen',
    kind: 'character',
    field: 'name',
  },
  semanticSourceHash: stableContentHash(CODEX_NAV_RAW),
}

const codexRoleNavigationIssue: MarkerIssue = {
  id: 'codex-role-navigation-target',
  dimension: '核心冲突',
  severity: 'warn',
  section: 'codexEntries',
  evidence: 'protagonist',
  description: 'Codex 角色定位字段定位',
  suggestion: '聚焦角色定位',
  anchor: {
    matchQuality: 'exact',
    line: CODEX_NAV_ROLE_RANGE.line,
    charStart: CODEX_NAV_ROLE_RANGE.from,
    charEnd: CODEX_NAV_ROLE_RANGE.to,
  },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'codex_entries',
    entryId: 'codex:character:shen',
    kind: 'character',
    field: 'data.role',
  },
  semanticSourceHash: stableContentHash(CODEX_NAV_RAW),
}

const codexDescriptionNavigationIssue: MarkerIssue = {
  id: 'codex-description-navigation-target',
  dimension: '核心冲突',
  severity: 'warn',
  section: 'codexEntries',
  evidence: '外冷内热的仵作',
  description: 'Codex 角色描述字段定位',
  suggestion: '聚焦角色描述',
  anchor: {
    matchQuality: 'exact',
    line: CODEX_NAV_DESCRIPTION_RANGE.line,
    charStart: CODEX_NAV_DESCRIPTION_RANGE.from,
    charEnd: CODEX_NAV_DESCRIPTION_RANGE.to,
  },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'codex_entries',
    entryId: 'codex:character:shen',
    kind: 'character',
    field: 'description',
  },
  semanticSourceHash: stableContentHash(CODEX_NAV_RAW),
}

/** Valid description anchor+hash, but claimed field is corrupt (data.role). */
const codexCorruptFieldNavigationIssue: MarkerIssue = {
  id: 'codex-corrupt-field-navigation-target',
  dimension: '核心冲突',
  severity: 'warn',
  section: 'codexEntries',
  evidence: '外冷内热的仵作',
  description: 'Codex 错配语义字段应 fail-closed',
  suggestion: '不得定位或 AI 改',
  anchor: {
    matchQuality: 'exact',
    line: CODEX_NAV_DESCRIPTION_RANGE.line,
    charStart: CODEX_NAV_DESCRIPTION_RANGE.from,
    charEnd: CODEX_NAV_DESCRIPTION_RANGE.to,
  },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'codex_entries',
    entryId: 'codex:character:shen',
    kind: 'character',
    field: 'data.role',
  },
  semanticSourceHash: stableContentHash(CODEX_NAV_RAW),
}

function makeV2DraftWithCodexMarker(
  issue: MarkerIssue = codexNavigationIssue,
): BookBibleDraftWithDiff {
  const draft = makeV2Draft()
  const revisions = draft.revisions
  if (!revisions) throw new Error('Expected V2 revision fixture')
  const content: BookBibleDraftEditableContentV2 = {
    ...v2EditableContent(),
    codex_entries: CODEX_NAV_ENTRIES,
  }
  const markerResult: MarkerResult = {
    issues: [issue],
    runId: `codex-navigation-run:${issue.id}`,
    generatedAt: '2026-06-15T00:03:00.000Z',
    model: 'gpt-5.5',
    provider: 'test',
    promptRef: 'test-prompt',
    markerStatus: 'complete',
  }
  return {
    ...draft,
    revisions: revisions.map((revision) => ({
      ...revision,
      content,
      markerResult,
    })),
    architectOutput: content,
    revisionStates: {
      2: { markerIssueStates: { [issue.id]: 'open' } },
    },
  }
}

/** Active content drifted (preceding entry); marker provenance stays on original CODEX_NAV. */
function makeV2DraftWithDriftedCodexMarker(
  issue: MarkerIssue = codexDescriptionNavigationIssue,
): BookBibleDraftWithDiff {
  const draft = makeV2DraftWithCodexMarker(issue)
  const content: BookBibleDraftEditableContentV2 = {
    ...v2EditableContent(),
    codex_entries: CODEX_DRIFT_ENTRIES,
  }
  return {
    ...draft,
    revisions: draft.revisions!.map((revision) => ({
      ...revision,
      content,
    })),
    architectOutput: content,
  }
}

function makeAudit(totalScore = 85) {
  return {
    passed: true,
    totalScore,
    dimensions: [
      { name: '核心冲突', score: totalScore, feedback: 'OK' },
    ],
    overallFeedback: `audit ${totalScore}`,
  }
}

function makeDraft(): BookBibleDraftWithDiff {
  const revisionOne = editableContent('V1 story selected')
  const revisionTwo = editableContent('V2 story active')
  return {
    index: 1,
    status: 'audited',
    createdAt: '2026-06-15T00:00:00.000Z',
    activeRevision: 2,
    revisions: [
      {
        version: 1,
        label: '初稿',
        content: revisionOne,
        createdAt: '2026-06-15T00:00:00.000Z',
        source: 'architect',
        auditReport: makeAudit(70),
      },
      {
        version: 2,
        label: '修改版',
        content: revisionTwo,
        createdAt: '2026-06-15T00:01:00.000Z',
        source: 'manual',
        baseRevision: 1,
        auditReport: makeAudit(85),
      },
    ],
    architectOutput: revisionTwo,
    auditReport: makeAudit(85),
  }
}

function makeDraftWithPerRevisionMarkers(): BookBibleDraftWithDiff {
  const draft = makeDraft()
  const v1Issue: MarkerIssue = {
    id: 'story-v1-only',
    dimension: '世界一致性',
    severity: 'warn',
    section: 'storyFrame',
    evidence: 'V1 story selected',
    description: 'v1-only marker',
    suggestion: 'fix v1',
    anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
  }
  const v2Issue: MarkerIssue = {
    id: 'story-v2-only',
    dimension: '世界一致性',
    severity: 'warn',
    section: 'storyFrame',
    evidence: 'V2 story active',
    description: 'v2-only marker',
    suggestion: 'fix v2',
    anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
  }
  return {
    ...draft,
    revisions: draft.revisions!.map((revision) => {
      if (revision.version === 1) {
        return {
          ...revision,
          markerResult: {
            issues: [v1Issue],
            runId: 'marker-v1',
            generatedAt: '2026-06-15T00:00:30.000Z',
            model: 'test',
            provider: 'test',
            promptRef: 'test',
            markerStatus: 'complete' as const,
          },
        }
      }
      if (revision.version === 2) {
        return {
          ...revision,
          markerResult: {
            issues: [v2Issue],
            runId: 'marker-v2',
            generatedAt: '2026-06-15T00:01:30.000Z',
            model: 'test',
            provider: 'test',
            promptRef: 'test',
            markerStatus: 'complete' as const,
          },
        }
      }
      return revision
    }),
  }
}

const NAV_HOOKS_RAW = serializeHookDocument([
  {
    id: 'H001',
    description: 'T3 跨区伏笔定位锚点',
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

const pendingHookIssue: MarkerIssueWithSemantic = {
  id: 'pending-hook-navigation-target',
  dimension: '核心冲突',
  severity: 'warn',
  section: 'pendingHooks',
  evidence: 'T3 跨区伏笔定位锚点',
  description: 'T3 跨区伏笔定位',
  suggestion: '先切换到伏笔区再定位',
  anchor: {
    line: 1,
    charStart: 0,
    charEnd: 5,
    matchQuality: 'exact',
  },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'pending_hooks',
    recordId: 'H001',
    field: 'description',
  },
  semanticSourceHash: stableContentHash(NAV_HOOKS_RAW),
}

const pendingHookMarkerResult: MarkerResult = {
  issues: [pendingHookIssue],
  runId: 'pending-hook-navigation-run',
  generatedAt: '2026-06-15T00:02:00.000Z',
  model: 'gpt-5.5',
  provider: 'test',
  promptRef: 'test-prompt',
  markerStatus: 'complete',
}

const pendingHookIssueStates = {
  [pendingHookIssue.id]: 'open',
} as const

const volumeNavigationNeedle = '封闭海眼。'
const NAV_VOLUME_RAW = serializeVolumeMapDocument({
  volumes: [
    {
      id: 'V001',
      title: '起潮',
      theme: '远航开局。',
      emotionalArc: '试探 → 立约。',
      objective: '建立远航队。',
      keyResults: ['集结船员'],
      bridgePromise: '下一卷进入永夜。',
      irreversibleEvent: '旧港航路关闭。',
    },
    {
      id: 'V002',
      title: '永夜归鞘',
      theme: '代价与归途。',
      emotionalArc: '失重 → 承担。',
      objective: volumeNavigationNeedle,
      keyResults: ['封闭海眼'],
      bridgePromise: '终局开启。',
      irreversibleEvent: '海眼永久封闭。',
    },
  ],
  pacingPrinciples: ['每卷至少一次关系逆转。'],
})
const volumeNavigationIssue: MarkerIssueWithSemantic = {
  id: 'volume-navigation-target',
  dimension: '核心冲突',
  severity: 'warn',
  section: 'volumeMap',
  evidence: volumeNavigationNeedle,
  description: '第二卷目标需要补强',
  suggestion: '让封闭海眼成为不可逆动作',
  anchor: {
    charStart: 0,
    charEnd: volumeNavigationNeedle.length,
    matchQuality: 'exact',
  },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'volume_map',
    volumeId: 'V002',
    field: 'objective',
  },
  semanticSourceHash: stableContentHash(NAV_VOLUME_RAW),
}

function makeDraftWithVolumeMarker(): BookBibleDraftWithDiff {
  const draft = makeDraft()
  const activeRevision = draft.activeRevision ?? 1
  const markerResult: MarkerResult = {
    issues: [volumeNavigationIssue],
    runId: 'volume-navigation-run',
    generatedAt: '2026-06-15T00:02:00.000Z',
    model: 'gpt-5.5',
    provider: 'test',
    promptRef: 'test-prompt',
    markerStatus: 'complete',
  }
  const activeContent: BookBibleDraftEditableContentV1 = {
    ...editableContent('V2 story active'),
    volumeMap: NAV_VOLUME_RAW,
  }
  return {
    ...draft,
    activeRevision,
    architectOutput: activeContent,
    revisions: (draft.revisions ?? []).map((revision) => (
      revision.version === activeRevision
        ? { ...revision, content: activeContent, markerResult }
        : revision
    )),
    revisionStates: {
      [activeRevision]: {
        markerIssueStates: { [volumeNavigationIssue.id]: 'open' },
      },
    },
  }
}

function makeDraftWithPendingHookMarker(): BookBibleDraftWithDiff {
  const draft = makeDraft()
  const revisions = draft.revisions
  if (!revisions) throw new Error('Expected revision fixture')
  const activeContent: BookBibleDraftEditableContentV1 = {
    ...editableContent('V2 story active'),
    pendingHooks: NAV_HOOKS_RAW,
  }
  return {
    ...draft,
    architectOutput: activeContent,
    revisions: revisions.map((revision) => (
      revision.version === 2
        ? {
            ...revision,
            content: activeContent,
            markerResult: pendingHookMarkerResult,
          }
        : revision
    )),
    revisionStates: {
      2: {
        markerIssueStates: pendingHookIssueStates,
      },
    },
  }
}

function makeSecondDraft(): BookBibleDraftWithDiff {
  const revisionSeven = editableContent('Draft 2 revision 7')
  return {
    index: 2,
    status: 'audited',
    createdAt: '2026-06-15T00:03:00.000Z',
    activeRevision: 7,
    revisions: [
      {
        version: 7,
        label: '第七版',
        content: revisionSeven,
        createdAt: '2026-06-15T00:03:00.000Z',
        source: 'manual',
        auditReport: makeAudit(88),
      },
    ],
    architectOutput: revisionSeven,
    auditReport: makeAudit(88),
  }
}

const sameNonceContent: BookBibleDraftEditableContentV1 = {
  ...editableContent('Harness story frame'),
  pendingHooks: NAV_HOOKS_RAW,
}
const sameNonceSectionMeta: Readonly<Record<EditableField, SectionDeckMeta>> = {
  storyFrame: { label: '世界设定', issueCount: 0 },
  volumeMap: { label: '卷纲', issueCount: 0 },
  roles: { label: '角色', issueCount: 0 },
  bookRules: { label: '规则', issueCount: 0 },
  pendingHooks: { label: '初始伏笔', issueCount: 1 },
}
const noMarkerIssues: readonly MarkerIssue[] = []
const pendingHookIssues: readonly MarkerIssue[] = [pendingHookIssue]

function SameNonceNavigationHarness() {
  const [activeSection, setActiveSection] = useState<EditableField>('pendingHooks')
  const { state: markerState, dispatch: markerDispatch } = useMarkerRevision()

  useEffect(() => {
    markerDispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 1,
      revision: 2,
      markerResult: pendingHookMarkerResult,
      issueStates: pendingHookIssueStates,
    })
  }, [markerDispatch])

  useEffect(() => {
    if (markerState.mode !== 'loaded' || markerState.scrollRequest !== null) return
    markerDispatch({ type: 'SCROLL_TO_ISSUE', issueId: pendingHookIssue.id })
  }, [markerDispatch, markerState])

  return (
    <>
      <button type="button" onClick={() => setActiveSection('storyFrame')}>
        Show storyFrame
      </button>
      <button type="button" onClick={() => setActiveSection('pendingHooks')}>
        Show pendingHooks
      </button>
      <SectionDeck
        viewerMeta={{
          draftIndex: 4,
          revision: 3,
          characterCount: 1842,
          status: 'manual-edit',
          score: 72,
        }}
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        sectionMeta={sameNonceSectionMeta}
        renderSection={(field) => (
            <SectionPanel
            field={field}
            value={sameNonceContent[field]}
            isActive={field === activeSection}
            isEditing={false}
            editValue={null}
            onEditChange={vi.fn()}
            onToggleEdit={vi.fn()}
            collapsed={false}
            onToggleCollapse={vi.fn()}
            collapsible={false}
            disabled={false}
            markerIssues={field === 'pendingHooks' ? pendingHookIssues : noMarkerIssues}
            markerIssueStates={pendingHookIssueStates}
            />
        )}
      />
    </>
  )
}

function makeDraftIndex(): BookBibleDraftIndex {
  return {
    finalIndex: null,
    nextIndex: 2,
    drafts: [
      {
        index: 1,
        status: 'audited',
        createdAt: '2026-06-15T00:00:00.000Z',
        auditPassed: true,
        auditTotalScore: 85,
        activeRevision: 2,
        revisionCount: 2,
      },
    ],
  }
}

function makeTwoDraftIndex(): BookBibleDraftIndex {
  return {
    finalIndex: null,
    nextIndex: 3,
    drafts: [
      makeDraftIndex().drafts[0]!,
      {
        index: 2,
        status: 'audited',
        createdAt: '2026-06-15T00:03:00.000Z',
        auditPassed: true,
        auditTotalScore: 88,
        activeRevision: 7,
        revisionCount: 1,
      },
    ],
  }
}

function unsubscribe(): void {}

function installMusesMocks(draft: BookBibleDraftWithDiff) {
  window.muses = {
    pipeline: {
      listBookBibleDrafts: vi.fn(async () => makeDraftIndex()),
      readBookBibleDraft: vi.fn(async () => draft),
      readWorkingSidecar: vi.fn(async () => null),
      streamArchitectCycle: vi.fn(),
      retryBookSynopsis: vi.fn(),
      discardBookSynopsisCandidates: vi.fn(async () => undefined),
      resumeArchitect: vi.fn(),
      discardGeneratingDraft: vi.fn(),
      saveManualBookBibleEdit: vi.fn(),
      saveAuthorSynopsis: vi.fn(async (
        input: IpcRequest['pipeline:save-author-synopsis'],
      ): Promise<IpcResponse['pipeline:save-author-synopsis']> => {
        const version = input.expectedVersion + 1
        return {
          synopsis: {
            text: input.text,
            phase: 'pre-bible',
            activeVersion: version,
            versions: [{
              version,
              text: input.text,
              source: input.source,
              createdAt: '2026-08-04T00:00:00.000Z',
              baseVersion: input.expectedVersion,
              ...(input.source === 'synopsis'
                ? {
                    draftIndex: input.draftIndex,
                    draftRevision: input.draftRevision,
                  }
                : {}),
            }],
            proposals: [],
          },
        }
      }),
      requestRevisionReaudit: vi.fn(),
      reauditDraft: vi.fn(),
      setBookBibleFinal: vi.fn(),
      discardWorkingSidecar: vi.fn(),
      runBookBibleMarker: vi.fn(),
      startBookBibleRevisionStream: vi.fn(),
      startBookBibleBatchRevision: vi.fn(),
      stopBookBibleRevisionStream: vi.fn(),
      acceptBookBibleRevision: vi.fn(),
    },
    book: {
      upgradeFoundationV2: vi.fn(),
    },
    events: new Proxy(
      {
        onRunEnded: vi.fn(() => unsubscribe),
        onBookBibleDraftCreated: vi.fn(() => unsubscribe),
        onBookBibleSectionCompleted: vi.fn(() => unsubscribe),
        onBookBibleRevisionDelta: vi.fn(() => unsubscribe),
        onBookBibleRevisionDone: vi.fn(() => unsubscribe),
        onBookBibleDraftAudited: vi.fn(() => unsubscribe),
        onBookBibleFinalSet: vi.fn(() => unsubscribe),
        onBookBibleDraftDeleted: vi.fn(() => unsubscribe),
        onBookBibleMarkerUpdated: vi.fn(() => unsubscribe),
      },
      {
        // use-bookbible-run subscribe additional event channels
        // during bootstrap; return a stable unsubscribe for any missing key.
        get(target, prop, receiver) {
          if (prop in target) return Reflect.get(target, prop, receiver)
          const stub = vi.fn(() => unsubscribe)
          Reflect.set(target, prop, stub)
          return stub
        },
      },
    ),
  } as unknown as Window['muses']
}

/** Zero-draft index so the workshop runs its bootstrap effect. */
function installMusesMocksBootstrap() {
  installMusesMocks(makeDraft())
  window.muses!.pipeline.listBookBibleDrafts = vi.fn().mockResolvedValue({
    drafts: [], finalIndex: null, nextIndex: 1,
  })
  window.muses!.pipeline.streamArchitectCycle = vi.fn().mockResolvedValue({ draftIndex: 1 })
}

/** Active revision WITHOUT audit → AuditPanel pending / 重新审核 surface. */
function makeUnauditedDraft(): BookBibleDraftWithDiff {
  const draft = makeDraft()
  draft.auditReport = null
  for (const rev of draft.revisions!) delete (rev as { auditReport?: unknown }).auditReport
  return draft
}

/** Generating+stalled draft so the 继续生成 resume affordance renders (L801 branch). */
function installMusesMocksStalled() {
  const draft = makeDraft()
  draft.status = 'generating'
  ;(draft as { stalled?: boolean }).stalled = true
  installMusesMocks(draft)
}

/** Unaudited manual-edit child with a checkHarness-passing parent diff →
 *  WorkshopFooter renders 申请重审 enabled (L63-68/L190-218 gates). */
function makeReauditableChildDraft(): BookBibleDraftWithDiff {
  const draft = makeUnauditedDraft()
  draft.status = 'manual-edit'
  draft.parentIndex = 2
  draft.diffAgainstParent = [{ field: 'storyFrame', added: 40, removed: 15 }] // added+removed >= 50
  return draft
}

async function flushEffects(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

function mockLocalIssueScrollGeometry(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains('aw-cm-issue-card-slot')) {
      return {
        x: 0, y: 220, top: 220, left: 0, right: 300, bottom: 260,
        width: 300, height: 40, toJSON: () => ({}),
      }
    }
    if (this.classList.contains('aw-section-canvas')) {
      return {
        x: 0, y: 0, top: 0, left: 0, right: 400, bottom: 100,
        width: 400, height: 100, toJSON: () => ({}),
      }
    }
    return {
      x: 0, y: 0, top: 0, left: 0, right: 300, bottom: 20,
      width: 300, height: 20, toJSON: () => ({}),
    }
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('aw-section-canvas') ? 100 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('aw-section-canvas') ? 1000 : 0
  })
}

beforeEach(() => {
  window.IntersectionObserver = MockIntersectionObserver
  Element.prototype.scrollIntoView = vi.fn()
  revealSpy.mockClear()
  canvasWheelProbe.mockClear()
})

afterEach(() => {
  cleanup()
  window.muses = originalMuses
  vi.restoreAllMocks()
})

describe('ArchitectWorkshop bootstrap and Synopsis observability', () => {
  it('renders a full-page loading shell before the first draft-created event', async () => {
    installMusesMocksBootstrap()
    window.muses!.pipeline.streamArchitectCycle = vi.fn(
      () => new Promise<{ draftIndex: number }>(() => {}),
    )

    const { container } = renderWorkshop()

    expect(await screen.findByRole('status', { name: '正在创建第一份设定稿' }))
      .toBeInTheDocument()
    expect(container.querySelector('.aw-bootstrap-shell-lines')).not.toBeNull()
    expect(container.querySelector('.aw-body')).toBeNull()
  })

  it('binds draft-created during bootstrap and force-reads the progressive viewer without leaving the run', async () => {
    installMusesMocksBootstrap()
    const progressiveDraft: BookBibleDraftWithDiff = {
      ...makeV2Draft(),
      status: 'generating',
      auditReport: null,
      stalled: false,
      synopsisGeneration: { status: 'pending' },
      sectionProgress: {
        storyFrame: 'complete',
        volumeMap: 'partial',
        codexEntries: 'empty',
        pendingHooks: 'empty',
      },
    }
    window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => progressiveDraft)
    window.muses!.pipeline.streamArchitectCycle = vi.fn(
      () => new Promise<{ draftIndex: number }>(() => {}),
    )
    const { container } = renderWorkshop()
    await waitFor(() => expect(window.muses!.pipeline.streamArchitectCycle).toHaveBeenCalledTimes(1))
    const created = vi.mocked(window.muses!.events.onBookBibleDraftCreated).mock.calls.at(-1)?.[0]
    if (!created) throw new Error('missing draft-created listener')

    act(() => created({ bookId: 'book-1', index: 1 }))

    await within(container).findByTestId('story-frame-v2-board')
    expect(container.querySelector('.aw-body')).not.toBeNull()
    expect(container.querySelector('.aw-bootstrap-shell')).toBeNull()
    expect(window.muses!.pipeline.readBookBibleDraft).toHaveBeenCalledWith('book-1', 1)
  })

  it('routes a stale zero-draft snapshot to the existing stalled draft and exposes resume', async () => {
    installMusesMocksBootstrap()
    const stalled: BookBibleDraftWithDiff = {
      ...makeV2Draft(),
      index: 2,
      status: 'generating',
      auditReport: null,
      stalled: true,
      synopsisGeneration: { status: 'pending' },
    }
    vi.mocked(window.muses!.pipeline.listBookBibleDrafts)
      .mockReset()
      .mockResolvedValueOnce({ drafts: [], finalIndex: null, nextIndex: 1 })
      .mockResolvedValue({
        drafts: [
          {
            index: 1,
            status: 'final',
            createdAt: '2026-06-14T00:00:00.000Z',
          },
          {
            index: 2,
            status: 'generating',
            createdAt: stalled.createdAt,
          },
        ],
        finalIndex: 1,
        nextIndex: 3,
      })
    window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => stalled)

    renderWorkshop()

    expect(await screen.findByRole('button', { name: /继续生成/ })).toBeInTheDocument()
    expect(window.muses!.pipeline.streamArchitectCycle).not.toHaveBeenCalled()
  })

  it('renders the existing Synopsis skeleton when the host enters the Synopsis stage', async () => {
    installMusesMocks({
      ...makeV2Draft(),
      synopsisGeneration: { status: 'pending' },
    })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
      />,
    ))
    await within(container).findByTestId('story-frame-v2-board')
    const statusListener = vi.mocked(
      window.muses!.events.onBookBibleSynopsisStatus,
    ).mock.calls.at(-1)?.[0]
    if (!statusListener) throw new Error('missing Synopsis status listener')

    act(() => statusListener({
      bookId: 'book-1',
      index: 1,
      state: { status: 'generating' },
    }))

    expect(await within(container).findByRole('status', { name: '正在生成作品简介' }))
      .toBeInTheDocument()
  })

  it('clears old candidates for a new attempt and restores the editor after generation failure', async () => {
    const oldCandidates = makeV3SynopsisCandidates()
    const draft: BookBibleDraftWithDiff = {
      ...makeV2Draft(),
      synopsisCandidates: oldCandidates,
      synopsisGeneration: {
        status: 'error',
        message: '简介生成失败，设定稿已保留。请重试。',
      },
    }
    installMusesMocks(draft)
    const revise = vi.fn()
      .mockRejectedValueOnce(new Error('provider secret'))
    window.muses!.pipeline.reviseBookSynopsis = revise
    const nextCandidates = makeV3SynopsisCandidates()
    nextCandidates.candidates[0] = {
      ...nextCandidates.candidates[0],
      text: `重试成功的新候选 A。${'主角追查旧案并承担失去记忆的代价，线索却把追杀引向更深的权力争夺。'.repeat(3)}`,
    }
    revise.mockResolvedValueOnce(makeV3SynopsisGenerationView(nextCandidates))
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
      />,
    ))

    await within(container).findByText(/AI 候选 A/)
    await userEvent.click(within(container).getByRole('button', { name: '重生成' }))
    expect(await within(container).findByRole('alert')).toHaveTextContent('简介生成失败')
    expect(within(container).queryByText(/AI 候选 A/)).toBeNull()
    expect(within(container).getByRole('textbox', { name: '作品简介正文' })).toBeInTheDocument()
    expect(window.muses!.pipeline.streamArchitectCycle).not.toHaveBeenCalled()
    expect(window.muses!.pipeline.resumeArchitect).not.toHaveBeenCalled()

    await userEvent.click(within(container).getByRole('button', { name: 'AI 生成' }))
    expect(await within(container).findByText(/重试成功的新候选 A/)).toBeInTheDocument()
    expect(revise).toHaveBeenCalledTimes(2)
    expect(within(container).queryByRole('alert')).toBeNull()
  })

  it('keeps bootstrap and Synopsis loading motion static under reduced motion', async () => {
    const { readFileSync } = await import('node:fs')
    const { dirname, join } = await import('node:path')
    const { fileURLToPath } = await import('node:url')
    const componentDir = dirname(fileURLToPath(import.meta.url))
    const p1Css = readFileSync(join(componentDir, '..', '..', '..', 'styles', 'p1-additions.css'), 'utf8')
    const storyCss = readFileSync(join(componentDir, 'story-frame-v2.css'), 'utf8')

    expect(p1Css).toMatch(
      /@media\s*\(prefers-reduced-motion:reduce\)[\s\S]*?\.aw-bootstrap-shell-lines span[^}]*animation:none/,
    )
    expect(storyCss).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.sf-v2-synopsis-skeleton > span[^}]*animation:\s*none/,
    )
  })
})

describe('ArchitectWorkshop explicit V1 → V2 upgrade', () => {
  it('archives only after confirmation and does not automatically start an Architect run', async () => {
    installMusesMocks(makeDraft())
    const upgradeFoundationV2 = vi.fn().mockResolvedValue({
      draftIndex: 2,
      summary: {
        path: '/books/book-1',
        bookId: 'book-1',
        bookTitle: 'Test Book',
        foundationVersion: 2,
        genre: '',
        platform: 'qidian',
        targetChapters: 100,
        chapterWordCount: 3000,
        lastOpenedAt: '2026-07-23T00:00:00.000Z',
        currentChapter: null,
        currentPhase: 'idle',
        totalChapters: 0,
        hasBookBible: false,
      },
    })
    window.muses!.book.upgradeFoundationV2 = upgradeFoundationV2
    vi.spyOn(window, 'confirm').mockReturnValue(true)

    render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={1}
        canUpgradeFoundation
      />,
    ))

    await screen.findByText('V2 story active')
    await userEvent.click(screen.getByRole('button', { name: '升级 V2 Codex' }))

    await waitFor(() => {
      expect(upgradeFoundationV2).toHaveBeenCalledWith('book-1', 1)
    })
    expect(window.muses!.pipeline.streamArchitectCycle).not.toHaveBeenCalled()
    expect(window.muses!.pipeline.resumeArchitect).not.toHaveBeenCalled()
  })
})

describe('ArchitectWorkshop revision switching', () => {
  it('keeps the selected same-draft revision after sync effects settle', async () => {
    installMusesMocks(makeDraft())

    render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
      />,
    ))

    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('tab', { name: /草稿 1/ }))
    const drawer = await screen.findByLabelText('当前稿子版本')
    await userEvent.click(within(drawer).getByRole('option', { name: /v1/ }))
    await flushEffects()

    await waitFor(() => {
      expect(screen.getByText('V1 story selected')).toBeInTheDocument()
      expect(screen.queryByText('V2 story active')).not.toBeInTheDocument()
    })
  })

  it('loads historical marker issues but disables mutation against an inactive revision', async () => {
    const draft = makeDraftWithPerRevisionMarkers()
    installMusesMocks(draft)
    const pipeline = window.muses?.pipeline
    if (!pipeline) throw new Error('Missing pipeline mock')
    vi.mocked(pipeline.startBookBibleRevisionStream).mockResolvedValue({
      sessionId: 'session-viewed-v1',
      baselineRevision: 'baseline-v1',
      issueId: 'story-v1-only',
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })

    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))

    await screen.findByText('V2 story active')
    // Active revision (v2) should surface the v2-only marker.
    await waitFor(() => {
      expect(within(container).getByText('v2-only marker')).toBeInTheDocument()
    })
    expect(within(container).queryByText('v1-only marker')).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: /草稿 1/ }))
    const drawer = await screen.findByLabelText('当前稿子版本')
    await userEvent.click(within(drawer).getByRole('option', { name: /v1/ }))

    await waitFor(() => {
      expect(screen.getByText('V1 story selected')).toBeInTheDocument()
      expect(within(container).getByText('v1-only marker')).toBeInTheDocument()
    })
    expect(within(container).queryByText('v2-only marker')).toBeNull()

    const progress = within(container).getByRole('tablist', { name: /正文五节|节导航|section/i })
    await userEvent.click(within(progress).getByRole('tab', { name: /Story Frame/ }))
    const storySlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="storyFrame"]',
    )
    if (!storySlide) throw new Error('Missing storyFrame slide')
    expect(within(storySlide).getByRole('button', { name: 'AI 改' })).toBeDisabled()
    expect(pipeline.startBookBibleRevisionStream).not.toHaveBeenCalled()
  })

  it('does not leak the previous draft revision while a cold selection resolves', async () => {
    const draftOne = makeDraft()
    const draftTwo = makeSecondDraft()
    let resolveDraftOne: ((draft: BookBibleDraftWithDiff) => void) | null = null
    const delayedDraftOne = new Promise<BookBibleDraftWithDiff>((resolve) => {
      resolveDraftOne = resolve
    })
    installMusesMocks(draftTwo)
    const pipeline = window.muses?.pipeline
    if (!pipeline) throw new Error('Missing pipeline mock')
    vi.mocked(pipeline.listBookBibleDrafts).mockResolvedValue(makeTwoDraftIndex())
    vi.mocked(pipeline.readBookBibleDraft).mockImplementation(async (_bookId, index) => (
      index === 2 ? draftTwo : delayedDraftOne
    ))

    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))
    await within(container).findByText('Draft 2 revision 7')
    expect(within(container).getByText('v7 · 当前', { exact: true })).toBeInTheDocument()
    const viewerHeader = container.querySelector<HTMLElement>('.aw-deck-head')!
    expect(within(viewerHeader).getByText('2')).toHaveClass('aw-viewer-number')
    expect(within(viewerHeader).getByText(/v7 · \d+ 字/)).toBeInTheDocument()

    fireEvent.click(within(container).getByRole('tab', { name: '草稿 1' }))
    const draftOneCard = container.querySelector<HTMLElement>('.aw-draft-card[data-index="1"]')!
    await waitFor(() => expect(draftOneCard).toHaveClass('is-active'))
    expect(within(viewerHeader).getByText('2')).toHaveClass('aw-viewer-number')
    expect(within(viewerHeader).queryByText(/v2 · \d+ 字/)).not.toBeInTheDocument()

    expect(within(draftOneCard).getByText('v2 · 当前', { exact: true })).toBeInTheDocument()
    expect(within(draftOneCard).queryByText('v7 · 当前', { exact: true })).not.toBeInTheDocument()
    const loadingDrawer = within(draftOneCard).getByLabelText('当前稿子版本')
    expect(loadingDrawer).toHaveAttribute('aria-busy', 'true')
    expect(within(loadingDrawer).queryAllByRole('option')).toHaveLength(0)

    await act(async () => {
      resolveDraftOne?.(draftOne)
      await delayedDraftOne
    })
    await waitFor(() => {
      expect(within(draftOneCard).getByLabelText('当前稿子版本')).toHaveAttribute('aria-busy', 'false')
      expect(within(draftOneCard).getByRole('option', { name: /v2.*修改版/ })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      expect(within(viewerHeader).getByText('1')).toHaveClass('aw-viewer-number')
      expect(within(viewerHeader).getByText('v2 · 40 字')).toBeInTheDocument()
      expect(within(viewerHeader).getByText('85')).toHaveClass('aw-viewer-score')
    })
  })
})

describe('ArchitectWorkshop independent synopsis persistence', () => {
  it('seeds Section Edit from the visible Architect synopsis while the independent store is still v0', async () => {
    const architectSynopsis = 'AI 已生成、当前查看态正在展示的 Architect 简介'
    const content: BookBibleDraftEditableContentV2 = {
      ...v2EditableContent(),
      synopsis: architectSynopsis,
    }
    const draft = makeV2Draft()
    installMusesMocks({
      ...draft,
      architectOutput: content,
      revisions: draft.revisions!.map((revision) => ({ ...revision, content })),
    })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        synopsisVersion={0}
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    expect(within(board).getByText(architectSynopsis)).toBeInTheDocument()

    await userEvent.click(getSynopsisEditButton(board))
    const editor = await within(container).findByRole('textbox', { name: '作品简介正文' })
    expect(editor).toHaveTextContent(architectSynopsis)
  })

  it('registers unsaved synopsis text with the app-level workshop dirty guard', async () => {
    installMusesMocks(makeV2Draft())
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="离开前简介"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    await userEvent.click(getSynopsisEditButton(board))
    const editor = await within(container).findByRole('textbox', { name: '作品简介正文' })
    await replaceCodeEditorText(editor, '尚未保存、不能静默丢失的简介')

    let mayLeave = true
    await act(async () => {
      mayLeave = await runWorkshopDirtyGuard()
    })
    expect(mayLeave).toBe(false)
    expect(confirm).toHaveBeenCalledWith('作品简介有未保存编辑，离开工作室将丢弃更改。继续？')
    expect(editor).toHaveTextContent('尚未保存、不能静默丢失的简介')

    confirm.mockReturnValue(true)
    await act(async () => {
      mayLeave = await runWorkshopDirtyGuard()
    })
    expect(mayLeave).toBe(true)
    expect(window.muses!.pipeline.discardWorkingSidecar).toHaveBeenCalledWith('book-1', 1)
    expect(within(container).queryByRole('button', { name: '保存简介' })).toBeNull()
  })

  it('shows and saves a pre-Bible author synopsis without a Book Bible revision or audit', async () => {
    installMusesMocks(makeV2Draft())
    const pipeline = window.muses!.pipeline
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="独立保存的作者简介"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    expect(within(board).getByText('独立保存的作者简介')).toBeInTheDocument()

    await userEvent.click(getSynopsisEditButton(board))
    const editor = await within(container).findByRole('textbox', { name: '作品简介正文' })
    expect(editor).toHaveTextContent('独立保存的作者简介')
    await replaceCodeEditorText(editor, '作者手写的权威新简介')
    expect(getFocusWindowSaveButton(container)).toBeDisabled()
    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '查看'))

    await waitFor(() => {
      expect(pipeline.saveAuthorSynopsis).toHaveBeenCalledWith({
        bookId: 'book-1',
        text: '作者手写的权威新简介',
        expectedVersion: 4,
        source: 'author',
      })
    })
    expect(pipeline.saveManualBookBibleEdit).not.toHaveBeenCalled()
    expect(pipeline.reauditDraft).not.toHaveBeenCalled()
    expect(await within(container).findByText('作者手写的权威新简介')).toBeInTheDocument()
    expect(within(container).queryByRole('textbox', { name: '作品简介正文' })).toBeNull()
  })

  it('keeps a finalized synopsis read-only while preserving the header regeneration entry', async () => {
    const finalDraft = {
      ...makeV2Draft(),
      status: 'final' as const,
      finalRevision: 2,
    }
    installMusesMocks(finalDraft)
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.listBookBibleDrafts).mockResolvedValue({
      finalIndex: 1,
      nextIndex: 2,
      drafts: [{
        ...makeDraftIndex().drafts[0]!,
        status: 'final',
        finalRevision: 2,
      }],
    })
    const candidateSet = makeV3SynopsisCandidates(4)
    const workset = makeV3SynopsisWorkset(candidateSet)
    pipeline.reviseBookSynopsis = vi.fn().mockResolvedValue({ candidateSet, workset })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        currentChapter={1}
        canonicalSynopsis="已进入正文阶段的最终简介"
        synopsisPhase="canonical"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    const synopsisRegion = within(board).getByRole('region', { name: '作品简介' })
    expect(synopsisRegion).toHaveAttribute('data-mode', 'view')
    expect(within(synopsisRegion).getByRole('button', { name: 'AI 再生成' })).toBeEnabled()

    expect(getV2SectionModeButton(container, 'storyFrame', '编辑')).toBeDisabled()
    expect(board).toHaveAttribute('data-readonly', 'true')
    expect(within(container).queryByRole('textbox', { name: '作品简介正文' })).toBeNull()
    expect(pipeline.saveAuthorSynopsis).not.toHaveBeenCalled()
    expect(pipeline.saveManualBookBibleEdit).not.toHaveBeenCalled()
  })

  it('keeps Synopsis inside the same Section Edit lifecycle when another field is selected', async () => {
    installMusesMocks(makeV2Draft())
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="保持查看态的简介"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    await within(container).findByTestId('story-frame-v2-board')
    await userEvent.click(within(container).getByRole('tab', { name: 'Codex 草稿' }))
    await userEvent.click(getV2SectionModeButton(container, 'codexEntries', '编辑'))
    await userEvent.click(within(container).getByRole('tab', { name: 'Story Frame' }))

    const synopsisRegion = within(container).getByRole('region', { name: '作品简介' })
    expect(synopsisRegion).toHaveAttribute('data-mode', 'edit')
    expect(within(synopsisRegion).getByRole('textbox', { name: '作品简介正文' })).toBeInTheDocument()
  })

  it('keeps a historical draft synopsis read-only when a newer current draft exists', async () => {
    const historicalDraft = makeV2Draft()
    const currentDraft = {
      ...makeV2Draft(),
      index: 2,
      status: 'final' as const,
      finalRevision: 2,
      createdAt: '2026-06-15T00:03:00.000Z',
    }
    installMusesMocks(currentDraft)
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.listBookBibleDrafts).mockResolvedValue({
      finalIndex: 2,
      nextIndex: 3,
      drafts: [
        makeDraftIndex().drafts[0]!,
        {
          index: 2,
          status: 'final',
          createdAt: currentDraft.createdAt,
          auditPassed: true,
          auditTotalScore: 85,
          activeRevision: 2,
          revisionCount: 1,
          finalRevision: 2,
        },
      ],
    })
    vi.mocked(pipeline.readBookBibleDraft).mockImplementation(async (_bookId, index) => (
      index === 2 ? currentDraft : historicalDraft
    ))
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="仅当前稿允许更新的简介"
        synopsisPhase="canonical"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    await within(container).findByTestId('story-frame-v2-board')
    await userEvent.click(within(container).getByRole('tab', { name: '草稿 1' }))
    const historicalBoard = await within(container).findByTestId('story-frame-v2-board')
    expect(within(historicalBoard).queryByRole('button', { name: 'AI 润色' })).toBeNull()
    expect(within(historicalBoard).queryByRole('button', { name: '编辑简介' })).toBeNull()
    expect(within(historicalBoard).queryByRole('textbox', { name: '作品简介正文' })).toBeNull()
  })

  it('regenerates from the unsaved working synopsis as the authoritative intent', async () => {
    installMusesMocks(makeV2Draft())
    const pipeline = window.muses!.pipeline
    const candidateSet = makeV3SynopsisCandidates(4)
    const workset = makeV3SynopsisWorkset(candidateSet)
    pipeline.reviseBookSynopsis = vi.fn().mockResolvedValue({ candidateSet, workset })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="已经保存的简介"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    await userEvent.click(getSynopsisEditButton(board))
    const editor = await within(container).findByRole('textbox', { name: '作品简介正文' })
    await replaceCodeEditorText(
      editor,
      '作者手改意图：保留祭炉追杀与神胎发烫，不要改成另一条故事线。',
    )

    await userEvent.click(within(container).getByRole('button', { name: 'AI 再生成' }))

    await waitFor(() => expect(pipeline.reviseBookSynopsis).toHaveBeenCalledWith({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 2,
      intentText: '作者手改意图：保留祭炉追杀与神胎发烫，不要改成另一条故事线。',
    }))
    const candidateTabs = await within(container).findByRole('tablist', { name: '简介候选' })
    expect(within(candidateTabs).getByRole('tab', { name: /^A/ })).toHaveTextContent('危机逼近')
    expect(within(candidateTabs).getByRole('tab', { name: /^B/ })).toHaveTextContent('代价反噬')
    expect(within(candidateTabs).getByRole('tab', { name: /^C/ })).toHaveTextContent('名字先现')

    await userEvent.click(within(container).getByRole('button', { name: '采用' }))
    await waitFor(() => expect(pipeline.saveAuthorSynopsis).toHaveBeenCalledWith(
      expect.objectContaining({
        text: candidateSet.candidates[0].text,
        expectedVersion: 4,
        source: 'synopsis',
      }),
    ))
    expect(within(container).queryByRole('region', { name: 'AI 简介润色提案' })).toBeNull()
  })

  it('keeps the working editor frozen behind the generation skeleton until review is ready', async () => {
    installMusesMocks(makeV2Draft())
    const pipeline = window.muses!.pipeline
    const candidateSet = makeV3SynopsisCandidates(4)
    const workset = makeV3SynopsisWorkset(candidateSet)
    let resolveCandidates!: (value: ReturnType<typeof makeV3SynopsisGenerationView>) => void
    pipeline.reviseBookSynopsis = vi.fn(() => new Promise<ReturnType<typeof makeV3SynopsisGenerationView>>((resolve) => {
      resolveCandidates = resolve
    }))
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="已经保存的简介"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    await userEvent.click(getSynopsisEditButton(board))
    const editor = await within(container).findByRole('textbox', { name: '作品简介正文' })
    await replaceCodeEditorText(editor, '第一版手改意图')
    await userEvent.click(within(container).getByRole('button', { name: 'AI 再生成' }))
    await waitFor(() => expect(pipeline.reviseBookSynopsis).toHaveBeenCalledTimes(1))

    expect(within(container).getByRole('status', { name: '正在生成作品简介' })).toBeInTheDocument()
    await act(async () => resolveCandidates({ candidateSet, workset }))

    expect(await within(container).findByRole('region', { name: 'AI 简介润色提案' })).toBeTruthy()
    expect(editor.isConnected).toBe(false)
  })

  it('autosaves a Synopsis-only edit when the Story Frame Section Edit closes', async () => {
    installMusesMocks(makeV2Draft())
    const pipeline = window.muses!.pipeline
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="查看态保存基线"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    await userEvent.click(getSynopsisEditButton(board))
    await replaceCodeEditorText(
      within(container).getByRole('textbox', { name: '作品简介正文' }),
      '独立编辑中待保存的简介',
    )

    expect(getFocusWindowSaveButton(container)).toBeDisabled()
    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '查看'))

    await waitFor(() => expect(pipeline.saveAuthorSynopsis).toHaveBeenCalledWith({
      bookId: 'book-1',
      text: '独立编辑中待保存的简介',
      expectedVersion: 4,
      source: 'author',
    }))
    expect(pipeline.saveManualBookBibleEdit).not.toHaveBeenCalled()
    expect(await within(container).findByText('独立编辑中待保存的简介')).toBeInTheDocument()
  })

  it('keeps the Story Frame section locked until a Synopsis Prompt is resolved', () => {
    expect(synopsisPromptBlocksSectionToggle('storyFrame', true)).toBe(true)
    expect(synopsisPromptBlocksSectionToggle('storyFrame', false)).toBe(false)
    expect(synopsisPromptBlocksSectionToggle('codexEntries', true)).toBe(false)
  })

  it('waits for an already-started formal Synopsis save before confirmed discard cleans the sidecar', async () => {
    installMusesMocks(makeV2Draft())
    const pipeline = window.muses!.pipeline
    const defaultSave = vi.mocked(pipeline.saveAuthorSynopsis).getMockImplementation()!
    let resolveSave!: () => void
    vi.mocked(pipeline.saveAuthorSynopsis).mockImplementation((input) => new Promise((resolve) => {
      resolveSave = () => { void defaultSave(input).then(resolve) }
    }))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="正式保存前简介"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    await userEvent.click(getSynopsisEditButton(board))
    await replaceCodeEditorText(
      within(container).getByRole('textbox', { name: '作品简介正文' }),
      '正在正式保存的简介',
    )
    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '查看'))
    await waitFor(() => expect(pipeline.saveAuthorSynopsis).toHaveBeenCalledTimes(1))

    let mayLeave = false
    const guardPromise = runWorkshopDirtyGuard().then((allowed) => { mayLeave = allowed })
    await act(async () => { await Promise.resolve() })
    expect(pipeline.discardWorkingSidecar).not.toHaveBeenCalled()

    await act(async () => {
      resolveSave()
      await guardPromise
    })
    expect(mayLeave).toBe(true)
    expect(pipeline.discardWorkingSidecar).toHaveBeenCalledTimes(2)
    expect(within(container).queryByRole('textbox', { name: '作品简介正文' })).toBeNull()
  })

  it('keeps a conflicted synopsis edit recoverable and allows an OCC retry', async () => {
    installMusesMocks(makeV2Draft())
    const pipeline = window.muses!.pipeline
    const defaultSave = vi.mocked(pipeline.saveAuthorSynopsis).getMockImplementation()!
    vi.mocked(pipeline.saveAuthorSynopsis).mockImplementation(async (input) => {
      if (input.expectedVersion < 5) {
        throw new Error('Synopsis version conflict: expected 4, current 5')
      }
      return defaultSave(input)
    })
    window.muses!.book.getCurrent = vi.fn(async (): Promise<IpcResponse['book:get-current']> => ({
      path: '/books/book-1',
      bookId: 'book-1',
      bookTitle: 'Test Book',
      foundationVersion: 2,
      genre: '',
      platform: 'qidian',
      targetChapters: 100,
      chapterWordCount: 3000,
      synopsis: '另一窗口已经保存的 v5 简介',
      synopsisPhase: 'pre-bible',
      synopsisVersion: 5,
      synopsisSource: 'author',
      lastOpenedAt: '2026-08-06T00:00:00.000Z',
      currentChapter: null,
      currentPhase: 'idle',
      totalChapters: 0,
      hasBookBible: true,
    }))
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="并发前简介"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    await userEvent.click(getSynopsisEditButton(board))
    const editor = await within(container).findByRole('textbox', { name: '作品简介正文' })
    await replaceCodeEditorText(editor, '冲突后仍需保留的简介')
    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '查看'))

    expect(await within(container).findByRole('alert')).toHaveTextContent('version conflict')
    expect(editor).toHaveTextContent('冲突后仍需保留的简介')
    expect(getFocusWindowSaveButton(container)).toBeDisabled()
    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '查看'))
    await waitFor(() => expect(pipeline.saveAuthorSynopsis).toHaveBeenCalledTimes(2))
    expect(vi.mocked(pipeline.saveAuthorSynopsis).mock.calls.map(([input]) => input.expectedVersion))
      .toEqual([4, 5])
    expect(pipeline.saveManualBookBibleEdit).not.toHaveBeenCalled()
    expect(within(container).queryByRole('textbox', { name: '作品简介正文' })).toBeNull()
  })

  it('restores a synopsis-only sidecar into the independent save flow', async () => {
    const draft = makeV2Draft()
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.listBookBibleDrafts).mockImplementation(async () => {
      const index = makeDraftIndex()
      return {
        ...index,
        drafts: index.drafts.map((summary) => ({
          ...summary,
          hasWorkingDraft: vi.mocked(pipeline.discardWorkingSidecar).mock.calls.length === 0,
        })),
      }
    })
    const original = draft.revisions?.find(
      (revision) => revision.version === draft.activeRevision,
    )?.content as BookBibleDraftEditableContentV2
    vi.mocked(pipeline.readWorkingSidecar).mockResolvedValue({
      baseRevision: draft.activeRevision ?? 1,
      content: { ...original, synopsis: 'sidecar 中未保存的简介' },
      dirtyFields: ['synopsis'],
      updatedAt: '2026-08-04T00:01:00.000Z',
      clientSessionId: 'synopsis-sidecar',
      saveSeq: 5,
    })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="独立简介基线"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    await userEvent.click(await within(container).findByRole('button', { name: '恢复编辑' }))
    const editor = await within(container).findByRole('textbox', { name: '作品简介正文' })
    expect(editor).toHaveTextContent('sidecar 中未保存的简介')
    expect(getFocusWindowSaveButton(container)).toBeDisabled()
    expect(container.querySelector('.aw-draft-card[data-index="1"]')).toHaveClass('has-working-draft')
    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '查看'))

    await waitFor(() => expect(pipeline.saveAuthorSynopsis).toHaveBeenCalledWith({
      bookId: 'book-1',
      text: 'sidecar 中未保存的简介',
      expectedVersion: 4,
      source: 'author',
    }))
    await waitFor(() => expect(pipeline.discardWorkingSidecar).toHaveBeenCalledWith('book-1', 1))
    expect(pipeline.saveManualBookBibleEdit).not.toHaveBeenCalled()

    const finalize = within(container).getByRole('button', { name: '选为最终稿' })
    await waitFor(() => expect(finalize).toBeEnabled())
    await userEvent.click(finalize)
    await waitFor(() => expect(pipeline.setBookBibleFinal).toHaveBeenCalledWith(
      'book-1',
      1,
      2,
      5,
    ))
    expect(vi.mocked(pipeline.discardWorkingSidecar).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(pipeline.setBookBibleFinal).mock.invocationCallOrder[0]!,
    )
  })

  it('cleans a redundant synopsis-only sidecar without appending a duplicate version', async () => {
    const draft = makeV2Draft()
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.listBookBibleDrafts).mockImplementation(async () => {
      const index = makeDraftIndex()
      return {
        ...index,
        drafts: index.drafts.map((summary) => ({
          ...summary,
          hasWorkingDraft: vi.mocked(pipeline.discardWorkingSidecar).mock.calls.length === 0,
        })),
      }
    })
    const original = draft.revisions?.find(
      (revision) => revision.version === draft.activeRevision,
    )?.content as BookBibleDraftEditableContentV2
    vi.mocked(pipeline.readWorkingSidecar).mockResolvedValue({
      baseRevision: draft.activeRevision ?? 1,
      content: { ...original, synopsis: '已经独立保存的简介' },
      dirtyFields: ['synopsis'],
      updatedAt: '2026-08-04T00:01:30.000Z',
      clientSessionId: 'redundant-synopsis-sidecar',
      saveSeq: 6,
    })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="已经独立保存的简介"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    await userEvent.click(await within(container).findByRole('button', { name: '恢复编辑' }))

    await waitFor(() => expect(pipeline.discardWorkingSidecar).toHaveBeenCalledWith('book-1', 1))
    expect(getFocusWindowSaveButton(container)).toBeDisabled()
    expect(pipeline.saveAuthorSynopsis).not.toHaveBeenCalled()
    const finalize = await within(container).findByRole('button', { name: '选为最终稿' })
    await waitFor(() => expect(finalize).toBeEnabled())
    await userEvent.click(finalize)
    await waitFor(() => expect(pipeline.setBookBibleFinal).toHaveBeenCalledWith(
      'book-1',
      1,
      2,
      4,
    ))
  })

  it('rebases a V2 Synopsis lane already saved as a newer independent version and cleans it', async () => {
    const draft = makeV2Draft()
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    const original = draft.revisions?.find(
      (revision) => revision.version === draft.activeRevision,
    )?.content as BookBibleDraftEditableContentV2
    vi.mocked(pipeline.readWorkingSidecar).mockResolvedValue({
      schemaVersion: 2,
      baseRevision: draft.activeRevision ?? 1,
      content: { ...original, synopsis: '' },
      dirtyFields: [],
      updatedAt: '2026-08-04T00:01:40.000Z',
      clientSessionId: 'committed-v2-synopsis-sidecar',
      saveSeq: 7,
      synopsisLane: {
        checkpointVersion: 4,
        checkpointText: '旧简介 checkpoint',
        workingText: '已经独立保存的简介',
      },
    })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="已经独立保存的简介"
        synopsisPhase="pre-bible"
        synopsisVersion={5}
        synopsisSource="author"
      />,
    ))

    await userEvent.click(await within(container).findByRole('button', { name: '恢复编辑' }))

    await waitFor(() => expect(pipeline.discardWorkingSidecar).toHaveBeenCalledWith('book-1', 1))
    expect(pipeline.saveAuthorSynopsis).not.toHaveBeenCalled()
    expect(pipeline.saveManualBookBibleEdit).not.toHaveBeenCalled()
    expect(within(container).queryByRole('textbox', { name: '作品简介正文' })).toBeNull()
  })

  it('keeps sidecar cleanup retryable after the synopsis save succeeds', async () => {
    const draft = makeV2Draft()
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.listBookBibleDrafts).mockImplementation(async () => {
      const index = makeDraftIndex()
      return {
        ...index,
        drafts: index.drafts.map((summary) => ({
          ...summary,
          hasWorkingDraft: vi.mocked(pipeline.discardWorkingSidecar).mock.calls.length < 2,
        })),
      }
    })
    vi.mocked(pipeline.discardWorkingSidecar)
      .mockRejectedValueOnce(new Error('injected sidecar cleanup failure'))
      .mockResolvedValueOnce(undefined)
    const original = draft.revisions?.find(
      (revision) => revision.version === draft.activeRevision,
    )?.content as BookBibleDraftEditableContentV2
    vi.mocked(pipeline.readWorkingSidecar).mockResolvedValue({
      baseRevision: draft.activeRevision ?? 1,
      content: { ...original, synopsis: '只应追加一次的恢复简介' },
      dirtyFields: ['synopsis'],
      updatedAt: '2026-08-04T00:01:45.000Z',
      clientSessionId: 'retry-synopsis-sidecar',
      saveSeq: 7,
    })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="独立简介基线"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    await userEvent.click(await within(container).findByRole('button', { name: '恢复编辑' }))
    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '查看'))

    expect(await within(container).findByRole('alert')).toHaveTextContent(
      '简介已保存，但更新工作状态失败：injected sidecar cleanup failure',
    )
    expect(pipeline.saveAuthorSynopsis).toHaveBeenCalledTimes(1)
    expect(pipeline.discardWorkingSidecar).toHaveBeenCalledTimes(1)
    expect(getFocusWindowSaveButton(container)).toBeDisabled()
    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '查看'))

    await waitFor(() => expect(pipeline.discardWorkingSidecar).toHaveBeenCalledTimes(2))
    expect(pipeline.saveAuthorSynopsis).toHaveBeenCalledTimes(1)
    const finalize = await within(container).findByRole('button', { name: '选为最终稿' })
    await waitFor(() => expect(finalize).toBeEnabled())
    await userEvent.click(finalize)
    await waitFor(() => expect(pipeline.setBookBibleFinal).toHaveBeenCalledWith(
      'book-1',
      1,
      2,
      5,
    ))
  })

  it('blocks revision switching and context-menu finalization while synopsis text is unsaved', async () => {
    const draft = makeV2Draft()
    const activeRevision = draft.revisions?.find(
      (revision) => revision.version === draft.activeRevision,
    )
    if (!activeRevision) throw new Error('Expected active V2 revision fixture')
    draft.revisions = [{
      ...activeRevision,
      version: 1,
      label: '历史 V2',
    }, activeRevision]
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="独立简介基线"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    await userEvent.click(getSynopsisEditButton(board))
    const editor = within(container).getByRole('textbox', { name: '作品简介正文' })
    await replaceCodeEditorText(editor, '尚未保存的导航保护简介')

    fireEvent.click(within(container).getByRole('tab', { name: /草稿 1/ }))
    const drawer = await within(container).findByLabelText('当前稿子版本')
    const historical = within(drawer).getByRole('option', { name: /v1/ })
    await userEvent.click(historical)
    expect(await within(container).findByRole('alert')).toHaveTextContent('请先保存简介')
    expect(historical).toHaveAttribute('aria-selected', 'false')
    expect(editor).toHaveTextContent('尚未保存的导航保护简介')

    fireEvent.contextMenu(historical, { clientX: 20, clientY: 20 })
    await userEvent.click(screen.getByRole('menuitem', { name: '设为终稿' }))
    expect(pipeline.setBookBibleFinal).not.toHaveBeenCalled()
    expect(editor).toHaveTextContent('尚未保存的导航保护简介')
  })

  it('blocks draft switching while synopsis text is unsaved', async () => {
    const draftOne = makeV2Draft()
    const draftTwo: BookBibleDraftWithDiff = {
      ...makeV2Draft(),
      index: 2,
      createdAt: '2026-06-15T00:03:00.000Z',
    }
    installMusesMocks(draftTwo)
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.listBookBibleDrafts).mockResolvedValue({
      finalIndex: null,
      nextIndex: 3,
      drafts: [
        makeDraftIndex().drafts[0]!,
        {
          index: 2,
          status: 'audited',
          createdAt: draftTwo.createdAt,
          auditPassed: true,
          auditTotalScore: 85,
          activeRevision: draftTwo.activeRevision ?? 2,
          revisionCount: draftTwo.revisions?.length ?? 1,
        },
      ],
    })
    vi.mocked(pipeline.readBookBibleDraft).mockImplementation(async (_bookId, index) => (
      index === 2 ? draftTwo : draftOne
    ))
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="独立简介基线"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    const board = await within(container).findByTestId('story-frame-v2-board')
    await userEvent.click(getSynopsisEditButton(board))
    const editor = within(container).getByRole('textbox', { name: '作品简介正文' })
    await replaceCodeEditorText(editor, '尚未保存的跨稿简介')
    await userEvent.click(within(container).getByRole('tab', { name: '草稿 1' }))

    expect(await within(container).findByRole('alert')).toHaveTextContent('请先保存简介')
    expect(container.querySelector('.aw-draft-card[data-index="2"]')).toHaveClass('is-active')
    expect(editor).toHaveTextContent('尚未保存的跨稿简介')
  })

  it('keeps mixed sidecar lanes independent across Bible retry and Synopsis close-save', async () => {
    const draft = makeV2Draft()
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    const original = draft.revisions?.find(
      (revision) => revision.version === draft.activeRevision,
    )?.content as BookBibleDraftEditableContentV2
    const mixedContent: BookBibleDraftEditableContentV2 = {
      ...original,
      synopsis: 'sidecar 混合简介',
      story_frame: `${original.story_frame}\n`,
    }
    let currentSidecar: IpcResponse['pipeline:read-working-sidecar'] = {
      baseRevision: draft.activeRevision ?? 1,
      content: mixedContent,
      dirtyFields: ['synopsis', 'storyFrame'],
      updatedAt: '2026-08-04T00:02:00.000Z',
      clientSessionId: 'mixed-sidecar',
      saveSeq: 6,
    }
    vi.mocked(pipeline.readWorkingSidecar).mockImplementation(async () => currentSidecar)
    let resolveSecondSave!: (
      value: IpcResponse['pipeline:save-manual-bookbible-edit'],
    ) => void
    vi.mocked(pipeline.saveManualBookBibleEdit)
      .mockRejectedValueOnce(new Error('injected Bible save failure'))
      .mockImplementation(async (input) => {
        currentSidecar = {
          schemaVersion: 2,
          baseRevision: 3,
          content: { ...mixedContent, synopsis: '' },
          dirtyFields: [],
          updatedAt: '2026-08-04T00:02:10.000Z',
          clientSessionId: getBookBibleClientSessionId(),
          saveSeq: 23,
          synopsisLane: input.synopsisLane!,
        }
        return new Promise((resolve) => { resolveSecondSave = resolve })
      })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="独立简介基线"
        synopsisPhase="pre-bible"
        synopsisVersion={4}
        synopsisSource="author"
      />,
    ))

    await userEvent.click(await within(container).findByRole('button', { name: '恢复编辑' }))
    expect(getFocusWindowSaveButton(container)).toBeEnabled()
    await commitFocusWindowSave(container, '混合恢复版')

    expect(await within(container).findByRole('alert')).toHaveTextContent('injected Bible save failure')
    expect(pipeline.saveAuthorSynopsis).not.toHaveBeenCalled()
    expect(pipeline.saveManualBookBibleEdit).toHaveBeenCalledTimes(1)
    expect(pipeline.saveManualBookBibleEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        edited: expect.objectContaining({
          synopsis: '',
          story_frame: mixedContent.story_frame,
        }),
        synopsisLane: expect.objectContaining({
          checkpointVersion: 4,
          checkpointText: '独立简介基线',
          workingText: 'sidecar 混合简介',
        }),
      }),
    )

    const priorRevision = draft.revisions?.find(
      (revision) => revision.version === draft.activeRevision,
    )
    if (!priorRevision) throw new Error('Expected active revision fixture')
    vi.mocked(pipeline.readBookBibleDraft).mockResolvedValue({
      ...draft,
      activeRevision: 3,
      revisions: [
        ...(draft.revisions ?? []),
        { ...priorRevision, version: 3, content: { ...mixedContent, synopsis: '' } },
      ],
    })
    const sidecarReadsBeforeBroadcast = vi.mocked(pipeline.readWorkingSidecar).mock.calls.length
    await commitFocusWindowSave(container, '混合恢复版重试')
    await waitFor(() => expect(pipeline.saveManualBookBibleEdit).toHaveBeenCalledTimes(2))
    const created = vi.mocked(window.muses!.events.onBookBibleDraftCreated).mock.calls.at(-1)?.[0]
    if (!created) throw new Error('missing draft-created listener')
    act(() => created({ bookId: 'book-1', index: 1 }))
    await waitFor(() => {
      expect(vi.mocked(pipeline.readWorkingSidecar).mock.calls.length)
        .toBeGreaterThan(sidecarReadsBeforeBroadcast)
    })
    expect(within(container).queryByRole('button', { name: '恢复编辑' })).toBeNull()

    await act(async () => {
      resolveSecondSave({
        draftIndex: 1,
        revision: 3,
        retainedSidecarSaveSeq: 23,
      })
    })
    expect(pipeline.saveAuthorSynopsis).not.toHaveBeenCalled()
    expect(getFocusWindowSaveButton(container)).toBeDisabled()
    expect(within(container).queryByRole('button', { name: '恢复编辑' })).toBeNull()
    expect(within(container).getByRole('textbox', { name: '作品简介正文' })).toHaveTextContent(
      'sidecar 混合简介',
    )

    await waitFor(() => {
      expect(getV2SectionModeButton(container, 'storyFrame', '查看')).toBeEnabled()
    })
    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '查看'))
    await waitFor(() => expect(pipeline.saveAuthorSynopsis).toHaveBeenCalledTimes(1))
    expect(pipeline.discardWorkingSidecar).toHaveBeenCalledWith('book-1', 1)
  })

  it.each(['B', 'C'] as const)(
    'accepts V3 candidate %s as exact SynopsisStore text without mutating or auditing the draft',
    async (candidateId) => {
    const draft: BookBibleDraftWithDiff = {
      ...makeV2Draft(),
      synopsisCandidates: makeV3SynopsisCandidates(),
      synopsisWorkset: makeV3SynopsisWorkset(),
    }
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        synopsisPhase="pre-bible"
        synopsisVersion={0}
      />,
    ))

    await within(container).findByRole('region', { name: 'AI 简介润色提案' })
    const candidateTabs = within(container).getByRole('tablist', { name: '简介候选' })
    await userEvent.click(within(candidateTabs).getByRole('tab', { name: new RegExp(`^${candidateId}`) }))
    await userEvent.click(within(container).getByRole('button', { name: '采用' }))

    await waitFor(() => {
      expect(pipeline.saveAuthorSynopsis).toHaveBeenCalledWith({
        bookId: 'book-1',
        text: makeV3SynopsisCandidates().candidates.find((candidate) => candidate.id === candidateId)!.text,
        expectedVersion: 0,
        source: 'synopsis',
        draftIndex: 1,
        draftRevision: 2,
        candidateProvenance: {
          schemaVersion: 3,
          candidateId,
          worksetBinding: makeV3SynopsisCandidates().worksetBinding,
        },
      })
    })
    expect(pipeline.saveManualBookBibleEdit).not.toHaveBeenCalled()
    expect(pipeline.reauditDraft).not.toHaveBeenCalled()
    expect(pipeline.discardWorkingSidecar).toHaveBeenCalledWith('book-1', 1)
    },
  )

  it('retains the selected V3 candidate after an OCC save failure', async () => {
    const draft: BookBibleDraftWithDiff = {
      ...makeV2Draft(),
      synopsisCandidates: makeV3SynopsisCandidates(),
      synopsisWorkset: makeV3SynopsisWorkset(),
    }
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.saveAuthorSynopsis).mockRejectedValueOnce(
      new Error('Synopsis OCC conflict: expected v0, found v1'),
    )
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        synopsisVersion={0}
      />,
    ))

    await within(container).findByRole('region', { name: 'AI 简介润色提案' })
    const candidateTabs = within(container).getByRole('tablist', { name: '简介候选' })
    const candidateC = within(candidateTabs).getByRole('tab', { name: /^C/ })
    await userEvent.click(candidateC)
    await userEvent.click(within(container).getByRole('button', { name: '采用' }))

    expect(await within(container).findByText(/OCC conflict/)).toBeTruthy()
    expect(within(container).getByRole('region', { name: 'AI 简介润色提案' })).toBeTruthy()
    expect(within(candidateTabs).getByRole('tab', { name: /^C/ })).toHaveAttribute('aria-selected', 'true')
    expect(within(container).getByText(/AI 候选 C/)).toBeTruthy()
  })

  it('still cancels candidate review when the renderer is hot-reloaded against an older preload bridge', async () => {
    const draft: BookBibleDraftWithDiff = {
      ...makeV2Draft(),
      synopsisCandidates: makeV3SynopsisCandidates(),
      synopsisWorkset: makeV3SynopsisWorkset(),
    }
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    Object.defineProperty(pipeline, 'discardBookSynopsisCandidates', {
      configurable: true,
      value: undefined,
    })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        synopsisVersion={0}
      />,
    ))

    await within(container).findByRole('region', { name: 'AI 简介润色提案' })
    await userEvent.click(within(container).getByRole('button', { name: '取消' }))

    await waitFor(() => {
      expect(within(container).queryByRole('region', { name: 'AI 简介润色提案' })).toBeNull()
    })
    expect(pipeline.discardWorkingSidecar).toHaveBeenCalledWith('book-1', 1)
    expect(within(container).queryByText(/取消编辑失败/)).toBeNull()
  })

  it('still dismisses candidate review when the renderer is hot-reloaded against an older preload bridge', async () => {
    const draft: BookBibleDraftWithDiff = {
      ...makeV2Draft(),
      synopsisCandidates: makeV3SynopsisCandidates(),
      synopsisWorkset: makeV3SynopsisWorkset(),
    }
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    Object.defineProperty(pipeline, 'discardBookSynopsisCandidates', {
      configurable: true,
      value: undefined,
    })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        synopsisVersion={0}
      />,
    ))

    await within(container).findByRole('region', { name: 'AI 简介润色提案' })
    await userEvent.click(within(container).getByRole('button', { name: '放弃' }))

    await waitFor(() => {
      expect(within(container).queryByRole('region', { name: 'AI 简介润色提案' })).toBeNull()
    })
    expect(within(container).queryByText(/放弃候选失败/)).toBeNull()
    expect(within(container).getByRole('textbox', { name: '作品简介正文' })).toBeInTheDocument()
  })

  it('clears a revision-bound candidate set instead of presenting it as a provider error', async () => {
    const draft: BookBibleDraftWithDiff = {
      ...makeV2Draft(),
      synopsisCandidates: makeV3SynopsisCandidates(undefined, 1, 1),
    }
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        synopsisVersion={0}
      />,
    ))

    await within(container).findByTestId('story-frame-v2-board')
    await waitFor(() => expect(pipeline.discardBookSynopsisCandidates).toHaveBeenCalledTimes(1))
    expect(within(container).queryByRole('region', { name: 'AI 简介润色提案' })).toBeNull()
    expect(pipeline.saveAuthorSynopsis).not.toHaveBeenCalled()
  })

  it('discards a deferred AI response after the independent synopsis version changes', async () => {
    installMusesMocks({
      ...makeV2Draft(),
      synopsisCandidates: makeV3SynopsisCandidates(),
    })
    const pipeline = window.muses!.pipeline
    let resolveCandidates!: (value: ReturnType<typeof makeV3SynopsisGenerationView>) => void
    const pendingCandidates = new Promise<ReturnType<typeof makeV3SynopsisGenerationView>>(
      (resolve) => { resolveCandidates = resolve },
    )
    pipeline.reviseBookSynopsis = vi.fn(() => pendingCandidates)
    const view = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        synopsisVersion={0}
      />,
    ))

    await userEvent.click(await within(view.container).findByRole('button', { name: '重生成' }))
    await waitFor(() => expect(pipeline.reviseBookSynopsis).toHaveBeenCalledTimes(1))
    view.rerender(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis="并发保存后的新简介"
        synopsisVersion={1}
      />,
    ))
    await act(async () => {})
    await act(async () => { resolveCandidates(makeV3SynopsisGenerationView()) })

    expect(await within(view.container).findByText(/简介候选生成期间上下文已变化/)).toBeTruthy()
    expect(within(view.container).queryByRole('region', { name: 'AI 简介润色提案' })).toBeNull()
    expect(pipeline.saveAuthorSynopsis).not.toHaveBeenCalled()
  })

  it('keeps revision switching locked to the active Section Edit generation', async () => {
    const draft = makeV2Draft()
    const activeRevision = draft.revisions?.[0]
    if (!activeRevision) throw new Error('Expected active V2 revision')
    draft.revisions = [
      { ...activeRevision, version: 1, label: '历史稿' },
      { ...activeRevision, version: 2, label: '当前稿' },
    ]
    draft.synopsisCandidates = makeV3SynopsisCandidates()
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    let resolveCandidates!: (value: ReturnType<typeof makeV3SynopsisGenerationView>) => void
    const pendingCandidates = new Promise<ReturnType<typeof makeV3SynopsisGenerationView>>(
      (resolve) => { resolveCandidates = resolve },
    )
    pipeline.reviseBookSynopsis = vi.fn(() => pendingCandidates)
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        synopsisVersion={0}
      />,
    ))

    await userEvent.click(await within(container).findByRole('button', { name: '重生成' }))
    await waitFor(() => expect(pipeline.reviseBookSynopsis).toHaveBeenCalledTimes(1))
    fireEvent.click(within(container).getByRole('tab', { name: /草稿 1/ }))
    const drawer = await within(container).findByLabelText('当前稿子版本')
    const historical = within(drawer).getByRole('option', { name: /v1/ })
    await userEvent.click(historical)
    expect(historical).toHaveAttribute('aria-selected', 'false')
    await act(async () => { resolveCandidates(makeV3SynopsisGenerationView()) })

    expect(await within(container).findByRole('region', { name: 'AI 简介润色提案' })).toBeTruthy()
    expect(pipeline.saveAuthorSynopsis).not.toHaveBeenCalled()
  })

  it('does not revive an accepted persisted candidate set after reload', async () => {
    const acceptedSynopsis = makeV3SynopsisCandidates().candidates[0].text
    const staleDraft: BookBibleDraftWithDiff = {
      ...makeV2Draft(),
      synopsisCandidates: makeV3SynopsisCandidates(),
    }
    installMusesMocks(staleDraft)
    const first = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        synopsisVersion={0}
      />,
    ))
    await within(first.container).findByRole('region', { name: 'AI 简介润色提案' })
    await userEvent.click(within(first.container).getByRole('button', { name: '采用' }))
    await waitFor(() => {
      expect(within(first.container).queryByRole('region', { name: 'AI 简介润色提案' }))
        .toBeNull()
    })
    first.unmount()

    const reloaded = render(withAuditProviders(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
        foundationVersion={2}
        canonicalSynopsis={acceptedSynopsis}
        synopsisPhase="pre-bible"
        synopsisVersion={1}
        synopsisSource="synopsis"
      />,
    ))
    await within(reloaded.container).findByTestId('story-frame-v2-board')

    expect(within(reloaded.container).queryByRole('region', { name: 'AI 简介润色提案' }))
      .toBeNull()
    expect(within(reloaded.container).getByText(acceptedSynopsis)).toBeTruthy()
  })
})

describe('ArchitectWorkshop section deck (T2 soul)', () => {
  it('keeps the permanent V1 five-tab order without converting to V2 surfaces', async () => {
    installMusesMocks(makeDraft())
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))
    await within(container).findByText('V2 story active')

    const tablist = within(container).getByRole('tablist', { name: '正文五节' })
    expect(within(tablist).getAllByRole('tab').map((tab) => tab.getAttribute('aria-label'))).toEqual([
      'Story Frame',
      '卷纲',
      '角色',
      '规则',
      '初始伏笔',
    ])
    expect(container.querySelectorAll('.aw-section-slide')).toHaveLength(5)
    expect(container.querySelector('[data-section="codexEntries"]')).toBeNull()
    expect(within(container).queryByTestId('story-frame-v2-board')).toBeNull()
    expect(within(container).queryByTestId('architect-codex-draft-panel')).toBeNull()

    const storySlide = container.querySelector<HTMLElement>('[data-section="storyFrame"]')!
    expect(storySlide.querySelector('.aw-section-header')).toBeNull()
    expect(requireActiveSectionToolbar(container)).toHaveAccessibleName(/世界设定 控件/)
  })

  it('renders V2 as exactly four ordered tabs with read-only Story/Codex structured surfaces', async () => {
    installMusesMocks(makeV2Draft())
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))
    const storyBoard = await within(container).findByTestId('story-frame-v2-board')

    const tablist = within(container).getByRole('tablist', { name: '正文四节' })
    expect(within(tablist).getAllByRole('tab').map((tab) => tab.getAttribute('aria-label'))).toEqual([
      'Story Frame',
      '卷纲',
      'Codex 草稿',
      '初始伏笔',
    ])
    expect(
      Array.from(container.querySelectorAll<HTMLElement>('.aw-section-slide'))
        .map((slide) => slide.dataset.section),
    ).toEqual(['storyFrame', 'volumeMap', 'codexEntries', 'pendingHooks'])
    expect(container.querySelector('[data-section="roles"]')).toBeNull()
    expect(container.querySelector('[data-section="bookRules"]')).toBeNull()

    const storySlide = container.querySelector<HTMLElement>('[data-section="storyFrame"]')!
    expect(storySlide.querySelector('.aw-section-header')).toBeNull()
    expect(requireActiveSectionToolbar(container)).toHaveAccessibleName(/Story Frame 控件/)

    expect(storyBoard).toHaveAttribute('data-readonly', 'true')
    expect(within(storyBoard).queryByTestId('sf-input-theme_tone-theme')).toBeNull()
    expect(within(storyBoard).getByTestId('sf-value-theme_tone-theme')).toHaveTextContent('成长')
    const codexPanel = within(container).getByTestId('architect-codex-draft-panel')
    expect(codexPanel).toHaveAttribute('data-readonly', 'true')
    expect(codexPanel).toHaveAttribute('data-scroll-contract', 'wide-split')
    expect(
      container.querySelector('[data-section="storyFrame"] .aw-cm-host'),
    ).toBeNull()
    expect(
      container.querySelector('[data-section="codexEntries"] .aw-cm-host'),
    ).toBeNull()
  })

  it('projects a V2 Story revision into the board and toggles original/revised in place', async () => {
    const baseline = encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT)
    const themeRange = parseStoryFrameDocumentV2(baseline).sourceMap.entries.find(
      (entry) => (
        entry.target.section === 'story_frame'
        && entry.target.cardId === 'theme_tone'
        && entry.target.field === 'theme'
      ),
    )?.range
    if (!themeRange) throw new Error('Expected Story Frame theme source-map range')

    const revisedTheme = '可证伪的成长'
    const candidate = (
      baseline.slice(0, themeRange.from)
      + revisedTheme
      + baseline.slice(themeRange.to)
    )

    installMusesMocks(makeV2DraftWithStoryMarker())
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.startBookBibleRevisionStream).mockResolvedValue({
      sessionId: 'sess-story-projection',
      baselineRevision: 'baseline-story-projection',
      issueId: storyFrameNavigationIssue.id,
      status: 'reviewing',
      candidate,
      changes: [{
        id: 'change-story-theme',
        from: themeRange.from,
        to: themeRange.to,
        oldText: baseline.slice(themeRange.from, themeRange.to),
        newText: revisedTheme,
      }],
      lastOpIndex: 0,
    })

    const { container } = renderWorkshop()
    const storyBoard = await within(container).findByTestId('story-frame-v2-board')
    const storySlide = storyBoard.closest<HTMLElement>(
      '.aw-section-slide[data-section="storyFrame"]',
    )
    if (!storySlide) throw new Error('Missing storyFrame section slide')
    const themeValue = within(storyBoard).getByTestId('sf-value-theme_tone-theme')
    expect(themeValue).toHaveTextContent('成长')

    await userEvent.click(await within(storySlide).findByRole('button', { name: 'AI 改' }))

    await waitFor(() => {
      expect(themeValue).toHaveTextContent(revisedTheme)
      expect(themeValue).not.toHaveTextContent(/^成长$/)
    })
    const themeField = within(storyBoard).getByTestId('sf-field-theme_tone-theme')
    expect(storyBoard).toHaveAttribute('data-rewrite-active', 'true')
    expect(themeField).toHaveAttribute('data-rewrite-active', 'true')
    expect(themeValue.querySelector('.rx-host .rx-trace')).toHaveTextContent(revisedTheme)
    expect(
      within(storyBoard)
        .getByTestId('sf-field-theme_tone-tone'),
    ).toHaveAttribute('data-rewrite-active', 'false')
    expect(pipeline.startBookBibleRevisionStream).toHaveBeenCalledWith({
      bookId: 'book-1',
      draftIndex: 1,
      baseRevision: 2,
      section: 'storyFrame',
      issueId: storyFrameNavigationIssue.id,
    })

    const toolbar = await waitFor(() => {
      const element = storySlide.querySelector<HTMLElement>('.rx-toolbar')
      if (!element) throw new Error('Story Frame rewrite toolbar missing')
      return element
    })
    await userEvent.click(within(toolbar).getByRole('button', { name: '看原文' }))
    await waitFor(() => {
      expect(themeValue).toHaveTextContent(/^成长$/)
      expect(themeValue).not.toHaveTextContent(revisedTheme)
    })
    expect(themeValue.querySelector('.rx-trace')).toHaveClass('showing-old')

    await userEvent.click(within(toolbar).getByRole('button', { name: '看改文' }))
    await waitFor(() => {
      expect(themeValue).toHaveTextContent(revisedTheme)
      expect(themeValue).not.toHaveTextContent(/^成长$/)
    })
    expect(themeValue.querySelector('.rx-trace')).not.toHaveClass('showing-old')
  })

  it('keeps invalid V2 Story raw fail-closed in view mode and exposes UPDATE_FIELD repair in edit mode', async () => {
    const draft = makeV2Draft()
    const invalidContent: BookBibleDraftEditableContentV2 = {
      ...v2EditableContent(),
      story_frame: '{"schemaVersion":2,"cards":',
    }
    draft.architectOutput = invalidContent
    const revisions = draft.revisions
    if (!revisions) throw new Error('Expected V2 revision fixture')
    draft.revisions = revisions.map((revision) => ({
      ...revision,
      content: invalidContent,
    }))
    installMusesMocks(draft)
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))

    const invalidPreview = await within(container).findByTestId('story-frame-v2-invalid')
    expect(invalidPreview).toHaveAttribute('role', 'alert')
    expect(invalidPreview).toHaveTextContent(invalidContent.story_frame)
    expect(within(container).queryByRole('textbox', {
      name: '修复 Story Frame 原始文本',
    })).toBeNull()

    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '编辑'))
    const rawEditor = await within(container).findByRole('textbox', {
      name: '修复 Story Frame 原始文本',
    })
    expect(rawEditor).toHaveValue(invalidContent.story_frame)

    fireEvent.change(rawEditor, {
      target: { value: encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT) },
    })
    const board = await within(container).findByTestId('story-frame-v2-board')
    expect(board).toHaveAttribute('data-readonly', 'false')
    expect(within(container).queryByRole('textbox', {
      name: '修复 Story Frame 原始文本',
    })).toBeNull()
  })

  it('keeps partial V2 Story visible in view mode and exposes its raw source for completion in edit mode', async () => {
    const draft = makeV2Draft()
    const partialStory = encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT).replace(
      '---END_STORY_FRAME---\n',
      '',
    )
    const partialContent: BookBibleDraftEditableContentV2 = {
      ...v2EditableContent(),
      story_frame: partialStory,
    }
    draft.architectOutput = partialContent
    const revisions = draft.revisions
    if (!revisions) throw new Error('Expected V2 revision fixture')
    draft.revisions = revisions.map((revision) => ({
      ...revision,
      content: partialContent,
    }))
    installMusesMocks(draft)
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))

    const partialBoard = await within(container).findByTestId('story-frame-v2-board')
    expect(partialBoard).toHaveAttribute('data-partial', 'true')
    expect(partialBoard).toHaveAttribute('data-readonly', 'true')
    expect(within(container).queryByRole('textbox', {
      name: '修复 Story Frame 原始文本',
    })).toBeNull()

    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '编辑'))
    const rawEditor = await within(container).findByRole('textbox', {
      name: '修复 Story Frame 原始文本',
    })
    expect(rawEditor).toHaveValue(partialStory)
    expect(within(container).getByText('Story Frame 原始片段尚未完成')).toBeInTheDocument()

    fireEvent.change(rawEditor, {
      target: { value: encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT) },
    })
    const completeBoard = await within(container).findByTestId('story-frame-v2-board')
    expect(completeBoard).toHaveAttribute('data-partial', 'false')
    expect(completeBoard).toHaveAttribute('data-readonly', 'false')
    expect(within(container).queryByRole('textbox', {
      name: '修复 Story Frame 原始文本',
    })).toBeNull()
  })

  it('keeps invalid Codex originalSource local, blocks stale save/audit, then commits only strict JSON', async () => {
    installMusesMocks(makeCodexRepairDraft())
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.saveManualBookBibleEdit).mockResolvedValue({
      draftIndex: 1,
      revision: 3,
    })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))

    const invalidPreview = await within(container).findByTestId('codex-raw-invalid-preview')
    expect(invalidPreview).toHaveTextContent('hidden-door')
    expect(within(container).queryByRole('textbox', {
      name: '修复 Codex 原始 JSON',
    })).toBeNull()

    await userEvent.click(within(container).getByRole('tab', { name: 'Codex 草稿' }))
    await userEvent.click(getV2SectionModeButton(container, 'codexEntries', '编辑'))
    const rawEditor = await within(container).findByRole('textbox', {
      name: '修复 Codex 原始 JSON',
    })
    expect(rawEditor).toHaveValue(INVALID_CODEX_ORIGINAL_SOURCE)
    expect(getFocusWindowSaveButton(container)).toBeDisabled()

    // A separate canonical edit must not let Save persist stale parent Codex
    // while the invalid raw repair buffer is still unresolved.
    await userEvent.click(within(container).getByRole('tab', { name: 'Story Frame' }))
    await userEvent.click(getV2SectionModeButton(container, 'storyFrame', '编辑'))
    fireEvent.change(within(container).getByTestId('sf-input-theme_tone-theme'), {
      target: { value: '成长（已编辑）' },
    })
    const blockedSave = getFocusWindowSaveButton(container)
    expect(blockedSave).toBeDisabled()
    expect(blockedSave).toHaveTextContent('保存已暂停')
    expect(blockedSave).toHaveAttribute('title', '结构化内容尚未可保存')
    expect(pipeline.saveManualBookBibleEdit).not.toHaveBeenCalled()

    await userEvent.click(within(container).getByRole('tab', { name: 'Codex 草稿' }))

    await userEvent.click(within(container).getByRole('button', { name: '补全并审核' }))
    expect(pipeline.saveManualBookBibleEdit).not.toHaveBeenCalled()
    expect(await within(container).findByText(
      /结构化编辑尚未可序列化写入/,
    )).toBeInTheDocument()

    fireEvent.change(rawEditor, { target: { value: VALID_REPAIRED_CODEX_SOURCE } })
    await waitFor(() => {
      expect(within(container).queryByTestId('codex-raw-repair')).toBeNull()
      expect(within(container).getByText('术语甲')).toBeInTheDocument()
    })

    expect(getFocusWindowSaveButton(container)).toBeEnabled()
    await commitFocusWindowSave(container, '严格修复版')
    await waitFor(() => {
      expect(pipeline.saveManualBookBibleEdit).toHaveBeenCalledWith(
        expect.objectContaining({
          edited: expect.objectContaining({
            schemaVersion: 2,
            codex_entries: [expect.objectContaining({
              id: 'codex:glossary:term-a',
              kind: 'glossary',
              name: '术语甲',
            })],
          }),
        }),
      )
    })
  })

  it('codex raw-repair customBody is a context renderer that freezes on revisionLocked', () => {
    // Source contract: visibleCodexRepairRaw must not stay a static JSX branch
    // that ignores SectionPanelCustomBodyContext.revisionLocked.
    const here = dirname(fileURLToPath(import.meta.url))
    const src = readFileSync(join(here, 'ArchitectWorkshop.tsx'), 'utf8')
    const repairIdx = src.indexOf('data-testid="codex-raw-repair"')
    expect(repairIdx).toBeGreaterThan(-1)
    // Include both the context.revisionLocked assignment above and the
    // textarea readOnly/disabled gates below the testid.
    const slice = src.slice(Math.max(0, repairIdx - 500), repairIdx + 900)
    expect(slice).toContain('const repairLocked = context.revisionLocked')
    expect(slice).toContain('data-revision-locked')
    expect(slice).toMatch(/readOnly=\{repairLocked\}/)
    expect(slice).toMatch(/disabled=\{repairLocked\}/)
    expect(slice).toContain('if (context.revisionLocked) return')
  })

  it('resets local Codex repair raw on cancel and revision switches', async () => {
    installMusesMocks(makeCodexRepairDraft())
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))

    await within(container).findByTestId('codex-raw-invalid-preview')
    await userEvent.click(within(container).getByRole('tab', { name: 'Codex 草稿' }))
    await userEvent.click(getV2SectionModeButton(container, 'codexEntries', '编辑'))
    const rawEditor = await within(container).findByRole('textbox', {
      name: '修复 Codex 原始 JSON',
    })
    fireEvent.change(rawEditor, { target: { value: '{"locallyChanged":' } })

    await userEvent.click(within(container).getByRole('button', { name: '取消' }))
    const restoredPreview = await within(container).findByTestId('codex-raw-invalid-preview')
    expect(restoredPreview).toHaveTextContent('hidden-door')
    expect(restoredPreview).not.toHaveTextContent('locallyChanged')

    fireEvent.click(within(container).getByRole('tab', { name: /草稿 1/ }))
    const drawer = await within(container).findByLabelText('当前稿子版本')
    await userEvent.click(within(drawer).getByRole('option', { name: /v1/ }))
    await waitFor(() => {
      expect(within(container).queryByTestId('codex-raw-invalid-preview')).toBeNull()
      expect(within(container).getByTestId('architect-codex-draft-panel')).toBeInTheDocument()
    })

    await userEvent.click(within(drawer).getByRole('option', { name: /v2/ }))
    await within(container).findByTestId('codex-raw-invalid-preview')
    await userEvent.click(getV2SectionModeButton(container, 'codexEntries', '编辑'))
    expect(await within(container).findByRole('textbox', {
      name: '修复 Codex 原始 JSON',
    })).toHaveValue(INVALID_CODEX_ORIGINAL_SOURCE)
  })

  it('keeps five comment rails mounted after rail construction moves into SectionPanel', async () => {
    installMusesMocks(makeDraft())
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))
    await within(container).findByText('V2 story active')
    expect(container.querySelectorAll('.aw-comment-rail')).toHaveLength(5)
  })

  it('section switch keeps all five panels mounted (DOM node identity preserved)', async () => {
    installMusesMocks(makeDraft())
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))
    await within(container).findByText('V2 story active')

    expect(container.querySelectorAll('.aw-section')).toHaveLength(5)
    const storyFrameNode = container.querySelector(
      'article.aw-section-slide.aw-section[data-section="storyFrame"]',
    )
    expect(storyFrameNode).toBeTruthy()

    const progress = within(container).getByRole('tablist', { name: /正文五节|节导航|section/i })
    await userEvent.click(within(progress).getByRole('tab', { name: /角色/ }))
    await userEvent.click(within(progress).getByRole('tab', { name: /Story Frame/ }))

    expect(container.querySelectorAll('.aw-section')).toHaveLength(5)
    expect(
      container.querySelector('article.aw-section-slide.aw-section[data-section="storyFrame"]'),
    ).toBe(storyFrameNode)
  })

  it('switching away moves focus out of the now-inert slide', async () => {
    installMusesMocks(makeDraft())
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))
    await within(container).findByText('V2 story active')

    const storySlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="storyFrame"]',
    )
    if (!storySlide) throw new Error('Missing storyFrame slide')
    // Section controls now live in the Draft Viewer header. Switching sections
    // must still restore focus away from the outgoing content surface.
    const focusable = within(requireActiveSectionToolbar(container)).getByRole(
      'button',
      { name: /编辑 storyFrame/ },
    )
    focusable.focus()
    expect(requireActiveSectionToolbar(container).contains(document.activeElement)).toBe(true)

    const progress = within(container).getByRole('tablist', { name: /正文五节|节导航|section/i })
    await userEvent.click(within(progress).getByRole('tab', { name: /角色/ }))

    await waitFor(() => {
      expect(storySlide).toHaveAttribute('inert')
      expect(document.activeElement!.closest('[inert]')).toBeNull()
    })
  })

  it('keeps a dirty section visible and saves it after the section editor closes', async () => {
    installMusesMocks({ ...makeDraft(), committedSeq: 7 })
    const pipeline = window.muses?.pipeline
    if (!pipeline) throw new Error('Missing pipeline mock')
    vi.mocked(pipeline.saveManualBookBibleEdit).mockResolvedValue({
      draftIndex: 1,
      revision: 3,
    })
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))
    await within(container).findByText('V2 story active')

    await userEvent.click(within(container).getByRole('button', { name: '编辑 storyFrame' }))
    const cmContent = await waitFor(() => {
      const node = container.querySelector<HTMLElement>(
        '.aw-cm-host[data-editable="true"] .cm-content',
      )
      expect(node).not.toBeNull()
      return node!
    })
    const view = EditorView.findFromDOM(cmContent)
    if (!view) throw new Error('Expected CodeMirror EditorView for storyFrame edit')
    const acceptedText = 'Accepted rewrite persists after closing'
    act(() => {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: acceptedText },
      })
    })

    await userEvent.click(within(container).getByRole('button', { name: '结束编辑 storyFrame' }))

    expect(await within(container).findByText(acceptedText)).toBeInTheDocument()
    expect(within(container).getByRole('button', { name: '编辑 storyFrame' })).toBeInTheDocument()
    expect(getFocusWindowSaveButton(container)).toBeEnabled()

    await commitFocusWindowSave(container, '修改版')

    await waitFor(() => {
      expect(pipeline.saveManualBookBibleEdit).toHaveBeenCalledWith(
        expect.objectContaining({
          bookId: 'book-1',
          fromDraftIndex: 1,
          draftIndex: 1,
          baseRevision: 2,
          saveSeq: 8,
          clientSessionId: getBookBibleClientSessionId(),
          edited: expect.objectContaining({ storyFrame: acceptedText }),
          label: '修改版',
        }),
      )
    })
  })

  it('keeps the edit unsaved and reports an error when the preload bridge disappears', async () => {
    installMusesMocks(makeDraft())
    const { container } = render(withAuditProviders(
      <ArchitectWorkshop bookId="book-1" bookTitle="Test Book" />,
    ))
    await within(container).findByText('V2 story active')

    await userEvent.click(within(container).getByRole('button', { name: '编辑 storyFrame' }))
    const cmContent = await waitFor(() => {
      const node = container.querySelector<HTMLElement>(
        '.aw-cm-host[data-editable="true"] .cm-content',
      )
      expect(node).not.toBeNull()
      return node!
    })
    const view = EditorView.findFromDOM(cmContent)
    if (!view) throw new Error('Expected CodeMirror EditorView for storyFrame edit')
    act(() => {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: 'unsaved bridge-loss edit' },
      })
    })

    vi.stubGlobal('muses', undefined)
    await commitFocusWindowSave(container, '修改版')

    expect(await within(container).findByRole('alert')).toHaveTextContent('保存通道不可用')
    expect(getFocusWindowSaveButton(container)).toBeEnabled()
  })
})

describe('ArchitectWorkshop audit navigation', () => {
  it('passes the scoped V2 Story semantic request into StoryFrameV2Board focusRequest', async () => {
    installMusesMocks(makeV2DraftWithStoryMarker())
    const { container } = renderWorkshop()

    await within(container).findByTestId('story-frame-v2-board')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    await userEvent.click(
      await within(host).findByRole('button', { name: /Story Frame 主题字段定位/ }),
    )

    await waitFor(() => {
      const target = container.querySelector<HTMLElement>(
        '[data-section="storyFrame"] [data-sf-field="theme"]',
      )
      expect(target).toHaveAttribute('data-active', 'true')
      expect(
        within(container).getByTestId('story-frame-v2-board'),
      ).toHaveAttribute('data-active-field', 'theme_tone:theme')
    })
  })

  it('passes Codex character semanticHighlight from SCROLL_TO_ISSUE into ArchitectCodexDraftPanel', async () => {
    installMusesMocks(makeV2DraftWithCodexMarker())
    const { container } = renderWorkshop()

    await within(container).findByTestId('architect-codex-draft-panel')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    await userEvent.click(
      await within(host).findByRole('button', { name: /Codex 角色名称字段定位/ }),
    )

    const codexSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="codexEntries"]',
    )
    if (!codexSlide) throw new Error('Missing codexEntries slide')

    await waitFor(() => {
      expect(codexSlide).not.toHaveAttribute('inert')
      const nameHost = codexSlide.querySelector<HTMLElement>(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="name"]',
      )
      expect(nameHost).not.toBeNull()
      expect(nameHost).toHaveClass('is-semantic-target')
      expect(nameHost).toHaveClass('acd-entry-name')
    })
  })

  it('re-centers the same Codex name host in the detail scrollport when the audit issue is clicked again', async () => {
    installMusesMocks(makeV2DraftWithCodexMarker())
    const { container } = renderWorkshop()

    await within(container).findByTestId('architect-codex-draft-panel')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    const issueCard = await within(host).findByRole('button', { name: /Codex 角色名称字段定位/ })
    await userEvent.click(issueCard)

    const codexSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="codexEntries"]',
    )
    if (!codexSlide) throw new Error('Missing codexEntries slide')

    let nameHost: HTMLElement | null = null
    await waitFor(() => {
      expect(codexSlide).not.toHaveAttribute('inert')
      nameHost = codexSlide.querySelector<HTMLElement>(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="name"]',
      )
      expect(nameHost).not.toBeNull()
      expect(nameHost).toHaveClass('is-semantic-target')
    })

    const detail = codexSlide.querySelector<HTMLElement>('.acd-detail')
    if (!detail || !nameHost) throw new Error('Missing Codex detail scroll owner')
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this === detail) {
        return {
          x: 0, y: 0, top: 0, left: 0, right: 320, bottom: 100,
          width: 320, height: 100, toJSON: () => ({}),
        }
      }
      if (this === nameHost) {
        return {
          x: 0, y: 220, top: 220, left: 0, right: 300, bottom: 244,
          width: 300, height: 24, toJSON: () => ({}),
        }
      }
      return {
        x: 0, y: 0, top: 0, left: 0, right: 300, bottom: 20,
        width: 300, height: 20, toJSON: () => ({}),
      }
    })
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this === detail ? 100 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this === detail ? 800 : 0
    })
    detail.scrollTop = 0

    await userEvent.click(issueCard)

    await waitFor(() => {
      expect(detail.scrollTop).toBeGreaterThan(0)
    })
  })

  it('highlights character data.role from Codex audit locate without selecting name', async () => {
    installMusesMocks(makeV2DraftWithCodexMarker(codexRoleNavigationIssue))
    const { container } = renderWorkshop()

    await within(container).findByTestId('architect-codex-draft-panel')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    await userEvent.click(
      await within(host).findByRole('button', { name: /Codex 角色定位字段定位/ }),
    )

    const codexSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="codexEntries"]',
    )
    if (!codexSlide) throw new Error('Missing codexEntries slide')

    await waitFor(() => {
      expect(codexSlide).not.toHaveAttribute('inert')
      expect(
        codexSlide.querySelector('[data-testid="acd-row-codex:character:shen"]'),
      ).toHaveAttribute('aria-current', 'true')
      const roleHost = codexSlide.querySelector<HTMLElement>(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="data.role"]',
      )
      const nameHost = codexSlide.querySelector<HTMLElement>(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="name"]',
      )
      expect(roleHost).not.toBeNull()
      expect(roleHost).toHaveClass('is-semantic-target')
      expect(nameHost).not.toBeNull()
      expect(nameHost).not.toHaveClass('is-semantic-target')
    })
  })

  it('highlights character description from Codex audit locate without selecting name or role', async () => {
    installMusesMocks(makeV2DraftWithCodexMarker(codexDescriptionNavigationIssue))
    const { container } = renderWorkshop()

    await within(container).findByTestId('architect-codex-draft-panel')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    await userEvent.click(
      await within(host).findByRole('button', { name: /Codex 角色描述字段定位/ }),
    )

    const codexSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="codexEntries"]',
    )
    if (!codexSlide) throw new Error('Missing codexEntries slide')

    await waitFor(() => {
      expect(codexSlide).not.toHaveAttribute('inert')
      expect(
        codexSlide.querySelector('[data-testid="acd-row-codex:character:shen"]'),
      ).toHaveAttribute('aria-current', 'true')
      const descriptionHost = codexSlide.querySelector<HTMLElement>(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="description"]',
      )
      const nameHost = codexSlide.querySelector<HTMLElement>(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="name"]',
      )
      const roleHost = codexSlide.querySelector<HTMLElement>(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="data.role"]',
      )
      expect(descriptionHost).not.toBeNull()
      expect(descriptionHost).toHaveClass('is-semantic-target')
      expect(descriptionHost).toHaveTextContent('外冷内热的仵作')
      expect(nameHost).not.toBeNull()
      expect(nameHost).not.toHaveClass('is-semantic-target')
      expect(roleHost).not.toBeNull()
      expect(roleHost).not.toHaveClass('is-semantic-target')
    })
  })

  it('launches Codex AI revise from the portal description issue card with native section route', async () => {
    installMusesMocks(makeV2DraftWithCodexMarker(codexDescriptionNavigationIssue))
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.startBookBibleRevisionStream).mockResolvedValue({
      sessionId: 'sess-codex-description',
      baselineRevision: 'baseline-codex-description',
      issueId: 'codex-description-navigation-target',
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })

    const { container } = renderWorkshop()

    await within(container).findByTestId('architect-codex-draft-panel')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    await userEvent.click(
      await within(host).findByRole('button', { name: /Codex 角色描述字段定位/ }),
    )

    const codexSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="codexEntries"]',
    )
    if (!codexSlide) throw new Error('Missing codexEntries slide')

    await waitFor(() => {
      expect(codexSlide).not.toHaveAttribute('inert')
      const descriptionHost = codexSlide.querySelector<HTMLElement>(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="description"]',
      )
      expect(descriptionHost).toHaveClass('is-semantic-target')
    })

    const annotBtn = within(requireActiveSectionToolbar(container)).getByRole('button', {
      name: /打开批注模式|关闭批注模式/,
    })
    fireEvent.pointerEnter(annotBtn)
    const rail = within(codexSlide).getByRole('complementary', { name: /codexEntries 评论/ })
    await waitFor(() => {
      expect(rail).toHaveAttribute('data-open', 'true')
    })

    const aiButton = within(rail).getByRole('button', { name: 'AI 改' })
    await waitFor(() => expect(aiButton).toBeEnabled())
    await userEvent.click(aiButton)

    await waitFor(() => {
      expect(pipeline.startBookBibleRevisionStream).toHaveBeenCalledWith({
        bookId: 'book-1',
        draftIndex: 1,
        baseRevision: 2,
        section: 'codexEntries',
        issueId: 'codex-description-navigation-target',
      })
    })

    const descriptionHost = codexSlide.querySelector<HTMLElement>(
      '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="description"]',
    )
    expect(descriptionHost).toHaveClass('is-semantic-target')
  })

  it('reanchors a Codex description locate after preceding-entry hash/range drift', async () => {
    const driftedDescriptionRange = parseArchitectCodexEntries(CODEX_DRIFT_RAW).sourceMap.entries.find(
      (entry) => (
        entry.target.section === 'codex_entries'
        && entry.target.entryId === 'codex:character:shen'
        && entry.target.kind === 'character'
        && entry.target.field === 'description'
      ),
    )?.range
    if (!driftedDescriptionRange) {
      throw new Error('expected drifted description source-map entry')
    }
    expect(stableContentHash(CODEX_DRIFT_RAW)).not.toBe(stableContentHash(CODEX_NAV_RAW))
    expect(driftedDescriptionRange.from).not.toBe(CODEX_NAV_DESCRIPTION_RANGE.from)
    // Marker stays on original CODEX_NAV provenance — do not rewrite anchors/hash.
    expect(codexDescriptionNavigationIssue.semanticSourceHash).toBe(
      stableContentHash(CODEX_NAV_RAW),
    )
    expect(codexDescriptionNavigationIssue.anchor.charStart).toBe(CODEX_NAV_DESCRIPTION_RANGE.from)

    installMusesMocks(makeV2DraftWithDriftedCodexMarker(codexDescriptionNavigationIssue))
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.startBookBibleRevisionStream).mockResolvedValue({
      sessionId: 'sess-codex-description-drift',
      baselineRevision: 'baseline-codex-description-drift',
      issueId: 'codex-description-navigation-target',
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })

    const { container } = renderWorkshop()

    await within(container).findByTestId('architect-codex-draft-panel')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))

    const issueCard = await within(host).findByRole('button', {
      name: /Codex 角色描述字段定位/,
    })
    expect(issueCard).not.toHaveTextContent('位置不可用')
    await userEvent.click(issueCard)

    const codexSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="codexEntries"]',
    )
    if (!codexSlide) throw new Error('Missing codexEntries slide')

    await waitFor(() => {
      expect(codexSlide).not.toHaveAttribute('inert')
      expect(
        codexSlide.querySelector('[data-testid="acd-row-codex:character:shen"]'),
      ).toHaveAttribute('aria-current', 'true')
      const descriptionHost = codexSlide.querySelector<HTMLElement>(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="description"]',
      )
      expect(descriptionHost).toHaveClass('is-semantic-target')
      expect(descriptionHost).toHaveTextContent('外冷内热的仵作')
      expect(
        codexSlide.querySelector(
          '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="name"]',
        ),
      ).not.toHaveClass('is-semantic-target')
    })

    const annotBtn = within(requireActiveSectionToolbar(container)).getByRole('button', {
      name: /打开批注模式|关闭批注模式/,
    })
    fireEvent.pointerEnter(annotBtn)
    const rail = within(codexSlide).getByRole('complementary', { name: /codexEntries 评论/ })
    await waitFor(() => {
      expect(rail).toHaveAttribute('data-open', 'true')
    })

    const aiButton = within(rail).getByRole('button', { name: 'AI 改' })
    await waitFor(() => expect(aiButton).toBeEnabled())
    await userEvent.click(aiButton)

    await waitFor(() => {
      expect(pipeline.startBookBibleRevisionStream).toHaveBeenCalledWith({
        bookId: 'book-1',
        draftIndex: 1,
        baseRevision: 2,
        section: 'codexEntries',
        issueId: 'codex-description-navigation-target',
      })
    })
  })

  it('fail-closes Codex locate and AI revise when description anchor claims a mismatched field', async () => {
    installMusesMocks(makeV2DraftWithCodexMarker(codexCorruptFieldNavigationIssue))
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.startBookBibleRevisionStream).mockResolvedValue({
      sessionId: 'sess-codex-corrupt',
      baselineRevision: 'baseline-codex-corrupt',
      issueId: 'codex-corrupt-field-navigation-target',
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })

    const { container } = renderWorkshop()

    await within(container).findByTestId('architect-codex-draft-panel')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))

    const corruptCard = await within(host).findByRole('button', {
      name: /Codex 错配语义字段应 fail-closed/,
    })
    expect(corruptCard).toHaveTextContent('位置不可用')
    await userEvent.click(corruptCard)

    await userEvent.click(within(container).getByRole('tab', { name: /Codex 草稿/ }))
    const codexSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="codexEntries"]',
    )
    if (!codexSlide) throw new Error('Missing codexEntries slide')

    await waitFor(() => {
      expect(codexSlide).not.toHaveAttribute('inert')
      expect(codexSlide.querySelector('.is-semantic-target')).toBeNull()
    })

    const annotBtn = within(requireActiveSectionToolbar(container)).getByRole('button', {
      name: /打开批注模式|关闭批注模式/,
    })
    fireEvent.pointerEnter(annotBtn)
    const rail = within(codexSlide).getByRole('complementary', { name: /codexEntries 评论/ })
    await waitFor(() => {
      expect(rail).toHaveAttribute('data-open', 'true')
    })

    expect(within(rail).getByText('位置不可用')).toBeInTheDocument()
    const aiButton = within(rail).getByRole('button', { name: 'AI 改' })
    expect(aiButton).toBeDisabled()
    await userEvent.click(aiButton)

    expect(pipeline.startBookBibleRevisionStream).not.toHaveBeenCalled()

    const entryRow = within(codexSlide).getByTestId('acd-row-codex:character:shen')
    await userEvent.click(entryRow)
    await waitFor(() => {
      expect(
        codexSlide.querySelector(
          '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="description"]',
        ),
      ).not.toBeNull()
    })
    expect(codexSlide.querySelector('.is-semantic-target')).toBeNull()
    expect(
      codexSlide.querySelector(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="description"]',
      ),
    ).not.toHaveClass('is-semantic-target')
    expect(
      codexSlide.querySelector(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="data.role"]',
      ),
    ).not.toHaveClass('is-semantic-target')
    expect(
      codexSlide.querySelector(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="name"]',
      ),
    ).not.toHaveClass('is-semantic-target')
  })

  it('fail-closes Codex description locate when the target description value drifts', async () => {
    expect(stableContentHash(CODEX_VALUE_DRIFT_RAW)).not.toBe(stableContentHash(CODEX_NAV_RAW))
    expect(codexDescriptionNavigationIssue.semanticTarget).toEqual({
      section: 'codex_entries',
      entryId: 'codex:character:shen',
      kind: 'character',
      field: 'description',
    })
    expect(codexDescriptionNavigationIssue.semanticTargetAvailable).not.toBe(false)

    installMusesMocks(makeV2DraftWithCodexMarker(codexDescriptionNavigationIssue))
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.startBookBibleRevisionStream).mockResolvedValue({
      sessionId: 'sess-codex-value-drift',
      baselineRevision: 'baseline-codex-value-drift',
      issueId: 'codex-description-navigation-target',
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })

    const { container } = renderWorkshop()
    await within(container).findByTestId('architect-codex-draft-panel')

    // Working edit: live description changes; editState.original keeps marker provenance
    // so evidence migration fails and trusted Codex remint rejects the new token.
    await userEvent.click(within(container).getByRole('tab', { name: /Codex 草稿/ }))
    await userEvent.click(getV2SectionModeButton(container, 'codexEntries', '编辑'))
    await userEvent.click(within(container).getByTestId('acd-row-codex:character:shen'))
    const descriptionInput = await within(container).findByTestId('acd-description-input')
    expect(descriptionInput).toHaveValue('外冷内热的仵作')
    fireEvent.change(descriptionInput, {
      target: { value: CODEX_VALUE_DRIFT_ENTRIES[0]!.description },
    })
    expect(descriptionInput).toHaveValue('改写后的新描述')
    await userEvent.click(getV2SectionModeButton(container, 'codexEntries', '查看'))

    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))

    const driftedCard = await within(host).findByRole('button', {
      name: /Codex 角色描述字段定位/,
    })
    expect(driftedCard).toHaveTextContent('内容已变更')
    await userEvent.click(driftedCard)

    const codexSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="codexEntries"]',
    )
    if (!codexSlide) throw new Error('Missing codexEntries slide')

    await waitFor(() => {
      expect(codexSlide).not.toHaveAttribute('inert')
      expect(codexSlide.querySelector('.is-semantic-target')).toBeNull()
    })

    const annotBtn = within(requireActiveSectionToolbar(container)).getByRole('button', {
      name: /打开批注模式|关闭批注模式/,
    })
    fireEvent.pointerEnter(annotBtn)
    const rail = within(codexSlide).getByRole('complementary', { name: /codexEntries 评论/ })
    await waitFor(() => {
      expect(rail).toHaveAttribute('data-open', 'true')
    })

    expect(within(rail).getByText('内容已变更，请保存并重审后重新定位')).toBeInTheDocument()
    const aiButton = within(rail).getByRole('button', { name: 'AI 改' })
    expect(aiButton).toBeDisabled()
    await userEvent.click(aiButton)

    expect(pipeline.startBookBibleRevisionStream).not.toHaveBeenCalled()

    const entryRow = within(codexSlide).getByTestId('acd-row-codex:character:shen')
    await userEvent.click(entryRow)
    await waitFor(() => {
      expect(
        codexSlide.querySelector(
          '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="description"]',
        ),
      ).not.toBeNull()
    })
    expect(codexSlide.querySelector('.is-semantic-target')).toBeNull()
    expect(
      codexSlide.querySelector(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="description"]',
      ),
    ).not.toHaveClass('is-semantic-target')
    expect(
      codexSlide.querySelector(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="name"]',
      ),
    ).not.toHaveClass('is-semantic-target')
    expect(
      codexSlide.querySelector(
        '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="data.role"]',
      ),
    ).not.toHaveClass('is-semantic-target')
  })

  it('opens the owning volume and target block from an Audit issue without ancestor scrolling', async () => {
    installMusesMocks(makeDraftWithVolumeMarker())
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView')
    const { container } = renderWorkshop()

    await within(container).findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    await userEvent.click(
      await within(host).findByRole('button', { name: /第二卷目标需要补强/ }),
    )

    const volumeSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="volumeMap"]',
    )
    if (!volumeSlide) throw new Error('Missing volumeMap slide')
    await waitFor(() => {
      expect(volumeSlide).not.toHaveAttribute('inert')
      const activeCard = volumeSlide.querySelector<HTMLElement>('.aw-volume-card.is-active')
      expect(activeCard).toHaveTextContent('永夜归鞘')
      const objective = activeCard?.querySelector<HTMLElement>(
        '[data-semantic-field="objective"]',
      )
      expect(objective).toHaveTextContent(volumeNavigationNeedle)
      expect(objective?.classList.contains('is-issue-selected')).toBe(true)
    })
    // Semantic locate may scrollIntoView the exact field (nearest); never require ancestor strip scroll.
    expect(scrollSpy.mock.calls.every((call) => {
      const opts = call[0] as ScrollIntoViewOptions | undefined
      return !opts || opts.block === 'nearest'
    })).toBe(true)
  })

  it('activates the issue section before scrolling to its annotation', async () => {
    installMusesMocks(makeDraftWithPendingHookMarker())

    // Portal surface: open tab so AuditHost mounts and AuditPanel rehosts.
    const { container } = renderWorkshop()

    await within(container).findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    const issueCard = await within(host).findByRole('button', { name: /T3 跨区伏笔定位/ })
    const pendingHooksSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="pendingHooks"]',
    )
    if (!pendingHooksSlide) throw new Error('Missing pendingHooks slide')
    expect(pendingHooksSlide).toHaveAttribute('inert')

    await userEvent.click(issueCard)

    await waitFor(() => {
      expect(pendingHooksSlide).not.toHaveAttribute('inert')
      expect(
        pendingHooksSlide.querySelector(
          '[data-hook-id="H001"] [data-semantic-field="description"].is-issue-selected',
        ),
      ).not.toBeNull()
    })
  })

  it('keeps the same request stable across section reactivation without ancestor scrolling', async () => {
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    const { container } = render(
      <MarkerRevisionProvider>
        <SameNonceNavigationHarness />
      </MarkerRevisionProvider>,
    )

    const pendingHooksSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="pendingHooks"]',
    )
    const storyFrameSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="storyFrame"]',
    )
    if (!pendingHooksSlide || !storyFrameSlide) throw new Error('Missing harness slide')

    await waitFor(() => {
      expect(pendingHooksSlide).not.toHaveAttribute('inert')
      expect(
        pendingHooksSlide.querySelector(
          '[data-hook-id="H001"] [data-semantic-field="description"].is-issue-selected',
        ),
      ).not.toBeNull()
    })
    const scrollCallsAfterFirst = scrollSpy.mock.calls.length
    // Structured editors center inside .aw-section-canvas and intentionally
    // never call ancestor Element.scrollIntoView.
    expect(scrollCallsAfterFirst).toBe(0)

    await userEvent.click(within(container).getByRole('button', { name: 'Show storyFrame' }))
    await waitFor(() => expect(storyFrameSlide).not.toHaveAttribute('inert'))

    await userEvent.click(within(container).getByRole('button', { name: 'Show pendingHooks' }))
    await waitFor(() => expect(pendingHooksSlide).not.toHaveAttribute('inert'))
    await flushEffects()

    expect(scrollSpy.mock.calls.length).toBe(scrollCallsAfterFirst)
  })
})

describe('ArchitectWorkshop audit portal + affordance', () => {
  it('renders no AuditPanel inside .aw-body; portals it into the host', async () => {
    installMusesMocks(makeDraft())
    const { container } = renderWorkshop()
    await screen.findByText('V2 story active')
    expect(container.querySelector('.aw-body .aw-audit-panel')).toBeNull()
    expect(screen.queryByTestId('audit-host')).toBeNull() // no tab yet, no host
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    // real root is aside.aw-audit-panel (no accessible label) — query directly:
    expect(
      screen.getByTestId('audit-host').querySelector('.aw-audit-panel'),
    ).not.toBeNull()
  })

  it('SCROLL_TO_ISSUE dispatched from the portaled panel reaches the workshop context', async () => {
    installMusesMocks(makeDraftWithPendingHookMarker())
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ })) // mounts the host
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    const issueCard = await within(host).findByRole('button', { name: /T3 跨区伏笔定位/ })
    await userEvent.click(issueCard)
    const progress = screen.getByRole('tablist', { name: /节导航|正文五节/ })
    await waitFor(() => {
      expect(within(progress).getByRole('tab', { name: /初始伏笔/ }))
        .toHaveAttribute('aria-current', 'step')
    })
  })

  it('查看评审 renders for audited AND unaudited drafts (Delta #3)', async () => {
    installMusesMocks(makeDraft())
    const first = renderWorkshop()
    await screen.findByText('V2 story active')
    expect(screen.getByRole('button', { name: /查看评审/ })).toHaveClass('util-btn')
    first.unmount()
    installMusesMocks(makeUnauditedDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    expect(screen.getByRole('button', { name: /查看评审/ })).toBeInTheDocument()
  })

  it('查看评审 absent only when no draft exists', async () => {
    installMusesMocksBootstrap()
    // hold bootstrap unresolved so no draft ever materialises:
    window.muses!.pipeline.streamArchitectCycle = vi.fn(() => new Promise<{ draftIndex: number }>(() => {}))
    renderWorkshop()
    await waitFor(() =>
      expect(window.muses!.pipeline.streamArchitectCycle).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('button', { name: /查看评审/ })).toBeNull()
  })

  it('clicking 查看评审 opens the tab', async () => {
    installMusesMocks(makeDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    expect(auditProbe.tab).toEqual({ title: '架构评审' })
    expect(auditProbe.active).toBe(true)
  })

  it('unmounting the WORKSHOP (provider survives) closes the tab and empties the host', async () => {
    installMusesMocks(makeDraft())
    const { rerender } = render(<Harness />)
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    expect(auditProbe.tab).not.toBeNull()
    rerender(<Harness showWorkshop={false} />)   // Workshop unmounts; providers stay
    expect(auditProbe.tab).toBeNull()            // live probe, not a stale capture
    expect(screen.queryByTestId('audit-host')).toBeNull() // host follows the tab down
  })
})

describe('ArchitectWorkshop audit-completion auto-open', () => {
  it('projects reaudit activity only into the viewer status pill', async () => {
    installMusesMocks(makeUnauditedDraft())
    let resolveReaudit: (() => void) | null = null
    const pendingReaudit = new Promise<void>((resolve) => { resolveReaudit = resolve })
    window.muses!.pipeline.reauditDraft = vi.fn(() => pendingReaudit)

    const { container } = renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    fireEvent.click(within(screen.getByTestId('audit-host') as HTMLElement)
      .getByRole('button', { name: /重新审核/ }))

    await waitFor(() =>
      expect(window.muses!.pipeline.reauditDraft).toHaveBeenCalledTimes(1))
    const viewerStatus = container.querySelector('.aw-viewer-status-chip')
    expect(viewerStatus).toHaveTextContent('待审核')
    expect(viewerStatus?.querySelector('.aw-spinner-chip')).not.toBeNull()
    expect(container.querySelector('.aw-progress')).toBeNull()

    await act(async () => { resolveReaudit?.(); await pendingReaudit })
  })

  it('reauditDraft completion auto-opens exactly once, reached from real UI', async () => {
    // Production-faithful reachability (R5-1): idle unaudited draft → the
    // Delta #3 affordance is the real entry; it mounts the host, the portal
    // reveals AuditPanel's no-audit pending state, whose 重新审核 (live
    // L329-348, the ONLY onReauditDraft caller) drives the direct IPC.
    installMusesMocks(makeUnauditedDraft())
    window.muses!.pipeline.reauditDraft = vi.fn().mockResolvedValue(undefined)
    renderWorkshop()
    await screen.findByText('V2 story active')
    expect(auditProbe.tab).toBeNull()          // load alone never opens
    expect(revealSpy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    expect(revealSpy).toHaveBeenCalledTimes(1) // the affordance open
    fireEvent.click(within(screen.getByTestId('audit-host') as HTMLElement)
      .getByRole('button', { name: /重新审核/ }))
    await waitFor(() =>
      expect(window.muses!.pipeline.reauditDraft).toHaveBeenCalledTimes(1)) // evidence: site 5
    await waitFor(() => expect(revealSpy).toHaveBeenCalledTimes(2))
    // exactly ONE additional open from the completion transition — not more
    expect(auditProbe.active).toBe(true)
  })

  it('historical audited load never opens (no driving needed)', async () => {
    installMusesMocks(makeDraft())             // audited fixture = the historical case
    renderWorkshop()
    await screen.findByText('V2 story active')
    expect(auditProbe.tab).toBeNull()
    expect(revealSpy).not.toHaveBeenCalled()
  })

  it('requestReaudit (申请重审, enabled parent-revision branch) auto-opens exactly once', async () => {
    // 申请重审 renders/enables only for an unaudited manual-edit child whose
    // diffAgainstParent passes checkHarness (live WorkshopFooter L63-68/L190-218):
    installMusesMocks(makeReauditableChildDraft())
    window.muses!.pipeline.requestRevisionReaudit = vi.fn().mockResolvedValue(undefined)
    window.muses!.pipeline.reauditDraft = vi.fn().mockResolvedValue(undefined)
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /申请重审/ }))
    await waitFor(() => expect(auditProbe.tab).not.toBeNull())
    expect(revealSpy).toHaveBeenCalledTimes(1)
    // evidence the PARENT branch drove it (review R4-4): the parent IPC fired,
    // the direct one did not — control-label inference is not enough.
    expect(window.muses!.pipeline.requestRevisionReaudit).toHaveBeenCalledTimes(1)
    expect(window.muses!.pipeline.reauditDraft).not.toHaveBeenCalled()
  })

  it('retry completion (Retry / streamArchitectCycle) auto-opens exactly once', async () => {
    installMusesMocks(makeDraft())
    window.muses!.pipeline.streamArchitectCycle = vi.fn().mockResolvedValue({ draftIndex: 2 })
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(revealSpy).toHaveBeenCalledTimes(1))
  })

  it('resume completion (继续生成 / resumeArchitect) auto-opens exactly once', async () => {
    installMusesMocksStalled() // stalled/generating fixture: the resume affordance renders (L801 branch)
    let resumeFired = false
    window.muses!.pipeline.resumeArchitect = vi.fn(async () => {
      resumeFired = true
      return { draftIndex: 1 }
    })
    // Initial load returns the stalled draft (so 继续生成 renders); after resume
    // completes, verifyAndOpenAudit re-reads and gets an audited draft.
    const stalledDraft = makeDraft()
    stalledDraft.status = 'generating'
    ;(stalledDraft as { stalled?: boolean }).stalled = true
    window.muses!.pipeline.readBookBibleDraft = vi.fn(async () =>
      resumeFired ? makeDraft() : stalledDraft)
    renderWorkshop()
    fireEvent.click(await screen.findByRole('button', { name: /继续生成/ }))
    await waitFor(() => expect(revealSpy).toHaveBeenCalledTimes(1))
  })

  it('bootstrap completion auto-opens (fresh audit path)', async () => {
    installMusesMocksBootstrap()
    renderWorkshop()
    await waitFor(() => expect(revealSpy).toHaveBeenCalledTimes(1))
  })

  it('failure branch adds no completion open', async () => {
    installMusesMocks(makeUnauditedDraft())
    window.muses!.pipeline.reauditDraft = vi.fn().mockRejectedValue(new Error('boom'))
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))   // reveal #1 (affordance)
    fireEvent.click(within(screen.getByTestId('audit-host') as HTMLElement)
      .getByRole('button', { name: /重新审核/ }))
    await waitFor(() => expect(screen.getByText(/boom/)).toBeInTheDocument())
    expect(revealSpy).toHaveBeenCalledTimes(1) // no second open from the failed attempt
  })

  it('sticky close: a REAL re-render with no new completion does not re-open', async () => {
    installMusesMocks(makeUnauditedDraft())
    window.muses!.pipeline.reauditDraft = vi.fn().mockResolvedValue(undefined)
    const { rerender } = render(<Harness />)
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))   // reveal #1
    fireEvent.click(within(screen.getByTestId('audit-host') as HTMLElement)
      .getByRole('button', { name: /重新审核/ }))
    await waitFor(() => expect(revealSpy).toHaveBeenCalledTimes(2))     // reveal #2 = completion
    act(() => auditProbe.closeTab())
    rerender(<Harness />)                        // full tree re-render, provider state retained
    expect(auditProbe.tab).toBeNull()
    expect(revealSpy).toHaveBeenCalledTimes(2)   // no third open without a new completion
  })
})

describe('ArchitectWorkshop resolved-abort does not open audit', () => {
  /** Preserved generating draft: streamArchitectCycle/resumeArchitect can resolve
   *  with a draftIndex after an abort while the persisted draft is still
   *  generating. The result alone is NOT an audit-completion signal. */
  function makeGeneratingDraft(): BookBibleDraftWithDiff {
    const draft = makeDraft()
    draft.status = 'generating'
    draft.auditReport = null
    for (const rev of draft.revisions!) delete (rev as { auditReport?: unknown }).auditReport
    return draft
  }

  function makeEmptyGeneratingV2Draft(): BookBibleDraftWithDiff {
    return {
      index: 1,
      status: 'generating',
      createdAt: '2026-06-15T00:00:00.000Z',
      activeRevision: 1,
      architectOutput: {
        schemaVersion: 2,
        story_frame: '',
        volume_map: '',
        codex_entries: [],
        pending_hooks: '',
      },
      auditReport: null,
      sectionProgress: {
        storyFrame: 'empty',
        volumeMap: 'empty',
        codexEntries: 'empty',
        pendingHooks: 'empty',
      },
      sectionBuffers: {},
    }
  }

  function makeEmptyGeneratingV1Draft(): BookBibleDraftWithDiff {
    return {
      index: 1,
      status: 'generating',
      createdAt: '2026-06-15T00:00:00.000Z',
      activeRevision: 1,
      architectOutput: {
        storyFrame: '',
        volumeMap: '',
        roles: '',
        bookRules: '',
        pendingHooks: '',
      },
      auditReport: null,
      sectionProgress: {
        storyFrame: 'empty',
        volumeMap: 'empty',
        roles: 'empty',
        bookRules: 'empty',
        pendingHooks: 'empty',
      },
      sectionBuffers: {},
    }
  }

  function installGeneratingDraftMocks(draft: BookBibleDraftWithDiff) {
    installMusesMocks(draft)
    window.muses!.pipeline.listBookBibleDrafts = vi.fn(async () => ({
      drafts: [{
        index: 1,
        status: 'generating' as const,
        createdAt: draft.createdAt,
        activeRevision: 1,
        revisionCount: 0,
      }],
      finalIndex: null,
      nextIndex: 2,
    }))
    window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => draft)
    window.muses!.events.onBookBibleSectionCompleted = vi.fn(() => unsubscribe)
    window.muses!.events.onBookBibleSectionProgress = vi.fn(() => unsubscribe)
  }

  async function fireSectionProgressAfterViewerReady(
    container: HTMLElement,
    payload: { field: WorkshopSectionId; buffer: string },
  ) {
    await waitFor(() => {
      expect(container.querySelector('.aw-draft-viewer')).not.toBeNull()
    })
    const cb = vi.mocked(window.muses!.events.onBookBibleSectionProgress)
      .mock.calls.at(-1)?.[0]
    expect(cb).toBeTypeOf('function')
    await act(async () => {
      cb?.({ bookId: 'book-1', index: 1, field: payload.field, buffer: payload.buffer })
    })
  }

  async function fireSectionCompleteAfterViewerReady(
    container: HTMLElement,
    payload: { field: WorkshopSectionId; content: string },
    beforeFire?: () => void,
  ) {
    await waitFor(() => {
      expect(container.querySelector('.aw-draft-viewer')).not.toBeNull()
    })
    beforeFire?.()
    const latestSectionCb = vi.mocked(window.muses!.events.onBookBibleSectionCompleted)
      .mock.calls.at(-1)?.[0]
    expect(latestSectionCb).toBeTypeOf('function')
    await act(async () => {
      latestSectionCb?.({
        bookId: 'book-1',
        index: 1,
        field: payload.field,
        content: payload.content,
      })
    })
  }

  it('grows the viewer from mid-section progress before the section completes', async () => {
    const empty = makeEmptyGeneratingV2Draft()
    installGeneratingDraftMocks(empty)

    const { container } = renderWorkshop()
    await fireSectionProgressAfterViewerReady(container, {
      field: 'storyFrame',
      buffer: 'theme: 成长\n',
    })
    expect(within(container).getByText(/成长/)).toBeInTheDocument()

    await fireSectionProgressAfterViewerReady(container, {
      field: 'storyFrame',
      buffer: 'theme: 成长\ntone: 冷峻\n',
    })
    expect(within(container).getByText(/冷峻/)).toBeInTheDocument()
  })

  it('lets the completed section supersede whatever progress delivered', async () => {
    const empty = makeEmptyGeneratingV2Draft()
    installGeneratingDraftMocks(empty)

    const { container } = renderWorkshop()
    await fireSectionProgressAfterViewerReady(container, {
      field: 'storyFrame',
      buffer: 'theme: 半截',
    })
    await fireSectionCompleteAfterViewerReady(
      container,
      { field: 'storyFrame', content: encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT) },
      () => {
        window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => null)
      },
    )

    await within(container).findByTestId('story-frame-v2-board')
    expect(within(container).queryByText(/半截/)).toBeNull()
  })

  it('ignores a late progress event for an already completed section', async () => {
    // Out-of-order delivery: a throttled progress event can land after the
    // completed event. Canonical content must not regress to a partial buffer.
    const empty = makeEmptyGeneratingV2Draft()
    installGeneratingDraftMocks(empty)

    const { container } = renderWorkshop()
    await fireSectionCompleteAfterViewerReady(
      container,
      { field: 'storyFrame', content: encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT) },
      () => {
        window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => null)
      },
    )
    await fireSectionProgressAfterViewerReady(container, {
      field: 'storyFrame',
      buffer: 'theme: 迟到的半截',
    })

    expect(within(container).queryByText(/迟到的半截/)).toBeNull()
    await within(container).findByTestId('story-frame-v2-board')
  })

  it('veils the section that is still being generated', async () => {
    const empty = makeEmptyGeneratingV2Draft()
    installGeneratingDraftMocks(empty)

    const { container } = renderWorkshop()
    await fireSectionProgressAfterViewerReady(container, {
      field: 'storyFrame',
      buffer: 'theme: 成长\n',
    })

    const overlay = container.querySelector('.aw-section-generating-overlay')
    expect(overlay).not.toBeNull()
    expect(overlay!.querySelector('.aw-spinner')).not.toBeNull()
    // Decorative: the section text underneath stays the accessible content.
    expect(overlay!.getAttribute('aria-hidden')).toBe('true')
  })

  it('lifts the veil as soon as the section completes', async () => {
    const empty = makeEmptyGeneratingV2Draft()
    installGeneratingDraftMocks(empty)

    const { container } = renderWorkshop()
    await fireSectionProgressAfterViewerReady(container, {
      field: 'storyFrame',
      buffer: 'theme: 成长\n',
    })
    expect(container.querySelector('.aw-section-generating-overlay')).not.toBeNull()

    await fireSectionCompleteAfterViewerReady(
      container,
      { field: 'storyFrame', content: encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT) },
      () => {
        window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => null)
      },
    )

    expect(container.querySelector('.aw-section-generating-overlay')).toBeNull()
  })

  it('merges section-completed content even when openDraft returns null', async () => {
    const empty = makeEmptyGeneratingV2Draft()
    installGeneratingDraftMocks(empty)

    const { container } = renderWorkshop()
    await fireSectionCompleteAfterViewerReady(
      container,
      {
        field: 'storyFrame',
        content: encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT),
      },
      () => {
        window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => null)
      },
    )

    await within(container).findByTestId('story-frame-v2-board')
    expect(within(container).getByText(/成长/)).toBeInTheDocument()
    expect(within(container).queryByText(/v1 · 0 字/)).toBeNull()
  })

  it('V1 storyFrame section-complete stays visible when openDraft returns null', async () => {
    const empty = makeEmptyGeneratingV1Draft()
    installGeneratingDraftMocks(empty)

    const { container } = renderWorkshop()
    const v1Frame = 'V1 frame from section-complete — 灭门案开场'
    await fireSectionCompleteAfterViewerReady(
      container,
      { field: 'storyFrame', content: v1Frame },
      () => {
        window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => null)
      },
    )

    await within(container).findByText(v1Frame)
    expect(within(container).queryByText(/0 字/)).toBeNull()
    // Five-tab V1 foundation chrome still present (screenshot shape).
    expect(within(container).getByRole('tablist', { name: '正文五节' })).toBeInTheDocument()
  })

  it('force-rereads cached empty generating V1 draft after run-ended to surface stalled content', async () => {
    // Real fixture shape (draft-7): empty generating body + progress sidecar with
    // stalled:true and complete V1 sections. An earlier empty openDraft must not
    // stick in the renderer cache after the run ends.
    const empty = makeEmptyGeneratingV1Draft()
    const storyFrameText = 'V1 hydrated story frame from progress sidecar — 理性与世界'
    const hydrated: BookBibleDraftWithDiff = {
      ...empty,
      stalled: true,
      architectOutput: {
        storyFrame: storyFrameText,
        volumeMap: 'volume hydrated',
        roles: 'roles hydrated',
        bookRules: 'rules hydrated',
        pendingHooks: 'hooks hydrated',
      },
      sectionProgress: {
        storyFrame: 'complete',
        volumeMap: 'complete',
        roles: 'complete',
        bookRules: 'complete',
        pendingHooks: 'complete',
      },
    }
    let serveHydrated = false
    let readCount = 0
    installGeneratingDraftMocks(empty)
    window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => {
      readCount += 1
      return serveHydrated ? hydrated : empty
    })

    const { container } = renderWorkshop()
    await waitFor(() => {
      expect(within(container).getByText(/0 字/)).toBeInTheDocument()
    })
    expect(within(container).getAllByText('(空)').length).toBeGreaterThan(0)
    const readsBeforeEnd = readCount
    expect(readsBeforeEnd).toBeGreaterThanOrEqual(1)

    const runEndedCb = vi.mocked(window.muses!.events.onRunEnded).mock.calls.at(-1)?.[0]
    expect(runEndedCb).toBeTypeOf('function')
    serveHydrated = true
    await act(async () => {
      runEndedCb?.({
        runId: 'run-stalled-1',
        kind: 'bookbible-bootstrap',
        terminated: 'errored',
      })
    })

    await within(container).findByText(storyFrameText)
    expect(await screen.findByRole('button', { name: /继续生成/ })).toBeInTheDocument()
    const viewerStatus = container.querySelector('.aw-viewer-status-chip')
    expect(viewerStatus).toHaveTextContent('待继续')
    expect(viewerStatus).not.toHaveTextContent('生成中断')
    expect(viewerStatus?.querySelector('.aw-spinner')).toBeNull()
    const stripCard = container.querySelector('.aw-draft-card.is-active')
    expect(stripCard).toHaveAttribute('data-status', 'stalled')
    expect((stripCard as HTMLElement).querySelector('.aw-draft-status-chip')).toBeNull()
    expect((stripCard as HTMLElement).textContent).not.toContain('生成中断')
    expect(readCount).toBeGreaterThan(readsBeforeEnd)
  })

  it('ignores stale force-reread after the user switches drafts', async () => {
    const emptyOne = makeEmptyGeneratingV1Draft()
    const auditedTwo: BookBibleDraftWithDiff = {
      ...makeDraft(),
      index: 2,
      status: 'audited',
    }
    let resolveDraftOne!: (draft: BookBibleDraftWithDiff) => void
    const delayedOne = new Promise<BookBibleDraftWithDiff>((resolve) => {
      resolveDraftOne = resolve
    })
    installMusesMocks(auditedTwo)
    window.muses!.pipeline.listBookBibleDrafts = vi.fn(async () => ({
      drafts: [
        {
          index: 1,
          status: 'generating' as const,
          createdAt: emptyOne.createdAt,
          activeRevision: 1,
          revisionCount: 0,
        },
        {
          index: 2,
          status: 'audited' as const,
          createdAt: auditedTwo.createdAt,
          auditPassed: true,
          auditTotalScore: 85,
          activeRevision: 2,
          revisionCount: 2,
        },
      ],
      finalIndex: null,
      nextIndex: 3,
    }))
    window.muses!.pipeline.readBookBibleDraft = vi.fn(async (_bookId: string, index: number) => {
      if (index === 1) return delayedOne
      return auditedTwo
    })

    const { container } = renderWorkshop()
    await within(container).findByText('V2 story active')
    fireEvent.click(screen.getByRole('tab', { name: '草稿 1' }))
    fireEvent.click(screen.getByRole('tab', { name: '草稿 2' }))
    await within(container).findByText('V2 story active')

    await act(async () => {
      resolveDraftOne({
        ...emptyOne,
        stalled: true,
        architectOutput: {
          storyFrame: 'STALE draft-1 body that must not overwrite draft 2',
          volumeMap: 'stale volume',
          roles: 'stale roles',
          bookRules: 'stale rules',
          pendingHooks: 'stale hooks',
        },
      })
      await delayedOne
      await Promise.resolve()
    })

    expect(within(container).queryByText(/STALE draft-1 body/)).toBeNull()
    expect(within(container).getByText('V2 story active')).toBeInTheDocument()
  })

  it('active-draft effect catches openDraft rejection without clearing live draft', async () => {
    const empty = makeEmptyGeneratingV2Draft()
    installGeneratingDraftMocks(empty)

    const unhandled: PromiseRejectionEvent[] = []
    const onUnhandled = (event: PromiseRejectionEvent) => {
      unhandled.push(event)
      event.preventDefault()
    }
    window.addEventListener('unhandledrejection', onUnhandled)

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { container } = renderWorkshop()
    try {
      await fireSectionCompleteAfterViewerReady(
        container,
        {
          field: 'storyFrame',
          content: encodeStoryFrameDocumentV2(V2_STORY_DOCUMENT),
        },
        () => {
          window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => {
            throw new Error('progress hydration failed for generating draft 1')
          })
        },
      )
      await flushEffects()

      expect(unhandled).toEqual([])
      await within(container).findByTestId('story-frame-v2-board')
      expect(within(container).getByText(/成长/)).toBeInTheDocument()
      expect(warnSpy).toHaveBeenCalled()
    } finally {
      window.removeEventListener('unhandledrejection', onUnhandled)
      warnSpy.mockRestore()
    }
  })

  it('bootstrap resolved-abort (preserved generating) does not open Audit', async () => {
    installMusesMocksBootstrap()
    // Override: streamArchitectCycle resolves (abort-like), but the draft is
    // still generating — no audit was persisted.
    window.muses!.pipeline.readBookBibleDraft = vi.fn().mockResolvedValue(makeGeneratingDraft())
    renderWorkshop()
    // Give the bootstrap+verify chain time to settle; no reveal should fire.
    await waitFor(() =>
      expect(window.muses!.pipeline.streamArchitectCycle).toHaveBeenCalledTimes(1))
    await flushEffects()
    expect(revealSpy).not.toHaveBeenCalled()
    expect(auditProbe.tab).toBeNull()
  })

  it('retry resolved-abort (preserved generating) does not open Audit', async () => {
    installMusesMocks(makeDraft())
    // Retry's streamArchitectCycle resolves with a draftIndex, but the
    // re-read returns a generating draft (abort preserved it).
    const generatingDraft = makeGeneratingDraft()
    let retryFired = false
    window.muses!.pipeline.streamArchitectCycle = vi.fn(async () => {
      retryFired = true
      return { draftIndex: 1 }
    })
    // Initial load returns audited; post-retry verify returns generating.
    window.muses!.pipeline.readBookBibleDraft = vi.fn(async () =>
      retryFired ? generatingDraft : makeDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() =>
      expect(window.muses!.pipeline.streamArchitectCycle).toHaveBeenCalledTimes(1))
    await flushEffects()
    expect(revealSpy).not.toHaveBeenCalled()
  })

  it('resume resolved-abort (preserved generating) does not open Audit', async () => {
    installMusesMocksStalled()
    // resumeArchitect resolves with a draftIndex, but the draft is still
    // generating (abort preserved it).
    const generatingDraft = makeGeneratingDraft()
    let resumeFired = false
    window.muses!.pipeline.resumeArchitect = vi.fn(async () => {
      resumeFired = true
      return { draftIndex: 1 }
    })
    // Initial load returns the stalled draft (so 继续生成 renders); post-resume
    // verify returns a non-stalled generating draft.
    const stalledDraft = makeDraft()
    stalledDraft.status = 'generating'
    ;(stalledDraft as { stalled?: boolean }).stalled = true
    window.muses!.pipeline.readBookBibleDraft = vi.fn(async () =>
      resumeFired ? generatingDraft : stalledDraft)
    renderWorkshop()
    fireEvent.click(await screen.findByRole('button', { name: /继续生成/ }))
    await waitFor(() =>
      expect(window.muses!.pipeline.resumeArchitect).toHaveBeenCalledTimes(1))
    await flushEffects()
    expect(revealSpy).not.toHaveBeenCalled()
  })

  it('retry no-result fallback (draftIndex -1) does not open Audit', async () => {
    installMusesMocks(makeDraft())
    // streamArchitectCycle resolves with no usable draftIndex — the else arm.
    window.muses!.pipeline.streamArchitectCycle = vi.fn().mockResolvedValue({ draftIndex: -1 })
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() =>
      expect(window.muses!.pipeline.streamArchitectCycle).toHaveBeenCalledTimes(1))
    await flushEffects()
    expect(revealSpy).not.toHaveBeenCalled()
  })

  it('unmount after verify pending: late audited resolve does not resurrect tab', async () => {
    // Race: verifyAndOpenAudit's readBookBibleDraft promise is pending when
    // the Workshop unmounts (Task 3 cleanup closes the tab). The late
    // resolution to an audited draft must NOT call openTab.
    installMusesMocksBootstrap()
    let resolveRead: ((d: BookBibleDraftWithDiff) => void) | null = null
    const pendingRead = new Promise<BookBibleDraftWithDiff>((resolve) => {
      resolveRead = resolve
    })
    window.muses!.pipeline.readBookBibleDraft = vi.fn(() => pendingRead)
    const { unmount } = renderWorkshop()
    // bootstrap fires streamArchitectCycle → resolve {draftIndex:1} → verify
    await waitFor(() =>
      expect(window.muses!.pipeline.streamArchitectCycle).toHaveBeenCalledTimes(1))
    // Unmount before readBookBibleDraft resolves (provider survives via Harness)
    unmount()
    expect(auditProbe.tab).toBeNull() // Task 3 cleanup ran
    // Now the late read resolves to a fully audited draft:
    await act(async () => { resolveRead?.(makeDraft()); await pendingRead })
    await flushEffects()
    expect(revealSpy).not.toHaveBeenCalled()
    expect(auditProbe.tab).toBeNull()
  })

  it('requestReaudit unmount race: late resolve does not resurrect tab (provider survives)', async () => {
    // Race: requestRevisionReaudit promise is pending when the Workshop
    // unmounts (Task 3 cleanup closes the tab). The late resolve must NOT
    // dispatch RUN_OK or call openTab — providers survive via Harness.
    installMusesMocks(makeReauditableChildDraft())
    let resolveReaudit: (() => void) | null = null
    const pendingReaudit = new Promise<void>((resolve) => { resolveReaudit = resolve })
    window.muses!.pipeline.requestRevisionReaudit = vi.fn(() => pendingReaudit)
    const { rerender } = render(<Harness />)
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /申请重审/ }))
    await waitFor(() =>
      expect(window.muses!.pipeline.requestRevisionReaudit).toHaveBeenCalledTimes(1))
    // Unmount Workshop while IPC is still pending; providers survive
    rerender(<Harness showWorkshop={false} />)
    expect(auditProbe.tab).toBeNull() // Task 3 cleanup ran
    // Late IPC resolve — must NOT openTab
    await act(async () => { resolveReaudit?.(); await pendingReaudit })
    await flushEffects()
    expect(revealSpy).not.toHaveBeenCalled()
    expect(auditProbe.tab).toBeNull()
  })

  it('direct reauditDraft unmount race: late resolve does not resurrect tab (provider survives)', async () => {
    // Race: reauditDraft promise is pending when the Workshop unmounts
    // (Task 3 cleanup closes the tab). The late resolve must NOT dispatch
    // RUN_OK or call openTab — providers survive via Harness.
    installMusesMocks(makeUnauditedDraft())
    let resolveReaudit: (() => void) | null = null
    const pendingReaudit = new Promise<void>((resolve) => { resolveReaudit = resolve })
    window.muses!.pipeline.reauditDraft = vi.fn(() => pendingReaudit)
    const { rerender } = render(<Harness />)
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ })) // reveal #1 (affordance)
    expect(revealSpy).toHaveBeenCalledTimes(1)
    fireEvent.click(within(screen.getByTestId('audit-host') as HTMLElement)
      .getByRole('button', { name: /重新审核/ }))
    await waitFor(() =>
      expect(window.muses!.pipeline.reauditDraft).toHaveBeenCalledTimes(1))
    // Unmount Workshop while IPC is still pending; providers survive
    rerender(<Harness showWorkshop={false} />)
    expect(auditProbe.tab).toBeNull() // Task 3 cleanup ran
    // Late IPC resolve — must NOT add a second reveal
    await act(async () => { resolveReaudit?.(); await pendingReaudit })
    await flushEffects()
    expect(revealSpy).toHaveBeenCalledTimes(1) // only the affordance, no completion open
    expect(auditProbe.tab).toBeNull()
  })
})

describe('ArchitectWorkshop D3 audit preview island', () => {
  it('case 1: hover opens island immediately as a body child outside .aw-workshop', async () => {
    installMusesMocks(makeDraft())
    const { container } = renderWorkshop()
    await screen.findByText('V2 story active')
    const trigger = screen.getByRole('button', { name: /查看评审/ })
    fireEvent.pointerEnter(trigger)
    const island = document.getElementById('aw-audit-preview')
    expect(island).toBeTruthy()
    expect(island!.parentElement).toBe(document.body)
    expect(container.querySelector('.aw-workshop')!.contains(island)).toBe(false)
    expect(island).toHaveClass('aw-audit-island')
  })

  it('case 2: 180ms close grace; re-enter cancels scheduled close', async () => {
    installMusesMocks(makeDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    vi.useFakeTimers()
    try {
      const trigger = screen.getByRole('button', { name: /查看评审/ })
      fireEvent.pointerEnter(trigger)
      expect(document.getElementById('aw-audit-preview')).toBeTruthy()
      fireEvent.pointerLeave(trigger)
      act(() => { vi.advanceTimersByTime(179) })
      expect(document.getElementById('aw-audit-preview')).toBeTruthy()
      const island = document.getElementById('aw-audit-preview')!
      fireEvent.pointerEnter(island)
      act(() => { vi.advanceTimersByTime(200) })
      expect(document.getElementById('aw-audit-preview')).toBeTruthy()
      fireEvent.pointerLeave(island)
      act(() => { vi.advanceTimersByTime(180) })
      expect(document.getElementById('aw-audit-preview')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('case 3: focus transfer into island keeps open; leave both schedules close', async () => {
    installMusesMocks(makeDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    vi.useFakeTimers()
    try {
      const trigger = screen.getByRole('button', { name: /查看评审/ })
      fireEvent.focus(trigger)
      expect(document.getElementById('aw-audit-preview')).toBeTruthy()
      const island = document.getElementById('aw-audit-preview')!
      const pin = within(island).getByRole('button', { name: /固定到侧栏/ })
      // Transfer focus into the island: relatedTarget keeps trigger blur from
      // scheduling a close; island focus/pointer keep-open cancels any timer.
      fireEvent.blur(trigger, { relatedTarget: pin })
      fireEvent.focus(pin)
      fireEvent.pointerEnter(island)
      act(() => { vi.advanceTimersByTime(200) })
      expect(document.getElementById('aw-audit-preview')).toBeTruthy()
      fireEvent.pointerLeave(island)
      fireEvent.blur(island, { relatedTarget: document.body })
      act(() => { vi.advanceTimersByTime(180) })
      expect(document.getElementById('aw-audit-preview')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('case 4: Escape closes island only and refocuses 查看评审', async () => {
    installMusesMocks(makeDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    const trigger = screen.getByRole('button', { name: /查看评审/ })
    fireEvent.pointerEnter(trigger)
    expect(document.getElementById('aw-audit-preview')).toBeTruthy()
    expect(auditProbe.tab).toBeNull()
    fireEvent.keyDown(document.getElementById('aw-audit-preview')!, { key: 'Escape' })
    await waitFor(() => expect(document.getElementById('aw-audit-preview')).toBeNull())
    expect(auditProbe.tab).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(document.getElementById('aw-audit-preview')).toBeNull()
  })

  it('case 5: external draft-viewer scroll closes island without geometry follow', async () => {
    installMusesMocks(makeDraft())
    const { container } = renderWorkshop()
    await screen.findByText('V2 story active')
    const trigger = screen.getByRole('button', { name: /查看评审/ })
    fireEvent.pointerEnter(trigger)
    const island = document.getElementById('aw-audit-preview')!
    const left = island.style.left
    const top = island.style.top
    const scroller = container.querySelector('.aw-draft-viewer-scroll')!
    fireEvent.scroll(scroller)
    expect(document.getElementById('aw-audit-preview')).toBeNull()
    // Geometry was frozen while open (snapshot before close).
    expect(left).not.toBe('')
    expect(top).not.toBe('')
  })

  it('case 5: wheel/scroll inside island body keeps open; cancelable wheel not prevented and does not reach canvas', async () => {
    installMusesMocks(makeDraft())
    // React-tree probe: portal events bubble through the React ancestor of the
    // portal source (Harness canvas wrapper), not merely the DOM body path.
    // If island stopPropagation is removed, this onWheel fires.
    const reactCanvasWheelProbe = vi.fn()
    const { container } = renderWorkshop({ onCanvasWheel: reactCanvasWheelProbe })
    await screen.findByText('V2 story active')
    fireEvent.pointerEnter(screen.getByRole('button', { name: /查看评审/ }))
    const island = document.getElementById('aw-audit-preview')!
    const body = island.querySelector('.aw-audit-body') as HTMLElement
    expect(body).toBeTruthy()
    expect(screen.getByTestId('canvas-wheel-probe')).toBeTruthy()

    // Dispatch via Testing Library so React synthetic bubbling is exercised
    // through the portal → canvas-wheel-probe React ancestor.
    const wheelEvent = createEvent.wheel(body, { deltaY: 40, bubbles: true, cancelable: true })
    fireEvent(body, wheelEvent)
    expect(wheelEvent.defaultPrevented).toBe(false)
    expect(reactCanvasWheelProbe).not.toHaveBeenCalled()
    expect(document.getElementById('aw-audit-preview')).toBeTruthy()

    // Scroll inside the island body must not close (document capture ignores
    // targets contained by the island).
    fireEvent.scroll(body)
    expect(document.getElementById('aw-audit-preview')).toBeTruthy()

    // Existing external close path still holds.
    fireEvent.scroll(container.querySelector('.aw-draft-viewer-scroll')!)
    expect(document.getElementById('aw-audit-preview')).toBeNull()
  })

  it('case 5b: preview compact issue onSelect; workshop scroll closes island', async () => {
    installMusesMocks(makeDraftWithPendingHookMarker())
    const { container } = renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.pointerEnter(screen.getByRole('button', { name: /查看评审/ }))
    const island = document.getElementById('aw-audit-preview')!
    await userEvent.click(await within(island).findByRole('button', { name: /核心冲突/ }))
    await userEvent.click(await within(island).findByRole('button', { name: /T3 跨区伏笔定位/ }))
    // Prove onSelect → SCROLL_TO_ISSUE reached the Workshop (section tab flips).
    // Without preview onSelect this wait fails — not a false-green on manual scroll alone.
    const progress = screen.getByRole('tablist', { name: /节导航|正文五节/ })
    await waitFor(() => {
      expect(within(progress).getByRole('tab', { name: /初始伏笔/ }))
        .toHaveAttribute('aria-current', 'step')
    })
    // Intentional workshop scroll after navigation closes the island.
    fireEvent.scroll(container.querySelector('.aw-draft-viewer-scroll')!)
    expect(document.getElementById('aw-audit-preview')).toBeNull()
  })

  it('case 6: pin promotes once; single panel rehosts into transcript host', async () => {
    installMusesMocks(makeDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.pointerEnter(screen.getByRole('button', { name: /查看评审/ }))
    expect(document.querySelectorAll('.aw-audit-panel')).toHaveLength(1)
    fireEvent.click(within(document.getElementById('aw-audit-preview')!).getByRole('button', { name: /固定到侧栏/ }))
    await waitFor(() => expect(document.getElementById('aw-audit-preview')).toBeNull())
    expect(revealSpy).toHaveBeenCalledTimes(1)
    expect(auditProbe.tab).toEqual({ title: '架构评审' })
    expect(auditProbe.active).toBe(true)
    expect(document.querySelectorAll('.aw-audit-panel')).toHaveLength(1)
    expect(screen.getByTestId('audit-host').querySelector('.aw-audit-panel')).not.toBeNull()
  })

  it('case 7: preview hides mutable shells; full tab restores working-diff + batch bar', async () => {
    // Brief: fixture with workingDiffStats + checked issue so batch bar is real.
    // Preview must hide them even when state would render them under full.
    installMusesMocks(makeDraftWithPendingHookMarker())
    if (!('ResizeObserver' in globalThis)) {
      ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      }
    }
    const { container } = renderWorkshop()
    await screen.findByText('V2 story active')

    // Enter working edit on storyFrame and produce a non-empty field diff.
    await userEvent.click(screen.getByRole('button', { name: /编辑 storyFrame/ }))
    await waitFor(() => {
      expect(container.querySelector('.aw-cm-host[data-editable="true"] .cm-content')).toBeTruthy()
    })
    const cmContent = container.querySelector('.cm-content') as HTMLElement
    const view = EditorView.findFromDOM(cmContent)
    if (!view) throw new Error('Expected CodeMirror EditorView for storyFrame edit')
    const delta = '【working-diff fixture】额外编辑进度用文本'.repeat(3)
    act(() => {
      view.dispatch({
        changes: { from: view.state.doc.length, insert: delta },
      })
    })

    // Full tab first: construct a checked issue so batch bar is non-null under full.
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = await screen.findByTestId('audit-host')
    await waitFor(() => expect(host.querySelector('.aw-working-diff')).not.toBeNull())
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    const check = await within(host).findByRole('checkbox')
    await userEvent.click(check)
    await waitFor(() => {
      expect(host.querySelector('.aw-marker-batch-bar')).not.toBeNull()
      expect(host.querySelector('.aw-marker-batch-bar')).toHaveTextContent(/已选 1 条/)
    })

    // Deactivate tab surface so hover can open the preview (active suppresses open).
    act(() => { auditProbe.deactivate() })
    fireEvent.pointerEnter(screen.getByRole('button', { name: /查看评审/ }))
    const island = document.getElementById('aw-audit-preview')!
    // Preview gate hides shells that are live under full presentation.
    expect(island.querySelector('.aw-working-diff')).toBeNull()
    expect(island.querySelector('.aw-marker-section')).toBeNull()
    expect(island.querySelector('.aw-marker-batch-bar')).toBeNull()
    await userEvent.click(await within(island).findByRole('button', { name: /核心冲突/ }))
    expect(island.querySelector('.aw-marker-check')).toBeNull()
    fireEvent.click(within(island).getByRole('button', { name: /固定到侧栏/ }))
    await waitFor(() => expect(document.getElementById('aw-audit-preview')).toBeNull())
    const hostAfter = screen.getByTestId('audit-host')
    await waitFor(() => {
      expect(hostAfter.querySelector('.aw-working-diff')).not.toBeNull()
      expect(hostAfter.querySelector('.aw-marker-batch-bar')).not.toBeNull()
    })
    expect(hostAfter.querySelector('.aw-marker-batch-bar')).toHaveTextContent(/已选 1 条/)
    expect(hostAfter.querySelector('.aw-marker-section')).not.toBeNull()
  })

  it('keeps compact navigation available while native batch revision is fail-closed', async () => {
    installMusesMocks(makeDraftWithPendingHookMarker())
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = await screen.findByTestId('audit-host')
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    await userEvent.click(await within(host).findByRole('checkbox'))
    expect(within(host).getByRole('button', { name: /批量修改适配中/ })).toBeDisabled()
    expect(window.muses!.pipeline.startBookBibleBatchRevision).not.toHaveBeenCalled()
    const fullIssue = within(host).getByRole('button', { name: /T3 跨区伏笔定位/ })
    expect(fullIssue).not.toBeDisabled()

    act(() => { auditProbe.deactivate() })
    fireEvent.pointerEnter(screen.getByRole('button', { name: /查看评审/ }))
    const island = document.getElementById('aw-audit-preview')!
    await userEvent.click(await within(island).findByRole('button', { name: /核心冲突/ }))
    const previewIssue = within(island).getByRole('button', { name: /T3 跨区伏笔定位/ })
    expect(previewIssue).not.toBeDisabled()
    await userEvent.click(previewIssue)
    const progress = screen.getByRole('tablist', { name: /节导航|正文五节/ })
    await waitFor(() => {
      expect(within(progress).getByRole('tab', { name: /初始伏笔/ }))
        .toHaveAttribute('aria-current', 'step')
    })
  })

  it('case 8: hover while audit tab is ACTIVE does not open island', async () => {
    installMusesMocks(makeDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    expect(auditProbe.active).toBe(true)
    expect(document.getElementById('aw-audit-preview')).toBeNull()
    fireEvent.pointerEnter(screen.getByRole('button', { name: /查看评审/ }))
    expect(document.getElementById('aw-audit-preview')).toBeNull()
  })

  it('case 9: direct click promotes immediately; openTab once', async () => {
    installMusesMocks(makeDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    expect(document.getElementById('aw-audit-preview')).toBeNull()
    expect(revealSpy).toHaveBeenCalledTimes(1)
    expect(auditProbe.active).toBe(true)
    expect(screen.getByTestId('audit-host').querySelector('.aw-audit-panel')).not.toBeNull()
  })

  it('case 9b: 查看评审 toggles the active transcript audit host closed', async () => {
    installMusesMocks(makeDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    const trigger = screen.getByRole('button', { name: /查看评审/ })

    expect(trigger).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-pressed', 'true')
    expect(auditProbe.active).toBe(true)
    expect(screen.getByTestId('audit-host').querySelector('.aw-audit-panel')).not.toBeNull()

    fireEvent.click(trigger)
    await waitFor(() => expect(auditProbe.tab).toBeNull())
    expect(auditProbe.active).toBe(false)
    expect(trigger).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByTestId('audit-host')).toBeNull()
    expect(revealSpy).toHaveBeenCalledTimes(1)
  })

  it('case 10: trigger ARIA mirrors preview open/close', async () => {
    installMusesMocks(makeDraft())
    renderWorkshop()
    await screen.findByText('V2 story active')
    const trigger = screen.getByRole('button', { name: /查看评审/ })
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).not.toHaveAttribute('aria-controls')
    fireEvent.pointerEnter(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(trigger).toHaveAttribute('aria-controls', 'aw-audit-preview')
    fireEvent.keyDown(document.getElementById('aw-audit-preview')!, { key: 'Escape' })
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
    expect(trigger).not.toHaveAttribute('aria-controls')
  })

  it('case 11: activating audit tab while preview open rehosts full panel', async () => {
    installMusesMocks(makeDraftWithPendingHookMarker())
    renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.pointerEnter(screen.getByRole('button', { name: /查看评审/ }))
    expect(document.getElementById('aw-audit-preview')).toBeTruthy()
    // Auto-open equivalent: create-or-activate the audit tab while preview is open.
    act(() => { auditProbe.openTab('架构评审') })
    await waitFor(() => expect(document.getElementById('aw-audit-preview')).toBeNull())
    expect(document.querySelectorAll('.aw-audit-panel')).toHaveLength(1)
    const host = screen.getByTestId('audit-host')
    expect(host.querySelector('.aw-audit-panel')).not.toBeNull()
    expect(host.querySelector('.aw-marker-section')).not.toBeNull()
  })
})

describe('ArchitectWorkshop accept → format repair entry', () => {
  const unsubscribe = () => {}
  const STORY = 'V2 story active for format repair'
  const BROKEN_VOLUME = `无法归属的序言\n${NAV_VOLUME_RAW}`
  const BROKEN_HOOKS = '| not a real hook table'

  function makeAcceptFormatDraft(mode: 'volume' | 'hooks'): BookBibleDraftWithDiff {
    const content: BookBibleDraftEditableContentV1 = {
      storyFrame: STORY,
      volumeMap: mode === 'volume' ? BROKEN_VOLUME : NAV_VOLUME_RAW,
      roles: 'Roles',
      bookRules: 'Rules',
      pendingHooks: mode === 'hooks' ? BROKEN_HOOKS : NAV_HOOKS_RAW,
    }
    const storyIssue: MarkerIssue = {
      id: 'story-accept-fmt',
      dimension: '世界一致性',
      severity: 'warn',
      section: 'storyFrame',
      evidence: 'format',
      description: 'story needs punch',
      suggestion: 'rewrite',
      anchor: {
        matchQuality: 'exact',
        charStart: STORY.indexOf('format'),
        charEnd: STORY.indexOf('format') + 'format'.length,
      },
    }
    return {
      index: 1,
      status: 'audited',
      createdAt: '2026-06-15T00:00:00.000Z',
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: '初稿',
        content,
        createdAt: '2026-06-15T00:00:00.000Z',
        source: 'architect',
        auditReport: makeAudit(85),
        markerResult: {
          issues: [storyIssue],
          runId: 'accept-fmt-run',
          generatedAt: '2026-06-15T00:00:00.000Z',
          model: 'gpt-5.5',
          provider: 'test',
          promptRef: 'prompt',
          markerStatus: 'complete',
        },
      }],
      architectOutput: content,
      auditReport: makeAudit(85),
      revisionStates: {
        1: { markerIssueStates: { 'story-accept-fmt': 'open' } },
      },
    }
  }

  function matchingFormatReport(
    content: BookBibleDraftEditableContentV1,
    blocked: 'volume' | 'hooks',
  ) {
    const hooksHash = stableContentHash(content.pendingHooks)
    const volumeHash = stableContentHash(content.volumeMap)
    return {
      status: 'needs_input' as const,
      pendingHooks: {
        section: 'pending_hooks' as const,
        status: (blocked === 'hooks' ? 'needs_input' : 'valid') as 'needs_input' | 'valid',
        ...(blocked === 'hooks'
          ? { originalSource: content.pendingHooks }
          : { document: [], canonical: content.pendingHooks }),
        diagnostics: blocked === 'hooks'
          ? [{ code: 'hooks.table', message: '表头无法识别' }]
          : [],
        sourceMap: { contentHash: hooksHash, entries: [] },
        operations: [],
        beforeHash: hooksHash,
        afterHash: hooksHash,
      },
      volumeMap: {
        section: 'volume_map' as const,
        status: (blocked === 'volume' ? 'needs_input' : 'valid') as 'needs_input' | 'valid',
        ...(blocked === 'volume'
          ? { originalSource: content.volumeMap }
          : {
              document: { volumes: [], pacingPrinciples: [] },
              canonical: content.volumeMap,
            }),
        diagnostics: blocked === 'volume'
          ? [{ code: 'volume.preamble', message: '无法归属的序言' }]
          : [],
        sourceMap: { contentHash: volumeHash, entries: [] },
        operations: [],
        beforeHash: volumeHash,
        afterHash: volumeHash,
      },
    }
  }

  async function driveStoryAcceptFormatFailure(
    draft: BookBibleDraftWithDiff,
    blocked: 'volume' | 'hooks',
  ): Promise<HTMLElement> {
    let onRevisionOp: ((payload: {
      sessionId: string
      opIndex: number
      operation: unknown
      changes: unknown
    }) => void) | null = null
    let onRevisionDone: ((payload: {
      sessionId: string
      status: string
    }) => void) | null = null

    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    const events = window.muses!.events
    vi.mocked(pipeline.stopBookBibleRevisionStream).mockResolvedValue(undefined as never)
    vi.mocked(events.onBookBibleRevisionOperation).mockImplementation((cb) => {
      onRevisionOp = cb as typeof onRevisionOp
      return unsubscribe
    })
    vi.mocked(events.onBookBibleRevisionDone).mockImplementation((cb) => {
      onRevisionDone = cb as typeof onRevisionDone
      return unsubscribe
    })
    vi.mocked(pipeline.startBookBibleRevisionStream).mockResolvedValue({
      sessionId: 'sess-accept-fmt',
      baselineRevision: 'baseline-accept-fmt',
      issueId: 'story-accept-fmt',
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })
    vi.mocked(pipeline.acceptBookBibleRevision).mockResolvedValue({
      ok: false,
      code: 'format_needs_input',
      message: 'BookBible format needs_input',
      formatReport: matchingFormatReport(
        requireV1EditableContent(draft.architectOutput),
        blocked,
      ) as never,
    })

    const { container } = renderWorkshop()
    await screen.findByText(STORY)

    await userEvent.click(await screen.findByRole('button', { name: 'AI 改' }))
    await waitFor(() => expect(onRevisionOp).not.toBeNull())

    act(() => {
      onRevisionOp!({
        sessionId: 'sess-accept-fmt',
        opIndex: 0,
        operation: {
          beforeRevision: 'a',
          afterRevision: 'b',
          operation: {
            opId: 'op-1',
            toolCallId: 'call-1',
            attemptId: 'attempt-1',
            baselineRevision: 'baseline-accept-fmt',
            issueIds: ['story-accept-fmt'],
            summary: 'revise',
            tool: 'replace_range',
            range: { charStart: 0, charEnd: 2 },
            oldText: 'V2',
            newText: 'V9',
          },
          range: {
            baselineRevision: 'baseline-accept-fmt',
            charStart: 0,
            charEnd: 2,
            lineStart: 1,
            lineEnd: 1,
          },
          stats: { added: 2, removed: 2 },
        },
        changes: [{ id: 'change-1', from: 0, to: 2, oldText: 'V2', newText: 'V9' }],
      })
      onRevisionDone!({
        sessionId: 'sess-accept-fmt',
        status: 'reviewing',
      })
    })

    const toolbar = await waitFor(() => {
      const el = container.querySelector('.rx-toolbar')
      if (!el) throw new Error('rewrite toolbar missing')
      return el as HTMLElement
    })
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: '接受修改' }))
    })
    await waitFor(() => {
      expect(pipeline.acceptBookBibleRevision).toHaveBeenCalledTimes(1)
    })
    return container
  }

  it('volumeMap failure selects 卷纲, opens structured edit, exposes 补全并审核', async () => {
    const draft = makeAcceptFormatDraft('volume')
    const container = await driveStoryAcceptFormatFailure(draft, 'volume')

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: '卷纲' })).toHaveAttribute('aria-selected', 'true')
    })
    expect(container.querySelector('.aw-volume-workshop')).not.toBeNull()
    expect(
      container.querySelector('.aw-format-banner, .aw-volume-format-error'),
    ).not.toBeNull()
    expect(container.textContent).toMatch(/卷纲格式待补全|无法归属的序言/)
    expect(screen.getByRole('button', { name: '补全并审核' })).toBeInTheDocument()
    expect(container.querySelector('.rx-toolbar .rx-error')).toHaveTextContent('卷纲格式待补全')
  })

  it('pendingHooks-only failure routes to 初始伏笔', async () => {
    const draft = makeAcceptFormatDraft('hooks')
    const container = await driveStoryAcceptFormatFailure(draft, 'hooks')

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: '初始伏笔' })).toHaveAttribute('aria-selected', 'true')
    })
    expect(screen.getByRole('button', { name: '补全并审核' })).toBeInTheDocument()
    expect(container.querySelector('.rx-toolbar .rx-error')).toHaveTextContent('伏笔格式待补全')
  })

  it('floors complete-and-audit saveSeq on the latest working sidecar', async () => {
    const draft = makeAcceptFormatDraft('volume')
    draft.committedSeq = 7
    draft.status = 'pending'
    draft.revisions![0] = {
      ...draft.revisions![0]!,
      formatReport: matchingFormatReport(
        requireV1EditableContent(draft.architectOutput),
        'volume',
      ) as never,
    }
    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    vi.mocked(pipeline.readWorkingSidecar).mockResolvedValue({
      baseRevision: 1,
      content: draft.architectOutput,
      dirtyFields: [],
      updatedAt: '2026-06-15T00:02:00.000Z',
      clientSessionId: 'server-accept-session',
      saveSeq: 900,
    })
    vi.mocked(pipeline.saveManualBookBibleEdit).mockResolvedValue({
      draftIndex: 1,
      revision: 2,
    })

    renderWorkshop()
    await screen.findByText(STORY)
    await userEvent.click(await screen.findByRole('button', { name: '补全并审核' }))

    await waitFor(() => {
      expect(pipeline.saveManualBookBibleEdit).toHaveBeenCalledWith(
        expect.objectContaining({
          draftIndex: 1,
          baseRevision: 1,
          saveSeq: 901,
        }),
      )
    })
  })

  it('self volumeMap proposed!=live seeds originalSource into editDraft and keeps repair surface', async () => {
    const liveVolume = NAV_VOLUME_RAW
    const proposedVolume = BROKEN_VOLUME
    const proposedHash = stableContentHash(proposedVolume)
    const hooksHash = stableContentHash(NAV_HOOKS_RAW)
    const story = 'V2 story stays put'
    const volumeIssue: MarkerIssue = {
      id: 'vol-self-fmt',
      dimension: '长线承载力',
      severity: 'warn',
      section: 'volumeMap',
      evidence: volumeNavigationNeedle,
      description: 'objective soft',
      suggestion: 'harden',
      anchor: {
        matchQuality: 'exact',
        charStart: 0,
        charEnd: volumeNavigationNeedle.length,
      },
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V002',
        field: 'objective',
      },
      semanticSourceHash: stableContentHash(liveVolume),
    } as MarkerIssue
    const content: BookBibleDraftEditableContent = {
      storyFrame: story,
      volumeMap: liveVolume,
      roles: 'Roles',
      bookRules: 'Rules',
      pendingHooks: NAV_HOOKS_RAW,
    }
    const draft: BookBibleDraftWithDiff = {
      index: 1,
      status: 'audited',
      createdAt: '2026-06-15T00:00:00.000Z',
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: '初稿',
        content,
        createdAt: '2026-06-15T00:00:00.000Z',
        source: 'architect',
        auditReport: makeAudit(85),
        markerResult: {
          issues: [volumeIssue],
          runId: 'vol-self-fmt-run',
          generatedAt: '2026-06-15T00:00:00.000Z',
          model: 'gpt-5.5',
          provider: 'test',
          promptRef: 'prompt',
          markerStatus: 'complete',
        },
      }],
      architectOutput: content,
      auditReport: makeAudit(85),
      revisionStates: {
        1: { markerIssueStates: { 'vol-self-fmt': 'open' } },
      },
    }

    let onRevisionOp: ((payload: {
      sessionId: string
      opIndex: number
      operation: unknown
      changes: unknown
    }) => void) | null = null
    let onRevisionDone: ((payload: { sessionId: string; status: string }) => void) | null = null

    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    const events = window.muses!.events
    vi.mocked(pipeline.stopBookBibleRevisionStream).mockResolvedValue(undefined as never)
    vi.mocked(events.onBookBibleRevisionOperation).mockImplementation((cb) => {
      onRevisionOp = cb as typeof onRevisionOp
      return unsubscribe
    })
    vi.mocked(events.onBookBibleRevisionDone).mockImplementation((cb) => {
      onRevisionDone = cb as typeof onRevisionDone
      return unsubscribe
    })
    vi.mocked(pipeline.startBookBibleRevisionStream).mockResolvedValue({
      sessionId: 'sess-vol-self',
      baselineRevision: 'baseline-vol-self',
      issueId: 'vol-self-fmt',
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })
    vi.mocked(pipeline.acceptBookBibleRevision).mockResolvedValue({
      ok: false,
      code: 'format_needs_input',
      message: 'BookBible format needs_input',
      formatReport: {
        status: 'needs_input',
        pendingHooks: {
          section: 'pending_hooks',
          status: 'valid',
          document: [],
          canonical: NAV_HOOKS_RAW,
          diagnostics: [],
          sourceMap: { contentHash: hooksHash, entries: [] },
          operations: [],
          beforeHash: hooksHash,
          afterHash: hooksHash,
        },
        volumeMap: {
          section: 'volume_map',
          status: 'needs_input',
          originalSource: proposedVolume,
          diagnostics: [{ code: 'volume.preamble', message: '无法归属的序言' }],
          sourceMap: { contentHash: proposedHash, entries: [] },
          operations: [],
          beforeHash: proposedHash,
          afterHash: proposedHash,
        },
      } as never,
    })

    const { container } = renderWorkshop()
    await screen.findByText(story)
    await userEvent.click(screen.getByRole('tab', { name: /卷纲/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'AI 改' }))
    await waitFor(() => expect(onRevisionOp).not.toBeNull())

    act(() => {
      onRevisionOp!({
        sessionId: 'sess-vol-self',
        opIndex: 0,
        operation: {
          beforeRevision: 'a',
          afterRevision: 'b',
          operation: {
            opId: 'op-1',
            toolCallId: 'call-1',
            attemptId: 'attempt-1',
            baselineRevision: 'baseline-vol-self',
            issueIds: ['vol-self-fmt'],
            summary: 'revise',
            tool: 'replace_range',
            range: { charStart: 0, charEnd: 2 },
            oldText: '起',
            newText: '新',
          },
          range: {
            baselineRevision: 'baseline-vol-self',
            charStart: 0,
            charEnd: 2,
            lineStart: 1,
            lineEnd: 1,
          },
          stats: { added: 1, removed: 1 },
        },
        changes: [{ id: 'change-1', from: 0, to: 1, oldText: '起', newText: '新' }],
      })
      onRevisionDone!({ sessionId: 'sess-vol-self', status: 'reviewing' })
    })

    const toolbar = await waitFor(() => {
      const el = container.querySelector('.rx-toolbar')
      if (!el) throw new Error('rewrite toolbar missing')
      return el as HTMLElement
    })
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: '接受修改' }))
    })
    await waitFor(() => {
      expect(pipeline.acceptBookBibleRevision).toHaveBeenCalledTimes(1)
    })

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /卷纲/ })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByRole('button', { name: '补全并审核' })).toBeInTheDocument()
    })
    // Proposed raw must be seeded so incomplete/source chrome survives hash match.
    expect(container.textContent).toContain('无法归属的序言')
    expect(
      container.querySelector('.aw-format-banner, .aw-volume-format-error, .aw-format-source-ref'),
    ).not.toBeNull()
  })

  it('self pendingHooks proposed!=live seeds originalSource and routes to 初始伏笔', async () => {
    const liveHooks = NAV_HOOKS_RAW
    const proposedHooks = BROKEN_HOOKS
    const proposedHash = stableContentHash(proposedHooks)
    const volumeHash = stableContentHash(NAV_VOLUME_RAW)
    const story = 'V2 hooks self format'
    const hookIssue: MarkerIssue = {
      id: 'hook-self-fmt',
      dimension: '核心冲突',
      severity: 'warn',
      section: 'pendingHooks',
      evidence: 'T3 跨区伏笔定位锚点',
      description: 'hook soft',
      suggestion: 'harden',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 5 },
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'pending_hooks',
        recordId: 'H001',
        field: 'description',
      },
      semanticSourceHash: stableContentHash(liveHooks),
    } as MarkerIssue
    const content: BookBibleDraftEditableContent = {
      storyFrame: story,
      volumeMap: NAV_VOLUME_RAW,
      roles: 'Roles',
      bookRules: 'Rules',
      pendingHooks: liveHooks,
    }
    const draft: BookBibleDraftWithDiff = {
      index: 1,
      status: 'audited',
      createdAt: '2026-06-15T00:00:00.000Z',
      activeRevision: 1,
      revisions: [{
        version: 1,
        label: '初稿',
        content,
        createdAt: '2026-06-15T00:00:00.000Z',
        source: 'architect',
        auditReport: makeAudit(85),
        markerResult: {
          issues: [hookIssue],
          runId: 'hook-self-fmt-run',
          generatedAt: '2026-06-15T00:00:00.000Z',
          model: 'gpt-5.5',
          provider: 'test',
          promptRef: 'prompt',
          markerStatus: 'complete',
        },
      }],
      architectOutput: content,
      auditReport: makeAudit(85),
      revisionStates: {
        1: { markerIssueStates: { 'hook-self-fmt': 'open' } },
      },
    }

    let onRevisionOp: ((payload: {
      sessionId: string
      opIndex: number
      operation: unknown
      changes: unknown
    }) => void) | null = null
    let onRevisionDone: ((payload: { sessionId: string; status: string }) => void) | null = null

    installMusesMocks(draft)
    const pipeline = window.muses!.pipeline
    const events = window.muses!.events
    vi.mocked(pipeline.stopBookBibleRevisionStream).mockResolvedValue(undefined as never)
    vi.mocked(events.onBookBibleRevisionOperation).mockImplementation((cb) => {
      onRevisionOp = cb as typeof onRevisionOp
      return unsubscribe
    })
    vi.mocked(events.onBookBibleRevisionDone).mockImplementation((cb) => {
      onRevisionDone = cb as typeof onRevisionDone
      return unsubscribe
    })
    vi.mocked(pipeline.startBookBibleRevisionStream).mockResolvedValue({
      sessionId: 'sess-hook-self',
      baselineRevision: 'baseline-hook-self',
      issueId: 'hook-self-fmt',
      status: 'running',
      candidate: '',
      changes: [],
      lastOpIndex: -1,
    })
    vi.mocked(pipeline.acceptBookBibleRevision).mockResolvedValue({
      ok: false,
      code: 'format_needs_input',
      message: 'BookBible format needs_input',
      formatReport: {
        status: 'needs_input',
        pendingHooks: {
          section: 'pending_hooks',
          status: 'needs_input',
          originalSource: proposedHooks,
          diagnostics: [{ code: 'hooks.table', message: '表头无法识别' }],
          sourceMap: { contentHash: proposedHash, entries: [] },
          operations: [],
          beforeHash: proposedHash,
          afterHash: proposedHash,
        },
        volumeMap: {
          section: 'volume_map',
          status: 'valid',
          document: { volumes: [], pacingPrinciples: [] },
          canonical: NAV_VOLUME_RAW,
          diagnostics: [],
          sourceMap: { contentHash: volumeHash, entries: [] },
          operations: [],
          beforeHash: volumeHash,
          afterHash: volumeHash,
        },
      } as never,
    })

    const { container } = renderWorkshop()
    await screen.findByText(story)
    await userEvent.click(screen.getByRole('tab', { name: /初始伏笔/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'AI 改' }))
    await waitFor(() => expect(onRevisionOp).not.toBeNull())

    act(() => {
      onRevisionOp!({
        sessionId: 'sess-hook-self',
        opIndex: 0,
        operation: {
          beforeRevision: 'a',
          afterRevision: 'b',
          operation: {
            opId: 'op-1',
            toolCallId: 'call-1',
            attemptId: 'attempt-1',
            baselineRevision: 'baseline-hook-self',
            issueIds: ['hook-self-fmt'],
            summary: 'revise',
            tool: 'replace_range',
            range: { charStart: 0, charEnd: 2 },
            oldText: 'T3',
            newText: 'T9',
          },
          range: {
            baselineRevision: 'baseline-hook-self',
            charStart: 0,
            charEnd: 2,
            lineStart: 1,
            lineEnd: 1,
          },
          stats: { added: 2, removed: 2 },
        },
        changes: [{ id: 'change-1', from: 0, to: 2, oldText: 'T3', newText: 'T9' }],
      })
      onRevisionDone!({ sessionId: 'sess-hook-self', status: 'reviewing' })
    })

    const toolbar = await waitFor(() => {
      const el = container.querySelector('.rx-toolbar')
      if (!el) throw new Error('rewrite toolbar missing')
      return el as HTMLElement
    })
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: '接受修改' }))
    })
    await waitFor(() => {
      expect(pipeline.acceptBookBibleRevision).toHaveBeenCalledTimes(1)
    })

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /初始伏笔/ })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByRole('button', { name: '补全并审核' })).toBeInTheDocument()
    })
    expect(container.textContent).toMatch(/表头无法识别|伏笔格式待补全|not a real hook/)
  })
})

describe('ArchitectWorkshop live run control mounting', () => {
  it('mounts the run control in the deck-head right slot from a post-mount stream delta', async () => {
    installMusesMocks(makeDraft())
    const idleStatus = {
      bookId: 'book-1',
      phase: 'idle',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
    }
    const runningStatus = {
      bookId: 'book-1',
      phase: 'bookbible:drafting',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
      kind: 'bookbible-retry',
      runId: 'run-live-1',
      startedAt: Date.now() - 65_000,
      lastOutputAt: Date.now() - 1_000,
    }
    window.muses!.pipeline.status = vi.fn()
      .mockResolvedValueOnce(idleStatus)
      .mockResolvedValue(runningStatus)
    const streamMock = vi.fn(() => unsubscribe)
    window.muses!.events.onPipelineStream = streamMock

    const { container } = renderWorkshop()
    await waitFor(() => {
      expect(container.querySelector('.aw-deck-head')).not.toBeNull()
    })
    // Live bug reproduction: workshop open before the run starts → no control.
    expect(container.querySelector('.aw-run-control')).toBeNull()

    const streamCb = vi.mocked(window.muses!.events.onPipelineStream)
      .mock.calls.at(-1)?.[0]
    expect(streamCb).toBeTypeOf('function')
    await act(async () => {
      streamCb?.({
        runId: 'run-live-1',
        stage: 'architecting',
        agent: 'architect',
        kind: 'text',
        delta: '设定草稿正文片段',
        seq: 1,
      })
    })

    await waitFor(() => {
      expect(container.querySelector('.aw-run-control')).not.toBeNull()
    })
    // Placement contract: the control lives in the Draft Viewer right slot,
    // not the workshop header.
    const slot = container.querySelector('.aw-deck-head .aw-viewer-state')
    expect(slot?.querySelector('.aw-run-control')).not.toBeNull()
    expect(container.querySelector('.aw-header .aw-run-control')).toBeNull()
    expect(slot?.querySelector('.aw-run-spinner')).not.toBeNull()
    expect(slot?.querySelector('.aw-run-elapsed')?.textContent).toMatch(/^\d+s$/)
    expect(slot?.querySelector('.aw-run-quiet')).not.toBeNull()
  })

  it('shows the control with start-based elapsed/ring on draft-created alone (no output delta)', async () => {
    installMusesMocks(makeDraft())
    const idleStatus = {
      bookId: 'book-1',
      phase: 'idle',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
    }
    const runningStatus = {
      bookId: 'book-1',
      phase: 'bookbible:drafting',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
      kind: 'bookbible-bootstrap',
      runId: 'run-live-2',
      startedAt: Date.now() - 30_000,
      lastOutputAt: Date.now() - 30_000,
    }
    const statusMock = vi.fn()
      .mockResolvedValueOnce(idleStatus)
      .mockResolvedValue(runningStatus)
    window.muses!.pipeline.status = statusMock
    const streamMock = vi.fn(() => unsubscribe)
    window.muses!.events.onPipelineStream = streamMock

    const { container } = renderWorkshop()
    await waitFor(() => {
      expect(container.querySelector('.aw-deck-head')).not.toBeNull()
    })
    expect(container.querySelector('.aw-run-control')).toBeNull()

    // The earliest reliable start signal: fresh cycles broadcast
    // bookbible-draft-created at run start with activeRun already registered.
    // No text/thinking delta has arrived (initial model wait).
    const createdCalls = vi.mocked(window.muses!.events.onBookBibleDraftCreated)
      .mock.calls
    expect(createdCalls.length).toBeGreaterThan(0)
    await act(async () => {
      for (const call of createdCalls) {
        call[0]?.({ bookId: 'book-1', index: 1 })
      }
    })

    await waitFor(() => {
      expect(container.querySelector('.aw-deck-head .aw-viewer-state .aw-run-control'))
        .not.toBeNull()
    })
    const slot = container.querySelector('.aw-deck-head .aw-viewer-state')!
    expect(slot.querySelector('.aw-run-elapsed')?.textContent).toMatch(/^\d+s$/)
    // Architect stage at run start → the idle countdown ring is visible.
    expect(slot.querySelector('.aw-run-quiet')).not.toBeNull()
    expect(slot.querySelector('.aw-run-quiet-num')?.textContent).toMatch(/^\d+$/)
    // Exactly one acquisition fetch beyond the mount fetch.
    expect(statusMock).toHaveBeenCalledTimes(2)
  })
})

describe('ArchitectWorkshop live-runs run control acquisition', () => {
  it('mounts the deck-head control from a live-runs upsert with zero output and no draft-created', async () => {
    installMusesMocks(makeDraft())
    const idleStatus = {
      bookId: 'book-1',
      phase: 'idle',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
    }
    const runningStatus = {
      bookId: 'book-1',
      phase: 'bookbible:drafting',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
      kind: 'bookbible-bootstrap',
      runId: 'run-live-3',
      startedAt: Date.now() - 30_000,
      lastOutputAt: Date.now() - 30_000,
    }
    const statusMock = vi.fn()
      .mockResolvedValueOnce(idleStatus)
      .mockResolvedValue(runningStatus)
    window.muses!.pipeline.status = statusMock
    const liveRunsMock = vi.fn((_cb: (payload: unknown) => void) => unsubscribe)
    ;(window.muses as { liveRuns?: unknown }).liveRuns = {
      onChanged: liveRunsMock,
    }

    const { container } = renderWorkshop()
    await waitFor(() => {
      expect(container.querySelector('.aw-deck-head')).not.toBeNull()
    })
    expect(container.querySelector('.aw-run-control')).toBeNull()

    // The universal start bridge: main upserts the live-run card immediately
    // after activeRun install — no stream delta, no draft-created.
    const liveRunsCb = liveRunsMock.mock.calls.at(-1)?.[0]
    expect(liveRunsCb).toBeTypeOf('function')
    await act(async () => {
      liveRunsCb?.({
        version: 1,
        kind: 'upsert',
        run: {
          type: 'bookbible',
          id: 'run-live-3',
          bookId: 'book-1',
          kind: 'bookbible-bootstrap',
          status: 'running',
          startedAt: Date.now() - 30_000,
        },
      })
    })

    await waitFor(() => {
      expect(
        container.querySelector('.aw-deck-head .aw-viewer-state .aw-run-control'),
      ).not.toBeNull()
    })
    const slot = container.querySelector('.aw-deck-head .aw-viewer-state')!
    expect(slot.querySelector('.aw-run-elapsed')?.textContent).toMatch(/^\d+s$/)
    expect(slot.querySelector('.aw-run-quiet')).not.toBeNull()
    expect(statusMock).toHaveBeenCalledTimes(2)
  })
})

describe('ArchitectWorkshop live-over-stalled priority', () => {
  const IDLE_STATUS = {
    bookId: 'book-1',
    phase: 'idle',
    chapter: null,
    chapterTag: null,
    hasPipeline: true,
  }

  function makeStalledGeneratingDraft(): BookBibleDraftWithDiff {
    const draft = makeDraft()
    draft.status = 'generating'
    draft.stalled = true
    draft.auditReport = null
    for (const rev of draft.revisions!) {
      delete (rev as { auditReport?: unknown }).auditReport
    }
    return draft
  }

  function installStalledDraftMocks(draft: BookBibleDraftWithDiff) {
    installMusesMocks(draft)
    window.muses!.pipeline.listBookBibleDrafts = vi.fn(async () => ({
      drafts: [{
        index: 1,
        status: 'generating' as const,
        createdAt: draft.createdAt,
        activeRevision: 1,
        revisionCount: 0,
      }],
      finalIndex: null,
      nextIndex: 2,
    }))
    window.muses!.pipeline.readBookBibleDraft = vi.fn(async () => draft)
  }

  function runningStatus(runId: string) {
    return {
      bookId: 'book-1',
      phase: 'bookbible:drafting',
      chapter: null,
      chapterTag: null,
      hasPipeline: true,
      kind: 'bookbible-bootstrap',
      runId,
      startedAt: Date.now() - 30_000,
      lastOutputAt: Date.now() - 30_000,
    }
  }

  it('live run wins over a stale stalled sidecar: the strip shows 生成中 and the header keeps only the run cluster', async () => {
    const draft = makeStalledGeneratingDraft()
    installStalledDraftMocks(draft)
    window.muses!.pipeline.status = vi.fn()
      .mockResolvedValueOnce(IDLE_STATUS)
      .mockResolvedValue(runningStatus('run-live-9'))
    const liveRunsMock = vi.fn((_cb: (payload: unknown) => void) => unsubscribe)
    ;(window.muses as { liveRuns?: unknown }).liveRuns = {
      onChanged: liveRunsMock,
    }

    const { container } = renderWorkshop()
    await waitFor(() => {
      expect(container.querySelector('.aw-deck-head')).not.toBeNull()
    })
    // Before the run registers, the stale sidecar drives recovery presentation.
    expect(container.querySelector('.aw-viewer-status-chip')).toHaveTextContent('待继续')

    const cb = liveRunsMock.mock.calls.at(-1)?.[0]
    expect(cb).toBeTypeOf('function')
    await act(async () => {
      cb?.({
        version: 1,
        kind: 'upsert',
        run: {
          type: 'bookbible',
          id: 'run-live-9',
          bookId: 'book-1',
          kind: 'bookbible-bootstrap',
          status: 'running',
          startedAt: Date.now() - 30_000,
        },
      })
    })

    await waitFor(() => {
      expect(
        container.querySelector('.aw-deck-head .aw-viewer-state .aw-run-control'),
      ).not.toBeNull()
    })
    expect(container.querySelector('.aw-viewer-status-chip')).toBeNull()

    const card = container.querySelector('.aw-draft-card.is-active')!
    expect(card.querySelector('.aw-draft-status-chip')).not.toBeNull()
    expect(card.querySelector('.aw-draft-status-chip')).toHaveTextContent('生成中')
    expect(card.querySelector('.aw-spinner')).not.toBeNull()

    // And the stalled recovery overlay must not stand next to a live run.
    expect(container.querySelector('.aw-stalled-overlay')).toBeNull()
  })

  it('keeps 待继续 recovery presentation with no live run — no timer, no live control', async () => {
    const draft = makeStalledGeneratingDraft()
    installStalledDraftMocks(draft)
    window.muses!.pipeline.status = vi.fn().mockResolvedValue(IDLE_STATUS)

    const { container } = renderWorkshop()
    await waitFor(() => {
      expect(container.querySelector('.aw-deck-head')).not.toBeNull()
    })
    expect(container.querySelector('.aw-viewer-status-chip')).toHaveTextContent('待继续')
    expect(container.querySelector('.aw-viewer-status-chip .aw-spinner')).toBeNull()
    expect(container.querySelector('.aw-run-control')).toBeNull()
    expect(
      container.querySelector('.aw-draft-card.is-active .aw-draft-status-chip'),
    ).toBeNull()
    const recovery = container.querySelector('.aw-stalled-overlay')
    expect(recovery).not.toBeNull()
    expect(recovery).toHaveTextContent('待继续')
    expect(recovery).not.toHaveTextContent('生成中断')
  })

  it('presents stalled recovery as a focus overlay: dialog semantics, 继续生成 focused, no legacy banner', async () => {
    const draft = makeStalledGeneratingDraft()
    installStalledDraftMocks(draft)
    window.muses!.pipeline.status = vi.fn().mockResolvedValue(IDLE_STATUS)

    const { container } = renderWorkshop()
    const overlay = await screen.findByRole('dialog', { name: '草稿 1 待继续' })
    expect(overlay).toHaveAttribute('aria-modal', 'true')
    expect(overlay).toHaveClass('aw-stalled-overlay')
    expect(container.querySelector('.aw-stalled-card')).toBeNull()
    expect(overlay).toHaveTextContent('待继续')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '继续生成' })).toHaveFocus()
    })
  })

  it('keeps 继续生成 / 放弃此稿 behaviors on the overlay', async () => {
    const draft = makeStalledGeneratingDraft()
    installStalledDraftMocks(draft)
    window.muses!.pipeline.status = vi.fn().mockResolvedValue(IDLE_STATUS)
    const resumeMock = vi.fn(async () => ({ draftIndex: 1 }))
    window.muses!.pipeline.resumeArchitect = resumeMock

    renderWorkshop()
    fireEvent.click(await screen.findByRole('button', { name: '继续生成' }))
    await waitFor(() => {
      expect(resumeMock).toHaveBeenCalledWith('book-1', 1)
    })

    fireEvent.click(screen.getByRole('button', { name: '放弃此稿' }))
    await waitFor(() => {
      expect(window.muses!.pipeline.discardGeneratingDraft).toHaveBeenCalledWith('book-1', 1)
    })
  })

  it('Escape on the overlay is swallowed: defaultPrevented, no leak, no discard', async () => {
    const draft = makeStalledGeneratingDraft()
    installStalledDraftMocks(draft)
    window.muses!.pipeline.status = vi.fn().mockResolvedValue(IDLE_STATUS)

    renderWorkshop()
    const overlay = await screen.findByRole('dialog', { name: '草稿 1 待继续' })
    const outerSpy = vi.fn()
    document.addEventListener('keydown', outerSpy)
    try {
      const escapeEvent = createEvent.keyDown(overlay, { key: 'Escape' })
      fireEvent(overlay, escapeEvent)
      await act(async () => {
        await Promise.resolve()
      })
      // Swallowed at capture: default prevented, nothing leaks outward, and
      // neither recovery action fires — the draft can never be lost to Escape.
      expect(escapeEvent.defaultPrevented).toBe(true)
      expect(outerSpy).not.toHaveBeenCalled()
      expect(window.muses!.pipeline.discardGeneratingDraft).not.toHaveBeenCalled()
      expect(window.muses!.pipeline.resumeArchitect).not.toHaveBeenCalled()
      expect(screen.getByRole('dialog', { name: '草稿 1 待继续' })).toBeInTheDocument()
    } finally {
      document.removeEventListener('keydown', outerSpy)
    }
  })
})

describe('ArchitectWorkshop V2 anomalous diagnostics', () => {
  const rolesAnomalyIssue: MarkerIssue = {
    id: 'roles-anomaly-1',
    dimension: '核心冲突',
    severity: 'warn',
    section: 'roles',
    evidence: '沈白与卷三行为矛盾',
    description: 'V2 不应出现的 roles 审计段',
    suggestion: '该条不可定位不可修订',
    anchor: { matchQuality: 'none' },
  }

  function makeV2DraftWithRolesAnomaly(): BookBibleDraftWithDiff {
    return makeV2DraftWithCodexMarker(rolesAnomalyIssue)
  }

  function makeV1DraftWithRolesMarker(): BookBibleDraftWithDiff {
    const draft = makeDraft()
    const markerResult: MarkerResult = {
      issues: [rolesAnomalyIssue],
      runId: 'roles-nav-run',
      generatedAt: '2026-06-15T00:02:00.000Z',
      model: 'gpt-5.5',
      provider: 'test',
      promptRef: 'test-prompt',
      markerStatus: 'complete',
    }
    return {
      ...draft,
      // Discriminator probe: the base architectOutput is V2 while the live
      // viewed revision stays V1 — first-available V1 must win, so roles
      // navigation works and no diagnostics surface.
      architectOutput: {
        schemaVersion: 2,
        story_frame: 'V2 base frame',
        volume_map: 'V2 base map',
        codex_entries: [],
        pending_hooks: '',
      },
      revisions: draft.revisions!.map((revision) => ({
        ...revision,
        markerResult,
      })),
      revisionStates: {
        2: { markerIssueStates: { [rolesAnomalyIssue.id]: 'open' } },
      },
    }
  }

  it('keeps anomalous diagnostics out of rail lists/counts, visible only in the opened rail slot, with re-audit wired', async () => {
    installMusesMocks(makeV2DraftWithRolesAnomaly())
    const { container } = renderWorkshop()
    await within(container).findByTestId('architect-codex-draft-panel')

    // Rail closed → diagnostics render nowhere.
    expect(container.querySelector('.aw-rail-diagnostics')).toBeNull()
    // And the anomalous issue never becomes a normal section count.
    const codexSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="codexEntries"]',
    )!
    expect(codexSlide.querySelector('.aw-section-issue-count')).toBeNull()

    await userEvent.click(
      within(container).getByRole('tab', { name: 'Codex 草稿' }),
    )
    const annotBtn = within(requireActiveSectionToolbar(container)).getByRole('button', {
      name: /打开批注模式|关闭批注模式|切换为/,
    })
    fireEvent.pointerEnter(annotBtn)

    const diagCard = (await within(codexSlide).findByText('异常审计段 · 不可操作'))
      .closest('.aw-rail-diagnostics') as HTMLElement
    expect(diagCard).toHaveTextContent('roles')
    expect(diagCard).toHaveTextContent('不计数、不可定位、不可修订')

    fireEvent.click(
      within(diagCard).getByRole('button', { name: '重新审计' }),
    )
    await waitFor(() => {
      expect(window.muses!.pipeline.reauditDraft).toHaveBeenCalledWith(
        'book-1',
        1,
        2,
        undefined,
      )
    })
  })

  it('fail-closes AuditPanel compact navigation for anomalous roles issues on V2', async () => {
    installMusesMocks(makeV2DraftWithRolesAnomaly())
    const { container } = renderWorkshop()
    await within(container).findByTestId('architect-codex-draft-panel')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))

    // The anomalous compact card is visibly gated: diagnostic badge, disabled.
    expect(await within(host).findByText('异常审计段 · 不可定位')).toBeInTheDocument()
    const card = within(host).getByRole('button', {
      name: /V2 不应出现的 roles 审计段/,
    })
    expect(card).toBeDisabled()
    await userEvent.click(card)

    // No jump: storyFrame stays the active slide; V2 has no roles slide at all.
    const storySlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="storyFrame"]',
    )!
    expect(storySlide).not.toHaveAttribute('inert')
    expect(container.querySelector('.aw-section-slide[data-section="roles"]')).toBeNull()
  })

  it('keeps the normal locate jump for roles issues on V1 drafts', async () => {
    installMusesMocks(makeV1DraftWithRolesMarker())
    const { container } = renderWorkshop()
    await screen.findByText('V2 story active')
    fireEvent.click(screen.getByRole('button', { name: /查看评审/ }))
    const host = screen.getByTestId('audit-host') as HTMLElement
    await userEvent.click(await within(host).findByRole('button', { name: /核心冲突/ }))
    await userEvent.click(
      await within(host).findByRole('button', { name: /V2 不应出现的 roles 审计段/ }),
    )

    const rolesSlide = container.querySelector<HTMLElement>(
      '.aw-section-slide[data-section="roles"]',
    )!
    await waitFor(() => expect(rolesSlide).not.toHaveAttribute('inert'))
    // First-available V1 wins over the V2 architectOutput: no diagnostics.
    expect(container.querySelector('.aw-rail-diagnostics')).toBeNull()
  })
})
