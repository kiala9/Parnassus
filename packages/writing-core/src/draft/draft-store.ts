import { hashString } from "../util/hash.js";

export type DraftStage = "writing" | "revising" | "manual-edit" | "import";
export type DraftAgent = "writer" | "reviser" | "user" | "importer";
export type DraftAttemptStatus = "working" | "committed" | "failed" | "aborted" | "superseded";
/** Host edit-operation bookkeeping tools (range projection only). */
export type DraftEditTool = "replace_range" | "insert" | "delete";

export interface DraftRouteRef {
  readonly provider: string;
  readonly model: string;
}

export interface DraftAttemptProductRefs {
  readonly runCheckpoint?: string;
  readonly extractor?: string;
  readonly reconciler?: string;
  readonly audit?: string;
}

export interface DraftAttempt {
  readonly attemptId: string;
  readonly chapter: number;
  readonly parentAttemptId?: string;
  readonly runId: string;
  readonly title?: string;
  readonly stage: DraftStage;
  readonly agent: DraftAgent;
  readonly status: DraftAttemptStatus;
  readonly revision: string;
  readonly parentRevision?: string;
  readonly draftPath: string;
  readonly contentRef: string;
  readonly issueIds: readonly string[];
  readonly mode?: string;
  readonly createdAt: string;
  readonly committedAt?: string;
  readonly failedAt?: string;
  readonly failureReason?: string;
  readonly route?: DraftRouteRef;
  readonly productRefs: DraftAttemptProductRefs;
}

export interface DraftAttemptIndex {
  readonly chapter: number;
  readonly headAttemptId: string;
  readonly headRevision: string;
  readonly attempts: readonly DraftAttempt[];
}

export interface PinnedDraft {
  readonly chapter: number;
  readonly attemptId: string;
  readonly revision: string;
  readonly text: string;
  readonly path: string;
}

export interface DraftEditOperation {
  readonly opId: string;
  readonly toolCallId: string;
  readonly attemptId: string;
  readonly baselineRevision: string;
  readonly issueIds: readonly string[];
  readonly summary: string;
  readonly tool: DraftEditTool;
  readonly range: { readonly charStart: number; readonly charEnd: number };
  readonly oldText?: string;
  readonly newText?: string;
}

export interface DraftRevisionWorkspace {
  readonly workspaceId: string;
  readonly attemptId: string;
  readonly chapter: number;
  readonly parentAttemptId: string;
  readonly parentRevision: string;
  readonly text: string;
}

export interface DraftStore {
  createWriterAttempt(input: {
    readonly runId: string;
    readonly chapter: number;
    readonly title?: string;
    readonly text: string;
    readonly status?: DraftAttemptStatus;
    /** Resume lineage: the materialized aborted partial this draft continues. */
    readonly parentAttemptId?: string;
    readonly route?: DraftRouteRef;
  }): PinnedDraft;
  createImportAttempt(input: {
    readonly runId: string;
    readonly chapter: number;
    readonly title?: string;
    readonly text: string;
    readonly route?: DraftRouteRef;
  }): PinnedDraft;
  createManualEditAttempt(input: {
    readonly runId: string;
    readonly chapter: number;
    readonly parentAttemptId: string;
    readonly expectedParentRevision: string;
    readonly text: string;
  }): PinnedDraft;
  pinHead(chapter: number): PinnedDraft;
  /** Like pinHead, but returns undefined instead of throwing when the chapter has no head yet. */
  tryPinHead(chapter: number): PinnedDraft | undefined;
  beginRevisionAttempt(input: {
    readonly runId: string;
    readonly chapter: number;
    readonly parentAttemptId: string;
    readonly parentRevision: string;
    readonly mode: string;
    readonly issueIds: readonly string[];
    readonly route?: DraftRouteRef;
  }): DraftRevisionWorkspace;
  publishRevisionAttempt(input: {
    readonly workspaceId: string;
    readonly expectedParentRevision: string;
    readonly finalText: string;
    readonly editOps: readonly DraftEditOperation[];
  }): PinnedDraft;
  failAttempt(input: { readonly workspaceId: string; readonly reason: string }): void;
  readAttempt(chapter: number, attemptId: string): PinnedDraft;
  listAttempts(chapter: number): readonly DraftAttempt[];
  resolvePrevious(chapter: number, fromAttemptId: string): DraftAttempt | undefined;
  /**
   * Remove a non-committed attempt (e.g. the materialized aborted partial when
   * its staged run is purged). Throws on committed attempts — history of good
   * drafts is never deleted through this path. If the removed attempt was the
   * head (lone-partial chapter), the chapter draft state is cleared.
   */
  removeAttempt(chapter: number, attemptId: string): void;
}

export class DraftStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftStoreError";
    Object.setPrototypeOf(this, DraftStoreError.prototype);
  }
}

export class DraftNotFoundError extends DraftStoreError {
  constructor(message: string) {
    super(message);
    this.name = "DraftNotFoundError";
    Object.setPrototypeOf(this, DraftNotFoundError.prototype);
  }
}

