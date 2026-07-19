/**
 * P9·RECON-EMIT slice C — focused live-contract tests for reconciler codex emission.
 * No implementation changes; documents current schema behavior only.
 */
import { describe, expect, it } from "vitest";
import {
  ReconcilerCodexDiagnosticSchema,
  ReconcilerCodexEmissionSchema,
  ReconcilerCodexMutationDraftSchema,
  ReconcilerNewCodexEntryDraftSchema,
} from "./codex-mutation.js";
import { StatePatchProposalSchema } from "./proposal.js";

function baseProposal() {
  return {
    proposalId: "p-recon-emit",
    generatedAt: "2026-07-19T00:00:00.000Z",
    generatedBy: {
      agent: "reconciler",
      agentVersion: "0",
      promptVersion: "0",
      model: "m",
      provider: "x",
    },
    chapter: 3,
    jsonDelta: {
      chapter: 3,
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    },
    diffView: { line: "", table: "", yamlPatch: "" },
    rationale: "test",
  };
}

const evidence = { refs: ["characterActions/0"] };

describe("ReconcilerCodexMutationDraftSchema · update", () => {
  it("rejects when patch.kind mismatches target kind", () => {
    const r = ReconcilerCodexMutationDraftSchema.safeParse({
      action: "update",
      kind: "character",
      target: "沈砚",
      patch: {
        kind: "hook",
        ops: [{ op: "set", field: "name", value: "新名" }],
      },
      evidence,
    });
    expect(r.success).toBe(false);
  });

  it("rejects zero field ops", () => {
    const r = ReconcilerCodexMutationDraftSchema.safeParse({
      action: "update",
      kind: "character",
      target: "沈砚",
      patch: { kind: "character", ops: [] },
      evidence,
    });
    expect(r.success).toBe(false);
  });

  it("rejects multiple field ops", () => {
    const r = ReconcilerCodexMutationDraftSchema.safeParse({
      action: "update",
      kind: "character",
      target: "沈砚",
      patch: {
        kind: "character",
        ops: [
          { op: "set", field: "data.currentLocation", value: "南巷" },
          { op: "set", field: "data.currentState", value: "负伤" },
        ],
      },
      evidence,
    });
    expect(r.success).toBe(false);
  });

  it("accepts exactly one matching field op", () => {
    const draft = ReconcilerCodexMutationDraftSchema.parse({
      action: "update",
      kind: "character",
      target: "沈砚",
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
      },
      evidence,
    });
    expect(draft.action).toBe("update");
  });
});

describe("ReconcilerNewCodexEntryDraftSchema · create host-owned fields", () => {
  it("strict-rejects create character carrying id/status/source/sourceChapter/version", () => {
    for (const forbidden of [
      { id: "codex:character:x" },
      { status: "active" },
      { source: "extracted" },
      { sourceChapter: 3 },
      { version: 1 },
    ] as const) {
      const r = ReconcilerNewCodexEntryDraftSchema.safeParse({
        kind: "character",
        name: "路人",
        data: { role: "minor" },
        ...forbidden,
      });
      expect(r.success, `should reject ${JSON.stringify(forbidden)}`).toBe(
        false,
      );
    }
  });

  it("accepts legal create character draft", () => {
    const entry = ReconcilerNewCodexEntryDraftSchema.parse({
      kind: "character",
      name: "柳如烟",
      aliases: ["小柳"],
      data: {
        role: "ally",
        currentLocation: "酒楼",
        knownInfo: ["善医"],
      },
    });
    expect(entry.kind).toBe("character");
    expect(entry.name).toBe("柳如烟");
  });

  it("accepts legal create hook draft", () => {
    const entry = ReconcilerNewCodexEntryDraftSchema.parse({
      kind: "hook",
      name: "灭门真凶",
      data: {
        description: "谁是灭门幕后",
        type: "mystery",
        startChapter: 1,
      },
    });
    expect(entry.kind).toBe("hook");
  });

  it("create mutation draft wraps legal entry + evidence", () => {
    const draft = ReconcilerCodexMutationDraftSchema.parse({
      action: "create",
      entry: {
        kind: "character",
        name: "王捕头",
        data: { role: "minor" },
      },
      evidence,
    });
    expect(draft.action).toBe("create");
  });
});

describe("ReconcilerCodexDiagnosticSchema", () => {
  it("allows diagnostic without target", () => {
    const d = ReconcilerCodexDiagnosticSchema.parse({
      code: "invalid_candidate",
      message: "candidate not an object",
    });
    expect(d.target).toBeUndefined();
    expect(d.candidateIds).toEqual([]);
    expect(d.refs).toEqual([]);
  });

  it("accepts candidateIndex and optional target", () => {
    const d = ReconcilerCodexDiagnosticSchema.parse({
      code: "ambiguous_target",
      kind: "character",
      target: "影子",
      candidateIndex: 2,
      message: "multiple alias hits",
      candidateIds: ["codex:character:a", "codex:character:b"],
      refs: ["characterActions/2"],
    });
    expect(d.candidateIndex).toBe(2);
    expect(d.candidateIds).toHaveLength(2);
  });
});

