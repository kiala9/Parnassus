import { describe, it, expect } from "vitest";
import {
  CONTINUITY_AUDIT_SCHEDULE_BOUNDS,
  ContinuityAuditScheduleConfigSchema,
  validateContinuityInterval,
} from "./continuity-audit.js";

describe("continuity audit schedule config", () => {
  it("keeps the four thresholds separate", () => {
    expect(CONTINUITY_AUDIT_SCHEDULE_BOUNDS).toEqual({
      defaultIntervalChapters: 10,
      recommendedMinIntervalChapters: 5,
      billingWarningBelowChapters: 5,
      maxIntervalChapters: 20,
    });
  });

  it("defaults intervalChapters to 10", () => {
    expect(ContinuityAuditScheduleConfigSchema.parse({}).intervalChapters).toBe(10);
  });

  it("flags a billing warning below 5 but does not clamp", () => {
    expect(validateContinuityInterval(3)).toEqual({
      value: 3,
      clamped: false,
      billingWarning: true,
    });
  });

  it("clamps above the hard maximum of 20", () => {
    expect(validateContinuityInterval(40)).toEqual({
      value: 20,
      clamped: true,
      billingWarning: false,
    });
  });

  it("passes a normal interval through untouched", () => {
    expect(validateContinuityInterval(10)).toEqual({
      value: 10,
      clamped: false,
      billingWarning: false,
    });
  });

  it("floors a non-positive interval to 1 (cannot be zero)", () => {
    expect(validateContinuityInterval(0).value).toBe(1);
  });
});
