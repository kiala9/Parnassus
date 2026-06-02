import { describe, it, expect } from "vitest";
import { usageScore } from "./reinforcement.js";
import type { FactUsageStats } from "@muses/writing-contracts";

function stats(over: Partial<FactUsageStats> = {}): FactUsageStats {
  return { positive: 0, negative: 0, bySignal: {}, byPurpose: {}, ...over };
}

describe("usageScore", () => {
  it("returns baseline 1.0 for missing/empty stats", () => {
    expect(usageScore(undefined, "write_chapter")).toBe(1.0);
    expect(usageScore(stats(), "write_chapter")).toBeCloseTo(1.0, 5);
  });
  it("strong positive usage lifts above baseline, bounded <= 1.8", () => {
    const s = stats({ bySignal: { used_in_writer_output: 5, confirmed_by_user: 3 } });
    const v = usageScore(s, "write_chapter");
    expect(v).toBeGreaterThan(1.0);
    expect(v).toBeLessThanOrEqual(1.8);
  });
  it("negative signal drives score below baseline, bounded >= 0.65", () => {
    const s = stats({ bySignal: { contradicted_by_user: 4, caused_audit_failure: 2 } });
    const v = usageScore(s, "write_chapter");
    expect(v).toBeLessThan(1.0);
    expect(v).toBeGreaterThanOrEqual(0.65);
  });
  it("mere retrieval barely moves the score (anti rich-get-richer)", () => {
    const s = stats({ bySignal: { retrieved: 10 } });
    // retrieved weight 0.2 (GPT-Pro-reviewed) + log1p compression: 10 retrievals
    // → 1 + log1p(2)*0.15 ≈ 1.165. Bound is 1.2 (still catches a cranked weight:
    // 0.5 would give ≈1.27 and fail). retrieval can never reach the 1.8 ceiling.
    expect(usageScore(s, "write_chapter")).toBeLessThan(1.2);
  });
  it("per-purpose bucket boosts the matching purpose", () => {
    const s = stats({ byPurpose: { audit_consistency: 6 } });
    expect(usageScore(s, "audit_consistency")).toBeGreaterThan(usageScore(s, "write_chapter"));
  });
});
