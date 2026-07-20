import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { Pipeline } from "./pipeline.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";

import { EventBus } from "../events/event-bus.js";
import { Router } from "../routing/router.js";
import { AgentRegistry } from "./agent-registry.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import type { ChapterSnapshot, SnapshotStore } from "../snapshot/snapshot-store.js";
import {
  emptyRuntimeState,
  type AuditReport,
  type RuntimeState,
  type StatePatchProposal,
  type StoryConflictWarning,
  type TemporalFact,
} from "@muses/writing-contracts";

let _emptyCodex: ReturnType<typeof emptyCodexStore>;

beforeEach(() => {
  _emptyCodex = emptyCodexStore();
});

afterEach(() => {
  _emptyCodex?.dispose();
});

function fakeSnapshotStore(): SnapshotStore & { committed: ChapterSnapshot[] } {
  const committed: ChapterSnapshot[] = [];
  return {
    committed,
    commit(s) { committed.push(s); },
    get(chapter) { return committed.find((s) => s.chapter === chapter); },
    list() { return committed; },
    rewind(target) {
      const t = committed.find((s) => s.chapter === target);
      if (!t) return undefined;
      for (let i = committed.length - 1; i >= 0; i -= 1) {
        if (committed[i]!.chapter > target) committed.splice(i, 1);
      }
      return t.truth;
    },
    clear() { committed.length = 0; },
    size() { return committed.length; },
    dirOf() { return undefined; },
  } as SnapshotStore & { committed: ChapterSnapshot[] };
}

function oldFact(): TemporalFact {
  return {
    id: "tf-old",
    subject: "林秋",
    predicate: "at_location",
    object: "七号门外",
    validFrom: 20,
    validUntil: null,
    sourceChapter: 20,
    provenance: "extracted",
    confidence: 0.8,
    status: "canonical",
  };
}

function newFact(): TemporalFact {
  return {
    id: "tf-new",
    subject: "林秋",
    predicate: "at_location",
    object: "废窑灶膛后头",
    validFrom: 22,
    validUntil: null,
    sourceChapter: 22,
    provenance: "extracted",
    confidence: 0.8,
    status: "candidate",
  };
}

function warning(): StoryConflictWarning {
  return {
    id: "scw-tf-old-tf-new",
    kind: "missing_transition",
    severity: "warn",
    subject: "林秋",
    predicateFamily: "location",
    oldFactIds: ["tf-old"],
    newFactIds: ["tf-new"],
    chapters: [20, 22],
    oldObject: "七号门外",
    newObject: "废窑灶膛后头",
    explanation: "缺过渡",
    suggestedAction: "人工裁决",
  };
}

function auditReport(chapter: number): AuditReport {
  return {
    reportId: `audit-${chapter}`,
    generatedAt: "2026-06-07T00:00:00Z",
    chapter,
    passed: true,
    issues: [],
    summary: "ordinary audit passed",
    generatedBy: {
      agent: { name: "auditor", version: "0.0.1" },
      promptRef: {
        agent: "auditor",
        version: "0.0.1",
        language: "zh",
        domain: "webnovel",
      },
      model: "mock-model",
      provider: "mock",
    },
  };
}

function proposalWithConflict(chapter: number): StatePatchProposal {
  return {
    proposalId: `p-${chapter}`,
    generatedAt: "2026-06-07T00:00:00Z",
    generatedBy: {
      agent: "reconciler",
      agentVersion: "0",
      promptVersion: "0",
      model: "mock-model",
      provider: "mock",
    },
    chapter,
    jsonDelta: {
      chapter,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
      temporalFactOps: { upsert: [newFact()], retract: [], expire: [] },
    },
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "test",
    decision: "pending",
    storyConflictWarnings: [warning()],
    riskBrief: { riskLevel: "low", reasons: [] },
  };
}

function buildPipelineAtDecisions(): Pipeline {
  const state: RuntimeState = {
    ...emptyRuntimeState(),
    worldClock: { currentChapter: 22 },
    lastValidContinuityAuditChapter: 22,
    temporalFacts: [oldFact()],
  };
  const p = new Pipeline({
    bus: new EventBus(),
    router: new Router({
      defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
      routes: [],
    }),
    snapshotStore: fakeSnapshotStore(),
    registry: new AgentRegistry(),
    runtime: new MockAgentRuntime(),
    bookId: "book-1",
    initialState: state,
    codexStore: _emptyCodex.store,
  });
  p.rehydrateForRetry({
    chapter: 22,
    targetPhase: "awaiting_decisions",
    reconcilerProposal: proposalWithConflict(22),
    auditReport: auditReport(22),
  });
  return p;
}

