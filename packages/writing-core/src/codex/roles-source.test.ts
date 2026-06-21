import { describe, it, expect } from "vitest";
import { shouldUseLegacyRoles } from "./roles-source.js";

describe("shouldUseLegacyRoles (HR5)", () => {
  it("uses legacy bookBible.roles until the book is seeded", () => {
    expect(shouldUseLegacyRoles({ codexSeeded: false })).toBe(true);
  });

  it("stops using legacy roles once codexSeeded", () => {
    expect(shouldUseLegacyRoles({ codexSeeded: true })).toBe(false);
  });
});
