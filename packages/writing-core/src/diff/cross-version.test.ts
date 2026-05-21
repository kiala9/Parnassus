/**
 * Cross-version provenance tests.
 *
 * Covers:
 *  - applyDelta stamps provenance on every touched slice when generatedBy passed
 *  - detectCrossVersionDrift flags slices whose existing provenance has a
 *    different major.minor than the new generator's prompt version
 *  - patch-only changes don't trip the detector
 *  - first-touch slices (no existing provenance) never trip
 */

import { describe, expect, it } from "vitest";
import {
  emptyRuntimeState,
  type Hook,
  type RuntimeStateDelta,
  type SliceProvenance,
} from "@muses/writing-contracts";
import { applyDelta, detectCrossVersionDrift } from "./apply-delta.js";

function hookOf(id: string, overrides: Partial<Hook> = {}): Hook {
  return {
    id,
    description: `hook ${id}`,
    status: "planted",
    type: "mystery",
    startChapter: 1,
    lastAdvancedChapter: 1,
    expectedPayoff: "—",
    payoffTiming: "mid-arc",
    promoted: false,
    coreHook: false,
    dependsOn: [],
    ...overrides,
  };
}

function delta(d: Partial<RuntimeStateDelta>): RuntimeStateDelta {
  return {
    chapter: 1,
    summaryAppends: [],
    notes: [],
    ...d,
  };
}

const PROV_V1: SliceProvenance = {
  agent: "reconciler",
  promptVersion: "1.2.0",
  model: "claude-sonnet-4",
  chapter: 1,
};

const PROV_V2_MINOR: SliceProvenance = {
  agent: "reconciler",
  promptVersion: "1.2.7", // patch bump — compatible
  model: "claude-sonnet-4",
  chapter: 2,
};

const PROV_V2_MAJOR: SliceProvenance = {
  agent: "reconciler",
  promptVersion: "2.0.0",
  model: "claude-opus-4",
  chapter: 2,
};

describe("applyDelta — provenance stamping", () => {
  it("stamps provenance on every upserted hook when generatedBy passed", () => {
    const before = emptyRuntimeState();
    const after = applyDelta(
      before,
      delta({ hookOps: { upsert: [hookOf("H1")], mention: [], resolve: [], defer: [] } }),
      { generatedBy: PROV_V1 },
    );
    expect(after.provenance["hooks/H1"]).toEqual(PROV_V1);
  });

  it("leaves existing provenance untouched for slices the delta does not name", () => {
    const before = applyDelta(
      emptyRuntimeState(),
      delta({ hookOps: { upsert: [hookOf("H1")], mention: [], resolve: [], defer: [] } }),
      { generatedBy: PROV_V1 },
    );
    const after = applyDelta(
      before,
      delta({
        chapter: 2,
        hookOps: { upsert: [hookOf("H2")], mention: [], resolve: [], defer: [] },
      }),
      { generatedBy: PROV_V2_MAJOR },
    );
    expect(after.provenance["hooks/H1"]).toEqual(PROV_V1);
    expect(after.provenance["hooks/H2"]).toEqual(PROV_V2_MAJOR);
  });

  it("omits provenance stamping when generatedBy not passed", () => {
    const after = applyDelta(
      emptyRuntimeState(),
      delta({ hookOps: { upsert: [hookOf("H1")], mention: [], resolve: [], defer: [] } }),
    );
    expect(after.provenance).toEqual({});
  });
});

describe("detectCrossVersionDrift", () => {
  it("ignores first-touch slices (no existing provenance)", () => {
    const conflicts = detectCrossVersionDrift(
      emptyRuntimeState(),
      delta({ hookOps: { upsert: [hookOf("H1")], mention: [], resolve: [], defer: [] } }),
      PROV_V2_MAJOR,
    );
    expect(conflicts).toEqual([]);
  });

  it("ignores patch-only bumps (1.2.0 → 1.2.7)", () => {
    const before = applyDelta(
      emptyRuntimeState(),
      delta({ hookOps: { upsert: [hookOf("H1")], mention: [], resolve: [], defer: [] } }),
      { generatedBy: PROV_V1 },
    );
    const conflicts = detectCrossVersionDrift(
      before,
      delta({ hookOps: { upsert: [hookOf("H1", { status: "progressing" })], mention: [], resolve: [], defer: [] } }),
      PROV_V2_MINOR,
    );
    expect(conflicts).toEqual([]);
  });

  it("flags major-version bumps (1.2.0 → 2.0.0)", () => {
    const before = applyDelta(
      emptyRuntimeState(),
      delta({ hookOps: { upsert: [hookOf("H1")], mention: [], resolve: [], defer: [] } }),
      { generatedBy: PROV_V1 },
    );
    const conflicts = detectCrossVersionDrift(
      before,
      delta({ hookOps: { upsert: [hookOf("H1", { status: "progressing" })], mention: [], resolve: [], defer: [] } }),
      PROV_V2_MAJOR,
    );
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.sliceKey).toBe("hooks/H1");
    expect(conflicts[0]?.existing.promptVersion).toBe("1.2.0");
  });

  it("flags minor-version bumps within the same major (1.2.0 → 1.3.0)", () => {
    const before = applyDelta(
      emptyRuntimeState(),
      delta({ hookOps: { upsert: [hookOf("H1")], mention: [], resolve: [], defer: [] } }),
      { generatedBy: PROV_V1 },
    );
    const prov13: SliceProvenance = { ...PROV_V1, promptVersion: "1.3.0", chapter: 2 };
    const conflicts = detectCrossVersionDrift(
      before,
      delta({ hookOps: { upsert: [hookOf("H1")], mention: [], resolve: [], defer: [] } }),
      prov13,
    );
    expect(conflicts).toHaveLength(1);
  });
});
