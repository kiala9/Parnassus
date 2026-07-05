import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { ipcMain } from 'electron'
import {
  loadOutline, saveOutline, createEmptyOutlineDocument, migrateFromLegacy,
  reconcileDeletedChapters, repairChapterWordCounts,
  createNode, updateNode, deleteNode, moveNode, reorderChildren,
  updateSynopsis, certifySynopsis, markStale,
  addPlan, updatePlanStatus, setActivePlan,
  addProposal, applyProposalItems, revertProposal, resolveProposal, acknowledgeImpact, acknowledgeImpacts,
  collectSubtreeIds, captureNodeSnapshot, restoreNodeSnapshot,
} from '@muses/writing-core'
import type { ChapterContentVersionStore, OutlineSnapshotStore, SnapshotRef } from '@muses/writing-core'
import type { OutlineDocument, DraftProposal, AgentName } from '@muses/writing-contracts'
import type {
  ChapterPreview,
  OutlinerRunInput,
  OutlinerRunResult,
  CancelOutlinerInput,
  ApplyItemsInput,
  ApplyItemsResult,
  ResolveProposalInput,
  RevertProposalInput,
  AcknowledgeImpactInput,
  AcknowledgeImpactsInput,
} from '../../shared/ipc-contract.js'
import { buildChapterPreview, resolveChapterTextSource } from './chapter-preview.js'
import type { LiveRunRegistry } from '../runs/live-run-registry.js'

const DEFAULT_PREVIEW_MAX_CHARS = 140

export interface OutlineHandlersDeps {
  getBookRoot: (bookId: string) => string
  getBookTitle: (bookId: string) => string
  getStagedOutlines: (bookId: string) => readonly import('@muses/writing-contracts').StagedOutline[]
  /**
   * Invoke a registered agent once. Ship 3 wires this to the OutlinerAgent
   * via a main-process AgentContext (runtime + route + bookId + signal).
   * `bookId` is threaded separately because OutlinerInput doesn't carry it
   * but AgentContext requires it. Returns the agent's typed output.
   */
  runAgent: (
    name: AgentName,
    bookId: string,
    input: unknown,
    signal: AbortSignal,
  ) => Promise<DraftProposal>
  getOutlineSnapshotStore?: (bookId: string) => OutlineSnapshotStore | null
  getChapterSeam?: (bookId: string) => ChapterContentVersionStore | null
  /**
   * Fix ③b: the book bible summary projected into the outliner run contexts
   * that consume it (volume-expand / single-chapter / chapter-create), so the
   * model isn't told "书籍设定摘要为空". Returns '' when no bible is loaded.
   * The renderer can't reach the bible (RuntimeState lives in main), so the
   * IPC layer fills `bookBibleSummary` here.
   */
  getBookBibleSummary?: (bookId: string) => string
  /**
   * T2 shim: optional LiveRunRegistry facade. When present, runOutliner
   * upserts an outline-planner card at start, cancelOutliner does NOT remove
   * it (two-phase: the canonical event:outliner-failed(completed) terminator
   * emitted by runOutliner's own catch is what triggers finish+remove).
   */
  liveRuns?: LiveRunRegistry
}

// Outliner modes whose context carries a bookBibleSummary the IPC layer fills.
// cold-start builds its own seed context (premise/tone/genre) and restructure
// works off the tree snapshot, so neither needs the bible projected in.
const BIBLE_CONTEXT_MODES: ReadonlySet<string> = new Set([
  'volume-expand',
  'single-chapter',
  'chapter-create',
])

/**
 * Fix ③b: compose a compact bible summary from the structured bookBible
 * sections (storyFrame / volumeMap / bookRules). Empty sections are dropped;
 * an absent or all-empty bible yields ''.
 */
export function composeBibleSummary(
  bible:
    | { storyFrame?: string; volumeMap?: string; bookRules?: string }
    | null
    | undefined,
): string {
  if (!bible) return ''
  const parts: string[] = []
  const storyFrame = bible.storyFrame?.trim()
  const volumeMap = bible.volumeMap?.trim()
  const bookRules = bible.bookRules?.trim()
  if (storyFrame) parts.push(`【故事框架】\n${storyFrame}`)
  if (volumeMap) parts.push(`【卷映射】\n${volumeMap}`)
  if (bookRules) parts.push(`【世界规则】\n${bookRules}`)
  return parts.join('\n\n')
}

