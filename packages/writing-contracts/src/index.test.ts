/**
 * Sanity tests for the contract surface. These do not validate semantics
 * — only that every schema parses a minimal valid value and rejects an
 * obvious invalid one. Behavioral testing lives in writing-core /
 * writing-agents.
 */

import { describe, expect, it } from "vitest";
import {
  MUSES_CONTRACTS_VERSION,
  RuntimeStateSchema,
  RuntimeStateDeltaSchema,
  StatePatchProposalSchema,
  StoryConflictWarningSchema,
  RiskBriefSchema,
  AuditReportSchema,
  LlmCallEventSchema,
  DegradationEventSchema,
  MusesEventSchema,
  MusesEvent,
  MusesEventType,
  RouterDecisionEventSchema,
  RouterDecisionEvent,
  RouterConfigSchema,
  Phase1RouteAuthorityDescriptorSchema,
  PHASE1_ROUTE_AUTHORITY,
  OutlineNodeSchema,
  DraftProposalSchema,
  OutlinerProposalSchema,
  TransactionJournalSchema,
  PipelinePhaseSchema,
  isAllowedTransition,
  emptyRuntimeState,
  partitionIssues,
  hasBlockingIssues,
  JsonValueSchema,
  BeatContractV0Schema,
  FactAtomSchema,
  RuleExprSchema,
  DisclosurePolicyV0Schema,
  CharacterKnowledgeV0Schema,
  AuthorAccessV0Schema,
  validateBeatContractCollectionV0,
  validateM1AuthorityCoverage,
  validateRuleExprV0,
  ProjectedTextSchema,
  AgentConstraintProjectionSchema,
  SafeHintV0Schema,
  aggregateEffectiveProjectionsV0,
  validateProjectionRegistryCoverageV0,
  auditModelVisibleLeavesV0,
  validateAgentConstraintProjectionV0,
  CodexUseClosureAuthorityV0Schema,
  PinnedCanonicalAtomSourceV0Schema,
  UnboundCompileResultV0Schema,
} from "./index.js";
import {
  ProposalLifecycleEventSchema,
  SnapshotEventSchema,
} from "./events.js";

describe("MUSES_CONTRACTS_VERSION", () => {
  it("is exported", () => {
    expect(MUSES_CONTRACTS_VERSION).toBe("0.0.1");
  });
});

describe("compiler contract barrel", () => {
  it("exports compiler input authorities and the unbound result schema", () => {
    expect(CodexUseClosureAuthorityV0Schema).toBeDefined();
    expect(PinnedCanonicalAtomSourceV0Schema).toBeDefined();
    expect(UnboundCompileResultV0Schema).toBeDefined();
  });
});

describe("Milestone 1 contract exports", () => {
  it("exports primitive, canonical, authority schemas and the coverage validator", () => {
    expect(JsonValueSchema).toBeDefined();
    expect(BeatContractV0Schema).toBeDefined();
    expect(FactAtomSchema).toBeDefined();
    expect(RuleExprSchema).toBeDefined();
    expect(DisclosurePolicyV0Schema).toBeDefined();
    expect(CharacterKnowledgeV0Schema).toBeDefined();
    expect(AuthorAccessV0Schema).toBeDefined();
    expect(validateBeatContractCollectionV0).toBeTypeOf("function");
    expect(validateM1AuthorityCoverage).toBeTypeOf("function");
    expect(validateRuleExprV0).toBeTypeOf("function");
    expect(ProjectedTextSchema).toBeDefined();
    expect(AgentConstraintProjectionSchema).toBeDefined();
    expect(SafeHintV0Schema).toBeDefined();
    expect(aggregateEffectiveProjectionsV0).toBeTypeOf("function");
    expect(validateProjectionRegistryCoverageV0).toBeTypeOf("function");
    expect(auditModelVisibleLeavesV0).toBeTypeOf("function");
    expect(validateAgentConstraintProjectionV0).toBeTypeOf("function");
  });
});

describe("RuntimeState", () => {
  it("accepts the empty initial state", () => {
    const parsed = RuntimeStateSchema.safeParse(emptyRuntimeState());
    expect(parsed.success).toBe(true);
  });

  it("rejects a state with negative chapter number", () => {
    const parsed = RuntimeStateSchema.safeParse({
      ...emptyRuntimeState(),
      worldClock: { currentChapter: -1 },
    });
    expect(parsed.success).toBe(false);
  });
});

