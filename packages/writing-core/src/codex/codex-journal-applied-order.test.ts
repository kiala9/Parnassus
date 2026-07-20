import { describe, expect, it } from "vitest";
import {
  CodexJournalOrderError,
  compareJournalAppliedOrder,
  compareJournalReverseAppliedOrder,
  parseJournalAppliedAtMs,
} from "./codex-journal-applied-order.js";

describe("codex-journal-applied-order", () => {
  it("orders fractional seconds chronologically (not lexical)", () => {
    // Lexical: "…00.500Z" < "…00Z" because '.' < 'Z' — wrong.
    const early = { appliedAt: "2026-07-20T05:00:00Z", id: "j-early" };
    const late = { appliedAt: "2026-07-20T05:00:00.500Z", id: "j-late" };
    expect(early.appliedAt < late.appliedAt).toBe(false); // lexical trap
    expect(compareJournalAppliedOrder(early, late)).toBeLessThan(0);
    expect(compareJournalReverseAppliedOrder(early, late)).toBeGreaterThan(0);
  });

  it("A→B→C fractional stack reverse is C→B→A", () => {
    const A = { appliedAt: "2026-07-20T05:00:00.000Z", id: "j-a" };
    const B = { appliedAt: "2026-07-20T05:00:00.100Z", id: "j-b" };
    const C = { appliedAt: "2026-07-20T05:00:00.500Z", id: "j-c" };
    const asc = [C, A, B].sort(compareJournalAppliedOrder);
    expect(asc.map((j) => j.id)).toEqual(["j-a", "j-b", "j-c"]);
    const rev = [A, B, C].sort(compareJournalReverseAppliedOrder);
    expect(rev.map((j) => j.id)).toEqual(["j-c", "j-b", "j-a"]);
  });

  it("equal-time ties break by journal id (not txId)", () => {
    // Hash-like ids: approve-01 sorts before approve-00 lexically? 
    // 'approve-00' < 'approve-01'
    const a = {
      appliedAt: "2026-07-20T05:00:00.000Z",
      id: "approve-01",
    };
    const b = {
      appliedAt: "2026-07-20T05:00:00.000Z",
      id: "approve-00",
    };
    expect(compareJournalAppliedOrder(b, a)).toBeLessThan(0);
    expect(compareJournalAppliedOrder(a, b)).toBeGreaterThan(0);
    const sorted = [a, b].sort(compareJournalAppliedOrder);
    expect(sorted.map((j) => j.id)).toEqual(["approve-00", "approve-01"]);
  });

  it("fail-closed on invalid appliedAt", () => {
    expect(() => parseJournalAppliedAtMs("not-a-date")).toThrowError(
      expect.objectContaining({
        name: "CodexJournalOrderError",
        code: "invalid_appliedAt",
      }),
    );
    expect(() => parseJournalAppliedAtMs("2026-02-30T00:00:00.000Z")).toThrow(
      CodexJournalOrderError,
    );
    expect(() => parseJournalAppliedAtMs(" 2026-07-20T05:00:00.000Z")).toThrow(
      /whitespace/,
    );
  });
});