export class OutlineHandlers {
  private docs = new Map<string, OutlineDocument>()
  /**
   * Ship 3 one-run-per-book guardrail. Maps runId → { bookId, abort }.
   * runOutliner refuses to spawn if a run is already in flight for the same
   * bookId; cancelOutliner aborts + releases here. try/finally in runOutliner
   * also deletes (idempotent) so a crashed/aborted run can never leak a lock.
   */
  private inFlightRuns = new Map<string, { bookId: string; abort: AbortController }>()

  constructor(private readonly deps: OutlineHandlersDeps) {}

  async load(bookId: string): Promise<OutlineDocument> {
    const bookRoot = this.deps.getBookRoot(bookId)
    let doc = await loadOutline(bookRoot)
    if (!doc) {
      const title = this.deps.getBookTitle(bookId)
      const staged = this.deps.getStagedOutlines(bookId)
      doc = await migrateFromLegacy(bookRoot, bookId, title, staged)
      await saveOutline(bookRoot, doc)
    } else {
      // Post-load repair: outlines migrated before Fix A (422eada4)
      // have completed chapters with wordCount=0. Derive from text.md.
      const result = await repairChapterWordCounts(bookRoot, doc)
      // Reverse reconciliation: chapters deleted from the book repo
      // (text.md gone) demote back to planned so the Timeline/Kanban
      // read model stops showing them as written.
      const reconciled = await reconcileDeletedChapters(bookRoot, result.repaired > 0 ? result.document : doc)
      if (result.repaired > 0 || reconciled.demoted > 0) {
        doc = reconciled.document
        await saveOutline(bookRoot, doc)
      }
    }
    this.docs.set(bookId, doc)
    return doc
  }

  private getDoc(bookId: string, expectedVersion: number): OutlineDocument {
    const doc = this.docs.get(bookId)
    if (!doc) throw new Error(`outline for '${bookId}' not loaded`)
    if (doc.version !== expectedVersion) {
      throw new Error(`version mismatch: expected ${expectedVersion}, current ${doc.version}`)
    }
    return doc
  }

  peekDocument(bookId: string): { doc: OutlineDocument; version: number } {
    const doc = this.docs.get(bookId)
    if (!doc) throw new Error(`outline for '${bookId}' not loaded`)
    return { doc, version: doc.version }
  }

  getDocumentForExternalMutation(bookId: string, expectedVersion: number): { doc: OutlineDocument; version: number } {
    const doc = this.getDoc(bookId, expectedVersion)
    return { doc, version: doc.version }
  }

  private async persist(bookId: string, doc: OutlineDocument, event: Electron.IpcMainInvokeEvent): Promise<OutlineDocument> {
    const bookRoot = this.deps.getBookRoot(bookId)
    await saveOutline(bookRoot, doc)
    this.docs.set(bookId, doc)
    event.sender.send('outline:changed', doc)
    return doc
  }

  private outlineSnapshotStore(bookId: string): OutlineSnapshotStore {
    const store = this.deps.getOutlineSnapshotStore?.(bookId)
    if (!store) throw new Error(`outline snapshots unavailable for '${bookId}'`)
    return store
  }

  private chapterSeam(bookId: string): ChapterContentVersionStore {
    const seam = this.deps.getChapterSeam?.(bookId)
    if (!seam) throw new Error(`chapter content seam unavailable for '${bookId}'`)
    return seam
  }

  private autoSnapshotChapter(bookId: string, doc: OutlineDocument, nodeId: string, label: string): void {
    const node = doc.nodes[nodeId]
    if (!node || node.type !== 'chapter') return
    const store = this.deps.getOutlineSnapshotStore?.(bookId)
    const seam = this.deps.getChapterSeam?.(bookId)
    if (!store || !seam) return
    store.snapshot(nodeId, captureNodeSnapshot(node, seam), { trigger: 'auto', label })
  }