describe("RuntimeStateDelta", () => {
  it("accepts a minimal delta", () => {
    const parsed = RuntimeStateDeltaSchema.safeParse({
      chapter: 1,
      summaryAppends: [],
      notes: [],
    });
    expect(parsed.success).toBe(true);
  });
});

describe("Outline expansion proposal fields", () => {
  it("accepts volume expansion on outline nodes and keeps it optional", () => {
    const baseNode = {
      id: "vol-1",
      type: "volume",
      version: 0,
      title: "第一卷",
      synopsis: {
        synopsisTemplate: "volume-default",
        summary: "",
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: "human_draft",
      },
      contentStatus: "planned",
      provenance: { source: "human" },
      children: [],
      wordCount: 0,
      createdAt: "2026-06-21T00:00:00.000Z",
      updatedAt: "2026-06-21T00:00:00.000Z",
    };

    expect(OutlineNodeSchema.parse({ ...baseNode, expansion: "complete" }).expansion).toBe("complete");
    expect(OutlineNodeSchema.parse(baseNode).expansion).toBeUndefined();
  });

  it("accepts volumeComplete on draft and canonical proposals while keeping it optional", () => {
    const draft = DraftProposalSchema.parse({
      items: [],
      volumeComplete: true,
    });
    expect(draft.volumeComplete).toBe(true);
    expect(DraftProposalSchema.parse({ items: [] }).volumeComplete).toBeUndefined();

    const proposal = OutlinerProposalSchema.parse({
      id: "proposal-1",
      status: "pending",
      mode: "volume-expand",
      baseDocumentVersion: 1,
      items: [],
      usedContext: { bibleSections: [], codexEntryIds: [], neighborNodes: [], chapterSummaries: [] },
      volumeComplete: false,
      createdAt: "2026-06-21T00:00:00.000Z",
    });
    expect(proposal.volumeComplete).toBe(false);
    expect(OutlinerProposalSchema.parse({
      ...proposal,
      id: "proposal-2",
      volumeComplete: undefined,
    }).volumeComplete).toBeUndefined();
  });

  it("accepts optional volume expansion undo in transaction journals", () => {
    const journal = TransactionJournalSchema.parse({
      proposalId: "proposal-1",
      applyId: "apply-1",
      appliedAtVersion: 1,
      expiresAt: "2026-06-21T00:00:08.000Z",
      itemRecords: [],
      cascadeUndo: { staledNodes: [], staledPlans: [], addedImpactIds: [] },
      priorItemStatuses: {},
      volumeExpansionUndo: {
        volumeId: "vol-1",
        priorExpansion: "complete",
      },
    });

    expect(journal.volumeExpansionUndo).toEqual({
      volumeId: "vol-1",
      priorExpansion: "complete",
    });

    const withoutPrior = TransactionJournalSchema.parse({
      ...journal,
      applyId: "apply-2",
      volumeExpansionUndo: { volumeId: "vol-1" },
    });
    expect(withoutPrior.volumeExpansionUndo).toEqual({ volumeId: "vol-1" });
  });
});

