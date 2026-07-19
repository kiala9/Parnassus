import { describe, expect, it } from "vitest";
import { CodexEntrySchema, type CheckpointCodexOp } from "@muses/writing-contracts";
import {
  assertCheckpointCodexOpsCurrent,
  requireOccCodexOpsForApproval,
} from "./checkpoint-codex-op.js";

describe("requireOccCodexOpsForApproval", () => {
  it("keeps genuine pre-P9 versionless checkpoints readable but rejects approval", () => {
    const ops: CheckpointCodexOp[] = [
      { type: "archive", id: "codex:character:lin" },
    ];
    expect(() => requireOccCodexOpsForApproval(ops)).toThrow(/regeneration/);
  });

  it("does not assign a current version to the old base/data patch envelope", () => {
    const ops: CheckpointCodexOp[] = [{
      type: "patch",
      id: "codex:character:lin",
      patch: {
        kind: "character",
        base: { name: "林惊蛰" },
        data: { currentLocation: "北境" },
      },
    }];
    expect(() => requireOccCodexOpsForApproval(ops)).toThrow(/regeneration/);
  });

  it("passes through versioned OCC ops unchanged", () => {
    const ops: CheckpointCodexOp[] = [
      {
        type: "archive",
        id: "codex:character:lin",
        expectedVersion: 4,
      },
    ];
    expect(requireOccCodexOpsForApproval(ops)).toEqual(ops);
  });

  it("preflights stale versioned ops before approval", () => {
    const entry = CodexEntrySchema.parse({
      id: "codex:character:lin",
      kind: "character",
      name: "林惊蛰",
      version: 2,
      aliases: [],
      tags: [],
      status: "active",
      links: [],
      source: "manual",
      sourceChapter: 0,
      legacyKeys: [],
      createdAt: "2026-07-19T00:00:00.000Z",
      updatedAt: "2026-07-19T00:00:00.000Z",
      data: {
        role: "protagonist",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const stale = requireOccCodexOpsForApproval([{
      type: "patch",
      id: entry.id,
      expectedVersion: 1,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "data.currentLocation", value: "北境" }],
      },
    }]);

    expect(() => assertCheckpointCodexOpsCurrent(stale, [entry])).toThrow(
      /version_mismatch.*expected 1 actual 2/,
    );
  });
});