  async createNode(event: Electron.IpcMainInvokeEvent, input: { bookId: string; parentId: string; node: any; position?: number; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = createNode(doc, input.parentId, input.node, input.position)
    return this.persist(input.bookId, updated, event)
  }

  async updateNode(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; patch: any; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = updateNode(doc, input.nodeId, input.patch)
    return this.persist(input.bookId, updated, event)
  }

  async deleteNode(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const deletedIds = collectSubtreeIds(doc, input.nodeId)
    const updated = deleteNode(doc, input.nodeId)
    const persisted = await this.persist(input.bookId, updated, event)
    const store = this.deps.getOutlineSnapshotStore?.(input.bookId)
    for (const deletedId of deletedIds) {
      store?.dropHistory(deletedId)
    }
    return persisted
  }

  async moveNode(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; newParentId: string; position?: number; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = moveNode(doc, input.nodeId, input.newParentId, input.position)
    return this.persist(input.bookId, updated, event)
  }

  async reorderChildren(event: Electron.IpcMainInvokeEvent, input: { bookId: string; parentId: string; newOrder: string[]; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = reorderChildren(doc, input.parentId, input.newOrder)
    return this.persist(input.bookId, updated, event)
  }

  async updateSynopsis(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; synopsisPatch: any; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = updateSynopsis(doc, input.nodeId, input.synopsisPatch)
    return this.persist(input.bookId, updated, event)
  }

  async certify(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; notes?: string; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = certifySynopsis(doc, input.nodeId, 'user', input.notes)
    const node = updated.nodes[input.nodeId]
    if (node?.type === 'chapter') {
      this.autoSnapshotChapter(input.bookId, updated, input.nodeId, `认证大纲 v${node.version}`)
    }
    return this.persist(input.bookId, updated, event)
  }

  async addPlan(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; plan: any; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = addPlan(doc, input.nodeId, input.plan)
    return this.persist(input.bookId, updated, event)
  }

  async setActivePlan(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; planId: string; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = setActivePlan(doc, input.nodeId, input.planId)
    return this.persist(input.bookId, updated, event)
  }

  async updatePlanStatus(event: Electron.IpcMainInvokeEvent, input: { bookId: string; planId: string; status: any; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = updatePlanStatus(doc, input.planId, input.status)
    return this.persist(input.bookId, updated, event)
  }

  async markStale(event: Electron.IpcMainInvokeEvent, input: { bookId: string; nodeId: string; expectedVersion: number }): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = markStale(doc, input.nodeId)
    return this.persist(input.bookId, updated, event)
  }

  /**
   * P8-1 Fix C — batch fetch of Kanban prose previews. Runs server-side
   * filesystem resolution per chapter (padded → unpadded → draft
   * fallback) so the renderer never constructs paths or reads files.
   * Nodes the renderer asks about that don't resolve to a real
   * chapter / readable source are omitted from the response dict —
   * the Kanban then falls back to the outline beat/summary cascade
   * for those cards.
   */
  async getChapterPreviews(input: {
    bookId: string
    nodeIds: string[]
    maxChars?: number
  }): Promise<{ previews: Record<string, ChapterPreview> }> {
    const maxChars = input.maxChars ?? DEFAULT_PREVIEW_MAX_CHARS
    if (!Array.isArray(input.nodeIds) || input.nodeIds.length === 0) {
      return { previews: {} }
    }
    let doc = this.docs.get(input.bookId)
    if (!doc) {
      // Tolerate a request that arrives before load completes (renderer
      // can race the first kanban render against the outline:load
      // round-trip on startup). Read once, fall through to empty if the
      // book has no outline at all.
      const bookRoot = this.deps.getBookRoot(input.bookId)
      const loaded = await loadOutline(bookRoot)
      if (!loaded) return { previews: {} }
      doc = loaded
    }
    const bookRoot = this.deps.getBookRoot(input.bookId)
    // Dedup so a caller that hands the same nodeId twice doesn't force
    // a redundant stat + readFile. Order is preserved for deterministic
    // iteration but doesn't matter on the wire (the response is a dict).
    const uniqueIds = Array.from(new Set(input.nodeIds))
    const entries = await Promise.all(
      uniqueIds.map(async (nodeId): Promise<[string, ChapterPreview] | null> => {
        const node = doc!.nodes[nodeId]
        if (!node || node.type !== 'chapter') return null
        const chapter = node.pipelineChapter
        if (chapter === undefined) return null
        const source = await resolveChapterTextSource(bookRoot, chapter)
        if (!source) return null
        let raw: string
        try {
          raw = await readFile(source.absPath, 'utf-8')
        } catch {
          return null
        }
        const { text, truncated } = buildChapterPreview(raw, maxChars)
        if (text.length === 0) return null
        return [nodeId, { text, source: source.source, truncated }]
      }),
    )
    const previews: Record<string, ChapterPreview> = {}
    for (const entry of entries) {
      if (entry !== null) previews[entry[0]] = entry[1]
    }
    return { previews }
  }

  getLoadedDoc(bookId: string): OutlineDocument | undefined {
    return this.docs.get(bookId)
  }

  async persistBridgeUpdate(bookId: string, doc: OutlineDocument, sender?: Electron.WebContents): Promise<void> {
    const previous = this.docs.get(bookId)
    const bookRoot = this.deps.getBookRoot(bookId)
    await saveOutline(bookRoot, doc)
    this.docs.set(bookId, doc)
    sender?.send('outline:changed', doc)
    for (const node of Object.values(doc.nodes)) {
      if (node.type !== 'chapter') continue
      if (node.contentStatus !== 'completed') continue
      if (node.pipelineChapter === undefined) continue
      const previousNode = previous?.nodes[node.id]
      if (previousNode?.type === 'chapter' && previousNode.contentStatus === 'completed') continue
      this.autoSnapshotChapter(bookId, doc, node.id, `完成第${node.pipelineChapter}章`)
    }
  }

  // ── Ship 3: outliner proposal lifecycle ─────────────────────────────────

  /**
   * Build the OutlinerAgent input from the renderer's run request + the
   * loaded outline. `context` is forwarded verbatim (the renderer assembles
   * the full mode-specific context); we attach the live outline snapshot.
   * Returned as `unknown` because the handler stays decoupled from
   * @muses/writing-agents — the runAgent dep casts to OutlinerInput at the
   * invocation boundary (main/index.ts).
   */
  private assembleOutlinerInput(input: OutlinerRunInput, doc: OutlineDocument): unknown {
    let context = input.context
    // Fix ③b: project the book bible into the modes that consume it. The
    // renderer passes bookBibleSummary='' (no bible access); we fill it from
    // the runtime bible here. Falls back to whatever the renderer sent when
    // no bible is loaded so the field is never dropped.
    if (
      BIBLE_CONTEXT_MODES.has(input.mode) &&
      typeof context === 'object' &&
      context !== null
    ) {
      const bibleSummary = this.deps.getBookBibleSummary?.(input.bookId) ?? ''
      const existing = (context as { bookBibleSummary?: unknown }).bookBibleSummary
      context = {
        ...(context as Record<string, unknown>),
        bookBibleSummary: bibleSummary || (typeof existing === 'string' ? existing : ''),
      }
    }
    return {
      mode: input.mode,
      context,
      outlineSnapshot: doc,
    }
  }

  /**
   * Async outliner run. Returns {runId} immediately; the DraftProposal lands
   * via `event:outliner-complete` (with the new proposalId) or
   * `event:outliner-failed`. try/finally guarantees the in-flight lock is
   * released and a failed event is emitted even on crash/abort/timeout.
   *
   * One-run-per-book: refuses if a run is already in flight for `bookId`.
   * `baseDocumentVersion` is stamped onto the proposal (NOT a version guard —
   * the run is async and stamps its own base at produce time, per tuna D1).
   */
  async runOutliner(
    event: Electron.IpcMainInvokeEvent,
    input: OutlinerRunInput,
  ): Promise<OutlinerRunResult> {
    for (const run of this.inFlightRuns.values()) {
      if (run.bookId === input.bookId) {
        throw new Error('Outliner already running for this book')
      }
    }
    const runId = randomUUID()
    const abort = new AbortController()
    this.inFlightRuns.set(runId, { bookId: input.bookId, abort })

    this.deps.liveRuns?.upsert({
      type: 'outline-planner',
      id: runId,
      bookId: input.bookId,
      mode: input.mode,
      status: 'running',
      startedAt: Date.now(),
    })

    // A long-running agent run can outlive the renderer. Guard every send so
    // a destroyed WebContents doesn't throw inside the async IIFE and swallow
    // the real error. The synchronous existing handlers don't need this.
    const send = (channel: string, payload: unknown): void => {
      if (!event.sender.isDestroyed()) event.sender.send(channel, payload)
    }

    void (async () => {
      try {
        const doc = this.docs.get(input.bookId)
        if (!doc) throw new Error(`outline for '${input.bookId}' not loaded`)
        const agentInput = this.assembleOutlinerInput(input, doc)
        const draftProposal = await this.deps.runAgent(
          'outliner',
          input.bookId,
          agentInput,
          abort.signal,
        )
        const beforeIds = new Set(Object.keys(doc.proposals))
        const updated = addProposal(
          doc,
          draftProposal,
          input.mode,
          input.baseDocumentVersion,
        )
        const proposalId = Object.keys(updated.proposals).find((id) => !beforeIds.has(id))
        if (!proposalId) throw new Error('addProposal did not add a proposal')
        await this.persistBridgeUpdate(input.bookId, updated, event.sender)
        send('event:outliner-complete', { runId, bookId: input.bookId, proposalId })
        this.deps.liveRuns?.finish(runId, 'done')
        this.deps.liveRuns?.remove(runId)
      } catch (err) {
        // A cancel sets abort.signal.aborted → emit the canonical 'cancelled'
        // reason so the per-book useOutlinerRun hook treats it as an expected
        // termination (no error toast). Any other failure surfaces the real
        // message. (tuna D2: bookId on both events for per-book filtering.)
        const reason = abort.signal.aborted
          ? 'cancelled'
          : err instanceof Error
            ? err.message
            : String(err)
        send('event:outliner-failed', { runId, bookId: input.bookId, reason })
        this.deps.liveRuns?.finish(
          runId,
          'failed',
          ...(reason !== 'cancelled' ? [reason] : []),
        )
        this.deps.liveRuns?.remove(runId)
      } finally {
        this.inFlightRuns.delete(runId)
      }
    })().catch((fatal) => {
      // Safety net: try/finally should make this unreachable. If the catch
      // body itself threw (e.g. a send racing window destroy), surface it so
      // it isn't a silent unhandled rejection.
      console.error('[outline:run-outliner] unhandled termination', fatal)
    })

    return { runId }
  }

  /**
   * Cancel an in-flight run. Aborts the agent call + releases the lock. The
   * `event:outliner-failed { reason: 'cancelled' }` terminator is emitted by
   * runOutliner's catch (abort.signal.aborted), not here — so there is a
   * single canonical termination path. Returns {cancelled:false} if the run
   * is unknown or belongs to a different book (no-op).
   */
  async cancelOutliner(
    _event: Electron.IpcMainInvokeEvent,
    input: CancelOutlinerInput,
  ): Promise<{ cancelled: boolean }> {
    const run = this.inFlightRuns.get(input.runId)
    if (!run || run.bookId !== input.bookId) return { cancelled: false }
    run.abort.abort()
    this.inFlightRuns.delete(input.runId)
    return { cancelled: true }
  }

  /**
   * Apply selected proposal items (topo-sorted, with cascade + transaction
   * journal). Returns per-item results, the applyId, the cascade impactSet
   * (for the impact-badge flow, tuna D3), and newVersion (the doc.version
   * after apply — revert needs this as its expectedVersion).
   */
  async applyItems(
    event: Electron.IpcMainInvokeEvent,
    input: ApplyItemsInput,
  ): Promise<ApplyItemsResult> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const result = applyProposalItems(doc, input.proposalId, input.itemIds, input.expectedVersion)
    await this.persist(input.bookId, result.document, event)
    return {
      results: result.results,
      applyId: result.applyId,
      impactSet: result.impactSet,
      newVersion: result.document.version,
    }
  }

  /** Revert an applied proposal by replaying its transaction journal. */
  async revertProposal(
    event: Electron.IpcMainInvokeEvent,
    input: RevertProposalInput,
  ): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = revertProposal(doc, input.proposalId, input.expectedVersion)
    return this.persist(input.bookId, updated, event)
  }

