import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CodexChangeProposalSchema,
  type CodexChangeProposal,
  type CodexEntry,
  type CodexMutationIntent,
} from "@muses/writing-contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CodexProposalReviewService,
  CodexProposalReviewServiceError,
} from "./codex-proposal-review-service.js";
import { CodexProposalStore } from "./codex-proposal-store.js";
import { CodexStore } from "./fs-codex-store.js";

const CREATED_AT = "2026-07-20T00:00:00.000Z";
const DECIDED_AT = "2026-07-20T01:00:00.000Z";

describe("CodexProposalReviewService", () => {
  const roots: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function setup(): {
    root: string;
    codex: CodexStore;
    proposals: CodexProposalStore;
    service: CodexProposalReviewService;
  } {
    const root = mkdtempSync(join(tmpdir(), "muses-proposal-review-"));
    roots.push(root);
    const codex = CodexStore.load(root);
    const proposals = CodexProposalStore.load(root);
    return {
      root,
      codex,
      proposals,
      service: new CodexProposalReviewService(codex, proposals, () => DECIDED_AT),
    };
  }

  it("rebases an unchanged field across unrelated version bumps and applies once", () => {
    const { codex, proposals, service } = setup();
    const base = createCharacter(codex, "林照", "山门");
    proposals.create(updateProposal(base, "皇城"));
    codex.update(base.id, 1, {
      kind: "character",
      ops: [{ op: "set", field: "data.currentState", value: "警觉" }],
    });

    const result = service.accept("proposal-1");

    expect(result.outcome).toBe("applied");
    expect(result.changedIds).toEqual([base.id]);
    expect(result.proposal).toMatchObject({
      status: "applied",
      decidedAt: DECIDED_AT,
    });
    expect(codex.get(base.id)).toMatchObject({
      version: 3,
      data: { currentLocation: "皇城", currentState: "警觉" },
    });
    expect(service.accept("proposal-1")).toMatchObject({
      outcome: "noop",
      changedIds: [],
    });
    expect(codex.get(base.id)?.version).toBe(3);
  });

  it("marks a same-path divergence conflict with zero canonical writes", () => {
    const { codex, proposals, service } = setup();
    const base = createCharacter(codex, "林照", "山门");
    proposals.create(updateProposal(base, "皇城"));
    codex.update(base.id, 1, {
      kind: "character",
      ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
    });

    const result = service.accept("proposal-1");

    expect(result.outcome).toBe("conflict");
    expect(result.changedIds).toEqual([]);
    expect(result.conflicts).toHaveLength(1);
    expect(result.proposal.status).toBe("conflict");
    expect(codex.get(base.id)).toMatchObject({
      version: 2,
      data: { currentLocation: "南巷" },
    });
  });

  it("marks already-equal proposals applied without an extra version bump", () => {
    const { codex, proposals, service } = setup();
    const base = createCharacter(codex, "林照", "山门");
    proposals.create(updateProposal(base, "皇城"));
    codex.update(base.id, 1, {
      kind: "character",
      ops: [{ op: "set", field: "data.currentLocation", value: "皇城" }],
    });

    const result = service.accept("proposal-1");

    expect(result.outcome).toBe("noop");
    expect(result.proposal.status).toBe("applied");
    expect(codex.get(base.id)?.version).toBe(2);
  });

  it("edit-then-accept applies against the current version after a conflict", () => {
    const { codex, proposals, service } = setup();
    const base = createCharacter(codex, "林照", "山门");
    proposals.create(updateProposal(base, "皇城"));
    codex.update(base.id, 1, {
      kind: "character",
      ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
    });
    expect(service.accept("proposal-1").outcome).toBe("conflict");

    const result = service.accept("proposal-1", [
      {
        intentIndex: 0,
        field: "data.currentLocation",
        kind: "set",
        value: "北城",
      },
    ]);

    expect(result.outcome).toBe("applied");
    expect(result.proposal.status).toBe("applied");
    expect(codex.get(base.id)).toMatchObject({
      version: 3,
      data: { currentLocation: "北城" },
    });
  });

  it("fails an entire multi-entry decision when any intent conflicts", () => {
    const { codex, proposals, service } = setup();
    const a = createCharacter(codex, "甲", "山门");
    const b = createCharacter(codex, "乙", "书院");
    proposals.create(
      proposal([
        updateIntent(a, "皇城"),
        updateIntent(b, "北城"),
      ]),
    );
    codex.update(b.id, 1, {
      kind: "character",
      ops: [{ op: "set", field: "data.currentLocation", value: "南巷" }],
    });

    const result = service.accept("proposal-1");

    expect(result.outcome).toBe("conflict");
    expect(codex.get(a.id)).toMatchObject({
      version: 1,
      data: { currentLocation: "山门" },
    });
    expect(codex.get(b.id)).toMatchObject({
      version: 2,
      data: { currentLocation: "南巷" },
    });
  });

  it("activates accepted creates and archives with OCC", () => {
    const { codex, proposals, service } = setup();
    const existing = createCharacter(codex, "旧人", "山门");
    proposals.create(
      proposal(
        [
          {
            action: "create",
            entry: {
              id: "codex:glossary:new-term",
              kind: "glossary",
              name: "新术语",
              status: "draft",
              source: "architect",
              data: { fields: { meaning: "释义" } },
            },
            expectedVersion: null,
            baseVersion: null,
            evidence: { note: "architect create", refs: [] },
            sourceChapter: 3,
          },
          {
            action: "archive",
            id: existing.id,
            kind: existing.kind,
            expectedVersion: existing.version,
            baseVersion: existing.version,
            evidence: { note: "architect archive", refs: [] },
            sourceChapter: 3,
          },
        ],
      ),
    );

    const result = service.accept("proposal-1");

    expect(result.outcome).toBe("applied");
    expect(result.changedIds).toEqual([
      "codex:glossary:new-term",
      existing.id,
    ]);
    expect(codex.get("codex:glossary:new-term")).toMatchObject({
      status: "active",
      source: "architect",
      version: 1,
    });
    expect(codex.get(existing.id)).toMatchObject({
      status: "archived",
      version: 2,
    });
  });

  it("rolls canonical writes back when the proposal status write fails", () => {
    const { codex, proposals, service } = setup();
    const base = createCharacter(codex, "林照", "山门");
    proposals.create(updateProposal(base, "皇城"));
    vi.spyOn(proposals, "update").mockImplementation(() => {
      throw new Error("proposal disk failed");
    });

    expect(() => service.accept("proposal-1")).toThrow("proposal disk failed");
    expect(codex.get(base.id)).toEqual(base);
    expect(codex.history(base.id)).toEqual([]);
    expect(proposals.read("proposal-1")?.status).toBe("pending");
  });

  it("fails loud with zero writes when a required historical baseline vanished", () => {
    const { root, codex, proposals, service } = setup();
    const base = createCharacter(codex, "林照", "山门");
    proposals.create(updateProposal(base, "皇城"));
    codex.update(base.id, 1, {
      kind: "character",
      ops: [{ op: "set", field: "data.currentState", value: "警觉" }],
    });
    rmSync(join(root, ".swarm", "codex", ".history"), {
      recursive: true,
      force: true,
    });

    expect(() => service.accept("proposal-1")).toThrow(
      CodexProposalReviewServiceError,
    );
    expect(codex.get(base.id)?.version).toBe(2);
    expect(proposals.read("proposal-1")?.status).toBe("pending");

    // Rejection never needs the missing baseline because it does not mutate Codex.
    expect(service.reject("proposal-1")).toMatchObject({
      outcome: "applied",
      proposal: { status: "rejected" },
    });
  });

  it("rejects without changing Codex and makes repeated rejection a noop", () => {
    const { codex, proposals, service } = setup();
    const base = createCharacter(codex, "林照", "山门");
    proposals.create(updateProposal(base, "皇城"));

    const rejected = service.reject("proposal-1", "not canon");
    expect(rejected).toMatchObject({
      outcome: "applied",
      changedIds: [],
      proposal: { status: "rejected", decidedAt: DECIDED_AT },
    });
    expect(service.reject("proposal-1").outcome).toBe("noop");
    expect(codex.get(base.id)).toEqual(base);
  });

  it("lists, reads field rows, and rejects edits outside proposed update fields", () => {
    const { codex, proposals, service } = setup();
    const base = createCharacter(codex, "林照", "山门");
    proposals.create(updateProposal(base, "皇城"));

    expect(service.list("pending").map((item) => item.id)).toEqual([
      "proposal-1",
    ]);
    expect(service.read("proposal-1")).toMatchObject({
      proposal: { id: "proposal-1" },
      rows: [
        {
          intentIndex: 0,
          field: "data.currentLocation",
          base: "山门",
          current: "山门",
          outcome: "apply",
        },
      ],
    });
    expect(() =>
      service.accept("proposal-1", [
        {
          intentIndex: 0,
          field: "data.currentState",
          kind: "set",
          value: "伪造",
        },
      ]),
    ).toThrow(/does not target a proposed field/);
    expect(codex.get(base.id)).toEqual(base);
  });
});