describe("StatePatchProposal", () => {
  it("requires a fully-specified generatedBy block", () => {
    const parsed = StatePatchProposalSchema.safeParse({
      proposalId: "p-1",
      generatedAt: "2026-05-20T00:00:00Z",
      generatedBy: {
        agent: "reconciler",
        agentVersion: "0.0.1",
        promptVersion: "0.0.1",
        model: "mock-model",
        provider: "mock",
      },
      chapter: 1,
      jsonDelta: { chapter: 1, summaryAppends: [], notes: [] },
      diffView: { line: "", table: "", yamlPatch: "" },
      rationale: "test",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.storyConflictWarnings).toEqual([]);
    }
  });

  it("accepts story conflict warnings as a sibling to cross-version warnings", () => {
    const parsed = StatePatchProposalSchema.parse({
      proposalId: "p-1",
      generatedAt: "2026-05-20T00:00:00Z",
      generatedBy: {
        agent: "reconciler",
        agentVersion: "0.0.1",
        promptVersion: "0.0.1",
        model: "mock-model",
        provider: "mock",
      },
      chapter: 3,
      jsonDelta: { chapter: 3, summaryAppends: [], notes: [] },
      diffView: { line: "", table: "", yamlPatch: "" },
      rationale: "test",
      crossVersionWarnings: [],
      storyConflictWarnings: [
        {
          id: "scw-1",
          kind: "exclusive_state_overlap",
          severity: "warn",
          subject: "林烬",
          predicateFamily: "possession",
          oldFactIds: ["tf-old"],
          newFactIds: ["tf-new"],
          chapters: [1, 3],
          oldObject: "木剑",
          newObject: "黑钥匙",
          evidence: { old: "旧证据", new: "新证据" },
          explanation: "同一 possession 状态冲突",
          suggestedAction: "人工裁决",
        },
      ],
    });

    expect(parsed.storyConflictWarnings).toHaveLength(1);
    expect(parsed.crossVersionWarnings).toEqual([]);
  });

  it("accepts missing_transition story conflict warnings", () => {
    const parsed = StoryConflictWarningSchema.safeParse({
      id: "scw-1",
      kind: "missing_transition",
      severity: "warn",
      subject: "林烬",
      predicateFamily: "possession",
      oldFactIds: ["tf-old"],
      newFactIds: ["tf-new"],
      chapters: [1, 3],
      explanation: "x",
      suggestedAction: "x",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects unknown story conflict kinds", () => {
    const parsed = StoryConflictWarningSchema.safeParse({
      id: "scw-1",
      kind: "unknown_kind",
      severity: "warn",
      subject: "林烬",
      predicateFamily: "possession",
      oldFactIds: ["tf-old"],
      newFactIds: ["tf-new"],
      chapters: [1, 3],
      explanation: "x",
      suggestedAction: "x",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("RiskBrief", () => {
  it("parses a minimal risk brief", () => {
    const parsed = RiskBriefSchema.parse({ riskLevel: "high", reasons: ["a", "b"] });
    expect(parsed.riskLevel).toBe("high");
    expect(parsed.reasons).toEqual(["a", "b"]);
  });

  it("rejects an unknown risk level", () => {
    const parsed = RiskBriefSchema.safeParse({ riskLevel: "critical", reasons: [] });
    expect(parsed.success).toBe(false);
  });

  it("defaults to a low/empty brief on a proposal that omits it", () => {
    const parsed = StatePatchProposalSchema.parse({
      proposalId: "p-rb",
      generatedAt: "2026-05-20T00:00:00Z",
      generatedBy: {
        agent: "reconciler",
        agentVersion: "0.0.1",
        promptVersion: "0.0.1",
        model: "mock-model",
        provider: "mock",
      },
      chapter: 1,
      jsonDelta: { chapter: 1, summaryAppends: [], notes: [] },
      diffView: { line: "", table: "", yamlPatch: "" },
      rationale: "test",
    });
    expect(parsed.riskBrief).toEqual({ riskLevel: "low", reasons: [] });
  });

  it("accepts an explicit risk brief sibling", () => {
    const parsed = StatePatchProposalSchema.parse({
      proposalId: "p-rb2",
      generatedAt: "2026-05-20T00:00:00Z",
      generatedBy: {
        agent: "reconciler",
        agentVersion: "0.0.1",
        promptVersion: "0.0.1",
        model: "mock-model",
        provider: "mock",
      },
      chapter: 1,
      jsonDelta: { chapter: 1, summaryAppends: [], notes: [] },
      diffView: { line: "", table: "", yamlPatch: "" },
      rationale: "test",
      riskBrief: { riskLevel: "medium", reasons: ["1 个争议"] },
    });
    expect(parsed.riskBrief).toEqual({ riskLevel: "medium", reasons: ["1 个争议"] });
  });
});

describe("AuditReport", () => {
  it("partitions issues by severity and detects blocking", () => {
    const report = AuditReportSchema.parse({
      reportId: "r-1",
      generatedAt: "2026-05-20T00:00:00Z",
      chapter: 1,
      passed: false,
      issues: [
        { id: "i1", severity: "block", dimension: "OOC", description: "x" },
        { id: "i2", severity: "warn", dimension: "Pacing", description: "y" },
        { id: "i3", severity: "info", dimension: "Style", description: "z" },
      ],
      summary: "1 block, 1 warn, 1 info",
      generatedBy: {
        agent: { name: "auditor", version: "0.0.1" },
        promptRef: { agent: "auditor", version: "0.0.1", language: "zh", domain: "webnovel" },
        model: "mock-model",
        provider: "mock",
      },
    });
    expect(hasBlockingIssues(report)).toBe(true);
    const buckets = partitionIssues(report);
    expect(buckets.block).toHaveLength(1);
    expect(buckets.warn).toHaveLength(1);
    expect(buckets.info).toHaveLength(1);
  });
});

describe("Events", () => {
  it("accepts a valid LlmCallEvent and discriminates via union", () => {
    const event = {
      type: "llm.call" as const,
      eventId: "e1",
      timestamp: "2026-05-20T00:00:00Z",
      bookId: "book-1",
      chapter: 1,
      agent: "writer",
      stage: "writing" as const,
      route: {
        matched: true,
        matchedIndex: 0,
        provider: "mock",
        model: "mock-model",
        temperature: 0.7,
      },
      promptHash: "abc",
      durationMs: 100,
      status: "success" as const,
    };
    const parsed = MusesEventSchema.safeParse(event);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.type).toBe("llm.call");
    }
    const direct = LlmCallEventSchema.safeParse(event);
    expect(direct.success).toBe(true);
  });

  it("accepts optional stopReason on LlmCallEvent through direct and union schemas", () => {
    const event = {
      type: "llm.call" as const,
      eventId: "e-stop",
      timestamp: "2026-05-28T00:00:00Z",
      bookId: "book-1",
      agent: "writer",
      stage: "writing" as const,
      route: {
        matched: true,
        matchedIndex: 0,
        provider: "mock",
        model: "mock-model",
        temperature: 0.7,
      },
      promptHash: "abc",
      durationMs: 100,
      status: "degraded" as const,
      stopReason: "length",
    };
    expect(LlmCallEventSchema.parse(event).stopReason).toBe("length");
    expect(MusesEventSchema.parse(event)).toMatchObject({
      type: "llm.call",
      stopReason: "length",
    });
  });

  it("accepts a DegradationEvent", () => {
    const parsed = DegradationEventSchema.safeParse({
      type: "degradation",
      eventId: "e2",
      timestamp: "2026-05-20T00:00:00Z",
      bookId: "book-1",
      source: "router",
      reason: "no route matched",
      attemptedAction: "lookup route for agent=writer",
      fallbackAction: "used defaults",
    });
    expect(parsed.success).toBe(true);
  });
});

describe("RouterConfig", () => {
  it("accepts a v2 config with defaults only", () => {
    const parsed = RouterConfigSchema.safeParse({
      schemaVersion: 2,
      agents: {},
      defaults: { provider: "anthropic", model: "sonnet-4", temperature: 0.7 },
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts per-agent models", () => {
    const parsed = RouterConfigSchema.safeParse({
      schemaVersion: 2,
      defaults: { provider: "anthropic", model: "sonnet-4", temperature: 0.7 },
      agents: {
        writer: {
          models: [
            {
              id: "writer-opus",
              provider: "anthropic",
              model: "opus-4",
              primary: true,
              tags: ["climax"],
              temperature: 0.85,
            },
          ],
        },
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts proseModelClass + allowStyleClassMixing (Subproject G)", () => {
    const parsed = RouterConfigSchema.safeParse({
      schemaVersion: 2,
      agents: {},
      defaults: { provider: "anthropic", model: "sonnet-4", temperature: 0.7 },
      proseModelClass: "sonnet",
      allowStyleClassMixing: false,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.proseModelClass).toBe("sonnet");
      expect(parsed.data.allowStyleClassMixing).toBe(false);
    }
  });

  it("rejects an invalid model class string", () => {
    const parsed = RouterConfigSchema.safeParse({
      schemaVersion: 2,
      agents: {},
      defaults: { provider: "anthropic", model: "sonnet-4", temperature: 0.7 },
      proseModelClass: "huge", // not a valid ModelClass
    });
    expect(parsed.success).toBe(false);
  });

  it("defaults allowStyleClassMixing to false when omitted", () => {
    const parsed = RouterConfigSchema.parse({
      schemaVersion: 2,
      agents: {},
      defaults: { provider: "anthropic", model: "sonnet-4", temperature: 0.7 },
      proseModelClass: "opus",
    });
    expect(parsed.allowStyleClassMixing).toBe(false);
  });
});

describe("PipelinePhase / transitions", () => {
  it("recognises legal transitions", () => {
    expect(isAllowedTransition("idle", "awaiting_plan", "user-invoke")).toBe(
      true,
    );
    expect(isAllowedTransition("writing", "awaiting_review", "auto")).toBe(
      true,
    );
    // The big invariant: Writer must stop at awaiting_review, no auto
    // transition out of it.
    expect(isAllowedTransition("awaiting_review", "extracting", "auto")).toBe(
      false,
    );
  });

  it("rejects illegal transitions", () => {
    expect(
      isAllowedTransition("idle", "completed", "user-invoke"),
    ).toBe(false);
  });

  it("parses every defined phase via the schema", () => {
    for (const phase of [
      "idle",
      "awaiting_plan",
      "writing",
      "awaiting_review",
      "completed",
    ] as const) {
      expect(PipelinePhaseSchema.safeParse(phase).success).toBe(true);
    }
  });
});

describe("events: archivePath additions", () => {
  it("accepts optional archivePath on proposal.lifecycle rejected", () => {
    const parsed = ProposalLifecycleEventSchema.parse({
      type: "proposal.lifecycle",
      eventId: "p-1",
      timestamp: "2026-05-21T00:00:00Z",
      bookId: "book-1",
      proposalId: "prop-1",
      action: "rejected",
      actor: "user",
      archivePath: "/abs/path/to/archive.json",
    });
    expect(parsed.archivePath).toBe("/abs/path/to/archive.json");
  });

  it("accepts optional archivePath + targetChapter on snapshot rewound", () => {
    const parsed = SnapshotEventSchema.parse({
      type: "snapshot",
      eventId: "s-1",
      timestamp: "2026-05-21T00:00:00Z",
      bookId: "book-1",
      action: "rewound",
      artifacts: [],
      targetChapter: 47,
      archivePath: "/abs/path/to/rewound-bucket",
    });
    expect(parsed.targetChapter).toBe(47);
    expect(parsed.archivePath).toBe("/abs/path/to/rewound-bucket");
  });

  it("still parses events without archivePath (back-compat)", () => {
    expect(() =>
      ProposalLifecycleEventSchema.parse({
        type: "proposal.lifecycle",
        eventId: "p-1",
        timestamp: "2026-05-21T00:00:00Z",
        bookId: "book-1",
        proposalId: "prop-1",
        action: "approved",
        actor: "user",
      }),
    ).not.toThrow();
  });
});

describe("RouterDecisionEvent", () => {
  const validEvent = {
    type: "router.decision" as const,
    eventId: "evt-1",
    timestamp: "2026-05-28T10:00:00.000Z",
    bookId: "book-1",
    query: { agent: "writer", chapterTag: "climax" as const },
    resolved: {
      matched: true,
      matchedIndex: 0,
      provider: "anthropic",
      model: "claude-opus-4",
      temperature: 0.8,
    },
    reason: "matched-route" as const,
    routeAuthority: PHASE1_ROUTE_AUTHORITY,
  };

  it("parses a valid matched-route event", () => {
    const parsed = RouterDecisionEventSchema.safeParse(validEvent);
    expect(parsed.success).toBe(true);
  });

  it("exports the fixed Phase -1 RouterConfig authority descriptor", () => {
    expect(Phase1RouteAuthorityDescriptorSchema.parse(PHASE1_ROUTE_AUTHORITY)).toEqual({
      owner: "router-config",
      version: 2,
    });
  });

  it("keeps persisted legacy events without routeAuthority parseable", () => {
    const { routeAuthority: _routeAuthority, ...legacyEvent } = validEvent;
    expect(RouterDecisionEventSchema.safeParse(legacyEvent).success).toBe(true);
  });

  it("parses a defaults-fallback event", () => {
    const parsed = RouterDecisionEventSchema.safeParse({
      ...validEvent,
      reason: "defaults-fallback",
      resolved: { ...validEvent.resolved, matched: false, matchedIndex: undefined },
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects an unknown reason", () => {
    const parsed = RouterDecisionEventSchema.safeParse({
      ...validEvent,
      reason: "magic",
    });
    expect(parsed.success).toBe(false);
  });

  it("is a member of the MusesEvent union", () => {
    const parsed = MusesEventSchema.safeParse(validEvent);
    expect(parsed.success).toBe(true);
  });

  it("MusesEventType derive includes router.decision", () => {
    const t: MusesEventType = "router.decision";
    expect(t).toBe("router.decision");
  });
});