  /** Resolve a pending proposal as rejected|cancelled (tuna D4: accepted/
   *  reverted are set internally by apply/revert, never by the renderer). */
  async resolveProposal(
    event: Electron.IpcMainInvokeEvent,
    input: ResolveProposalInput,
  ): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = resolveProposal(doc, input.proposalId, input.resolution, input.expectedVersion)
    return this.persist(input.bookId, updated, event)
  }

  /** Mark a cascade impact as reviewed (sets reviewedAt). */
  async acknowledgeImpact(
    event: Electron.IpcMainInvokeEvent,
    input: AcknowledgeImpactInput,
  ): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = acknowledgeImpact(doc, input.impactId, input.expectedVersion)
    return this.persist(input.bookId, updated, event)
  }

  async snapshotNode(
    event: Electron.IpcMainInvokeEvent,
    input: { bookId: string; nodeId: string; expectedVersion: number },
  ): Promise<SnapshotRef> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const node = doc.nodes[input.nodeId]
    if (!node) throw new Error(`Node not found: ${input.nodeId}`)
    const record = this.outlineSnapshotStore(input.bookId).snapshot(
      input.nodeId,
      captureNodeSnapshot(node, this.chapterSeam(input.bookId)),
      { label: `手动快照 v${node.version}`, trigger: 'manual' },
    )
    event.sender.send('event:node-snapshot', { bookId: input.bookId, nodeId: input.nodeId, reason: 'snapshot' })
    return {
      id: record.id,
      nodeId: record.ownerId,
      version: record.version,
      label: record.label,
      trigger: record.trigger,
      protected: record.protected,
      takenAt: record.takenAt,
    }
  }

  async nodeHistory(input: { bookId: string; nodeId: string }): Promise<SnapshotRef[]> {
    return this.outlineSnapshotStore(input.bookId).list(input.nodeId)
  }

  async readSnapshot(input: { bookId: string; nodeId: string; snapshotVersion: number }) {
    return this.outlineSnapshotStore(input.bookId).read(input.nodeId, input.snapshotVersion)?.payload ?? null
  }

  async restoreNode(
    event: Electron.IpcMainInvokeEvent,
    input: { bookId: string; nodeId: string; snapshotVersion: number; expectedVersion: number },
  ): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const result = restoreNodeSnapshot({
      document: doc,
      nodeId: input.nodeId,
      targetVersion: input.snapshotVersion,
      expectedVersion: input.expectedVersion,
      store: this.outlineSnapshotStore(input.bookId),
      chapterSeam: this.chapterSeam(input.bookId),
    })
    if (!result.ok) {
      throw new Error(`${result.reason}: ${result.detail}`)
    }
    const persisted = await this.persist(input.bookId, result.document, event)
    event.sender.send('event:node-snapshot', { bookId: input.bookId, nodeId: input.nodeId, reason: 'restore' })
    return persisted
  }

  /** Mark multiple cascade impacts as reviewed with one document version bump. */
  async acknowledgeImpacts(
    event: Electron.IpcMainInvokeEvent,
    input: AcknowledgeImpactsInput,
  ): Promise<OutlineDocument> {
    const doc = this.getDoc(input.bookId, input.expectedVersion)
    const updated = acknowledgeImpacts(doc, input.impactIds, input.expectedVersion)
    return this.persist(input.bookId, updated, event)
  }
}

