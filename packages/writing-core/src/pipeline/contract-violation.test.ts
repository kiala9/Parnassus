import { describe, expect, it } from "vitest";
import { ContractViolationError as RootContractViolationError } from "../index.js";
import { ContractViolationError } from "./contract-violation.js";

describe("ContractViolationError", () => {
  it("carries releasable flag and salvageable product", () => {
    const e = new ContractViolationError("writer below softMin (10 < 20)", {
      releasable: true,
      product: { chapterTitle: "T", chapterText: "短稿" },
    });
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("ContractViolationError");
    expect(e.releasable).toBe(true);
    expect(e.product).toEqual({ chapterTitle: "T", chapterText: "短稿" });
  });

  it("defaults product to undefined and is not releasable when unset", () => {
    const e = new ContractViolationError("bad json", { releasable: false });
    expect(e.releasable).toBe(false);
    expect(e.product).toBeUndefined();
  });

  it("is exported from the writing-core package root", () => {
    expect(RootContractViolationError).toBe(ContractViolationError);
  });
});