describe("ReconcilerCodexEmissionSchema + StatePatchProposal", () => {
  it("roundtrips empty emission defaults", () => {
    const emission = ReconcilerCodexEmissionSchema.parse({});
    expect(emission.intents).toEqual([]);
    expect(emission.draftProposals).toEqual([]);
    expect(emission.diagnostics).toEqual([]);
  });

  it("StatePatchProposal accepts codexEmission roundtrip", () => {
    const emission = ReconcilerCodexEmissionSchema.parse({
      intents: [
        {
          action: "update",
          id: "codex:character:shen",
          kind: "character",
          expectedVersion: 1,
          baseVersion: 1,
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
          },
          evidence: { note: "from chapter text", refs: ["characterActions/0"] },
          sourceChapter: 3,
        },
      ],
      draftProposals: [
        {
          id: "draft-1",
          bookId: "book-1",
          status: "pending",
          createdAt: "2026-07-19T00:00:00.000Z",
          intents: [
            {
              action: "create",
              expectedVersion: null,
              entry: {
                kind: "hook",
                name: "新钩",
                status: "draft",
                source: "reconciler",
                sourceChapter: 3,
                data: {
                  description: "新伏笔",
                  type: "mystery",
                  startChapter: 3,
                },
              },
              evidence: { note: "new hook", refs: ["plotThreadActivity/0"] },
              sourceChapter: 3,
            },
          ],
        },
      ],
      diagnostics: [
        {
          code: "unresolved_target",
          message: "no match",
          candidateIndex: 0,
        },
      ],
    });

    const proposal = StatePatchProposalSchema.parse({
      ...baseProposal(),
      codexEmission: emission,
    });
    expect(proposal.codexEmission?.intents).toHaveLength(1);
    expect(proposal.codexEmission?.draftProposals).toHaveLength(1);
    expect(proposal.codexEmission?.diagnostics[0]?.candidateIndex).toBe(0);
    expect(proposal.codexOps).toBeUndefined();
  });

  it("rejects a jsonDelta chapter that differs from the proposal chapter", () => {
    const result = StatePatchProposalSchema.safeParse({
      ...baseProposal(),
      jsonDelta: {
        chapter: 4,
        summaryAppends: [],
        summaryConsolidations: [],
        notes: [],
      },
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: "jsonDelta chapter must match proposal chapter",
            path: ["jsonDelta", "chapter"],
          }),
        ]),
      );
    }
  });

  it("rejects codexEmission and legacy codexOps together", () => {
    const r = StatePatchProposalSchema.safeParse({
      ...baseProposal(),
      codexEmission: { intents: [], draftProposals: [], diagnostics: [] },
      codexOps: [
        { type: "archive", id: "codex:character:x", expectedVersion: 1 },
      ],
    });
    expect(r.success).toBe(false);
  });

  it("legacy codexOps-only proposals remain compatible", () => {
    const p = StatePatchProposalSchema.parse({
      ...baseProposal(),
      codexOps: [
        {
          type: "upsert",
          expectedVersion: null,
          entry: {
            kind: "character",
            name: "兼容角",
            data: {
              role: "minor",
              knownInfo: [],
              unknownInfo: [],
              behavioralConstraints: [],
            },
          },
        },
      ],
    });
    expect(p.codexOps).toHaveLength(1);
    expect(p.codexEmission).toBeUndefined();
  });

  it("accepts a genuine pre-P9 versionless checkpoint op for host migration", () => {
    const p = StatePatchProposalSchema.parse({
      ...baseProposal(),
      codexOps: [{ type: "archive", id: "codex:character:old" }],
    });
    expect(p.codexOps).toEqual([
      { type: "archive", id: "codex:character:old" },
    ]);
  });

  it("rejects create intents in the top-level existing-entry channel", () => {
    const r = ReconcilerCodexEmissionSchema.safeParse({
      intents: [{
        action: "create",
        expectedVersion: null,
        entry: {
          kind: "world_rule",
          name: "越权规则",
          data: { ruleType: "power_ceiling", scope: "universal", constraints: [] },
        },
        evidence: { note: "x", refs: ["temporalFacts/0"] },
        sourceChapter: 3,
      }],
    });
    expect(r.success).toBe(false);
  });

  it("rejects non-pending or non-create reconciler draft proposals", () => {
    const r = ReconcilerCodexEmissionSchema.safeParse({
      draftProposals: [{
        id: "bad",
        bookId: "book",
        status: "applied",
        createdAt: "2026-07-19T00:00:00.000Z",
        intents: [{
          action: "update",
          id: "codex:character:x",
          kind: "character",
          expectedVersion: 1,
          baseVersion: 1,
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentLocation", value: "北境" }],
          },
          evidence: { note: "x", refs: [] },
          sourceChapter: 3,
        }],
      }],
    });
    expect(r.success).toBe(false);
  });

  it("rejects draft create provenance or proposal chapter drift", () => {
    const baseDraft = {
      id: "draft-1",
      bookId: "book-1",
      status: "pending" as const,
      createdAt: "2026-07-19T00:00:00.000Z",
      intents: [{
        action: "create" as const,
        expectedVersion: null,
        entry: {
          kind: "character" as const,
          name: "新客",
          status: "draft" as const,
          source: "reconciler" as const,
          sourceChapter: 3,
          data: { role: "minor" as const },
        },
        evidence: { note: "new character", refs: ["characterActions/0"] },
        sourceChapter: 3,
      }],
    };

    for (const entryOverride of [
      { status: "active" },
      { source: "manual" },
      { sourceChapter: 2 },
    ]) {
      const result = ReconcilerCodexEmissionSchema.safeParse({
        draftProposals: [{
          ...baseDraft,
          intents: [{
            ...baseDraft.intents[0],
            entry: { ...baseDraft.intents[0].entry, ...entryOverride },
          }],
        }],
      });
      expect(result.success, JSON.stringify(entryOverride)).toBe(false);
    }

    const chapterDrift = StatePatchProposalSchema.safeParse({
      ...baseProposal(),
      chapter: 4,
      jsonDelta: {
        chapter: 4,
        summaryAppends: [],
        summaryConsolidations: [],
        notes: [],
      },
      codexEmission: { draftProposals: [baseDraft] },
    });
    expect(chapterDrift.success).toBe(false);
  });
});