export function wireOutlineHandlers(deps: OutlineHandlersDeps): OutlineHandlers {
  const h = new OutlineHandlers(deps)
  ipcMain.handle('outline:load', (_e, input) => h.load(input.bookId))
  ipcMain.handle('outline:create-node', (e, input) => h.createNode(e, input))
  ipcMain.handle('outline:update-node', (e, input) => h.updateNode(e, input))
  ipcMain.handle('outline:delete-node', (e, input) => h.deleteNode(e, input))
  ipcMain.handle('outline:move-node', (e, input) => h.moveNode(e, input))
  ipcMain.handle('outline:reorder-children', (e, input) => h.reorderChildren(e, input))
  ipcMain.handle('outline:update-synopsis', (e, input) => h.updateSynopsis(e, input))
  ipcMain.handle('outline:certify', (e, input) => h.certify(e, input))
  ipcMain.handle('outline:add-plan', (e, input) => h.addPlan(e, input))
  ipcMain.handle('outline:set-active-plan', (e, input) => h.setActivePlan(e, input))
  ipcMain.handle('outline:update-plan-status', (e, input) => h.updatePlanStatus(e, input))
  ipcMain.handle('outline:mark-stale', (e, input) => h.markStale(e, input))
  ipcMain.handle('outline:chapter-previews', (_e, input) => h.getChapterPreviews(input))
  ipcMain.handle('outline:snapshotNode', (e, input) => h.snapshotNode(e, input))
  ipcMain.handle('outline:nodeHistory', (_e, input) => h.nodeHistory(input))
  ipcMain.handle('outline:restoreNode', (e, input) => h.restoreNode(e, input))
  ipcMain.handle('outline:readSnapshot', (_e, input) => h.readSnapshot(input))
  // ── Ship 3: outliner proposal lifecycle ─────────────────────────────────
  ipcMain.handle('outline:run-outliner', (e, input) => h.runOutliner(e, input))
  ipcMain.handle('outline:cancel-outliner', (e, input) => h.cancelOutliner(e, input))
  ipcMain.handle('outline:apply-items', (e, input) => h.applyItems(e, input))
  ipcMain.handle('outline:revert-proposal', (e, input) => h.revertProposal(e, input))
  ipcMain.handle('outline:resolve-proposal', (e, input) => h.resolveProposal(e, input))
  ipcMain.handle('outline:acknowledge-impact', (e, input) => h.acknowledgeImpact(e, input))
  ipcMain.handle('outline:acknowledge-impacts', (e, input) => h.acknowledgeImpacts(e, input))
  return h
}