export class DraftCasError extends DraftStoreError {
  constructor(message: string) {
    super(message);
    this.name = "DraftCasError";
    Object.setPrototypeOf(this, DraftCasError.prototype);
  }
}

export function draftRevision(text: string): string {
  return `sha256:${hashString(text)}`;
}

export function draftChapterPath(chapter: number): string {
  return `.swarm/drafts/${String(chapter).padStart(4, "0")}/draft.md`;
}

export interface InMemoryDraftStoreOptions {
  readonly now?: () => string;
  readonly nextId?: () => string;
}

interface ChapterState {
  headAttemptId?: string;
  headRevision?: string;
  attempts: DraftAttempt[];
  contents: Map<string, string>;
}

interface WorkspaceState {
  readonly workspaceId: string;
  readonly attemptId: string;
  readonly chapter: number;
  readonly parentRevision: string;
}

export class InMemoryDraftStore implements DraftStore {
  private readonly chapters = new Map<number, ChapterState>();
  private readonly workspaces = new Map<string, WorkspaceState>();
  private readonly now: () => string;
  private readonly nextId: () => string;
  private counter = 1;

  constructor(options: InMemoryDraftStoreOptions = {}) {
    this.now = options.now ?? (() => new Date().toISOString());
    this.nextId = options.nextId ?? (() => `attempt-${String(this.counter++).padStart(6, "0")}`);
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
    const state = this.requireState(input.chapter);
    const parent = this.requireAttempt(input.chapter, input.parentAttemptId);
    if (
      parent.revision !== input.expectedParentRevision ||
      state.headRevision !== input.expectedParentRevision
    ) {
      throw new DraftCasError(
        `InMemoryDraftStore: stale_head for manual edit on ${input.parentAttemptId}`,
      );
    }
    const attemptId = this.nextId();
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
    state.attempts.push(attempt);
    state.contents.set(attemptId, input.text);
    state.headAttemptId = attemptId;
    state.headRevision = revision;
    return this.pinnedFrom(input.chapter, attempt);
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
    stage: Extract<DraftStage, "writing" | "import">,
    agent: Extract<DraftAgent, "writer" | "importer">,
  ): PinnedDraft {
    const attemptId = this.nextId();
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
    const state = this.stateFor(input.chapter);
    // A non-committed (aborted partial) attempt never displaces an existing
    // head — the chapter keeps its last good draft; the partial only joins the
    // attempt history. It becomes head only when the chapter has nothing else.
    const keepHead = status !== "committed" && state.headAttemptId !== undefined;
    state.attempts.push(attempt);
    state.contents.set(attemptId, input.text);
    if (!keepHead) {
      state.headAttemptId = attemptId;
      state.headRevision = revision;
    }
    return this.pinnedFrom(input.chapter, attempt);
  }

  tryPinHead(chapter: number): PinnedDraft | undefined {
    try {
      return this.pinHead(chapter);
    } catch (error) {
      if (error instanceof DraftNotFoundError) return undefined;
      throw error;
    }
  }

  removeAttempt(chapter: number, attemptId: string): void {
    const state = this.requireState(chapter);
    const attempt = this.requireAttempt(chapter, attemptId);
    if (attempt.status === "committed") {
      throw new DraftStoreError(
        `InMemoryDraftStore: refusing to remove committed attempt ${attemptId}`,
      );
    }
    state.attempts = state.attempts
      .filter((entry) => entry.attemptId !== attemptId)
      .map((entry) => {
        if (entry.parentAttemptId !== attemptId) return entry;
        // The removed partial was this attempt's lineage parent — clear the
        // reference instead of leaving it dangling (resolvePrevious throws).
        const { parentAttemptId: _dropped, ...rest } = entry;
        return rest;
      });
    state.contents.delete(attemptId);
    if (state.headAttemptId === attemptId) {
      const next = state.attempts[state.attempts.length - 1];
      if (next) {
        state.headAttemptId = next.attemptId;
        state.headRevision = next.revision;
      } else {
        delete state.headAttemptId;
        delete state.headRevision;
      }
    }
  }

  pinHead(chapter: number): PinnedDraft {
    const state = this.requireState(chapter);
    if (state.headAttemptId === undefined) {
      throw new DraftNotFoundError(`InMemoryDraftStore: no head for chapter ${chapter}`);
    }
    const attempt = this.requireAttempt(chapter, state.headAttemptId);
    return this.pinnedFrom(chapter, attempt);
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
    const parent = this.requireAttempt(input.chapter, input.parentAttemptId);
    if (parent.revision !== input.parentRevision) {
      throw new DraftCasError(`InMemoryDraftStore: parent revision mismatch for ${input.parentAttemptId}`);
    }
    const parentText = this.requireContent(input.chapter, input.parentAttemptId);
    const attemptId = this.nextId();
    const workspaceId = this.nextId();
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
    const state = this.stateFor(input.chapter);
    state.attempts.push(attempt);
    this.workspaces.set(workspaceId, {
      workspaceId,
      attemptId,
      chapter: input.chapter,
      parentRevision: input.parentRevision,
    });
    return {
      workspaceId,
      attemptId,
      chapter: input.chapter,
      parentAttemptId: input.parentAttemptId,
      parentRevision: input.parentRevision,
      text: parentText,
    };
  }

