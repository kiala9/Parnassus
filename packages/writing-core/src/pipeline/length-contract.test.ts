import { describe, expect, it } from "vitest";
import {
  CJK_CONTENT_CHARS_POLICY_VERSION,
  countLength,
  createDefaultLengthContract,
  validateLength,
} from "./length-contract.js";

describe("versioned length contract", () => {
  it("uses the deterministic current mixed CJK/Latin policy", () => {
    const contract = createDefaultLengthContract(100);
    expect(contract.countingPolicyVersion).toBe(CJK_CONTENT_CHARS_POLICY_VERSION);
    expect(countLength("AI 模型 gpt-5 上线了", contract)).toBe(7);
  });

  it("honors punctuation inclusion without changing content counting", () => {
    const base = createDefaultLengthContract(100);
    expect(countLength("你好，world！", base)).toBe(3);
    expect(countLength("你好，world！", { ...base, includePunctuation: true })).toBe(5);
  });

  it("uses exact floor(target * 0.85) and blocks canonical 2071/2500", () => {
    const contract = createDefaultLengthContract(2500);
    const result = validateLength("字".repeat(2071), contract);
    expect(contract.minAcceptable).toBe(2125);
    expect(result).toMatchObject({
      actualCount: 2071,
      valid: false,
      violation: { code: "LENGTH_FAIL", overridePolicy: "NEVER" },
    });
  });

  it("fails closed for unsupported metrics and policy versions", () => {
    const base = createDefaultLengthContract(100);
    expect(() => countLength("正文", { ...base, metric: "UNICODE_GRAPHEMES" })).toThrow(
      /UNSUPPORTED_LENGTH_CONTRACT/,
    );
    expect(() => countLength("正文", { ...base, countingPolicyVersion: "future-v2" })).toThrow(
      /UNSUPPORTED_LENGTH_CONTRACT/,
    );
  });
});
