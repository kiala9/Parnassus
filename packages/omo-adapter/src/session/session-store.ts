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
  MockAgentRuntime,
  NoopArchiveStore,
  Pipeline,
  Router,
  StyleBaselineStore,
  TokenCumulator,
  VerbosePromptLogger,
  type ArchiveStore,
  type LLMClient,
  type SnapshotStore,
} from "@muses/writing-core";
import type { AgentName, PipelinePhase } from "@muses/writing-contracts";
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
  /**
   * Subproject G: how many chapters to sample before freezing the style
   * baseline. Default 3 (matches StyleBaselineStore's default).
   */
  readonly styleBaselineSize?: number;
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
  /**
   * Subproject H §1: verbose prompt logger. Present only when bookDir
   * was provided — the logger is useless without a disk to write to.
   */
  readonly verbosePromptLogger?: VerbosePromptLogger;
  /**
   * Subproject H §2: per-book token + cost cumulator. Present only
   * when bookDir was provided.
   */
  readonly tokenCumulator?: TokenCumulator;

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

    // Subproject H §1: when running with a book directory, wire the
    // VerbosePromptLogger into the InstrumentedClient so every call
    // dumps its full prompt+response next to the chapter on disk.
    // In-memory sessions (probes, tests) skip the logger — they have
    // no disk to write to anyway.
    const verbosePromptLogger = init.bookDir
      ? new VerbosePromptLogger({ rootDir: init.bookDir })
      : undefined;
    const llm = new InstrumentedLLMClient(
      init.llmProvider,
      eventBus,
      verbosePromptLogger
        ? {
            verboseCallHandler: (record) => verbosePromptLogger.log(record),
          }
        : {},
    );
    const styleBaselineStore = new StyleBaselineStore({
      bookId: init.bookId,
      ...(init.bookDir ? { rootDir: init.bookDir } : {}),
      ...(init.styleBaselineSize !== undefined
        ? { baselineSize: init.styleBaselineSize }
        : {}),
    });
    // P5-1 T6: bridge runtime through the existing InstrumentedLLMClient so
    // the llm.call + degradation bus events still fire from omo-adapter's
    // probe / smoke harness. Production wiring (book-manager.ts in desktop)
    // uses PiAiAgentRuntime directly; this bridge is omo-adapter's parallel.
    const runtime = new MockAgentRuntime().setDefault(async (req) => {
      const messages = req.messages.map((m) => ({
        role: m.role,
        content: m.content,
      }));
      const response = await llm.chat({
        agent: req.agent as AgentName,
        stage: req.stage as PipelinePhase,
        bookId: req.bookId,
        ...(req.chapter !== undefined ? { chapter: req.chapter } : {}),
        messages,
        route: req.route,
        ...(req.signal ? { signal: req.signal } : {}),
      });
      return {
        content: response.content,
        sessionId: req.sessionId ?? "session-omo",
        ...(response.usage
          ? {
              tokens: {
                prompt: response.usage.prompt,
                completion: response.usage.completion,
              },
            }
          : {}),
      };
    });
    const pipeline = new Pipeline({
      bus: eventBus,
      router,
      snapshotStore,
      registry,
      llm,
      runtime,
      bookId: init.bookId,
      styleBaselineStore,
      archiveStore,
      ...(initialState ? { initialState } : {}),
      ...(initialChapter !== undefined ? { initialChapter } : {}),
    });

    let decisionsLog: DecisionsLog | undefined;
    let tokenCumulator: TokenCumulator | undefined;
    if (init.bookDir) {
      decisionsLog = new DecisionsLog({ rootDir: init.bookDir });
      decisionsLog.attach(eventBus);

      // Subproject H §2: TokenCumulator only makes sense with a real
      // book dir to persist cost.json. attach() returns the off-fn
      // we'll need if we ever build a session-disposal path.
      tokenCumulator = new TokenCumulator({
        rootDir: init.bookDir,
        bookId: init.bookId,
      });
      tokenCumulator.attach(eventBus);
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
      ...(verbosePromptLogger ? { verbosePromptLogger } : {}),
      ...(tokenCumulator ? { tokenCumulator } : {}),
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
