import { describe, expect, it } from "vitest";
import {
  emptyRuntimeState,
  type RuntimeState,
} from "@muses/writing-contracts";
import {
  planRewindTargetTruthFile,
  RewindTargetTruthFilePlanError,
} from "./rewind-target-truth-file-plan.js";
import { mergeTransactionFileRecords } from "./book-transaction-file-plan.js";

function truth(marker?: number): RuntimeState {
  return {
    ...emptyRuntimeState(),
    worldClock: { currentChapter: 3 },
    ...(marker === undefined
      ? {}
      : { lastValidContinuityAuditChapter: marker }),
  };
}

describe("planRewindTargetTruthFile", () => {
  it("emits one truth payload and clamps the continuity marker atomically", () => {
    const input = truth(9);
    const before = structuredClone(input);

    const plan = planRewindTargetTruthFile({
      targetChapter: 3,
      chapterDir: ".swarm/chapters/0003",
      truth: input,
    });

    expect(plan.changed).toBe(true);
    expect(plan.truth.lastValidContinuityAuditChapter).toBe(3);
    expect(plan.files).toEqual([{
      path: ".swarm/chapters/0003/truth.json",
      content: JSON.stringify(plan.truth, null, 2),
    }]);
    expect(input).toEqual(before);
  });

  it("accepts the exact legacy unpadded chapter directory", () => {
    const plan = planRewindTargetTruthFile({
      targetChapter: 3,
      chapterDir: ".swarm/chapters/3",
      truth: truth(8),
    });

    expect(plan.files[0]?.path).toBe(".swarm/chapters/3/truth.json");
  });

  it("returns no record when the marker is absent or already at/before target", () => {
    for (const state of [truth(), truth(2), truth(3)]) {
      const plan = planRewindTargetTruthFile({
        targetChapter: 3,
        chapterDir: ".swarm/chapters/0003",
        truth: state,
      });
      expect(plan.changed).toBe(false);
      expect(plan.files).toEqual([]);
      expect(plan.truth).toEqual(state);
      expect(plan.truth).not.toBe(state);
    }
  });

  it("normalizes sparse legacy truth and is deterministic across calls", () => {
    const sparse = {
      ...emptyRuntimeState(),
      worldClock: { currentChapter: 3 },
    } as RuntimeState & Record<string, unknown>;
    delete sparse.codexSeeded;
    delete sparse.cheatProgress;
    const first = planRewindTargetTruthFile({
      targetChapter: 3,
      chapterDir: ".swarm/chapters/0003",
      truth: sparse,
    });
    const second = planRewindTargetTruthFile({
      targetChapter: 3,
      chapterDir: ".swarm/chapters/0003",
      truth: sparse,
    });

    expect(first).toEqual(second);
    expect(first.truth.codexSeeded).toBe(false);
    expect(first.truth.cheatProgress).toEqual([]);
  });

  it("returns exactly the truth encoded in its transaction payload", () => {
    const plan = planRewindTargetTruthFile({
      targetChapter: 3,
      chapterDir: ".swarm/chapters/0003",
      truth: truth(9),
    });
    const content = plan.files[0]?.content;
    expect(typeof content).toBe("string");
    expect(JSON.parse(content as string)).toEqual(plan.truth);

    const merged = mergeTransactionFileRecords([
      plan.files,
      [{
        path: ".swarm/chapters/0004",
        tombstone: true,
        tombstoneKind: "directory",
      }],
    ]);
    expect(merged.map((file) => file.path)).toEqual([
      ".swarm/chapters/0003/truth.json",
      ".swarm/chapters/0004",
    ]);
  });

  it("rejects nested accessors instead of producing unstable retry bytes", () => {
    let reads = 0;
    const opaque = Object.defineProperty({}, "value", {
      enumerable: true,
      get() {
        reads += 1;
        return reads;
      },
    });
    const state = {
      ...truth(9),
      particleLedger: { unstable: opaque },
    } as RuntimeState;

    expect(() => planRewindTargetTruthFile({
      targetChapter: 3,
      chapterDir: ".swarm/chapters/0003",
      truth: state,
    })).toThrow(RewindTargetTruthFilePlanError);
    expect(reads).toBe(0);
  });

  it("rejects nested Proxies before their get trap can affect retry bytes", () => {
    let reads = 0;
    const proxied = new Proxy({ value: 1 }, {
      get(target, property, receiver) {
        reads += 1;
        return Reflect.get(target, property, receiver);
      },
    });
    const state = {
      ...truth(9),
      particleLedger: { unstable: proxied },
    } as RuntimeState;

    expect(() => planRewindTargetTruthFile({
      targetChapter: 3,
      chapterDir: ".swarm/chapters/0003",
      truth: state,
    })).toThrow(RewindTargetTruthFilePlanError);
    expect(reads).toBe(0);
  });

  it("wraps hostile nested truth access with the original cause", () => {
    const cause = new Error("nested getter failed");
    const state = Object.defineProperty(truth(9), "particleLedger", {
      enumerable: true,
      get() {
        throw cause;
      },
    });

    try {
      planRewindTargetTruthFile({
        targetChapter: 3,
        chapterDir: ".swarm/chapters/0003",
        truth: state,
      });
      throw new Error("expected planner to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(RewindTargetTruthFilePlanError);
      expect((error as RewindTargetTruthFilePlanError).code).toBe(
        "truth_snapshot_failed",
      );
      expect((error as RewindTargetTruthFilePlanError).cause).toBe(cause);
    }
  });

  it("rejects an unrelated or malformed chapter directory", () => {
    for (const chapterDir of [
      ".swarm/chapters/0004",
      ".swarm/chapters/0003/nested",
      "../chapters/0003",
    ]) {
      expect(() => planRewindTargetTruthFile({
        targetChapter: 3,
        chapterDir,
        truth: truth(8),
      })).toThrow(RewindTargetTruthFilePlanError);
    }
  });

  it("rejects invalid target and truth before emitting records", () => {
    expect(() => planRewindTargetTruthFile({
      targetChapter: -1,
      chapterDir: ".swarm/chapters/0000",
      truth: truth(8),
    })).toThrow(/non-negative safe integer/);

    expect(() => planRewindTargetTruthFile({
      targetChapter: 3,
      chapterDir: ".swarm/chapters/0003",
      truth: { invalid: true } as unknown as RuntimeState,
    })).toThrow(RewindTargetTruthFilePlanError);
  });

  it("wraps hostile top-level getters with the original cause", () => {
    const cause = new Proxy({}, {
      getPrototypeOf() {
        throw new Error("getPrototypeOf must not run");
      },
    });
    const args = Object.defineProperty({}, "targetChapter", {
      get() {
        throw cause;
      },
    }) as Parameters<typeof planRewindTargetTruthFile>[0];

    try {
      planRewindTargetTruthFile(args);
      throw new Error("expected planner to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(RewindTargetTruthFilePlanError);
      expect((error as RewindTargetTruthFilePlanError).code).toBe(
        "input_access_failed",
      );
      expect((error as RewindTargetTruthFilePlanError).cause).toBe(cause);
    }
  });
});
