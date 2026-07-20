import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CodexStore,
  EventBus,
  MockAgentRuntime,
  type AgentContext,
  type AgentRuntimeResult,
  type NarrativeReadModel,
} from '@muses/writing-core'

/**
 * Reconciler is Codex-only (RETIRE-b T9): every invoke needs a store. These
 * tests exercise the preflight/prompt paths, not Codex emission, so an empty
 * store is enough.
 */
function emptyCodexStore(): CodexStore {
  return CodexStore.load(mkdtempSync(join(tmpdir(), 'reconciler-test-')))
}
import {
  emptyRuntimeState,
  RuntimeStateDeltaSchema,
  type ResolvedRoute,
  type RuntimeState,
  type RuntimeStateDelta,
  type StoryConflictWarning,
  type TemporalFact,
} from '@muses/writing-contracts'
import {
  coerceDeltaEnums,
  computeRiskBrief,
  liftTemporalFactCandidates,
  ReconcilerAgent,
  buildAttentionPacket,
} from './reconciler.js'
import type { ExtractorOutput } from './extractor.js'

/** Test helper: mirror RuntimeState entity slices into a readModel (not a production fallback). */
function rmFromState(state: RuntimeState): NarrativeReadModel {
  return {
    characters: state.characters ?? [],
    hooks: state.hooks ?? [],
    secrets: state.secrets ?? [],
    summaries: state.summaries ?? [],
  };
}

describe("ReconcilerAgent readModel routing", () => {
  function rm(): NarrativeReadModel {
    return {
      characters: [{ id: "fresh", name: "新人", role: "protagonist", aliases: [], tags: [], currentLocation: "新城", currentState: "新状态", knownInfo: [], unknownInfo: [] }],
      hooks: [{
        id: "fresh-hook", description: "新伏笔", status: "progressing", type: "mystery",
        startChapter: 1, lastAdvancedChapter: 1, expectedPayoff: "新", payoffTiming: "near-term",
        promoted: false, coreHook: false, dependsOn: [],
      }],
      secrets: [{ id: "fresh-secret", text: "新秘密", revealChapter: 8, status: "hidden", clues: [], createdAt: "t" }],
      summaries: [],
    };
  }

  function largeTruth(): RuntimeState {
    const state = emptyRuntimeState();
    state.characters = [{ id: "stale", name: "旧人", role: "ally", aliases: [], tags: [], currentLocation: "旧城", currentState: "旧状态", knownInfo: [], unknownInfo: [] }];
    state.hooks = [{
      id: "old-hook", description: "旧伏笔", status: "progressing", type: "mystery",
      startChapter: 1, lastAdvancedChapter: 1, expectedPayoff: "旧", payoffTiming: "near-term",
      promoted: false, coreHook: false, dependsOn: [],
    }];
    state.secrets = [{ id: "old-secret", text: "旧秘密", revealChapter: 9, status: "hidden", clues: [], createdAt: "t" }];
    state.temporalFacts = Array.from({ length: 50 }, (_, i) => ({
      id: `f${i}`, subject: "新人", predicate: "见到", object: "新钥匙", validFrom: 1, validUntil: null, sourceChapter: 1, provenance: "extracted" as const, confidence: 0.9, status: "canonical" as const,
    }));
    return state;
  }

  it("buildAttentionPacket renders compact entities from readModel", () => {
    const lines = buildAttentionPacket({
      chapterNumber: 5,
      candidates: { temporalFacts: [{ subject: "新人", predicate: "见到", object: "新钥匙" }], characterUpdates: [], hookUpdates: [], summary: "" },
      currentTruth: largeTruth(),
      readModel: rm(),
    });
    const text = lines.join("\n");
    expect(text).toContain("新人（protagonist）@新城：新状态");
    expect(text).toContain("[progressing] 新伏笔");
    expect(text).toContain("新秘密");
    expect(text).not.toContain("旧人（ally）");
  });

  it("buildAttentionPacket fails loud when readModel is missing regardless of codexSeeded", () => {
    for (const seeded of [true, false]) {
      const currentTruth = largeTruth();
      currentTruth.codexSeeded = seeded;
      expect(() => buildAttentionPacket({
        chapterNumber: 5,
        candidates: { temporalFacts: [], characterUpdates: [], hookUpdates: [], summary: "" },
        currentTruth,
      })).toThrow(/readModel not provided/);
    }
  });
});

