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
  DraftNotFoundError,
  draftChapterPath,
  draftRevision,
  type DraftAttempt,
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

const chapterLocks = new Set<string>();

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
  }

  createWriterAttempt(input: {
    readonly runId: string;
    readonly chapter: number;
    readonly title?: string;
    readonly text: string;
    readonly route?: DraftRouteRef;
  }): PinnedDraft {
    return this.withChapterLock(input.chapter, () => {
      const attemptId = this.nextId();
      assertSafeId("attemptId", attemptId);
      const revision = draftRevision(input.text);
      const committedAt = this.now();
      const attempt: DraftAttempt = {
        attemptId,
        chapter: input.chapter,
        runId: input.runId,
        ...(input.title !== undefined ? { title: input.title } : {}),
        stage: "writing",
        agent: "writer",
        status: "committed",
        revision,
        draftPath: "draft.md",
        contentRef: `attempts/${attemptId}.md`,
        issueIds: [],
        createdAt: committedAt,
        committedAt,
        ...(input.route !== undefined ? { route: input.route } : {}),
        productRefs: {},
      };
      const index = this.readIndexIfExists(input.chapter);
      const nextIndex: DraftAttemptIndex = {
        chapter: input.chapter,
        headAttemptId: attemptId,
        headRevision: revision,
        attempts: [...(index?.attempts ?? []), attempt],
      };
      this.writeCommittedAttempt(input.chapter, attempt, input.text, nextIndex);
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

  beginRevisionAttempt(_input: {
    readonly runId: string;
    readonly chapter: number;
    readonly parentAttemptId: string;
    readonly parentRevision: string;
    readonly mode: string;
    readonly issueIds: readonly string[];
    readonly route?: DraftRouteRef;
  }): DraftRevisionWorkspace {
    throw new Error("FsDraftStore: beginRevisionAttempt not implemented");
  }

  publishRevisionAttempt(_input: {
    readonly workspaceId: string;
    readonly expectedParentRevision: string;
    readonly finalText: string;
    readonly editOps: readonly DraftEditOperation[];
  }): PinnedDraft {
    throw new Error("FsDraftStore: publishRevisionAttempt not implemented");
  }

  failAttempt(_input: { readonly workspaceId: string; readonly reason: string }): void {
    throw new Error("FsDraftStore: failAttempt not implemented");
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

  private chapterDir(chapter: number): string {
    return path.join(this.rootDir, ".swarm", "drafts", String(chapter).padStart(4, "0"));
  }

  private attemptsDir(chapter: number): string {
    return path.join(this.chapterDir(chapter), "attempts");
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
    return JSON.parse(readFileSync(file, "utf-8")) as DraftAttemptIndex;
  }

  private writeIndex(chapter: number, index: DraftAttemptIndex): void {
    writeJson(this.indexPath(chapter), index);
  }

  private requireAttempt(chapter: number, attemptId: string): DraftAttempt {
    const attempt = this.readIndex(chapter).attempts.find((entry) => entry.attemptId === attemptId);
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

  private hydrate(): void {
    const draftsDir = path.join(this.rootDir, ".swarm", "drafts");
    if (!existsSync(draftsDir)) return;
    for (const entry of readdirSync(draftsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const chapter = Number.parseInt(entry.name, 10);
      if (!Number.isInteger(chapter)) continue;
      const dir = path.join(draftsDir, entry.name);
      try {
        this.readIndex(chapter);
        this.pinHead(chapter);
      } catch (error) {
        throw new Error(`FsDraftStore: failed to hydrate draft chapter ${chapter} at ${dir}`, {
          cause: error,
        });
      }
    }
  }
}
