import { describe, it, expect } from 'vitest'
import {
  EventBus,
  MockAgentRuntime,
  type AgentContext,
  type AgentRuntimeResult,
} from '@muses/writing-core'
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
} from './reconciler.js'
import type { ExtractorOutput } from './extractor.js'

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
    expect(brief.reasons).toHaveLength(2);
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
    predicate: "持有",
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
        predicate: "持有",
        object,
        evidenceQuote: `林烬持有${object}`,
      },
    ],
    rawResponse: "{}",
  };
}

describe("ReconcilerAgent consistency preflight", () => {
  it("attaches exclusive-state warnings and lifts conflicting new facts as candidates", async () => {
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
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth: truthWith([temporalFact({ object: "木剑" })]),
    }, buildCtx(runtime));

    expect(proposal.storyConflictWarnings).toHaveLength(1);
    expect(proposal.storyConflictWarnings[0]).toMatchObject({
      kind: "exclusive_state_overlap",
      severity: "warn",
      subject: "林烬",
      predicateFamily: "possession",
      oldFactIds: ["tf-old"],
      oldObject: "木剑",
      newObject: "黑钥匙",
    });
    expect(proposal.jsonDelta.temporalFactOps?.upsert[0]?.status).toBe("candidate");
    expect(proposal.riskBrief).toMatchObject({ riskLevel: "medium" });
    expect(proposal.riskBrief?.reasons).toHaveLength(1);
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
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth: truthWith([temporalFact({ object: "黑钥匙" })]),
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
      candidates: candidatesForTemporalFact("黑钥匙"),
      currentTruth: truthWith([temporalFact({ object: "木剑", validUntil: 2 })]),
    }, buildCtx(runtime));

    expect(proposal.storyConflictWarnings).toEqual([]);
    expect(proposal.jsonDelta.temporalFactOps?.upsert[0]?.status).toBe("canonical");
  });
});