function createCharacter(
  store: CodexStore,
  name: string,
  location: string,
): CodexEntry {
  return store.create({
    id: `codex:character:${name}`,
    kind: "character",
    name,
    source: "manual",
    data: {
      role: "minor",
      currentLocation: location,
      currentState: "平静",
    },
  });
}

function updateIntent(
  base: CodexEntry,
  location: string,
): CodexMutationIntent {
  return {
    action: "update",
    id: base.id,
    kind: base.kind,
    expectedVersion: base.version,
    baseVersion: base.version,
    patch: {
      kind: base.kind,
      ops: [{ op: "set", field: "data.currentLocation", value: location }],
    },
    evidence: {
      note: `move ${base.name}`,
      refs: [`chapter:3:${base.id}`],
      field: "data.currentLocation",
      base: (base.data as { currentLocation?: string }).currentLocation,
      proposed: location,
    },
    sourceChapter: 3,
  };
}

function updateProposal(
  base: CodexEntry,
  location: string,
): CodexChangeProposal {
  return proposal([updateIntent(base, location)]);
}

function proposal(intents: CodexMutationIntent[]): CodexChangeProposal {
  return CodexChangeProposalSchema.parse({
    id: "proposal-1",
    bookId: "book-1",
    intents,
    status: "pending",
    fieldDeltas: [],
    createdAt: CREATED_AT,
    generatedBy: { agent: "architect" },
  });
}