  publishRevisionAttempt(input: {
    readonly workspaceId: string;
    readonly expectedParentRevision: string;
    readonly finalText: string;
    readonly editOps: readonly DraftEditOperation[];
  }): PinnedDraft {
    const workspace = this.requireWorkspace(input.workspaceId);
    const state = this.requireState(workspace.chapter);
    if (
      input.expectedParentRevision !== workspace.parentRevision ||
      state.headRevision !== workspace.parentRevision
    ) {
      this.markWorkspaceFailed(workspace, "stale_head");
      throw new DraftCasError(`InMemoryDraftStore: stale_head for workspace ${input.workspaceId}`);
    }

    const attempt = this.requireAttempt(workspace.chapter, workspace.attemptId);
    const revision = draftRevision(input.finalText);
    const committedAt = this.now();
    const committed: DraftAttempt = {
      ...attempt,
      status: "committed",
      revision,
      committedAt,
    };
    this.replaceAttempt(workspace.chapter, committed);
    state.contents.set(workspace.attemptId, input.finalText);
    state.headAttemptId = workspace.attemptId;
    state.headRevision = revision;
    return this.pinnedFrom(workspace.chapter, committed);
  }

  failAttempt(input: { readonly workspaceId: string; readonly reason: string }): void {
    const workspace = this.requireWorkspace(input.workspaceId);
    this.markWorkspaceFailed(workspace, input.reason);
  }

  readAttempt(chapter: number, attemptId: string): PinnedDraft {
    return this.pinnedFrom(chapter, this.requireAttempt(chapter, attemptId));
  }

  listAttempts(chapter: number): readonly DraftAttempt[] {
    return [...(this.chapters.get(chapter)?.attempts ?? [])];
  }

  resolvePrevious(chapter: number, fromAttemptId: string): DraftAttempt | undefined {
    const attempt = this.requireAttempt(chapter, fromAttemptId);
    if (attempt.parentAttemptId === undefined) return undefined;
    return this.requireAttempt(chapter, attempt.parentAttemptId);
  }

  private stateFor(chapter: number): ChapterState {
    let state = this.chapters.get(chapter);
    if (state === undefined) {
      state = { attempts: [], contents: new Map() };
      this.chapters.set(chapter, state);
    }
    return state;
  }

  private requireState(chapter: number): ChapterState {
    const state = this.chapters.get(chapter);
    if (state === undefined) {
      throw new DraftNotFoundError(`InMemoryDraftStore: no draft for chapter ${chapter}`);
    }
    return state;
  }

  private requireAttempt(chapter: number, attemptId: string): DraftAttempt {
    const attempt = this.requireState(chapter).attempts.find((entry) => entry.attemptId === attemptId);
    if (attempt === undefined) {
      throw new DraftNotFoundError(`InMemoryDraftStore: no attempt ${attemptId} for chapter ${chapter}`);
    }
    return attempt;
  }

  private requireContent(chapter: number, attemptId: string): string {
    const content = this.requireState(chapter).contents.get(attemptId);
    if (content === undefined) {
      throw new DraftNotFoundError(`InMemoryDraftStore: no content for attempt ${attemptId}`);
    }
    return content;
  }

  private requireWorkspace(workspaceId: string): WorkspaceState {
    const workspace = this.workspaces.get(workspaceId);
    if (workspace === undefined) {
      throw new DraftNotFoundError(`InMemoryDraftStore: no workspace ${workspaceId}`);
    }
    return workspace;
  }

  private replaceAttempt(chapter: number, attempt: DraftAttempt): void {
    const state = this.requireState(chapter);
    const index = state.attempts.findIndex((entry) => entry.attemptId === attempt.attemptId);
    if (index < 0) {
      throw new DraftNotFoundError(`InMemoryDraftStore: no attempt ${attempt.attemptId} for chapter ${chapter}`);
    }
    state.attempts[index] = attempt;
  }

  private pinnedFrom(chapter: number, attempt: DraftAttempt): PinnedDraft {
    return {
      chapter,
      attemptId: attempt.attemptId,
      revision: attempt.revision,
      text: this.requireContent(chapter, attempt.attemptId),
      path: draftChapterPath(chapter),
    };
  }

  private markWorkspaceFailed(workspace: WorkspaceState, reason: string): void {
    const attempt = this.requireAttempt(workspace.chapter, workspace.attemptId);
    this.replaceAttempt(workspace.chapter, {
      ...attempt,
      status: "failed",
      failedAt: this.now(),
      failureReason: reason,
    });
  }
}