describe('coerceDeltaEnums', () => {
  it('no-op on already-valid delta', () => {
    const delta = {
      characterOps: {
        upsert: [
          { id: 'a', name: 'Alice', role: 'protagonist' },
          { id: 'b', name: 'Bob', role: 'ally' },
        ],
      },
      hookOps: {
        upsert: [
          { id: 'H1', status: 'planted', payoffTiming: 'mid-arc' },
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(warnings).toEqual([])
    expect(delta.characterOps.upsert[0]!.role).toBe('protagonist')
    expect(delta.characterOps.upsert[1]!.role).toBe('ally')
    expect(delta.hookOps.upsert[0]!.status).toBe('planted')
    expect(delta.hookOps.upsert[0]!.payoffTiming).toBe('mid-arc')
  })

  it('coerces unknown role to "minor" and emits warning', () => {
    const delta = {
      characterOps: {
        upsert: [
          { id: 'a', name: 'Alice', role: 'supporting' },
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(delta.characterOps.upsert[0]!.role).toBe('minor')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/characterOps\.upsert\[0\]\.role/)
    expect(warnings[0]).toMatch(/"supporting"/)
    expect(warnings[0]).toMatch(/"minor"/)
  })

  it('coerces Chinese role labels (helps debug LLM output)', () => {
    const delta = {
      characterOps: {
        upsert: [
          { id: 'a', name: 'X', role: '配角' },
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(delta.characterOps.upsert[0]!.role).toBe('minor')
    expect(warnings[0]).toContain('配角')
  })

  it('preserves valid role mixed with invalid in the same array', () => {
    const delta = {
      characterOps: {
        upsert: [
          { id: 'a', role: 'protagonist' },
          { id: 'b', role: 'friend' },
          { id: 'c', role: 'ally' },
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(delta.characterOps.upsert.map((u) => u.role)).toEqual([
      'protagonist',
      'minor',
      'ally',
    ])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/\[1\]/)
  })

  it('coerces unknown hook status to "planted"', () => {
    const delta = {
      hookOps: {
        upsert: [{ id: 'H1', status: 'active', payoffTiming: 'mid-arc' }],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(delta.hookOps.upsert[0]!.status).toBe('planted')
    expect(warnings[0]).toMatch(/status/)
    expect(warnings[0]).toMatch(/"active"/)
  })

  it('coerces unknown payoffTiming to "mid-arc"', () => {
    const delta = {
      hookOps: {
        upsert: [{ id: 'H1', status: 'planted', payoffTiming: 'long-term' }],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(delta.hookOps.upsert[0]!.payoffTiming).toBe('mid-arc')
    expect(warnings[0]).toMatch(/payoffTiming/)
  })

  it('handles missing characterOps / hookOps gracefully', () => {
    const delta = {}
    const warnings: string[] = []
    expect(() => coerceDeltaEnums(delta, warnings)).not.toThrow()
    expect(warnings).toEqual([])
  })

  it('handles null / non-object delta gracefully', () => {
    const warnings: string[] = []
    coerceDeltaEnums(null, warnings)
    coerceDeltaEnums(undefined, warnings)
    coerceDeltaEnums('not an object', warnings)
    coerceDeltaEnums(42, warnings)
    expect(warnings).toEqual([])
  })

  it('accumulates multiple warnings across both fields', () => {
    const delta = {
      characterOps: {
        upsert: [
          { id: 'a', role: 'supporting' },
          { id: 'b', role: 'friend' },
        ],
      },
      hookOps: {
        upsert: [
          { id: 'H1', status: 'active', payoffTiming: 'long-term' },
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(warnings).toHaveLength(4)
  })

  it('does not touch upsert items that omit the role field entirely', () => {
    // Some upserts may legitimately patch existing characters without
    // touching role; we should not inject a default for them.
    const delta = {
      characterOps: {
        upsert: [
          { id: 'existing-char', currentLocation: '酒馆' },  // no role
        ],
      },
    }
    const warnings: string[] = []
    coerceDeltaEnums(delta, warnings)
    expect(warnings).toEqual([])
    expect((delta.characterOps.upsert[0] as Record<string, unknown>).role).toBeUndefined()
  })
})

describe("liftTemporalFactCandidates", () => {
  it("lifts extractor candidates into delta.temporalFactOps.upsert with stamped fields", () => {
    const delta: RuntimeStateDelta = RuntimeStateDeltaSchema.parse({ chapter: 5 });
    const out = liftTemporalFactCandidates(delta, [
      { subject: "林秋", predicate: "位于", object: "青阳殿", evidenceQuote: "林秋立于殿前" },
    ], 5);
    expect(out.temporalFactOps?.upsert).toHaveLength(1);
    const f = out.temporalFactOps!.upsert[0]!;
    expect(f.id).toMatch(/^tf/);
    expect(f.validFrom).toBe(5);
    expect(f.sourceChapter).toBe(5);
    expect(f.validUntil).toBeNull();
    expect(f.provenance).toBe("extracted");
    expect(f.subject).toBe("林秋");
  });

  it("preserves LLM-emitted temporalFactOps (e.g. expire) and appends lifts", () => {
    const delta: RuntimeStateDelta = RuntimeStateDeltaSchema.parse({
      chapter: 8,
      temporalFactOps: { expire: [{ id: "tf-old", until: 7 }] },
    });
    const out = liftTemporalFactCandidates(delta, [
      { subject: "a", predicate: "b", object: "c" },
    ], 8);
    expect(out.temporalFactOps?.expire).toHaveLength(1);
    expect(out.temporalFactOps?.upsert).toHaveLength(1);
  });

  it("no candidates → delta unchanged", () => {
    const delta: RuntimeStateDelta = RuntimeStateDeltaSchema.parse({ chapter: 5 });
    const out = liftTemporalFactCandidates(delta, [], 5);
    expect(out.temporalFactOps?.upsert ?? []).toHaveLength(0);
  });

  // MINOR (Codex review): a replayed/legacy ReconcilerInput (extractor.json
  // checkpoint produced before PM-1, or an external caller) may carry
  // `candidates.temporalFacts === undefined`. `candidates.length` must not throw.
  it("tolerates undefined candidates (legacy/replayed extractor output)", () => {
    const delta: RuntimeStateDelta = RuntimeStateDeltaSchema.parse({ chapter: 5 });
    const out = liftTemporalFactCandidates(delta, undefined as never, 5);
    expect(out).toBe(delta);
  });
});

function warning(over: Partial<StoryConflictWarning> = {}): StoryConflictWarning {
  return {
    id: "scw-1",
    kind: "exclusive_state_overlap",
    severity: "warn",
    subject: "林烬",
    predicateFamily: "possession",
    oldFactIds: ["tf-old"],
    newFactIds: ["tf-new"],
    chapters: [1, 3],
    explanation: "x",
    suggestedAction: "y",
    ...over,
  };
}

describe("computeRiskBrief", () => {
  it("is low with no conflicts", () => {
    expect(computeRiskBrief([])).toEqual({ riskLevel: "low", reasons: [] });
  });

  it("is low when only info conflicts are present", () => {
    const brief = computeRiskBrief([warning({ severity: "info" })]);
    expect(brief.riskLevel).toBe("low");
    expect(brief.reasons).toHaveLength(1);
  });

  it("is medium when a warn conflict is present", () => {
    const brief = computeRiskBrief([warning({ severity: "warn" })]);
    expect(brief.riskLevel).toBe("medium");
    expect(brief.reasons[0]).toContain("林烬");
    expect(brief.reasons[0]).toContain("possession");
  });

  it("is high when any block conflict is present, even mixed with warn", () => {
    const brief = computeRiskBrief([
      warning({ id: "a", severity: "warn" }),
      warning({ id: "b", severity: "block" }),
    ]);
    expect(brief.riskLevel).toBe("high");
    expect(brief.reasons).toEqual([
      "林烬 的 possession 有冲突（第 1/3 章）（×2）",
    ]);
  });

  it("deduplicates repeated reasons and appends the duplicate count", () => {
    const brief = computeRiskBrief([
      warning({ id: "a", subject: "林秋", predicateFamily: "location", chapters: [20, 21] }),
      warning({ id: "b", subject: "林秋", predicateFamily: "location", chapters: [20, 21] }),
      warning({ id: "c", subject: "林秋", predicateFamily: "location", chapters: [20, 21] }),
      warning({ id: "d", subject: "林秋", predicateFamily: "location", chapters: [20, 21] }),
    ]);
    expect(brief.riskLevel).toBe("medium");
    expect(brief.reasons).toEqual([
      "林秋 的 location 有冲突（第 20/21 章）（×4）",
    ]);
  });
});

function okResult(content: string): AgentRuntimeResult {
  return {
    content,
    sessionId: "reconciler-test-session",
    tokens: { prompt: 1, completion: 1 },
  };
}

function buildCtx(runtime: MockAgentRuntime): AgentContext {
  const route: ResolvedRoute = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.5,
    matched: true,
  };
  return {
    runtime,
    bus: new EventBus(),
    bookId: "book-reconciler-test",
    chapter: 3,
    stage: "reconciling",
    route,
  };
}

function temporalFact(over: Partial<TemporalFact> = {}): TemporalFact {
  return {
    id: "tf-old",
    subject: "林烬",
    predicate: "位于",
    object: "木剑",
    validFrom: 1,
    validUntil: null,
    sourceChapter: 1,
    provenance: "extracted",
    confidence: 0.8,
    status: "canonical",
    ...over,
  };
}

function truthWith(facts: TemporalFact[]): RuntimeState {
  return {
    ...emptyRuntimeState(),
    characters: [
      {
        id: "char-lin",
        name: "林烬",
        role: "protagonist",
        tags: [],
        aliases: [],
        knownInfo: [],
        unknownInfo: [],
      },
    ],
    temporalFacts: facts,
  };
}

function candidatesForTemporalFact(object: string): ExtractorOutput {
  return {
    chapter: 3,
    characterActions: [],
    locationChanges: [],
    resourceChanges: [],
    relationshipChanges: [],
    emotionChanges: [],
    informationFlow: [],
    plotThreadActivity: [],
    timeMarkers: [],
    physicalState: [],
    temporalFacts: [
      {
        subject: "林烬",
        predicate: "位于",
        object,
        evidenceQuote: `林烬位于${object}`,
      },
    ],
    rawResponse: "{}",
  };
}

describe("ReconcilerAgent Codex-only boundary (RETIRE-b T9)", () => {
  const input = () => ({
    chapterNumber: 3,
    // no codexStore
    candidates: candidatesForTemporalFact("黑钥匙"),
    currentTruth: truthWith([temporalFact({ object: "木剑" })]),
    readModel: rmFromState(truthWith([temporalFact({ object: "木剑" })])),
  });

  it("refuses a store-less run before the model is ever called", async () => {
    // A runtime that throws if invoked — proves the guard fires pre-LLM, so a
    // store-less run never even builds a request.
    const runtime = new MockAgentRuntime().onAgent("reconciler", () => {
      throw new Error("model must not be called without a codexStore");
    });

    await expect(new ReconcilerAgent().invoke(input(), buildCtx(runtime))).rejects.toThrow(
      /codexStore is required/,
    );
  });

  it("also refuses at parse time as defence in depth", async () => {
    // buildUserMessage is the primary gate; assert the parse-side guard too by
    // calling it directly with a store-less input.
    const agent = new ReconcilerAgent() as unknown as {
      parseResponse: (raw: string, input: unknown) => unknown;
    };
    expect(() =>
      agent.parseResponse(
        JSON.stringify({ chapter: 3, delta: { chapter: 3, notes: [] }, rationale: "x" }),
        input(),
      ),
    ).toThrow(/codexStore is required/);
  });
});

describe("ReconcilerAgent consistency preflight", () => {
  it("attaches missing-transition warnings and lifts conflicting new facts as candidates", async () => {
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(JSON.stringify({
        chapter: 3,
        delta: { chapter: 3, notes: [] },
        rationale: "test",
      })),
    );
    const agent = new ReconcilerAgent();

    const proposal = await agent.invoke({
      chapterNumber: 3,
      codexStore: emptyCodexStore(),
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth: truthWith([temporalFact({ object: "木剑" })]),
      readModel: rmFromState(truthWith([temporalFact({ object: "木剑" })])),
    }, buildCtx(runtime));

    expect(proposal.storyConflictWarnings).toHaveLength(1);
    expect(proposal.storyConflictWarnings[0]).toMatchObject({
      kind: "missing_transition",
      severity: "warn",
      subject: "林烬",
      predicateFamily: "location",
      oldFactIds: ["tf-old"],
      oldObject: "木剑",
      newObject: "黑钥匙",
    });
    expect(proposal.jsonDelta.temporalFactOps?.upsert[0]?.status).toBe("candidate");
    expect(proposal.riskBrief).toMatchObject({ riskLevel: "medium" });
    expect(proposal.riskBrief?.reasons).toHaveLength(1);
  });

  it("keeps transitioned exclusive-state changes canonical", async () => {
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(JSON.stringify({
        chapter: 3,
        delta: { chapter: 3, notes: [] },
        rationale: "test",
      })),
    );

    const proposal = await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      codexStore: emptyCodexStore(),
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth: truthWith([
        temporalFact({ id: "tf-old", object: "木剑", validFrom: 1 }),
        temporalFact({
          id: "tf-transition",
          predicate: "离开",
          object: "木剑",
          validFrom: 2,
          sourceChapter: 2,
        }),
      ]),
      readModel: rmFromState(truthWith([
        temporalFact({ id: "tf-old", object: "木剑", validFrom: 1 }),
        temporalFact({
          id: "tf-transition",
          predicate: "离开",
          object: "木剑",
          validFrom: 2,
          sourceChapter: 2,
        }),
      ])),
    }, buildCtx(runtime));

    expect(proposal.storyConflictWarnings).toEqual([]);
    expect(proposal.jsonDelta.temporalFactOps?.upsert[0]?.status).toBe("canonical");
    expect(proposal.riskBrief).toEqual({ riskLevel: "low", reasons: [] });
  });

  it("does not warn or downgrade when the old object is the same", async () => {
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(JSON.stringify({
        chapter: 3,
        delta: { chapter: 3, notes: [] },
        rationale: "test",
      })),
    );

    const proposal = await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      codexStore: emptyCodexStore(),
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth: truthWith([temporalFact({ object: "黑钥匙" })]),
      readModel: rmFromState(truthWith([temporalFact({ object: "黑钥匙" })])),
    }, buildCtx(runtime));

    expect(proposal.storyConflictWarnings).toEqual([]);
    expect(proposal.jsonDelta.temporalFactOps?.upsert[0]?.status).toBe("canonical");
    expect(proposal.riskBrief).toEqual({ riskLevel: "low", reasons: [] });
  });

  it("does not warn or downgrade when the old fact is expired", async () => {
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(JSON.stringify({
        chapter: 3,
        delta: { chapter: 3, notes: [] },
        rationale: "test",
      })),
    );

    const proposal = await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      codexStore: emptyCodexStore(),
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth: truthWith([temporalFact({ object: "木剑", validUntil: 2 })]),
      readModel: rmFromState(truthWith([temporalFact({ object: "木剑", validUntil: 2 })])),
    }, buildCtx(runtime));

    expect(proposal.storyConflictWarnings).toEqual([]);
    expect(proposal.jsonDelta.temporalFactOps?.upsert[0]?.status).toBe("canonical");
  });
});

describe("ReconcilerAgent prompt efficiency cap (P7-2 Ship 3b)", () => {
  // Capture the user message the reconciler hands the runtime so we can assert
  // on the prompt shape without exposing the protected buildUserMessage.
  function captureUserMessage(): { runtime: MockAgentRuntime; get: () => string } {
    let captured = "";
    const runtime = new MockAgentRuntime().onAgent("reconciler", (req) => {
      captured = req.messages
        .filter((m) => m.role === "user")
        .map((m) => m.content)
        .join("\n");
      return okResult(JSON.stringify({ chapter: 3, delta: { chapter: 3, notes: [] }, rationale: "ok" }));
    });
    return { runtime, get: () => captured };
  }

  function bigLedger(count: number): TemporalFact[] {
    const facts: TemporalFact[] = [];
    for (let i = 0; i < count; i++) {
      facts.push(temporalFact({
        id: `tf-bulk-${i}`,
        subject: `配角${i}`,
        predicate: "持有",
        object: `物品${i}`,
      }));
    }
    return facts;
  }

  it("small book (<50 facts): keeps the full-JSON truth dump byte-for-byte", async () => {
    const cap = captureUserMessage();
    const currentTruth = truthWith([temporalFact({ object: "木剑" })]);
    await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      codexStore: emptyCodexStore(),
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth,
      readModel: rmFromState(currentTruth),
    }, buildCtx(cap.runtime));

    const prompt = cap.get();
    expect(prompt).toContain("## 当前 truth 完整内容");
    // The exact JSON.stringify(currentTruth, null, 2) block must be present.
    expect(prompt).toContain(JSON.stringify(currentTruth, null, 2));
  });

  it("small codexSeeded book: full JSON dump uses readModel projections", async () => {
    const cap = captureUserMessage();
    const currentTruth = truthWith([temporalFact({ object: "木剑" })]);
    currentTruth.codexSeeded = true;
    currentTruth.characters = [{
      id: "stale",
      name: "旧人",
      role: "ally",
      tags: [],
      aliases: [],
      knownInfo: [],
      unknownInfo: [],
    }];
    currentTruth.hooks = [{
      id: "old-hook",
      description: "旧伏笔",
      status: "progressing",
      type: "mystery",
      startChapter: 1,
      lastAdvancedChapter: 1,
      expectedPayoff: "旧",
      payoffTiming: "near-term",
      promoted: false,
      coreHook: false,
      dependsOn: [],
    }];
    currentTruth.secrets = [{ id: "old-secret", text: "旧秘密", revealChapter: 9, status: "hidden", clues: [], createdAt: "t" }];
    currentTruth.summaries = [
      { chapter: 1, title: "旧摘要", characters: [], events: "旧事件", kind: "chapter" },
    ];
    const readModel: NarrativeReadModel = {
      characters: [{
        id: "fresh",
        name: "新人",
        role: "protagonist",
        tags: [],
        aliases: [],
        knownInfo: [],
        unknownInfo: [],
      }],
      hooks: [{
        id: "fresh-hook",
        description: "新伏笔",
        status: "progressing",
        type: "mystery",
        startChapter: 1,
        lastAdvancedChapter: 1,
        expectedPayoff: "新",
        payoffTiming: "near-term",
        promoted: false,
        coreHook: false,
        dependsOn: [],
      }],
      secrets: [{ id: "fresh-secret", text: "新秘密", revealChapter: 8, status: "hidden", clues: [], createdAt: "t" }],
      summaries: [{ chapter: 1, title: "新摘要", characters: [], events: "新事件", kind: "chapter" }],
    };

    await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      codexStore: emptyCodexStore(),
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth,
      readModel,
    }, buildCtx(cap.runtime));

    const prompt = cap.get();
    expect(prompt).toContain("## 当前 truth 完整内容");
    expect(prompt).toContain('"name": "新人"');
    expect(prompt).toContain('"description": "新伏笔"');
    expect(prompt).toContain('"text": "新秘密"');
    expect(prompt).toContain('"title": "新摘要"');
    expect(prompt).not.toContain('"name": "旧人"');
    expect(prompt).not.toContain('"description": "旧伏笔"');
    expect(prompt).not.toContain('"text": "旧秘密"');
    expect(prompt).not.toContain('"title": "旧摘要"');
  });

  it("large book (>=50 facts): drops the full-JSON dump for a bounded packet", async () => {
    const cap = captureUserMessage();
    const facts = bigLedger(80);
    const currentTruth = truthWith(facts);
    await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      codexStore: emptyCodexStore(),
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth,
      readModel: rmFromState(currentTruth),
    }, buildCtx(cap.runtime));

    const prompt = cap.get();
    // No full-JSON dump header, and the giant array is NOT serialized whole.
    expect(prompt).not.toContain("## 当前 truth 完整内容");
    expect(prompt).not.toContain(JSON.stringify(currentTruth, null, 2));
    // A bounded "相关事实" packet header is present instead.
    expect(prompt).toContain("## 相关事实");
    // The packet must be far smaller than dumping all 80 facts as JSON.
    const fullDumpLen = JSON.stringify(currentTruth, null, 2).length;
    expect(prompt.length).toBeLessThan(fullDumpLen);
  });

  it("large book: the packet recalls facts for the chapter's involved subjects", async () => {
    const cap = captureUserMessage();
    // 60 noise facts about 配角N + one live fact about 林烬 (the candidate subject)
    const facts = [
      ...bigLedger(60),
      temporalFact({ id: "tf-lin", subject: "林烬", predicate: "持有", object: "木剑" }),
    ];
    const currentTruth = truthWith(facts);
    await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      codexStore: emptyCodexStore(),
      candidates: candidatesForTemporalFact("黑钥匙"), // subject 林烬
      currentTruth,
      readModel: rmFromState(currentTruth),
    }, buildCtx(cap.runtime));

    const prompt = cap.get();
    // 林烬's live木剑 fact (same subject as the candidate) must surface.
    expect(prompt).toContain("林烬");
    expect(prompt).toContain("木剑");
  });

  it("tolerates legacy currentTruth objects without temporalFacts", async () => {
    const cap = captureUserMessage();
    const currentTruth = truthWith([]) as unknown as Omit<RuntimeState, "temporalFacts">;
    delete (currentTruth as Partial<RuntimeState>).temporalFacts;

    await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      codexStore: emptyCodexStore(),
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth: currentTruth as RuntimeState,
      readModel: rmFromState(currentTruth as RuntimeState),
    }, buildCtx(cap.runtime));

    expect(cap.get()).toContain("## 当前 truth 完整内容");
  });

  it("large book: packet is capped (does not echo every one of 200 facts)", async () => {
    const cap = captureUserMessage();
    // 200 facts all about 林烬 so they're all relevant; cap must bound them.
    const facts: TemporalFact[] = [];
    for (let i = 0; i < 200; i++) {
      facts.push(temporalFact({ id: `tf-lin-${i}`, subject: "林烬", predicate: "持有", object: `道具${i}` }));
    }
    const currentTruth = truthWith(facts);
    await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      codexStore: emptyCodexStore(),
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth,
      readModel: rmFromState(currentTruth),
    }, buildCtx(cap.runtime));

    const prompt = cap.get();
    // Count how many of the 道具N objects made it in; must be ≤ the ~40 cap.
    const echoed = facts.filter((f) => prompt.includes(f.object)).length;
    expect(echoed).toBeLessThanOrEqual(40);
  });
});
