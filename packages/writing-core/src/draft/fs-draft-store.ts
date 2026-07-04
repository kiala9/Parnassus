import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  DraftCasError,
  DraftNotFoundError,
  DraftStoreError,
  draftChapterPath,
  draftRevision,
  type DraftAttempt,
  type DraftAttemptStatus,
  type DraftAttemptIndex,
  type DraftEditOperation,
  type DraftRevisionWorkspace,
  type DraftRouteRef,
  type DraftStore,
  type PinnedDraft,
} from "./draft-store.js";

export interface FsDraftStoreOptions {
  readonly rootDir: string;
  readonly now?: () => string;
  readonly nextId?: () => string;
  readonly hydrate?: boolean;
}

// Process-local only. FsDraftStore assumes one Electron main process owns writes;
// cross-process writes require an OS lock and are explicitly unsupported.
const chapterLocks = new Set<string>();

interface WorkspaceFile {
  readonly workspace: DraftRevisionWorkspace;
  readonly attempt: DraftAttempt;
  readonly editOps: readonly DraftEditOperation[];
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertSafeId(kind: string, id: string): void {
  if (id.length === 0 || id.includes("/") || id.includes("\\") || id.includes("..") || id.includes(":")) {
    throw new Error(`FsDraftStore: unsafe ${kind} "${id}"`);
  }
}

function atomicWriteFile(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(
    path.dirname(file),
    `.tmp-${path.basename(file)}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  try {
    writeFileSync(temp, content, "utf-8");
    renameSync(temp, file);
  } catch (error) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // Best-effort cleanup only; the original write error is the actionable failure.
    }
    throw error;
  }
}

function writeJson(file: string, value: unknown): void {
  atomicWriteFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

export class FsDraftStore implements DraftStore {
  private readonly rootDir: string;
  private readonly now: () => string;
  private readonly nextId: () => string;
  private counter = 1;

  constructor(options: FsDraftStoreOptions) {
    this.rootDir = path.resolve(options.rootDir);
    this.now = options.now ?? (() => new Date().toISOString());
    this.nextId = options.nextId ?? (() => `attempt-${String(this.counter++).padStart(6, "0")}`);
    if (options.hydrate !== false) {
      this.hydrate();
    }
    // The default id generator is process-local; without resuming past ids
    // already on disk, a restart restarts numbering at 1 and OVERWRITES
    // existing attempts (live bug 2026-06-10: duplicate attempt-000001 in
    // a chapter index after an Electron restart).
    this.resumeCounterPastExistingIds();
  }

  private resumeCounterPastExistingIds(): void {
    const draftsDir = path.join(this.rootDir, ".swarm", "drafts");
    if (!existsSync(draftsDir)) return;
    let max = 0;
    for (const chapterEntry of readdirSync(draftsDir, { withFileTypes: true })) {
      if (!chapterEntry.isDirectory()) continue;
      for (const sub of ["attempts", "workspaces"]) {
        const dir = path.join(draftsDir, chapterEntry.name, sub);
        if (!existsSync(dir)) continue;
        for (const name of readdirSync(dir)) {
          const match = name.match(/-(\d+)\.(?:json|md)$/);
          if (!match?.[1]) continue;
          const value = Number.parseInt(match[1], 10);
          if (Number.isInteger(value)) max = Math.max(max, value);
        }
      }
    }
    this.counter = Math.max(this.counter, max + 1);
  }

  createWriterAttempt(input: {
    readonly runId: string;
    readonly chapter: number;
    readonly title?: string;
    readonly text: string;
    readonly status?: DraftAttemptStatus;
    readonly parentAttemptId?: string;
    readonly route?: DraftRouteRef;
  }): PinnedDraft {
    return this.createRootAttempt(input, "writing", "writer");
  }

  createImportAttempt(input: {
    readonly runId: string;
    readonly chapter: number;
    readonly title?: string;
    readonly text: string;
    readonly route?: DraftRouteRef;
  }): PinnedDraft {
    return this.createRootAttempt(input, "import", "importer");
  }

  createManualEditAttempt(input: {
    readonly runId: string;
    readonly chapter: number;
    readonly parentAttemptId: string;
    readonly expectedParentRevision: string;
    readonly text: string;
  }): PinnedDraft {
    return this.withChapterLock(input.chapter, () => {
      const index = this.readIndex(input.chapter);
      const parent = this.requireAttemptFromIndex(index, input.parentAttemptId, input.chapter);
      if (
        parent.revision !== input.expectedParentRevision ||
        index.headRevision !== input.expectedParentRevision
      ) {
        throw new DraftCasError(
          `FsDraftStore: stale_head for manual edit on ${input.parentAttemptId}`,
        );
      }
      const attemptId = this.nextId();
      assertSafeId("attemptId", attemptId);
      const revision = draftRevision(input.text);
      const committedAt = this.now();
      const attempt: DraftAttempt = {
        attemptId,
        chapter: input.chapter,
        parentAttemptId: input.parentAttemptId,
        runId: input.runId,
        stage: "manual-edit",
        agent: "user",
        status: "committed",
        revision,
        parentRevision: input.expectedParentRevision,
        draftPath: "draft.md",
        contentRef: `attempts/${attemptId}.md`,
        issueIds: [],
        createdAt: committedAt,
        committedAt,
        productRefs: {},
      };
      const nextIndex: DraftAttemptIndex = {
        ...index,
        headAttemptId: attemptId,
        headRevision: revision,
        attempts: [...index.attempts, attempt],
      };
      this.writeCommittedAttempt(input.chapter, attempt, input.text, nextIndex);
      return this.pinnedFromAttempt(input.chapter, attempt, input.text);
    });
  }

  private createRootAttempt(
    input: {
      readonly runId: string;
      readonly chapter: number;
      readonly title?: string;
      readonly text: string;
      readonly status?: DraftAttemptStatus;
      readonly parentAttemptId?: string;
      readonly route?: DraftRouteRef;
    },
    stage: "writing" | "import",
    agent: "writer" | "importer",
  ): PinnedDraft {
    return this.withChapterLock(input.chapter, () => {
      const attemptId = this.nextId();
      assertSafeId("attemptId", attemptId);
      const revision = draftRevision(input.text);
      const createdAt = this.now();
      const status = input.status ?? "committed";
      const attempt: DraftAttempt = {
        attemptId,
        chapter: input.chapter,
        runId: input.runId,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.parentAttemptId !== undefined ? { parentAttemptId: input.parentAttemptId } : {}),
        stage,
        agent,
        status,
        revision,
        draftPath: "draft.md",
        contentRef: `attempts/${attemptId}.md`,
        issueIds: [],
        createdAt,
        ...(status === "committed" ? { committedAt: createdAt } : {}),
        ...(input.route !== undefined ? { route: input.route } : {}),
        productRefs: {},
      };
      const index = this.readIndexIfExists(input.chapter);
      // A non-committed (aborted partial) attempt never displaces an existing
      // head — draft.md keeps the last good draft; the partial only joins the
      // attempt history. It becomes head only when the chapter has nothing else.
      const keepHead = status !== "committed" && index !== undefined;
      const nextIndex: DraftAttemptIndex = {
        chapter: input.chapter,
        headAttemptId: keepHead ? index.headAttemptId : attemptId,
        headRevision: keepHead ? index.headRevision : revision,
        attempts: [...(index?.attempts ?? []), attempt],
      };
      if (keepHead) {
        atomicWriteFile(this.attemptTextPath(input.chapter, attemptId), input.text);
        writeJson(this.attemptJsonPath(input.chapter, attemptId), attempt);
        this.writeIndex(input.chapter, nextIndex);
      } else {
        this.writeCommittedAttempt(input.chapter, attempt, input.text, nextIndex);
      }
      return this.pinnedFromAttempt(input.chapter, attempt, input.text);
    });
  }

  pinHead(chapter: number): PinnedDraft {
    const index = this.readIndex(chapter);
    const attempt = index.attempts.find((entry) => entry.attemptId === index.headAttemptId);
    if (attempt === undefined) {
      throw new DraftNotFoundError(`FsDraftStore: no head attempt ${index.headAttemptId} for chapter ${chapter}`);
    }
    return this.pinnedFromAttempt(chapter, attempt);
  }

  tryPinHead(chapter: number): PinnedDraft | undefined {
    try {
      return this.pinHead(chapter);
    } catch (error) {
      if (error instanceof DraftNotFoundError) return undefined;
      throw error;
    }
  }

  beginRevisionAttempt(input: {
    readonly runId: string;
    readonly chapter: number;
    readonly parentAttemptId: string;
    readonly parentRevision: string;
    readonly mode: string;
    readonly issueIds: readonly string[];
    readonly route?: DraftRouteRef;
  }): DraftRevisionWorkspace {
    return this.withChapterLock(input.chapter, () => {
      const parent = this.requireAttempt(input.chapter, input.parentAttemptId);
      if (parent.revision !== input.parentRevision) {
        throw new DraftCasError(`FsDraftStore: parent revision mismatch for ${input.parentAttemptId}`);
      }
      const attemptId = this.nextId();
      const workspaceId = this.nextId();
      assertSafeId("attemptId", attemptId);
      assertSafeId("workspaceId", workspaceId);
      const text = readFileSync(path.join(this.chapterDir(input.chapter), parent.contentRef), "utf-8");
      const createdAt = this.now();
      const attempt: DraftAttempt = {
        attemptId,
        chapter: input.chapter,
        parentAttemptId: input.parentAttemptId,
        runId: input.runId,
        stage: "revising",
        agent: "reviser",
        status: "working",
        revision: input.parentRevision,
        parentRevision: input.parentRevision,
        draftPath: "draft.md",
        contentRef: `attempts/${attemptId}.md`,
        issueIds: [...input.issueIds],
        mode: input.mode,
        createdAt,
        ...(input.route !== undefined ? { route: input.route } : {}),
        productRefs: {},
      };
      const workspace: DraftRevisionWorkspace = {
        workspaceId,
        attemptId,
        chapter: input.chapter,
        parentAttemptId: input.parentAttemptId,
        parentRevision: input.parentRevision,
        text,
      };
      const index = this.readIndex(input.chapter);
      writeJson(this.attemptJsonPath(input.chapter, attemptId), attempt);
      this.writeWorkspace(input.chapter, workspaceId, { workspace, attempt, editOps: [] });
      this.writeIndex(input.chapter, {
        ...index,
        attempts: [...index.attempts, attempt],
      });
      return workspace;
    });
  }

  publishRevisionAttempt(input: {
    readonly workspaceId: string;
    readonly expectedParentRevision: string;
    readonly finalText: string;
    readonly editOps: readonly DraftEditOperation[];
  }): PinnedDraft {
    const located = this.findWorkspace(input.workspaceId);
    return this.withChapterLock(located.chapter, () => {
      const payload = this.readWorkspaceFile(located.file);
      const index = this.readIndex(located.chapter);
      const attempt = this.requireAttemptFromIndex(index, payload.workspace.attemptId, located.chapter);
      if (
        input.expectedParentRevision !== payload.workspace.parentRevision ||
        payload.workspace.parentRevision !== index.headRevision
      ) {
        const repaired = this.repairAlreadyPublishedRetry({
          chapter: located.chapter,
          payload,
          index,
          attempt,
          editOps: input.editOps,
        });
        if (repaired !== undefined) return repaired;
        const failed = this.failDraftAttempt(attempt, "stale_head");
        const nextIndex = this.replaceAttemptInIndex(index, failed, located.chapter);
        this.writeIndex(located.chapter, nextIndex);
        writeJson(this.attemptJsonPath(located.chapter, failed.attemptId), failed);
        this.writeWorkspace(located.chapter, payload.workspace.workspaceId, {
          ...payload,
          attempt: failed,
        });
        throw new DraftCasError(`FsDraftStore: stale_head for workspace ${input.workspaceId}`);
      }

      const revision = draftRevision(input.finalText);
      const committed: DraftAttempt = {
        ...attempt,
        status: "committed",
        revision,
        committedAt: this.now(),
      };
      const nextIndex = this.replaceAttemptInIndex(
        {
          ...index,
          headAttemptId: committed.attemptId,
          headRevision: revision,
        },
        committed,
        located.chapter,
      );
      this.writeCommittedAttempt(located.chapter, committed, input.finalText, nextIndex);
      this.writeWorkspace(located.chapter, payload.workspace.workspaceId, {
        workspace: payload.workspace,
        attempt: committed,
        editOps: input.editOps,
      });
      return this.pinHead(located.chapter);
    });
  }

  private repairAlreadyPublishedRetry(input: {
    readonly chapter: number;
    readonly payload: WorkspaceFile;
    readonly index: DraftAttemptIndex;
    readonly attempt: DraftAttempt;
    readonly editOps: readonly DraftEditOperation[];
  }): PinnedDraft | undefined {
    if (
      input.index.headAttemptId !== input.payload.workspace.attemptId ||
      input.index.headRevision !== input.attempt.revision ||
      input.attempt.status !== "committed" ||
      input.attempt.revision === input.payload.workspace.parentRevision
    ) {
      return undefined;
    }
    this.writeWorkspace(input.chapter, input.payload.workspace.workspaceId, {
      workspace: input.payload.workspace,
      attempt: input.attempt,
      editOps: input.editOps,
    });
    return this.pinHead(input.chapter);
  }

  failAttempt(input: { readonly workspaceId: string; readonly reason: string }): void {
    const located = this.findWorkspace(input.workspaceId);
    this.withChapterLock(located.chapter, () => {
      const payload = this.readWorkspaceFile(located.file);
      const index = this.readIndex(located.chapter);
      const attempt = this.requireAttemptFromIndex(index, payload.workspace.attemptId, located.chapter);
      const failed = this.failDraftAttempt(attempt, input.reason);
      const nextIndex = this.replaceAttemptInIndex(index, failed, located.chapter);
      this.writeIndex(located.chapter, nextIndex);
      writeJson(this.attemptJsonPath(located.chapter, failed.attemptId), failed);
      this.writeWorkspace(located.chapter, payload.workspace.workspaceId, {
        ...payload,
        attempt: failed,
      });
    });
  }

  readAttempt(chapter: number, attemptId: string): PinnedDraft {
    assertSafeId("attemptId", attemptId);
    const attempt = this.requireAttempt(chapter, attemptId);
    return this.pinnedFromAttempt(chapter, attempt);
  }

  listAttempts(chapter: number): readonly DraftAttempt[] {
    return this.readIndexIfExists(chapter)?.attempts ?? [];
  }

  resolvePrevious(chapter: number, fromAttemptId: string): DraftAttempt | undefined {
    assertSafeId("attemptId", fromAttemptId);
    const attempt = this.requireAttempt(chapter, fromAttemptId);
    if (attempt.parentAttemptId === undefined) return undefined;
    return this.requireAttempt(chapter, attempt.parentAttemptId);
  }

  removeAttempt(chapter: number, attemptId: string): void {
    assertSafeId("attemptId", attemptId);
    this.withChapterLock(chapter, () => {
      const index = this.readIndexIfExists(chapter);
      const attempt = index?.attempts.find((entry) => entry.attemptId === attemptId);
      if (!index || !attempt) {
        throw new DraftNotFoundError(`FsDraftStore: no attempt ${attemptId} for chapter ${chapter}`);
      }
      if (attempt.status === "committed") {
        throw new DraftStoreError(`FsDraftStore: refusing to remove committed attempt ${attemptId}`);
      }
      const remaining = index.attempts
        .filter((entry) => entry.attemptId !== attemptId)
        .map((entry) => {
          if (entry.parentAttemptId !== attemptId) return entry;
          // Clear the lineage reference instead of leaving it dangling.
          const { parentAttemptId: _dropped, ...rest } = entry;
          return rest;
        });
      rmSync(this.attemptTextPath(chapter, attemptId), { force: true });
      rmSync(this.attemptJsonPath(chapter, attemptId), { force: true });
      if (remaining.length === 0) {
        // Lone-partial chapter: clear the draft state entirely.
        rmSync(this.indexPath(chapter), { force: true });
        rmSync(path.join(this.chapterDir(chapter), "draft.md"), { force: true });
        return;
      }
      if (index.headAttemptId === attemptId) {
        const next = remaining[remaining.length - 1]!;
        const text = readFileSync(this.attemptTextPath(chapter, next.attemptId), "utf-8");
        atomicWriteFile(path.join(this.chapterDir(chapter), "draft.md"), text);
        this.writeIndex(chapter, {
          chapter,
          headAttemptId: next.attemptId,
          headRevision: next.revision,
          attempts: remaining,
        });
        return;
      }
      this.writeIndex(chapter, { ...index, attempts: remaining });
    });
  }

  private chapterDir(chapter: number): string {
    return path.join(this.rootDir, ".swarm", "drafts", String(chapter).padStart(4, "0"));
  }

  private attemptsDir(chapter: number): string {
    return path.join(this.chapterDir(chapter), "attempts");
  }

  private workspacesDir(chapter: number): string {
    return path.join(this.chapterDir(chapter), "workspaces");
  }

  private attemptJsonPath(chapter: number, attemptId: string): string {
    assertSafeId("attemptId", attemptId);
    return path.join(this.attemptsDir(chapter), `${attemptId}.json`);
  }

  private attemptTextPath(chapter: number, attemptId: string): string {
    assertSafeId("attemptId", attemptId);
    return path.join(this.attemptsDir(chapter), `${attemptId}.md`);
  }

  private indexPath(chapter: number): string {
    return path.join(this.attemptsDir(chapter), "index.json");
  }

  private workspacePath(chapter: number, workspaceId: string): string {
    assertSafeId("workspaceId", workspaceId);
    return path.join(this.workspacesDir(chapter), `${workspaceId}.json`);
  }

  private readIndex(chapter: number): DraftAttemptIndex {
    const index = this.readIndexIfExists(chapter);
    if (index === undefined) {
      throw new DraftNotFoundError(`FsDraftStore: no draft index for chapter ${chapter}`);
    }
    return index;
  }

  private readIndexIfExists(chapter: number): DraftAttemptIndex | undefined {
    const file = this.indexPath(chapter);
    if (!existsSync(file)) return undefined;
    return this.parseIndex(chapter, JSON.parse(readFileSync(file, "utf-8")));
  }

  private writeIndex(chapter: number, index: DraftAttemptIndex): void {
    writeJson(this.indexPath(chapter), index);
  }

  private parseIndex(chapter: number, value: unknown): DraftAttemptIndex {
    if (!isRecord(value)) {
      throw new Error(`FsDraftStore: invalid index shape for chapter ${chapter}`);
    }
    if (value.chapter !== chapter) {
      throw new Error(`FsDraftStore: index chapter mismatch for chapter ${chapter}`);
    }
    if (typeof value.headAttemptId !== "string" || value.headAttemptId.length === 0) {
      throw new Error(`FsDraftStore: index missing headAttemptId for chapter ${chapter}`);
    }
    if (typeof value.headRevision !== "string" || value.headRevision.length === 0) {
      throw new Error(`FsDraftStore: index missing headRevision for chapter ${chapter}`);
    }
    if (!Array.isArray(value.attempts)) {
      throw new Error(`FsDraftStore: index attempts must be an array for chapter ${chapter}`);
    }
    return value as unknown as DraftAttemptIndex;
  }

  private validateIndex(chapter: number, index: DraftAttemptIndex): DraftAttemptIndex {
    // Repair duplicate-id rows left behind by the pre-fix restart counter
    // collision (2026-06-10): keep the LAST occurrence (most recent write)
    // and persist the deduped index.
    const byId = new Map<string, DraftAttempt>();
    for (const attempt of index.attempts) {
      byId.set(attempt.attemptId, attempt);
    }
    let deduped = index;
    if (byId.size !== index.attempts.length) {
      deduped = { ...index, attempts: [...byId.values()] };
      this.writeIndex(chapter, deduped);
    }
    index = deduped;

    const failedOrphans: DraftAttempt[] = [];
    const attempts = index.attempts.map((attempt) => {
      this.validateAttemptShape(chapter, attempt);
      if (attempt.status === "working" && !this.workspaceExistsForAttempt(chapter, attempt.attemptId)) {
        const failed = this.failDraftAttempt(attempt, "orphaned_workspace");
        failedOrphans.push(failed);
        return failed;
      }
      return attempt;
    });
    const nextIndex: DraftAttemptIndex = failedOrphans.length > 0 ? { ...index, attempts } : index;
    const head = this.requireAttemptFromIndex(nextIndex, nextIndex.headAttemptId, chapter);
    if (head.status !== "committed" && head.status !== "aborted") {
      throw new Error(`FsDraftStore: head attempt ${head.attemptId} is not readable for chapter ${chapter}`);
    }
    if (head.revision !== nextIndex.headRevision) {
      throw new Error(`FsDraftStore: head revision mismatch for chapter ${chapter}`);
    }
    for (const attempt of nextIndex.attempts) {
      if (attempt.status === "committed" || attempt.status === "aborted") {
        this.validatePersistedContent(chapter, attempt);
      }
    }
    for (const attempt of failedOrphans) {
      writeJson(this.attemptJsonPath(chapter, attempt.attemptId), attempt);
    }
    if (failedOrphans.length > 0) {
      this.writeIndex(chapter, nextIndex);
    }
    return nextIndex;
  }

  private validateAttemptShape(chapter: number, attempt: DraftAttempt): void {
    if (attempt.chapter !== chapter) {
      throw new Error(`FsDraftStore: attempt chapter mismatch for chapter ${chapter}`);
    }
    assertSafeId("attemptId", attempt.attemptId);
    if (attempt.parentAttemptId !== undefined) assertSafeId("parentAttemptId", attempt.parentAttemptId);
    if (attempt.draftPath !== "draft.md") {
      throw new Error(`FsDraftStore: invalid draftPath for attempt ${attempt.attemptId}`);
    }
    if (attempt.contentRef !== `attempts/${attempt.attemptId}.md`) {
      throw new Error(`FsDraftStore: invalid contentRef for attempt ${attempt.attemptId}`);
    }
    if (!["writing", "revising", "manual-edit", "import"].includes(attempt.stage)) {
      throw new Error(`FsDraftStore: invalid stage for attempt ${attempt.attemptId}`);
    }
    if (!["writer", "reviser", "user", "importer"].includes(attempt.agent)) {
      throw new Error(`FsDraftStore: invalid agent for attempt ${attempt.attemptId}`);
    }
    if (!["working", "committed", "failed", "aborted", "superseded"].includes(attempt.status)) {
      throw new Error(`FsDraftStore: invalid status for attempt ${attempt.attemptId}`);
    }
    if (attempt.revision.length === 0) {
      throw new Error(`FsDraftStore: missing revision for attempt ${attempt.attemptId}`);
    }
    if (!Array.isArray(attempt.issueIds)) {
      throw new Error(`FsDraftStore: issueIds must be an array for attempt ${attempt.attemptId}`);
    }
    if (!isRecord(attempt.productRefs)) {
      throw new Error(`FsDraftStore: productRefs must be an object for attempt ${attempt.attemptId}`);
    }
  }

  private validatePersistedContent(chapter: number, attempt: DraftAttempt): void {
    const file = path.join(this.chapterDir(chapter), attempt.contentRef);
    if (!existsSync(file)) {
      throw new Error(`FsDraftStore: missing persisted content for attempt ${attempt.attemptId}`);
    }
    const text = readFileSync(file, "utf-8");
    if (draftRevision(text) !== attempt.revision) {
      throw new Error(`FsDraftStore: persisted content revision mismatch for attempt ${attempt.attemptId}`);
    }
  }

  private workspaceExistsForAttempt(chapter: number, attemptId: string): boolean {
    const dir = this.workspacesDir(chapter);
    if (!existsSync(dir)) return false;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const payload = this.readWorkspaceFile(path.join(dir, entry.name));
      if (payload.workspace.attemptId === attemptId) return true;
    }
    return false;
  }

  private requireAttempt(chapter: number, attemptId: string): DraftAttempt {
    return this.requireAttemptFromIndex(this.readIndex(chapter), attemptId, chapter);
  }

  private requireAttemptFromIndex(index: DraftAttemptIndex, attemptId: string, chapter: number): DraftAttempt {
    const attempt = index.attempts.find((entry) => entry.attemptId === attemptId);
    if (attempt === undefined) {
      throw new DraftNotFoundError(`FsDraftStore: no attempt ${attemptId} for chapter ${chapter}`);
    }
    return attempt;
  }

  private pinnedFromAttempt(chapter: number, attempt: DraftAttempt, text?: string): PinnedDraft {
    return {
      chapter,
      attemptId: attempt.attemptId,
      revision: attempt.revision,
      text: text ?? readFileSync(path.join(this.chapterDir(chapter), attempt.contentRef), "utf-8"),
      path: draftChapterPath(chapter),
    };
  }

  private writeCommittedAttempt(
    chapter: number,
    attempt: DraftAttempt,
    text: string,
    index: DraftAttemptIndex,
  ): void {
    atomicWriteFile(this.attemptTextPath(chapter, attempt.attemptId), text);
    writeJson(this.attemptJsonPath(chapter, attempt.attemptId), attempt);
    atomicWriteFile(path.join(this.chapterDir(chapter), "draft.md"), text);
    this.writeIndex(chapter, index);
  }

  private writeWorkspace(chapter: number, workspaceId: string, payload: WorkspaceFile): void {
    writeJson(this.workspacePath(chapter, workspaceId), payload);
  }

  private findWorkspace(workspaceId: string): { chapter: number; file: string } {
    assertSafeId("workspaceId", workspaceId);
    const draftsDir = path.join(this.rootDir, ".swarm", "drafts");
    if (!existsSync(draftsDir)) {
      throw new DraftNotFoundError(`FsDraftStore: no workspace ${workspaceId}`);
    }
    for (const entry of readdirSync(draftsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const chapter = Number.parseInt(entry.name, 10);
      if (!Number.isInteger(chapter)) continue;
      const file = this.workspacePath(chapter, workspaceId);
      if (existsSync(file)) return { chapter, file };
    }
    throw new DraftNotFoundError(`FsDraftStore: no workspace ${workspaceId}`);
  }

  private readWorkspaceFile(file: string): WorkspaceFile {
    return JSON.parse(readFileSync(file, "utf-8")) as WorkspaceFile;
  }

  private replaceAttemptInIndex(
    index: DraftAttemptIndex,
    attempt: DraftAttempt,
    chapter: number,
  ): DraftAttemptIndex {
    let replaced = false;
    const attempts = index.attempts.map((entry) => {
      if (entry.attemptId !== attempt.attemptId) return entry;
      replaced = true;
      return attempt;
    });
    if (!replaced) {
      throw new DraftNotFoundError(`FsDraftStore: no attempt ${attempt.attemptId} for chapter ${chapter}`);
    }
    return { ...index, attempts };
  }

  private failDraftAttempt(attempt: DraftAttempt, reason: string): DraftAttempt {
    return {
      ...attempt,
      status: "failed",
      failedAt: this.now(),
      failureReason: reason,
    };
  }

  private withChapterLock<T>(chapter: number, fn: () => T): T {
    const key = `${this.rootDir}::${chapter}`;
    if (chapterLocks.has(key)) {
      throw new Error(`FsDraftStore: re-entrant write for chapter ${chapter}`);
    }
    chapterLocks.add(key);
    try {
      return fn();
    } finally {
      chapterLocks.delete(key);
    }
  }

  private repairDraftCopy(chapter: number, index: DraftAttemptIndex): void {
    const head = this.requireAttemptFromIndex(index, index.headAttemptId, chapter);
    const headText = readFileSync(path.join(this.chapterDir(chapter), head.contentRef), "utf-8");
    const draftPath = path.join(this.chapterDir(chapter), "draft.md");
    if (!existsSync(draftPath) || draftRevision(readFileSync(draftPath, "utf-8")) !== index.headRevision) {
      atomicWriteFile(draftPath, headText);
    }
  }

  private hydrate(): void {
    const draftsDir = path.join(this.rootDir, ".swarm", "drafts");
    if (!existsSync(draftsDir)) return;
    for (const entry of readdirSync(draftsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const chapter = Number.parseInt(entry.name, 10);
      if (!Number.isInteger(chapter)) continue;
      const dir = path.join(draftsDir, entry.name);
      try {
        const index = this.validateIndex(chapter, this.readIndex(chapter));
        this.repairDraftCopy(chapter, index);
      } catch (error) {
        // Intentional whole-library fail-loud behavior: per-chapter isolation is deferred.
        throw new Error(`FsDraftStore: failed to hydrate draft chapter ${chapter} at ${dir}`, {
          cause: error,
        });
      }
    }
  }
}
