/**
 * SessionStore — owns one Muses BookSession per bookId.
 *
 * A BookSession holds:
 *   - EventBus, Router, SnapshotStore, AgentRegistry, InstrumentedLLMClient
 *   - Pipeline (built on top of all of the above)
 *   - Cross-tool cache (last planResult / composeResult / writeResult /
 *     extractResult / proposal / audit) — needed because OpenCode tools
 *     are stateless calls and we need to chain them.
 *
 * In P1 this lives in-memory only. P2 will add disk persistence at
 * `<directory>/.swarm/sessions/<bookId>.json` so a process restart
 * doesn't lose mid-chapter state.
 */

import {
  AgentRegistry,
  DecisionsLog,
  EventBus,
  FileSystemArchiveStore,
  FileSystemSnapshotStore,
  InMemorySnapshotStore,
  InstrumentedLLMClient,
  NoopArchiveStore,
  Pipeline,
  Router,
  StyleBaselineStore,
  type ArchiveStore,
  type LLMClient,
  type SnapshotStore,
} from "@muses/writing-core";
import {
  ArchitectAgent,
  AuditorAgent,
  ComposerAgent,
  ConsolidatorAgent,
  ExtractorAgent,
  PlannerAgent,
  ReconcilerAgent,
  ReviserAgent,
  WriterAgent,
  type ArchitectOutput,
  type ComposerOutput,
  type ExtractorOutput,
  type PlannerOutput,
  type ReviserOutput,
  type WriterOutput,
} from "@muses/writing-agents";
import type {
  AuditReport,
  RouterConfig,
  RuntimeState,
  StatePatchProposal,
} from "@muses/writing-contracts";

export interface BookSessionInit {
  readonly bookId: string;
  readonly routerConfig: RouterConfig;
  readonly llmProvider: LLMClient;
  readonly initialState?: RuntimeState;
  /**
   * If provided, snapshots persist to `<bookDir>/.swarm/chapters/NNNN/...`.
   * If omitted, the session uses an in-memory snapshot store (tests / probes).
   */
  readonly bookDir?: string;
}

export interface BookSession {
  readonly bookId: string;
  readonly pipeline: Pipeline;
  readonly eventBus: EventBus;
  readonly router: Router;
  readonly snapshotStore: SnapshotStore;
  readonly registry: AgentRegistry;
  readonly styleBaselineStore: StyleBaselineStore;
  /** Present only if `bookDir` was provided (in-memory test sessions skip it). */
  readonly decisionsLog?: DecisionsLog;

  // Cross-tool cache — populated by tools as the user walks the chain.
  // Each field clears when a new chapter starts (Pipeline.beginChapter).
  cache: {
    plan?: PlannerOutput;
    compose?: ComposerOutput;
    write?: WriterOutput;
    extract?: ExtractorOutput;
    proposal?: StatePatchProposal;
    audit?: AuditReport;
    revise?: ReviserOutput;
    /** Pending consolidation proposal (separate from chapter proposal so
     *  the two never collide — they live in different lifecycles). */
    consolidation?: StatePatchProposal;
    /** Last architect output (kept for inspection only — the proposal
     *  itself is held by Pipeline.pendingBookBibleProposal()). */
    architect?: ArchitectOutput;
    /** Pending book bible proposal (separate again — book creation is
     *  another orthogonal lifecycle). */
    bookBible?: StatePatchProposal;
  };
}

export class SessionStore {
  private readonly sessions = new Map<string, BookSession>();

  /**
   * Get or create a session for the given bookId. The LLM provider /
   * router come from the plugin config and are baked into the session.
   */
  getOrCreate(init: BookSessionInit): BookSession {
    const existing = this.sessions.get(init.bookId);
    if (existing) return existing;

    const eventBus = new EventBus();
    const router = new Router(init.routerConfig);
    const snapshotStore: SnapshotStore = init.bookDir
      ? new FileSystemSnapshotStore({ rootDir: init.bookDir })
      : new InMemorySnapshotStore();
    // Archive store: FileSystem when we have a real book dir (rejected
    // proposals / rewound chapter buckets land under .swarm/archive/),
    // Noop otherwise (pure in-memory probes get empty-string archivePath
    // and an empty listArchives()). This mirrors the snapshotStore wiring.
    const archiveStore: ArchiveStore = init.bookDir
      ? new FileSystemArchiveStore({ rootDir: init.bookDir })
      : new NoopArchiveStore();
    const snapshots = snapshotStore.list();
    const latestSnapshot = snapshots[snapshots.length - 1];
    const initialState = init.initialState ?? latestSnapshot?.truth;
    const initialChapter =
      latestSnapshot?.chapter ?? initialState?.worldClock.currentChapter;
    const registry = new AgentRegistry();
    registry.register(new PlannerAgent());
    registry.register(new ComposerAgent());
    registry.register(new WriterAgent());
    registry.register(new ExtractorAgent());
    registry.register(new ReconcilerAgent());
    registry.register(new AuditorAgent());
    registry.register(new ReviserAgent());
    registry.register(new ConsolidatorAgent());
    registry.register(new ArchitectAgent());

    const llm = new InstrumentedLLMClient(init.llmProvider, eventBus);
    const styleBaselineStore = new StyleBaselineStore({
      bookId: init.bookId,
      ...(init.bookDir ? { rootDir: init.bookDir } : {}),
    });
    const pipeline = new Pipeline({
      bus: eventBus,
      router,
      snapshotStore,
      registry,
      llm,
      bookId: init.bookId,
      styleBaselineStore,
      archiveStore,
      ...(initialState ? { initialState } : {}),
      ...(initialChapter !== undefined ? { initialChapter } : {}),
    });

    let decisionsLog: DecisionsLog | undefined;
    if (init.bookDir) {
      decisionsLog = new DecisionsLog({ rootDir: init.bookDir });
      decisionsLog.attach(eventBus);
    }

    const session: BookSession = {
      bookId: init.bookId,
      pipeline,
      eventBus,
      router,
      snapshotStore,
      registry,
      styleBaselineStore,
      ...(decisionsLog ? { decisionsLog } : {}),
      cache: {},
    };
    this.sessions.set(init.bookId, session);
    return session;
  }

  get(bookId: string): BookSession | undefined {
    return this.sessions.get(bookId);
  }

  /** Drop a session (e.g. when the host explicitly resets a book). */
  drop(bookId: string): void {
    this.sessions.delete(bookId);
  }

  /** Returns the active bookIds — useful for debugging / status tools. */
  listBookIds(): readonly string[] {
    return [...this.sessions.keys()];
  }

  /** Number of active sessions. */
  size(): number {
    return this.sessions.size;
  }
}