describe("Pipeline.resolveStoryConflict (records pending accept-new)", () => {
  it("records a pending accept-new decision for a known warning", () => {
    const p = buildPipelineAtDecisions();

    p.resolveStoryConflict("scw-tf-old-tf-new", "accept-new");

    const pending = (p as unknown as { pendingStoryConflictDecisions: unknown[] })
      .pendingStoryConflictDecisions;
    expect(pending).toEqual([{ warningId: "scw-tf-old-tf-new", action: "accept-new" }]);
  });

  it("throws when the warning is not in the pending proposal", () => {
    const p = buildPipelineAtDecisions();

    expect(() => p.resolveStoryConflict("scw-unknown", "accept-new"))
      .toThrow(/no such story conflict warning/);
  });

  it("replaces (idempotent) on re-call for the same warning", () => {
    const p = buildPipelineAtDecisions();

    p.resolveStoryConflict("scw-tf-old-tf-new", "accept-new");
    p.resolveStoryConflict("scw-tf-old-tf-new", "accept-new");

    const pending = (p as unknown as { pendingStoryConflictDecisions: unknown[] })
      .pendingStoryConflictDecisions;
    expect(pending).toHaveLength(1);
  });

  it("revoke removes a pending accept-new decision and is idempotent", () => {
    const p = buildPipelineAtDecisions();

    p.resolveStoryConflict("scw-tf-old-tf-new", "accept-new");
    p.resolveStoryConflict("scw-tf-old-tf-new", "revoke");
    p.resolveStoryConflict("scw-tf-old-tf-new", "revoke");

    expect(p.snapshotStoryConflictDecisions()).toEqual([]);
  });

  it("revoke unknown warningId is a no-op and leaves other pending decisions intact", () => {
    const p = buildPipelineAtDecisions();

    p.resolveStoryConflict("scw-tf-old-tf-new", "accept-new");
    p.resolveStoryConflict("scw-unknown", "revoke");

    expect(p.snapshotStoryConflictDecisions()).toEqual([
      { warningId: "scw-tf-old-tf-new", action: "accept-new" },
    ]);
  });
});

describe("approve() commits accept-new to the truth ledger (inclusive boundary)", () => {
  it("ends the old fact at newFact.validFrom-1 + superseded, promotes new to canonical", () => {
    const p = buildPipelineAtDecisions();

    p.resolveStoryConflict("scw-tf-old-tf-new", "accept-new");
    p.approve("user");

    const store = (p as unknown as { snapshotStore: { committed: { truth: RuntimeState }[] } })
      .snapshotStore;
    const truth = store.committed[store.committed.length - 1]!.truth;
    const old = truth.temporalFacts.find((f) => f.id === "tf-old")!;
    const neu = truth.temporalFacts.find((f) => f.id === "tf-new")!;
    expect(old.validUntil).toBe(21);
    expect(old.status).toBe("superseded");
    expect(neu.status).toBe("canonical");
    expect(neu.validUntil).toBeNull();
  });

  it("no accept-new decision leaves facts untouched (new stays candidate)", () => {
    const p = buildPipelineAtDecisions();

    p.approve("user");

    const store = (p as unknown as { snapshotStore: { committed: { truth: RuntimeState }[] } })
      .snapshotStore;
    const truth = store.committed[store.committed.length - 1]!.truth;
    expect(truth.temporalFacts.find((f) => f.id === "tf-new")!.status).toBe("candidate");
    expect(truth.temporalFacts.find((f) => f.id === "tf-old")!.validUntil).toBeNull();
  });
});

describe("staged/resume restores pending accept-new", () => {
  it("rehydrateStoryConflictDecisions restores the pending decision into the Pipeline", () => {
    const p = buildPipelineAtDecisions();
    p.resolveStoryConflict("scw-tf-old-tf-new", "accept-new");
    const snapshot = p.snapshotStoryConflictDecisions();
    expect(snapshot).toEqual([{ warningId: "scw-tf-old-tf-new", action: "accept-new" }]);

    const fresh = buildPipelineAtDecisions();
    fresh.rehydrateStoryConflictDecisions(snapshot);

    const pending = (fresh as unknown as { pendingStoryConflictDecisions: unknown[] })
      .pendingStoryConflictDecisions;
    expect(pending).toEqual([{ warningId: "scw-tf-old-tf-new", action: "accept-new" }]);
  });
});

describe("Pipeline.currentStoryConflictWarnings", () => {
  it("returns the pending proposal story conflict warnings for handler validation", () => {
    const p = buildPipelineAtDecisions();

    expect(p.currentStoryConflictWarnings()).toEqual([warning()]);
  });
});
